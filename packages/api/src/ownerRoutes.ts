import type { Hono } from "hono";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { DEFAULT_SELLER_SETTINGS, istDate } from "@rinmukti/core";
import {
  completeOwnerTask,
  getCashCycle,
  memoryOutbox,
  runRemindersFor,
  getOwner,
  getOwnerBuyers,
  getOwnerMessages,
  getOwnerOverview,
  getOwnerPayments,
  getOwnerTasks,
  getTaskWhatsAppOffers,
  getReceivables,
  ingestInvoiceCsv,
  loadSellerSettings,
  RuleError,
  saveSellerSettings,
  ownerLogin,
  setBuyerContactPreference,
  type Db,
  type OwnerProfile,
} from "@rinmukti/db";

type Env = { Variables: { owner: OwnerProfile } };

const loginBody = z.object({ code: z.string().min(2).max(20), pin: z.string().regex(/^\d{4,8}$/) });
const bandQ = z.enum(["HIGH", "MEDIUM", "LOW"]).optional();
const buyerCode = z.string().regex(/^[A-Za-z0-9_-]{1,30}$/);
const contactBody = z
  .object({ optedOut: z.boolean().optional(), whatsappOptIn: z.boolean().optional() })
  .refine((b) => b.optedOut !== undefined || b.whatsappOptIn !== undefined, "nothing to change");
const taskBody = z.object({ note: z.string().min(3).max(1000) });
const importBody = (maxChars: number) => z.object({
  fileName: z.string().min(1).max(200),
  csv: z.string().min(1).max(maxChars, "file is too large"),
});
const idParam = z.coerce.number().int().positive();

/** Wrong PINs allowed per business code before a short wait, so a 4-digit PIN cannot be guessed online. */
const MAX_WRONG_PINS = 10;
const WRONG_PIN_WINDOW_MS = 10 * 60_000;

