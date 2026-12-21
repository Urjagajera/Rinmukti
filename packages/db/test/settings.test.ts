import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SELLER_SETTINGS } from "@rinmukti/core";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import {
  RuleError,
  dispatchReminders,
  fromPglite,
  getOwnerOverview,
  getReceivables,
  ingestInvoiceCsv,
  loadSellerSettings,
  memoryOutbox,
  migrate,
  readAuditLog,
  saveSellerSettings,
  upsertSeller,
  verifyAuditLog,
  type Db,
} from "../src";

const ASOF = "2026-12-17"; // a Thursday
const data = generateInvoices(30, 42, ASOF);

let db: Db;
let sellerId: number;
let otherId: number;
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  sellerId = await upsertSeller(db, DEMO_SELLER);
  otherId = await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: "UDYAM-DEMO-0000002", gstin: undefined });
  await ingestInvoiceCsv(db, sellerId, "a.csv", invoicesToCsv(data.rows), ASOF);
});

const at = new Date("2026-12-17T11:00:00+05:30");

describe("seller settings in the database", () => {
  it("starts from the defaults, and a global value applies to every seller", async () => {
    expect(await loadSellerSettings(db, sellerId)).toEqual(DEFAULT_SELLER_SETTINGS);
    await db.query("update app_settings set value = $1 where key = 'collections_settings'", [JSON.stringify({ paymentLinkValidDays: 5 })]);
    expect((await loadSellerSettings(db, otherId)).collections.paymentLinkValidDays).toBe(5);
  });

  it("saves one seller's rules only, audits the change, and replans with the new schedule", async () => {
    const one = [{ offsetDays: 1, tone: "FIRM" as const }];
    const r = await saveSellerSettings(db, sellerId, { schedule: { HIGH: one, MEDIUM: one, LOW: one } }, "owner:TAPI", at);
    expect(r.changed).toEqual(["schedule"]);
    expect(r.rescored).toBeGreaterThan(0);
    expect((await loadSellerSettings(db, otherId)).schedule).toEqual(DEFAULT_SELLER_SETTINGS.schedule);

    const planned = (await db.query<{ offset_days: number; tone: string }>(
      `select distinct r.offset_days, r.tone::text from invoice_reminders r join invoices i on i.id = r.invoice_id
        where i.seller_id = $1 and r.status = 'planned' and r.tone <> 'STATUTORY'`,
      [sellerId],
    )).rows;
    expect(planned).toEqual([{ offset_days: 1, tone: "FIRM" }]);

    const audit = await readAuditLog(db, { entityType: "seller", entityId: String(sellerId) });
    expect(audit.at(-1)).toMatchObject({ action: "settings.update", actor: "owner:TAPI" });
    expect((await verifyAuditLog(db)).ok).toBe(true);
  });

  it("refuses a bad value with the reason and changes nothing", async () => {
    const bad = { contact: { hours: { start: "20:00", end: "09:00" }, workingDays: [1], capsPerBuyer: { perDay: 1, perWeek: 3 } } };
    await expect(saveSellerSettings(db, sellerId, bad, "owner:TAPI", at)).rejects.toThrow(RuleError);
    await expect(saveSellerSettings(db, sellerId, bad, "owner:TAPI", at)).rejects.toThrow(/start before they end/);
    expect((await db.query("select * from seller_settings")).rows).toHaveLength(0);
  });

  it("contact hours decide what goes out", async () => {
    // Before 10:00 nothing goes out by default; with hours from 08:00 the same run sends.
    const early = new Date("2026-12-17T08:30:00+05:30");
    expect((await dispatchReminders(db, sellerId, early, memoryOutbox(), { baseUrl: "http://t" })).messagesSent).toBe(0);
    await saveSellerSettings(db, sellerId, {
      contact: { hours: { start: "08:00", end: "19:00" }, workingDays: [1, 2, 3, 4, 5, 6], capsPerBuyer: { perDay: 1, perWeek: 3 } },
    }, "owner:TAPI", early);
    expect((await dispatchReminders(db, sellerId, early, memoryOutbox(), { baseUrl: "http://t" })).messagesSent).toBeGreaterThan(0);
  });

  it("cash views follow the seller's windows and buckets", async () => {
    const before = await getOwnerOverview(db, sellerId, ASOF);
    expect(before.ageing.map((a) => a.bucket)).toEqual([
      "Not yet due", "1–15 days late", "16–30 days late", "31–60 days late", "Over 60 days late",
    ]);
    expect(before.expectedByWeek).toHaveLength(4);
    const cashView = { ...DEFAULT_SELLER_SETTINGS.collections.cashView, ageingBucketDays: [30], weeksAhead: 6, dsoPeriodDays: 180 };
    await saveSellerSettings(db, sellerId, { collections: { ...DEFAULT_SELLER_SETTINGS.collections, cashView } }, "owner:TAPI", at);
    const after = await getOwnerOverview(db, sellerId, ASOF);
    expect(after.ageing.map((a) => a.bucket)).toEqual(["Not yet due", "1–30 days late", "Over 30 days late"]);
    expect(after.ageing.reduce((s, a) => s + a.amount, 0)).toBeCloseTo(before.ageing.reduce((s, a) => s + a.amount, 0), 2);
    expect(after.expectedByWeek).toHaveLength(6);
    expect((await getReceivables(db, sellerId, ASOF, { limit: 0 })).summary.dsoPeriodDays).toBe(180);
  });
});
