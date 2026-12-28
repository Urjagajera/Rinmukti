/** M59: a buyer's own past bills and payments, behind the reminder link and a one-time code. */
import { createHmac } from "node:crypto";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { isLang, istDate } from "@rinmukti/core";
import {
  askBuyerChange, canEmailCode, closeBuyerHistory, emailBuyerCode, getBuyerHistory, getBuyerPage, historyBuyer, HISTORY_HOURS, openBuyerHistory, plain,
  type AccessDigest, type Db, type EmailSender, type Sign,
} from "@rinmukti/db";
import { readDetails } from "./detailsBody";
import { historyPage, historyGatePage, notFoundPage, offlineReceiptPage, readerOf } from "./pages";

const COOKIE = "rmk_history";

export const buyerDigest = (secret: Uint8Array): AccessDigest => (buyerId, code) =>
  createHmac("sha256", secret).update(`buyer:${buyerId}:${plain(code)}`).digest("hex");

/** Signs the record of a payment the business verified (paymentProofs.ts). */
export const paymentSign = (secret: Uint8Array): Sign => (text) => createHmac("sha256", secret).update(`payment-record:${text}`).digest("base64url");

export function registerBuyerHistory(app: Hono, opts: { db: Db; authSecret: Uint8Array; now: () => Date; email?: EmailSender; publicBaseUrl: string }) {
  const { db, now } = opts;
  const digest = buyerDigest(opts.authSecret);
  const root = "/b/:token/history";
  const home = (c: Context) => `/b/${encodeURIComponent(c.req.param("token")!)}/history`;
  // Only sent to this buyer's own pages.
  const cookie = (c: Context) => ({ path: `/b/${encodeURIComponent(c.req.param("token")!)}`, httpOnly: true, sameSite: "Lax", secure: opts.publicBaseUrl.startsWith("https:") } as const);
  const allowed = (c: Context) => historyBuyer(db, c.req.param("token")!, getCookie(c, COOKIE), now());

  const gate = async (c: Context, say: { error?: string; note?: string } = {}, status: 200 | 400 = 200) => {
    const token = c.req.param("token")!;
    const v = await getBuyerPage(db, token, now());
    if (!v) return c.html(notFoundPage(readerOf(c), "Payment page not found"), 404);
    return c.html(historyGatePage(readerOf(c, v.language, home(c)), token, v.sellerName, await canEmailCode(db, token, opts.email), say), status);
  };

  app.use(`${root}/*`, bodyLimit({ maxSize: 4096 }));
  app.get(root, async (c) => {
    const buyer = await allowed(c);
    if (!buyer) return gate(c);
    const h = await getBuyerHistory(db, buyer);
    return c.html(historyPage(readerOf(c, h.language), c.req.param("token"), h, istDate(now()), { saved: c.req.query("saved") }));
  });
  // The buyer's own choice: it changes only what they read and the reminders they get.
  app.post(`${root}/language`, async (c) => {
    const buyer = await allowed(c);
    if (!buyer) return gate(c);
    const { language } = await c.req.parseBody();
    if (!isLang(language)) return c.redirect(home(c), 303);
    await askBuyerChange(db, buyer, { language }, now());
    return c.redirect(`${home(c)}?lang=${language}&saved=language`, 303); // this device follows as well
  });
  // Everything else waits for the business, which may have to check it against a tax record.
  app.post(`${root}/details`, async (c) => {
    const buyer = await allowed(c);
    if (!buyer) return gate(c);
    const { contact, phone, email, gstin, city } = await c.req.parseBody();
    const read = readDetails({ contact, phone, email, gstin, city });
    if (!("message" in read)) {
      await askBuyerChange(db, buyer, read.details, now());
      return c.redirect(`${home(c)}?saved=details#details`, 303);
    }
    const h = await getBuyerHistory(db, buyer);
    return c.html(historyPage(readerOf(c, h.language, home(c)), c.req.param("token"), h, istDate(now()), { error: read.message }), 400);
  });
  app.post(`${root}/open`, async (c) => {
    const { code } = await c.req.parseBody();
    const opened = await openBuyerHistory(db, c.req.param("token"), typeof code === "string" ? code : "", digest, now());
    // One answer for every reason, so guessing teaches nothing.
    if (!opened) return gate(c, { error: "This code does not work. It may be mistyped, used or expired. After five wrong tries you need a new one." }, 400);
    setCookie(c, COOKIE, opened.session, { ...cookie(c), maxAge: HISTORY_HOURS * 3600 });
    return c.redirect(home(c), 303);
  });
  app.post(`${root}/email`, async (c) => {
    const sent = opts.email && (await emailBuyerCode(db, c.req.param("token"), digest, opts.email, now()));
    return sent ? gate(c, { note: "Code sent. It works once, for 10 minutes. Check your spam folder too." })
      : gate(c, { error: "No code could be sent now. Ask the business for one instead." }, 400);
  });
  app.post(`${root}/close`, async (c) => {
    const session = getCookie(c, COOKIE);
    if (session) await closeBuyerHistory(db, session, now());
    deleteCookie(c, COOKIE, cookie(c));
    return c.redirect(`/b/${encodeURIComponent(c.req.param("token"))}`, 303);
  });
  app.get(`${root}/payment/:id`, async (c) => {
    const buyer = await allowed(c);
    if (!buyer) return gate(c);
    const h = await getBuyerHistory(db, buyer);
    const p = h.payments.find((x) => x.offlineId !== null && String(x.offlineId) === c.req.param("id"));
    return p ? c.html(offlineReceiptPage(readerOf(c, h.language), c.req.param("token"), h, p)) : c.html(notFoundPage(readerOf(c, h.language), "Payment not found"), 404);
  });
}
