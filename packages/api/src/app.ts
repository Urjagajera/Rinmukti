import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import {
  agentAddNote,
  agentCheckIn,
  agentLogin,
  agentRequestContact,
  ForbiddenError,
  getAgentWorklist,
  getCaseHistory,
  NotFoundError,
  type AgentProfile,
  type Db,
} from "@rinmukti/db";

export interface ApiOptions {
  db: Db;
  /** HMAC secret for agent tokens. Must be at least 32 bytes. */
  authSecret: Uint8Array;
  tokenTtl?: string;
  now?: () => Date;
}

type Env = { Variables: { agent: AgentProfile } };

const isoDate = z.string().datetime({ offset: true }).transform((s) => new Date(s));
const uuid = z.string().uuid();
const caseId = z.coerce.number().int().positive();

const loginBody = z.object({ employeeCode: z.string().min(1).max(40), pin: z.string().regex(/^\d{4,8}$/) });
const contactBody = z.object({
  clientActionId: uuid,
  caseId,
  channel: z.enum(["CALL", "SMS", "WHATSAPP", "EMAIL"]),
  target: z.enum(["BORROWER", "GUARANTOR", "THIRD_PARTY"]),
  at: isoDate,
});
const checkInBody = z.object({
  clientActionId: uuid,
  caseId,
  at: isoDate,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().nonnegative().nullable(),
  mocked: z.boolean().nullable(),
  place: z.enum(["CHOSEN_PLACE", "RESIDENCE", "WORKPLACE"]),
  capturedOffline: z.boolean(),
});
const noteBody = z.object({
  clientActionId: uuid,
  caseId,
  at: isoDate,
  language: z.enum(["gu", "hi", "mr", "en"]),
  text: z.string().max(5000).optional(),
  audioBase64: z.string().max(2_800_000).optional(),
  audioMime: z.string().max(50).optional(),
  audioSeconds: z.number().nonnegative().max(600).optional(),
  visitId: z.number().int().positive().optional(),
});

export function createApp(opts: ApiOptions) {
  const { db, authSecret } = opts;
  if (authSecret.length < 32) throw new Error("authSecret must be at least 32 bytes");
  const now = opts.now ?? (() => new Date());
  const app = new Hono<Env>();

  app.use("*", cors());
  app.onError((err, c) => {
    if (err instanceof z.ZodError) return c.json({ error: "invalid_request", issues: err.issues }, 400);
    if (err instanceof ForbiddenError) return c.json({ error: "forbidden", message: err.message }, 403);
    if (err instanceof NotFoundError) return c.json({ error: "not_found", message: err.message }, 404);
    console.error(err);
    return c.json({ error: "server_error" }, 500);
  });

  app.get("/health", (c) => c.json({ ok: true, time: now().toISOString() }));

  app.post("/api/agent/login", async (c) => {
    const body = loginBody.parse(await c.req.json());
    const agent = await agentLogin(db, body.employeeCode, body.pin);
    if (!agent) return c.json({ error: "invalid_credentials" }, 401);
    const token = await new SignJWT({ role: "agent" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(agent.id))
      .setIssuedAt()
      .setExpirationTime(opts.tokenTtl ?? "12h")
      .sign(authSecret);
    return c.json({ token, agent });
  });

  // Everything below needs a valid agent token.
  app.use("/api/agent/*", async (c, next) => {
    if (c.req.path === "/api/agent/login") return next();
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    try {
      const { payload } = await jwtVerify(token, authSecret, { algorithms: ["HS256"] });
      if (payload.role !== "agent" || !payload.sub) throw new Error("wrong role");
      const r = await db.query<Record<string, unknown>>(
        `select ag.id, ag.employee_code, ag.full_name, ag.active, ra.name as agency_name, br.code as branch_code
           from agents ag left join recovery_agencies ra on ra.id = ag.agency_id left join branches br on br.id = ag.branch_id
          where ag.id = $1`,
        [Number(payload.sub)],
      );
      const a = r.rows[0];
      if (!a || !a.active) throw new Error("agent inactive");
      c.set("agent", {
        id: Number(a.id),
        employeeCode: String(a.employee_code),
        fullName: String(a.full_name),
        agencyName: a.agency_name === null ? null : String(a.agency_name),
        branchCode: a.branch_code === null ? null : String(a.branch_code),
      });
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    return next();
  });

  app.get("/api/agent/worklist", async (c) => c.json(await getAgentWorklist(db, c.get("agent"), now())));

  app.get("/api/agent/cases/:id/history", async (c) =>
    c.json({ history: await getCaseHistory(db, c.get("agent").id, caseId.parse(c.req.param("id"))) }),
  );

  const replyOnce = <T>(c: Context<Env>, r: { replayed: boolean; result: T }) =>
    c.json({ ...r.result, replayed: r.replayed }, r.replayed ? 200 : 201);

  app.post("/api/agent/contact-requests", async (c) => {
    const body = contactBody.parse(await c.req.json());
    return replyOnce(c, await agentRequestContact(db, c.get("agent").id, body));
  });

  app.post("/api/agent/check-ins", async (c) => {
    const body = checkInBody.parse(await c.req.json());
    return replyOnce(c, await agentCheckIn(db, c.get("agent").id, body, now()));
  });

  app.post("/api/agent/notes", async (c) => {
    const body = noteBody.parse(await c.req.json());
    return replyOnce(c, await agentAddNote(db, c.get("agent").id, body));
  });

  return app;
}
