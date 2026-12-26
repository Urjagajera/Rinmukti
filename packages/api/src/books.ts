/**
 * M61: reading Tally and Zoho Books. Read only: no request here can change anything in the books.
 * Zoho is asked by the server. Tally runs on the owner's computer, where a server cannot reach it, so a small helper
 * file there asks Tally and sends the answer here with a key that can do nothing else.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { istDate, tallyBills, tallyRequest, zohoBills, type BookBill } from "@rinmukti/core";
import {
  approveBooks, bookConnectionByKey, bookProblem, chooseBookAccount, connectBooks, disconnectBooks, dueBookConnections, getBookConnection, getBooks, pauseBooks,
  practiceBooks, RuleError, saveBooks, settleDifference, type BookConnection, type BookProblem, type BooksResult, type By, type Db, type PaymentGateway,
} from "@rinmukti/db";

const HOURS_BETWEEN_READS = 6;
const PAGE = 200;
// ponytail: every bill is read each time, which also shows what is gone. Read only recent changes when someone has more than 10,000.
const MAX_PAGES = 50;
const CONNECT_MINUTES = 10;

export function zohoConfig(env: NodeJS.ProcessEnv) {
  const id = env.ZOHO_CLIENT_ID?.trim(), secret = env.ZOHO_CLIENT_SECRET?.trim(), redirect = env.ZOHO_REDIRECT_URI?.trim();
  if (!id && !secret && !redirect) return undefined;
  if (!id || !secret || !redirect) {
    // Half set up: owners are told it is not available. Everything else must still start.
    console.warn(`Zoho Books is off. Still needed: ${Object.entries({ ZOHO_CLIENT_ID: id, ZOHO_CLIENT_SECRET: secret, ZOHO_REDIRECT_URI: redirect }).flatMap(([k, v]) => (v ? [] : [k])).join(", ")}`);
    return undefined;
  }
  const url = URL.parse(redirect);
  if (!url) throw new Error("ZOHO_REDIRECT_URI must be <HTTPS dashboard address>/settings/books/zoho");
  if (url.pathname !== "/settings/books/zoho" || (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname))) {
    throw new Error("ZOHO_REDIRECT_URI must be <HTTPS dashboard address>/settings/books/zoho");
  }
  const region = env.ZOHO_REGION?.trim() || "in";
  if (region !== "in" && region !== "com") throw new Error("ZOHO_REGION must be in or com");
  return { id, secret, redirect: url.href, region };
}

class BookError extends Error {
  constructor(readonly problem: BookProblem) { super(problem); }
}

export type ZohoBooks = ReturnType<typeof zohoBooks>;

export function zohoBooks(config: NonNullable<ReturnType<typeof zohoConfig>>, authSecret: Uint8Array, request: typeof fetch = fetch) {
  const accounts = `https://accounts.zoho.${config.region}`;
  const api = `https://www.zohoapis.${config.region}/books/v3`;
  const key = Buffer.from(hkdfSync("sha256", authSecret, "", "rinmukti:books", 32));

  const seal = (text: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    return Buffer.concat([iv, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
  };
  /** Fails when AUTH_SECRET was changed. The owner then connects again. */
  const open = (sealed: string) => {
    try {
      const b = Buffer.from(sealed, "base64");
      const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(-16));
      return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8");
    } catch { throw new BookError("access"); }
  };

  async function ask(url: string, init: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
    let res: Response;
    try { res = await request(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000) }); } catch { throw new BookError("unreachable"); }
    if (res.status === 429) throw new BookError("busy");
    if (res.status >= 500) throw new BookError("unreachable");
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") throw new BookError("unreadable");
    return { status: res.status, body };
  }
  /** Parameters go in the body, so they are never in an address that gets logged. */
  const token = async (params: Record<string, string>) => {
    const { body } = await ask(`${accounts}/oauth/v2/token`, { method: "POST", body: new URLSearchParams({ client_id: config.id, client_secret: config.secret, redirect_uri: config.redirect, ...params }) });
    // Zoho answers a refused code or token with an "error" field, sometimes with status 200.
    if (typeof body.access_token !== "string") throw new BookError("access");
    return { access: body.access_token, refresh: typeof body.refresh_token === "string" ? body.refresh_token : null };
  };
  const get = async (path: string, access: string) => {
    const { status, body } = await ask(`${api}${path}`, { headers: { Authorization: `Zoho-oauthtoken ${access}` } });
    if (status === 401 || status === 403) throw new BookError("access");
    if (status >= 400 || body.code !== 0) throw new BookError("unreadable");
    return body;
  };

  return {
    /** Tied to this business and this sign-in, so an address made for one person cannot connect another person's books. */
    async start(sellerId: number, signIn: string, now: Date) {
      const state = await new SignJWT({ signIn }).setProtectedHeader({ alg: "HS256" }).setAudience("zoho-books").setSubject(String(sellerId))
        .setExpirationTime(Math.floor(now.getTime() / 1000) + CONNECT_MINUTES * 60).sign(authSecret);
      return `${accounts}/oauth/v2/auth?${new URLSearchParams({
        response_type: "code", client_id: config.id, redirect_uri: config.redirect, scope: "ZohoBooks.invoices.READ,ZohoBooks.settings.READ", access_type: "offline", prompt: "consent", state })}`;
    },
    async finish(input: { code: string; state: string }, sellerId: number, signIn: string, now: Date) {
      const s = await jwtVerify(input.state, authSecret, { algorithms: ["HS256"], audience: "zoho-books", currentDate: now }).catch(() => null);
      if (!s || s.payload.sub !== String(sellerId) || s.payload.signIn !== signIn) throw new RuleError("This connection was not finished in time. Press Connect again.");
      const t = await token({ grant_type: "authorization_code", code: input.code });
      if (!t.refresh) throw new BookError("access");
      const list = (await get("/organizations", t.access)).organizations;
      const choices = (Array.isArray(list) ? list : []).filter((o) => o.currency_code === "INR")
        .map((o) => ({ id: String(o.organization_id).slice(0, 60), name: String(o.name).slice(0, 200) })).slice(0, 50);
      return { secret: seal(t.refresh), choices };
    },
    async read(c: BookConnection, renew: () => Promise<void> = async () => {}): Promise<BookBill[]> {
      if (!c.secret || !c.accountId) throw new BookError("access");
      const { access } = await token({ grant_type: "refresh_token", refresh_token: open(c.secret) });
      const all: Array<Record<string, unknown>> = [];
      for (let page = 1; ; page++) {
        if (page > MAX_PAGES) throw new BookError("too_many");
        await renew();
        const body = await get(`/invoices?${new URLSearchParams({ organization_id: c.accountId, page: String(page), per_page: String(PAGE), sort_column: "created_time" })}`, access);
        if (!Array.isArray(body.invoices)) throw new BookError("unreadable");
        all.push(...body.invoices);
        const more = [body.page_context].flat()[0] as { has_more_page?: unknown } | undefined;
        // Without it we cannot tell a short list from half a list, and half a list looks like bills that are gone.
        if (typeof more?.has_more_page !== "boolean") throw new BookError("unreadable");
        if (!more.has_more_page) break;
      }
      return zohoBills(all);
    },
    /** Best effort: the access is deleted here in any case. */
    async revoke(sealed: string) {
      await ask(`${accounts}/oauth/v2/token/revoke`, { method: "POST", body: new URLSearchParams({ token: open(sealed) }) }).catch(() => undefined);
    },
  };
}

