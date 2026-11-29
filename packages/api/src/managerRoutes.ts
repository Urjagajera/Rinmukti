import type { Hono } from "hono";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import {
  getAgentBoard,
  getEscalations,
  resolveEscalation,
  getAuditTrail,
  getFieldVisits,
  getManager,
  getManagerQueue,
  getOverview,
  managerLogin,
  reassignCase,
  reviewVisit,
  type Db,
  type ManagerProfile,
} from "@rinmukti/db";

type Env = { Variables: { manager: ManagerProfile } };

const loginBody = z.object({ employeeCode: z.string().min(1).max(40), pin: z.string().regex(/^\d{4,8}$/) });
const branchQ = z.string().regex(/^[A-Z0-9]{2,10}$/).optional();
const reviewBody = z.object({ decision: z.enum(["ACCEPTED", "REJECTED"]), note: z.string().min(3).max(1000) });
const assignBody = z.object({ agentId: z.number().int().positive(), reason: z.string().min(3).max(500) });
const idParam = z.coerce.number().int().positive();
const resolveBody = z.object({ note: z.string().min(3).max(1000), disputeOutcome: z.enum(["UPHELD", "REJECTED"]).optional() });

/** Manager and executive endpoints. Mounted on the same app (and process) as the agent API. */
export function registerManagerRoutes(
  app: Hono<any>,
  opts: { db: Db; authSecret: Uint8Array; tokenTtl?: string; now: () => Date },
) {
  const { db, authSecret, now } = opts;
  const m = app as unknown as Hono<Env>;

  m.post("/api/manager/login", async (c) => {
    const body = loginBody.parse(await c.req.json());
    const manager = await managerLogin(db, body.employeeCode, body.pin);
    if (!manager) return c.json({ error: "invalid_credentials" }, 401);
    const token = await new SignJWT({ role: "manager" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(manager.id))
      .setIssuedAt()
      .setExpirationTime(opts.tokenTtl ?? "12h")
      .sign(authSecret);
    return c.json({ token, manager });
  });

  m.use("/api/manager/*", async (c, next) => {
    if (c.req.path === "/api/manager/login") return next();
    const header = c.req.header("authorization") ?? "";
    try {
      const { payload } = await jwtVerify(header.startsWith("Bearer ") ? header.slice(7) : "", authSecret, { algorithms: ["HS256"] });
      if (payload.role !== "manager" || !payload.sub) throw new Error("wrong role");
      const manager = await getManager(db, Number(payload.sub));
      if (!manager) throw new Error("inactive");
      c.set("manager", manager);
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    return next();
  });

  const branch = (q: string | undefined) => branchQ.parse(q?.toUpperCase() || undefined) ?? null;

  m.get("/api/manager/me", (c) => c.json(c.get("manager")));

  m.get("/api/manager/branches", async (c) => {
    const me = c.get("manager");
    const r = await db.query<{ code: string; city: string }>("select code, city from branches order by code");
    return c.json({ branches: me.role === "L2_MANAGER" ? r.rows.filter((b) => b.code === me.branchCode) : r.rows });
  });

  m.get("/api/manager/overview", async (c) =>
    c.json(await getOverview(db, c.get("manager"), branch(c.req.query("branch")), now())),
  );

  m.get("/api/manager/agents", async (c) =>
    c.json({ agents: await getAgentBoard(db, c.get("manager"), branch(c.req.query("branch")), now()) }),
  );

  m.get("/api/manager/queue", async (c) => {
    const channel = c.req.query("channel")?.toUpperCase();
    return c.json({
      items: await getManagerQueue(db, c.get("manager"), {
        branch: branch(c.req.query("branch")),
        channel: channel === "FIELD" || channel === "DIGITAL" ? channel : null,
        limit: Number(c.req.query("limit") ?? 50) || 50,
      }),
    });
  });

  m.get("/api/manager/field-visits", async (c) => {
    const days = Math.min(Math.max(Number(c.req.query("days") ?? 7) || 7, 1), 90);
    return c.json({
      visits: await getFieldVisits(db, c.get("manager"), {
        branch: branch(c.req.query("branch")),
        since: new Date(now().getTime() - days * 86_400_000),
      }),
    });
  });

  m.get("/api/manager/reviews", async (c) =>
    c.json({ visits: await getFieldVisits(db, c.get("manager"), { branch: branch(c.req.query("branch")), onlyAwaitingReview: true }) }),
  );

  m.post("/api/manager/reviews/:visitId", async (c) => {
    const body = reviewBody.parse(await c.req.json());
    await reviewVisit(db, c.get("manager"), idParam.parse(c.req.param("visitId")), body.decision, body.note);
    return c.json({ ok: true });
  });

  m.post("/api/manager/cases/:caseId/assign", async (c) => {
    const body = assignBody.parse(await c.req.json());
    await reassignCase(db, c.get("manager"), idParam.parse(c.req.param("caseId")), body.agentId, body.reason);
    return c.json({ ok: true });
  });

  m.get("/api/manager/escalations", async (c) =>
    c.json({ escalations: await getEscalations(db, c.get("manager"), branch(c.req.query("branch"))) }),
  );

  m.post("/api/manager/escalations/:id/resolve", async (c) => {
    const body = resolveBody.parse(await c.req.json());
    await resolveEscalation(db, c.get("manager"), idParam.parse(c.req.param("id")), body);
    return c.json({ ok: true });
  });

  m.get("/api/manager/audit", async (c) => {
    const caseId = c.req.query("caseId");
    return c.json(await getAuditTrail(db, c.get("manager"), caseId ? idParam.parse(caseId) : undefined));
  });
}
