import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import {
  checkPromises,
  createPaymentLink,
  fromPglite,
  ingestCsv,
  listOpenEscalations,
  migrate,
  mockGateway,
  raiseDispute,
  recordPromise,
  requestContact,
  resolveEscalationTx,
  simulateMockPayment,
  verifyAuditLog,
  type Db,
} from "../src";

const ist = (s: string) => new Date(`${s}T11:00:00+05:30`);
const portfolio = generatePortfolio(30, 13, "2027-01-01");
const gateway = mockGateway({ publicBaseUrl: "http://test.local", webhookSecret: "w".repeat(64) });

let db: Db;
let caseId: number;
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  await ingestCsv(db, "a.csv", toCsv(portfolio.snapshot));
  caseId = Number((await db.query<{ id: number }>("select id from cases where channel = 'FIELD' order by id limit 1")).rows[0]!.id);
});

const one = async <T>(sql: string, params?: unknown[]) => (await db.query<T>(sql, params)).rows[0]!;
const caseRow = () => one<{ status: string; channel: string; risk: string }>(
  "select status::text as status, channel::text as channel, risk_score::text as risk from cases where id = $1",
  [caseId],
);

describe("recording promises", () => {
  it("records a promise and marks the case", async () => {
    const p = await recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: "2027-01-10", source: "field_visit" }, "agent:1", ist("2027-01-05"));
    expect(p).toMatchObject({ status: "OPEN", promisedDate: "2027-01-10" });
    expect((await caseRow()).status).toBe("promise_to_pay");
  });

  it("a new promise replaces the open one", async () => {
    await recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: "2027-01-10", source: "call" }, "agent:1", ist("2027-01-05"));
    await recordPromise(db, { caseId, amountPaise: 200_000, promisedDate: "2027-01-12", source: "call" }, "agent:1", ist("2027-01-06"));
    const r = await db.query<{ status: string }>("select status::text as status from promises where case_id = $1 order by id", [caseId]);
    expect(r.rows.map((x) => x.status)).toEqual(["CANCELLED", "OPEN"]);
  });

  it("refuses past dates and amounts above the total due", async () => {
    await expect(recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: "2027-01-01", source: "call" }, "a", ist("2027-01-05")))
      .rejects.toThrow(/past/);
    await expect(recordPromise(db, { caseId, amountPaise: 10_000_000_000, promisedDate: "2027-01-10", source: "call" }, "a", ist("2027-01-05")))
      .rejects.toThrow(/total due/);
  });
});

describe("checking promises", () => {
  it("stays open until date + grace, then breaks, escalates to the agent and raises the risk score", async () => {
    const before = Number((await caseRow()).risk);
    await recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: "2027-01-10", source: "call" }, "agent:1", ist("2027-01-05"));
    expect((await checkPromises(db, ist("2027-01-11"))).broken).toBe(0);
    const r = await checkPromises(db, ist("2027-01-12"));
    expect(r).toMatchObject({ broken: 1, escalations: 1 });
    const esc = await listOpenEscalations(db, null);
    expect(esc[0]).toMatchObject({ caseId, kind: "BROKEN_PROMISE", owner: "AGENT" });
    expect(Number((await caseRow()).risk)).toBeGreaterThan(before);
    expect((await caseRow()).status).toBe("in_progress");
  });

  it("the second broken promise goes to the branch manager", async () => {
    await recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: "2027-01-10", source: "call" }, "a", ist("2027-01-05"));
    await checkPromises(db, ist("2027-01-12"));
    await recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: "2027-01-15", source: "call" }, "a", ist("2027-01-12"));
    await checkPromises(db, ist("2027-01-17"));
    const owners = (await listOpenEscalations(db, null)).map((e) => e.owner).sort();
    expect(owners).toEqual(["AGENT", "L2_MANAGER"]);
  });

  it("a missed promise on the digital track moves the case to the field", async () => {
    const digital = Number((await db.query<{ id: number }>("select id from cases where channel = 'DIGITAL' order by id limit 1")).rows[0]!.id);
    await recordPromise(db, { caseId: digital, amountPaise: 100_000, promisedDate: "2027-01-10", source: "call" }, "a", ist("2027-01-05"));
    await checkPromises(db, ist("2027-01-12"));
    expect((await one<{ channel: string }>("select channel::text as channel from cases where id = $1", [digital])).channel).toBe("FIELD");
  });

  it("a gateway-confirmed payment keeps the promise immediately", async () => {
    const inFiveDays = new Date(Date.now() + 5 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    await recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: inFiveDays, source: "call" }, "a", new Date());
    const link = await createPaymentLink(db, gateway, { caseId, amountPaise: 300_000, actor: "agent:1" });
    await simulateMockPayment(db, gateway, link.shortUrl!.split("/").pop()!);
    const p = await one<{ status: string; paid: string }>("select status::text as status, paid_paise::text as paid from promises where case_id = $1", [caseId]);
    expect(p).toEqual({ status: "KEPT", paid: "300000" });
    expect(await listOpenEscalations(db, null)).toHaveLength(0);
  });
});

describe("disputes", () => {
  it("routes by reason, holds contact, cancels the open promise, and is closed with an outcome", async () => {
    await recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: "2027-01-10", source: "call" }, "a", ist("2027-01-05"));
    const d = await raiseDispute(db, { caseId, reason: "HARASSMENT", note: "Agent called my brother" }, "agent:1", ist("2027-01-06"));
    expect(d.owner).toBe("L1_MANAGER");
    expect((await caseRow()).status).toBe("disputed");
    const call = await requestContact(db, caseId, { channel: "CALL", target: "BORROWER", at: ist("2027-01-06") }, "s");
    expect(call.blockedBy).toContain("DISPUTE_HOLD");
    expect((await one<{ status: string }>("select status::text as status from promises where case_id = $1", [caseId])).status).toBe("CANCELLED");

    const esc = (await listOpenEscalations(db, null))[0]!;
    await expect(db.transaction((tx) => resolveEscalationTx(tx, esc.id, { note: "checked" }, "manager:1"))).rejects.toThrow(/outcome/);
    await db.transaction((tx) => resolveEscalationTx(tx, esc.id, { note: "Contact log checked; warning issued", disputeOutcome: "UPHELD" }, "manager:1"));
    expect((await caseRow()).status).toBe("in_progress");
    expect((await verifyAuditLog(db)).ok).toBe(true);
  });

  it("refuses a second open dispute and a promise during a dispute", async () => {
    await raiseDispute(db, { caseId, reason: "ALREADY_PAID", note: "Paid at branch" }, "a", ist("2027-01-06"));
    await expect(raiseDispute(db, { caseId, reason: "OTHER", note: "again" }, "a", ist("2027-01-06"))).rejects.toThrow(/already has an open dispute/);
    await expect(recordPromise(db, { caseId, amountPaise: 300_000, promisedDate: "2027-01-10", source: "call" }, "a", ist("2027-01-06")))
      .rejects.toThrow(/open dispute/);
  });
});