/** One read of one business's Zoho Books. Null when it could not be read, with the reason kept for the owner. */
async function readZoho(db: Db, zoho: ZohoBooks, c: BookConnection, at: Date, renew?: () => Promise<void>): Promise<BooksResult | null> {
  let bills: BookBill[];
  try { bills = await zoho.read(c, renew); } catch (e) {
    if (!(e instanceof BookError)) throw e;
    await bookProblem(db, c.id, e.problem, at);
    return null;
  }
  if (!bills.length) { await bookProblem(db, c.id, "empty", at); return null; }
  return saveBooks(db, c, bills, at);
}

/** Every business whose last read is hours old. One that fails does not stop the others. Returns how many broke in a way that is our fault. */
export async function readDueBooks(db: Db, zoho: ZohoBooks, at: Date, renew: () => Promise<void>): Promise<number> {
  let failed = 0;
  for (const c of await dueBookConnections(db, new Date(+at - HOURS_BETWEEN_READS * 3_600_000))) {
    await renew();
    try { await readZoho(db, zoho, c, at, renew); } catch { failed++; await bookProblem(db, c.id, "unreadable", at); }
  }
  return failed;
}

const digest = (key: string) => createHash("sha256").update(key).digest("hex");

/**
 * The helper for Windows, where Tally runs. curl is part of Windows 10 and 11. It asks Tally on this computer, keeps the
 * answer in a temporary file, sends it and deletes it.
 */
