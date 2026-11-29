import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  agentCheckIn,
  createPaymentLink,
  fromPglite,
  hashPin,
  ingestCsv,
  migrate,
  mockGateway,
  raiseDispute,
  simulateMockPayment,
  type Db,
} from "@rinmukti/db";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import { createApp } from "../src";

// Real clock: the mock gateway stamps payments with the current time, and the leaderboard looks back 30 days.
const NOW = new Date();
const SECRET = new TextEncoder().encode("y".repeat(32));
const gateway = mockGateway({ publicBaseUrl: "http://test.local" });

let db: Db;
let app: ReturnType<typeof createApp>;
const agents: Record<string, number> = {};
const caseOf: Record<string, number[]> = {};
let lowVisitId: number;

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  await ingestCsv(db, "a.csv", toCsv(generatePortfolio(200, 21, "2027-01-01").snapshot));
  const mk = async (code: string, branch: string) => {
    const id = Number((await db.query<{ id: number }>(
      `insert into agents (branch_id, employee_code, full_name, phone, engaged_on)
       values ((select id from branches where code = $1), $2, $2, '+910000000009', '2026-01-01') returning id`,
      [branch, code],
    )).rows[0]!.id);
    const cs = await db.query<{ id: number }>(
      `select c.id from cases c join loan_accounts la on la.id = c.loan_account_id join branches br on br.id = la.branch_id
        where br.code = $1 and c.assigned_agent_id is null order by c.id limit 3`,
      [branch],
    );
    for (const c of cs.rows) await db.query("update cases set assigned_agent_id = $2 where id = $1", [c.id, id]);
    agents[code] = id;
    caseOf[code] = cs.rows.map((c) => Number(c.id));
  };
  await mk("A1", "AHM01");
  await mk("A2", "AHM01");
  await mk("A3", "AHM01");
  await mk("R1", "RAJ01");
  for (const [code, role, branch] of [["L2", "L2_MANAGER", "AHM01"], ["L1", "L1_MANAGER", null], ["EX", "EXECUTIVE", null]] as const) {
    await db.query(
      `insert into managers (employee_code, full_name, role, branch_id, pin_hash)
       values ($1, $1, $2, (select id from branches where code = $3), $4)`,
      [code, role, branch, hashPin("1111")],
    );
  }
  // A1 and A2 collect the same confirmed amount; A3 collects nothing.
  for (const code of ["A1", "A2"]) {
    const link = await createPaymentLink(db, gateway, { caseId: caseOf[code]![0]!, amountPaise: 50_000, actor: `agent:${agents[code]}` });
    await simulateMockPayment(db, gateway, link.shortUrl!.split("/").pop()!);
  }
  // A link that is never paid must not count.
  await createPaymentLink(db, gateway, { caseId: caseOf.A3![0]!, amountPaise: 900_000, actor: `agent:${agents.A3}` });
  // A low-confidence (mocked GPS) visit for the review queue.
  const loc = (await db.query<{ latitude: number; longitude: number }>(
    `select b.latitude, b.longitude from cases c join loan_accounts la on la.id = c.loan_account_id join borrowers b on b.id = la.borrower_id where c.id = $1`,
    [caseOf.A1![1]!],
  )).rows[0]!;
  const v = await agentCheckIn(db, agents.A1!, {
    // 11:00 IST two days ago, inside contact hours whatever time the tests run.
    clientActionId: randomUUID(), caseId: caseOf.A1![1]!,
    at: new Date(`${new Date(Date.now() - 2 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10)}T11:00:00+05:30`),
    lat: Number(loc.latitude), lng: Number(loc.longitude), accuracyMeters: 10, mocked: true, place: "CHOSEN_PLACE", capturedOffline: false,
  }, NOW);
  lowVisitId = v.result.visitId!;
  app = createApp({ db, authSecret: SECRET, now: () => NOW, gateway });
});

async function token(code: string) {
  const r = await app.request("/api/manager/login", { method: "POST", body: JSON.stringify({ employeeCode: code, pin: "1111" }) });
  return ((await r.json()) as { token: string }).token;
}
async function get(path: string, tok: string) {
  const r = await app.request(path, { headers: { authorization: `Bearer ${tok}` } });
  return { status: r.status, body: (await r.json()) as Record<string, any> };
}
async function post(path: string, tok: string, body: unknown) {
  const r = await app.request(path, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, any> };
}