/** Endpoints for the MSME business owner (M11). Same app and process as the other APIs. */
export function registerOwnerRoutes(
  app: Hono<any>,
  opts: {
    db: Db;
    authSecret: Uint8Array;
    tokenTtl?: string;
    now: () => Date;
    publicBaseUrl: string;
    /** Largest invoice file the owner may upload (MAX_UPLOAD_MB). */
    maxUploadBytes?: number;
  },
) {
  const { db, authSecret, now } = opts;
  const o = app as unknown as Hono<Env>;
  const actor = (p: OwnerProfile) => `owner:${p.code}`;
  /** In memory: one API process serves every sign-in. */
  const wrongPins = new Map<string, { count: number; until: number }>();
  const upload = importBody(opts.maxUploadBytes ?? 5_000_000);

  o.post("/api/owner/login", async (c) => {
    const body = loginBody.parse(await c.req.json());
    const key = body.code.trim().toUpperCase();
    const t = now().getTime();
    for (const [k, v] of wrongPins) if (v.until <= t) wrongPins.delete(k);
    const seen = wrongPins.get(key);
    if (seen && seen.count >= MAX_WRONG_PINS) return c.json({ error: "too_many_attempts" }, 429);
    // Counted before the check, so parallel guesses cannot slip past the limit.
    wrongPins.set(key, { count: (seen?.count ?? 0) + 1, until: seen?.until ?? t + WRONG_PIN_WINDOW_MS });
    const owner = await ownerLogin(db, body.code, body.pin);
    if (!owner) return c.json({ error: "invalid_credentials" }, 401);
    wrongPins.delete(key);
    const token = await new SignJWT({ role: "owner" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(owner.sellerId))
      .setIssuedAt()
      .setExpirationTime(opts.tokenTtl ?? "12h")
      .sign(authSecret);
    return c.json({ token, owner });
  });

  o.use("/api/owner/*", async (c, next) => {
    if (c.req.path === "/api/owner/login") return next();
    const header = c.req.header("authorization") ?? "";
    try {
      const { payload } = await jwtVerify(header.startsWith("Bearer ") ? header.slice(7) : "", authSecret, { algorithms: ["HS256"] });
      if (payload.role !== "owner" || !payload.sub) throw new Error("wrong role");
      const owner = await getOwner(db, Number(payload.sub));
      if (!owner) throw new Error("no owner");
      c.set("owner", owner);
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    return next();
  });

  const today = () => istDate(now());

  o.get("/api/owner/me", (c) => c.json(c.get("owner")));

  o.get("/api/owner/overview", async (c) => c.json(await getOwnerOverview(db, c.get("owner").sellerId, today())));

  o.get("/api/owner/receivables", async (c) => {
    const band = bandQ.parse(c.req.query("band")?.toUpperCase() || undefined);
    const buyer = c.req.query("buyer") ? buyerCode.parse(c.req.query("buyer")) : undefined;
    const r = await getReceivables(db, c.get("owner").sellerId, today(), { band, buyerCode: buyer, limit: 500 });
    return c.json(r);
  });

  o.get("/api/owner/buyers", async (c) => c.json({ buyers: await getOwnerBuyers(db, c.get("owner").sellerId, today()) }));

  o.post("/api/owner/buyers/:code/contact", async (c) => {
    const body = contactBody.parse(await c.req.json());
    const me = c.get("owner");
    try {
      await setBuyerContactPreference(db, me.sellerId, buyerCode.parse(c.req.param("code")), body, actor(me), now());
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("unknown buyer")) return c.json({ error: "not_found", message: e.message }, 404);
      throw e;
    }
    return c.json({ ok: true });
  });

  o.get("/api/owner/tasks", async (c) => {
    const { sellerId } = c.get("owner");
    const tasks = await getOwnerTasks(db, sellerId);
    const offers = await getTaskWhatsAppOffers(db, sellerId, today(), opts.publicBaseUrl);
    return c.json({ tasks: tasks.map((t) => ({ ...t, whatsapp: offers.get(t.buyerCode) ?? { blocked: "nothing_overdue" } })) });
  });

  o.post("/api/owner/tasks/:id/done", async (c) => {
    const body = taskBody.parse(await c.req.json());
    const me = c.get("owner");
    await completeOwnerTask(db, me.sellerId, idParam.parse(c.req.param("id")), body.note, actor(me), now());
    return c.json({ ok: true });
  });

  o.get("/api/owner/cash-cycle", async (c) => c.json(await getCashCycle(db, c.get("owner").sellerId, today())));

  /**
   * "Send due reminders now": the same run as the schedule (fresh scores, then every contact rule:
   * hours, working days, caps per buyer, opt-outs, consent). Outside hours nothing goes out and the
   * answer says when it will. Messages go to the mock outbox until a WhatsApp/SMS provider is set up.
   */
  o.post("/api/owner/reminders/run", async (c) => {
    return c.json(await runRemindersFor(db, c.get("owner").sellerId, now(), memoryOutbox(), opts.publicBaseUrl));
  });

  /** The business's rules: contact hours and limits, reminder schedule, late-payment bands, cash views. */
  o.get("/api/owner/settings", async (c) =>
    c.json({ settings: await loadSellerSettings(db, c.get("owner").sellerId), defaults: DEFAULT_SELLER_SETTINGS }),
  );

  /** Saves the sections sent; open invoices are rescored and reminders replanned at once. */
  o.post("/api/owner/settings", async (c) => {
    const me = c.get("owner");
    try {
      return c.json(await saveSellerSettings(db, me.sellerId, await c.req.json(), actor(me), now()));
    } catch (e) {
      if (e instanceof RuleError) return c.json({ error: "invalid_settings", message: e.message }, 400);
      throw e;
    }
  });

  o.get("/api/owner/payments", async (c) => c.json({ payments: await getOwnerPayments(db, c.get("owner").sellerId) }));

  o.get("/api/owner/messages", async (c) => c.json({ messages: await getOwnerMessages(db, c.get("owner").sellerId) }));

  o.post("/api/owner/invoices/import", async (c) => {
    const body = upload.parse(await c.req.json());
    try {
      return c.json(await ingestInvoiceCsv(db, c.get("owner").sellerId, body.fileName, body.csv, today()));
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("CSV is missing")) return c.json({ error: "bad_file", message: e.message }, 400);
      throw e;
    }
  });
}