export function tallyHelper(company: string, url: string, key: string): string {
  // In a .cmd file a percent sign starts a variable.
  const request = tallyRequest(company).replace(/%/g, "%%");
  return [
    "@echo off", "chcp 65001 >nul", "setlocal DisableDelayedExpansion",
    "rem Sends unpaid bills from Tally to Rinmukti. It reads only. Keep this file private: it holds your key.",
    'set "OUT=%TEMP%\\rinmukti-bills.xml"',
    `curl -sS -m 120 -H "Content-Type: text/xml" --data-binary "${request}" -o "%OUT%" http://localhost:9000`,
    "if errorlevel 1 (echo Tally did not answer. Open Tally with your company and try again. & goto end)",
    `curl -sS -m 120 -H "Authorization: Bearer ${key}" -H "Content-Type: text/xml" --data-binary "@%OUT%" ${url}`,
    "if errorlevel 1 echo Rinmukti could not be reached. Check your internet connection and try again.",
    ":end", 'del "%OUT%" 2>nul', "echo.", 'if not "%1"=="/quiet" pause', "",
  ].join("\r\n");
}

const decode = (b: Buffer) => b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le") : b.toString("utf8");

/** Where the helper sends what Tally answered. Its reply is shown in a window on the owner's computer. */
export function registerBooks(app: Hono, o: { db: Db; now: () => Date; maxBytes: number }) {
  app.post("/books/tally", bodyLimit({ maxSize: o.maxBytes, onError: (c) => c.text("This list is too long. Contact Rinmukti for help.\n", 413) }), async (c) => {
    c.header("Cache-Control", "no-store");
    const key = /^Bearer ([\w-]{43})$/.exec(c.req.header("authorization") ?? "")?.[1];
    const link = key ? await bookConnectionByKey(o.db, digest(key)) : null;
    if (!link) return c.text("This helper file no longer works. Download a new one from Rinmukti.\n", 401);
    if (link.pausedAt) return c.text("Paused in Rinmukti. Nothing was sent to your bills.\n", 409);
    const bills = tallyBills(decode(Buffer.from(await c.req.arrayBuffer())));
    if (!bills) {
      // No bill at all: another company is open, or the report was refused. Never read as "everything was paid".
      await bookProblem(o.db, link.id, "empty", o.now());
      return c.text("Tally sent no unpaid bills. Open the right company in Tally and try again. Nothing was changed.\n", 422);
    }
    if (bills.length > MAX_PAGES * 200) {
      await bookProblem(o.db, link.id, "too_many", o.now());
      return c.text("There are more than 10,000 unpaid bills. Upload a file for a shorter period. Nothing was changed.\n", 413);
    }
    const r = await saveBooks(o.db, link, bills, o.now());
    if (!r) return c.text("Not connected any more. Nothing was changed.\n", 409);
    return c.text(r.review ? `Received ${bills.length} bills. Open Rinmukti to check them before they are saved.\n`
      : `Done: ${r.added} new, ${r.updated} updated, ${r.waiting} to look at in Rinmukti.\n`);
  });
}

const source = z.enum(["tally", "zoho", "practice"]);

