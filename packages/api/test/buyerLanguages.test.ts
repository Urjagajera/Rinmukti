import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fromPglite, ingestInvoiceCsv, migrate, mockGateway, setOwnerPin, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src";

let db: Db;
let app: ReturnType<typeof createApp>;
let bill: string, seller: number;
const SCRIPT = { hi: /[\u0900-\u097F]/, gu: /[\u0A80-\u0AFF]/ };

const get = async (path: string, cookie = "") => { const r = await app.request(path, { headers: { cookie } }); return { html: await r.text(), set: r.headers.get("set-cookie") ?? "" }; };
/** What a reader sees or a screen reader says, without names and addresses that stay as they are. */
const words = (html: string) => html.replace(/<(style|script)[\s\S]*?<\/\1>/g, "").replace(/<nav class="langs"[\s\S]*?<\/nav>/, "").replace(/<[^>]+>/g, "\n")
  .replace(/&[a-z#0-9]+;/g, " ").replace(/Mehta.*|Sample Traders.*|\b(Rinmukti|UPI|IST|INV\w*|STOP|WhatsApp|SMS|PDF|UTR)\b/gi, "");

beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  app = createApp({ db, authSecret: new TextEncoder().encode("x".repeat(32)), gateway: mockGateway({ publicBaseUrl: "http://test" }), now: () => new Date("2026-12-24T11:00:00+05:30") });
  const id = await upsertSeller(db, { ...DEMO_SELLER, code: "TAPI", udyamNumber: null });
  await setOwnerPin(db, id, "2468", "First Owner");
  seller = id;
  await ingestInvoiceCsv(db, id, "x.csv", ["invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on",
    "INV1,B1,Mehta <b>Sons</b>,+919876543210,hi,Surat,2026-11-20,2026-12-20,123456,0,", "INV2,B1,Mehta <b>Sons</b>,+919876543210,hi,Surat,2026-12-01,2026-12-30,500,0,"].join("\n"), "2026-12-24");
  await db.query("update buyers set pay_token = 'mehta-link-token'");
  bill = String((await db.query<{ id: number }>("select id::int from invoices where invoice_number = 'INV1'")).rows[0]!.id);
}, 60_000);
afterAll(() => db.close());

it("opens in the buyer's own language, with rupees grouped the Indian way", async () => {
  const { html } = await get("/b/mehta-link-token");
  expect(html).toContain('<html lang="hi">');
  expect(html).toContain("₹1,23,456.00");
  expect(html).not.toContain("<b>Sons</b>");
});

it("remembers the language chosen on the page and ignores one it does not have", async () => {
  const chosen = await get("/b/mehta-link-token?lang=gu");
  expect(chosen.html).toContain('<html lang="gu">');
  expect((await get("/b/mehta-link-token", chosen.set.split(";")[0])).html).toContain('<html lang="gu">');
  const odd = await get('/b/mehta-link-token?lang="><script>');
  expect([odd.html.includes('<html lang="hi">'), odd.set]).toEqual([true, ""]);
});

it.each(["hi", "gu"] as const)("leaves no English on the buyer's pages (%s)", async (lang) => {
  const cookie = `rmk_buyer_lang=${lang}`;
  for (const path of ["/b/mehta-link-token", "/b/mehta-link-token/history", "/b/not-a-real-link"]) {
    const text = words((await get(path, cookie)).html);
    expect([path, SCRIPT[lang].test(text)]).toEqual([path, true]);
    expect([path, text.match(/[A-Za-z]{3,}/g) ?? []]).toEqual([path, []]);
  }
});

it.each(["hi", "gu"] as const)("says what went wrong in the same language, and announces it (%s)", async (lang) => {
  const r = await app.request("/b/mehta-link-token/dispute", { method: "POST", body: new URLSearchParams({ invoice: bill, reason: "nonsense", details: "" }), headers: { cookie: `rmk_buyer_lang=${lang}` } });
  const alert = /<[^>]+role="alert"[^>]*>([\s\S]*?)<\//.exec(await r.text())?.[1] ?? "";
  expect(SCRIPT[lang].test(alert)).toBe(true);
  expect(alert).not.toMatch(/[A-Za-z]{3,}/);
});

it("shows the bridge with its gap while money is due, and whole when nothing is", async () => {
  const due = (await get("/b/mehta-link-token")).html;
  expect(due).toContain('src="/art/gap.webp"');
  // The way to pay comes before the list of bills, and there is only one of it.
  expect(due.indexOf('name="all"')).toBeLessThan(due.indexOf("<table>"));
  expect(due.match(/name="all"/g)).toHaveLength(1);
  await ingestInvoiceCsv(db, seller, "y.csv", ["invoice_number,buyer_code,buyer_name,buyer_phone,buyer_language,buyer_city,invoice_date,due_date,amount,amount_paid,paid_on",
    "INV3,B2,Paid Up Stores,+919876543211,en,Surat,2026-11-20,2026-12-20,900,900,2026-12-19"].join("\n"), "2026-12-24");
  await db.query("update buyers set pay_token = 'paid-up-token' where buyer_code = 'B2'");
  const settled = (await get("/b/paid-up-token")).html;
  expect(settled).toContain("Nothing is due");
  expect(settled).toContain('src="/art/whole.webp"');
  expect(settled).not.toContain('name="all"');
});

it("asks about a payment that is not confirmed yet before it offers to pay again", async () => {
  await app.request("/b/mehta-link-token/pay", { method: "POST", body: new URLSearchParams({ all: "1" }) });
  const { html } = await get("/b/mehta-link-token", "rmk_buyer_lang=en");
  expect(html).toContain("Payment not confirmed yet");
  expect(html.indexOf("Payment not confirmed yet")).toBeLessThan(html.indexOf('name="all"'));
});

it("serves the two pictures and nothing else from that folder", async () => {
  for (const name of ["gap.webp", "whole.webp"]) {
    const r = await app.request(`/art/${name}`);
    expect([name, r.status, r.headers.get("content-type")]).toEqual([name, 200, "image/webp"]);
    expect(r.headers.get("cache-control")).toContain("max-age=");
    expect((await r.arrayBuffer()).byteLength).toBeLessThanOrEqual(40 * 1024);
  }
  for (const name of ["back.webp", "..%2Fpages.ts", "%2e%2e/app.ts"]) expect([name, (await app.request(`/art/${name}`)).status]).toEqual([name, 404]);
});