describe("role-restricted views", () => {
  it("L2 manager sees only their branch and cannot ask for another", async () => {
    const t = await token("L2");
    const o = await get("/api/manager/overview", t);
    expect(o.body.scope.branch).toBe("AHM01");
    expect((await get("/api/manager/overview?branch=RAJ01", t)).status).toBe(403);
    const q = await get("/api/manager/queue?limit=200", t);
    expect(q.body.items.every((i: any) => i.branch === "AHM01")).toBe(true);
    expect(q.body.items[0].phoneMasked).toMatch(/^\+91 ••••••\d{4}$/);
  });

  it("L1 manager sees all branches and can filter", async () => {
    const t = await token("L1");
    expect((await get("/api/manager/overview", t)).body.scope.branch).toBeNull();
    expect((await get("/api/manager/overview?branch=RAJ01", t)).body.scope.branch).toBe("RAJ01");
  });

  it("executives get aggregates but no borrower-level data", async () => {
    const t = await token("EX");
    expect((await get("/api/manager/overview", t)).status).toBe(200);
    expect((await get("/api/manager/agents", t)).status).toBe(200);
    for (const path of ["/api/manager/queue", "/api/manager/field-visits", "/api/manager/reviews", "/api/manager/audit"]) {
      expect((await get(path, t)).status).toBe(403);
    }
  });

  it("agent tokens cannot open manager endpoints", async () => {
    expect((await get("/api/manager/overview", "not-a-token")).status).toBe(401);
  });
});

describe("overview figures", () => {
  it("counts only gateway-confirmed money as collected", async () => {
    const o = (await get("/api/manager/overview", await token("L1"))).body;
    expect(o.money.collectedAll).toBe(1000); // two confirmed ₹500 payments; the unpaid ₹9,000 link does not count
    expect(o.ageing.map((a: any) => a.bucket)).toEqual(["SMA_0", "SMA_1", "SMA_2", "NPA"]);
    expect(o.audit.chainOk).toBe(true);
    expect(o.cost.assumptions.visit).toBe(250);
  });
});

describe("honest leaderboard", () => {
  it("ranks by confirmed collections only, ties share a rank, nothing confirmed means no rank", async () => {
    const board = (await get("/api/manager/agents?branch=AHM01", await token("L1"))).body.agents as any[];
    const by = (code: string) => board.find((a) => a.employeeCode === code);
    expect(by("A1")).toMatchObject({ collected30d: 500, rank: 1 });
    expect(by("A2")).toMatchObject({ collected30d: 500, rank: 1 });
    expect(by("A3")).toMatchObject({ collected30d: 0, rank: null });
    expect(board.some((a) => a.employeeCode === "R1")).toBe(false);
  });
});

describe("reviews and reassignment", () => {
  it("flagged visits wait for review; a review is recorded once", async () => {
    const t = await token("L2");
    const queue = (await get("/api/manager/reviews", t)).body.visits as any[];
    expect(queue.map((v) => v.visitId)).toContain(lowVisitId);
    expect(queue[0].flags.join(" ")).toMatch(/mock-location/);
    expect((await post(`/api/manager/reviews/${lowVisitId}`, t, { decision: "REJECTED", note: "Fake GPS app found on phone" })).status).toBe(200);
    expect((await post(`/api/manager/reviews/${lowVisitId}`, t, { decision: "ACCEPTED", note: "changed my mind" })).status).toBe(409);
    expect((await get("/api/manager/reviews", t)).body.visits.map((v: any) => v.visitId)).not.toContain(lowVisitId);
  });

  it("reassigns within the branch, refuses another branch's agent, and audits it", async () => {
    const t = await token("L2");
    const caseId = caseOf.A3![1]!;
    expect((await post(`/api/manager/cases/${caseId}/assign`, t, { agentId: agents.R1, reason: "balance workload" })).status).toBe(403);
    expect((await post(`/api/manager/cases/${caseId}/assign`, t, { agentId: agents.A2, reason: "balance workload" })).status).toBe(200);
    const trail = (await get(`/api/manager/audit?caseId=${caseId}`, t)).body;
    expect(trail.entries[0]).toMatchObject({ action: "case.reassigned" });
    expect(trail.chain.ok).toBe(true);
  });

  it("an L2 manager cannot open another branch's case trail", async () => {
    expect((await get(`/api/manager/audit?caseId=${caseOf.R1![0]}`, await token("L2"))).status).toBe(403);
  });
});

describe("escalations", () => {
  it("a conduct complaint is visible to the branch but only the Level-1 manager can close it", async () => {
    const caseId = caseOf.A2![2]!;
    await raiseDispute(db, { caseId, reason: "HARASSMENT", note: "Agent called my employer" }, "agent:test");
    const l2 = await token("L2");
    const mine = (await get("/api/manager/escalations", l2)).body.escalations as any[];
    const e = mine.find((x) => x.caseId === caseId);
    expect(e).toMatchObject({ owner: "L1_MANAGER", canResolve: false });
    expect((await post(`/api/manager/escalations/${e.id}/resolve`, l2, { note: "trying", disputeOutcome: "REJECTED" })).status).toBe(403);
    const l1 = await token("L1");
    expect((await post(`/api/manager/escalations/${e.id}/resolve`, l1, { note: "Call log checked; agent warned", disputeOutcome: "UPHELD" })).status).toBe(200);
    expect((await get("/api/manager/overview", l1)).body.promises).toMatchObject({ openEscalations: expect.any(Number) });
  });

  it("executives cannot open escalations", async () => {
    expect((await get("/api/manager/escalations", await token("EX"))).status).toBe(403);
  });
});