export function ownerBooks(app: Hono<any>, o: {
  db: Db; gateway: PaymentGateway; zoho?: ZohoBooks; now: () => Date; publicBaseUrl: string;
  me: (c: Context<any>) => { sellerId: number; actor: string; signIn: string; by: By };
}) {
  const { db, now, me, zoho } = o;
  const root = "/api/owner/books";
  const demo = async (sellerId: number) => (await db.query("select 1 from sellers where id = $1 and udyam_number like 'UDYAM-DEMO-%'", [sellerId])).rows.length > 0;
  const needZoho = () => { if (!zoho) throw new RuleError("Zoho Books is not set up on this server yet. You can upload a file instead."); return zoho; };

  app.get(root, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const { sellerId } = me(c);
    return c.json({ books: await getBooks(db, sellerId), zoho: !!zoho, practice: await demo(sellerId) });
  });

  /** A new key each time, so an old copy of the file stops working. */
  app.post(`${root}/tally`, async (c) => {
    const { company } = z.object({ company: z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u) }).strict().parse(await c.req.json());
    const { sellerId, by } = me(c);
    const key = randomBytes(32).toString("base64url");
    await connectBooks(db, sellerId, "tally", { account: company, secret: digest(key) }, by, now());
    return c.body(tallyHelper(company, `${o.publicBaseUrl.replace(/\/$/, "")}/books/tally`, key), 200, {
      "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="rinmukti-tally.cmd"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  });

  app.post(`${root}/zoho`, async (c) => { const m = me(c); return c.json({ url: await needZoho().start(m.sellerId, m.signIn, now()) }); });
  app.post(`${root}/zoho/finish`, async (c) => {
    const input = z.object({ code: z.string().min(1).max(500), state: z.string().min(1).max(2000) }).strict().parse(await c.req.json());
    const m = me(c);
    let found: Awaited<ReturnType<ZohoBooks["finish"]>>;
    try { found = await needZoho().finish(input, m.sellerId, m.signIn, now()); } catch (e) {
      if (e instanceof BookError) throw new RuleError("Zoho Books did not give access. Press Connect to try again.");
      throw e;
    }
    const { secret, choices } = found;
    if (!choices.length) throw new RuleError("This Zoho account has no organization that uses rupees.");
    const old = await getBookConnection(db, m.sellerId, "zoho");
    // Access given again for the same organization goes on where it stopped.
    const chosen = choices.length === 1 ? choices[0]! : choices.find((x) => x.id === old?.accountId);
    await connectBooks(db, m.sellerId, "zoho", chosen ? { account: chosen.name, accountId: chosen.id, secret } : { account: null, choices, secret }, m.by, now());
    return c.json({ ok: true });
  });
  app.post(`${root}/zoho/choose`, async (c) => {
    const { id } = z.object({ id: z.string().min(1).max(60) }).strict().parse(await c.req.json());
    const m = me(c);
    await chooseBookAccount(db, m.sellerId, id, m.actor, now());
    return c.json({ ok: true });
  });
  app.post(`${root}/practice`, async (c) => {
    const m = me(c);
    if (!(await demo(m.sellerId))) throw new RuleError("Practice books are only for the demo business.");
    await connectBooks(db, m.sellerId, "practice", { account: "Practice books", secret: null }, m.by, now());
    return c.json({ ok: true });
  });

  app.post(`${root}/read`, async (c) => {
    const body = z.object({ source }).strict().parse(await c.req.json());
    const link = await getBookConnection(db, me(c).sellerId, body.source);
    if (!link) throw new RuleError("Your books are not connected.");
    if (link.pausedAt) throw new RuleError("Reading your books is paused. Resume it first.");
    if (body.source === "tally") throw new RuleError("Open the helper file on the computer with Tally to send new bills.");
    if (body.source === "practice") return c.json({ result: await saveBooks(db, link, await practiceBooks(db, link, istDate(now())), now()) });
    if (link.triedAt && !link.problem && +now() - +new Date(link.triedAt) < 60_000) throw new RuleError("Your books were read a moment ago. Wait a minute.");
    return c.json({ result: await readZoho(db, needZoho(), link, now()) });
  });
  app.post(`${root}/approve`, async (c) => {
    const body = z.object({ source }).strict().parse(await c.req.json());
    const m = me(c);
    return c.json({ result: await approveBooks(db, m.sellerId, body.source, m.actor, now()) });
  });
  app.post(`${root}/settle`, async (c) => {
    const { source: from, ...input } = z.object({
      source, sourceId: z.string().min(1).max(300), mark: z.string().regex(/^[0-9a-f]{16}$/), choice: z.enum(["keep", "use-books", "mark-paid"]), paidOn: z.string().max(10).optional(),
    }).strict().parse(await c.req.json());
    const m = me(c);
    await settleDifference(db, o.gateway, m.sellerId, from, input, m.actor, now());
    return c.json({ ok: true });
  });
  app.post(`${root}/pause`, async (c) => {
    const body = z.object({ source, paused: z.boolean() }).strict().parse(await c.req.json());
    const m = me(c);
    await pauseBooks(db, m.sellerId, body.source, body.paused, m.actor, now());
    return c.json({ ok: true });
  });
  app.post(`${root}/disconnect`, async (c) => {
    const body = z.object({ source }).strict().parse(await c.req.json());
    const m = me(c);
    const { secret } = await disconnectBooks(db, m.sellerId, body.source, m.actor, now());
    if (body.source === "zoho" && secret && zoho) await zoho.revoke(secret);
    return c.json({ ok: true });
  });
}
