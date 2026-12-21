import { describe, expect, it } from "vitest";
import {
  chooseChannel,
  evaluateBuyerReminder,
  parseInvoiceContactPolicy,
  renderReminderMessage,
  splitInvoicesForReminder,
  strongestTone,
  type BuyerContactContext,
  type ReminderMessageInput,
} from "../src";

// 2026-12-17 is a Thursday; 2026-12-20 a Sunday.
const ist = (s: string) => new Date(`${s}+05:30`);
const ctx: BuyerContactContext = { optedOut: false, whatsappOptIn: true, hasEmail: true, recentSends: [] };

describe("evaluateBuyerReminder", () => {
  it("allows a message in business hours on a working day", () => {
    const d = evaluateBuyerReminder("WHATSAPP", ist("2026-12-17T11:00:00"), ctx);
    expect(d.allowed).toBe(true);
    expect(d.checks.every((c) => c.passed && c.source.length > 0)).toBe(true);
  });

  it("defers before hours to the start of business the same day", () => {
    const d = evaluateBuyerReminder("SMS", ist("2026-12-17T08:30:00"), ctx);
    expect(d.blockedBy).toEqual(["BUSINESS_HOURS"]);
    expect(d.nextAllowedAt).toEqual(ist("2026-12-17T10:00:00"));
  });

  it("treats the end of business hours as closed and Sunday as a day off", () => {
    expect(evaluateBuyerReminder("SMS", ist("2026-12-17T19:00:00"), ctx).nextAllowedAt).toEqual(ist("2026-12-18T10:00:00"));
    const sunday = evaluateBuyerReminder("SMS", ist("2026-12-20T12:00:00"), ctx);
    expect(sunday.blockedBy).toEqual(["WORKING_DAY"]);
    expect(sunday.nextAllowedAt).toEqual(ist("2026-12-21T10:00:00"));
  });

  it("caps messages per buyer per day and per 7 days", () => {
    const today = evaluateBuyerReminder("SMS", ist("2026-12-17T15:00:00"), { ...ctx, recentSends: [ist("2026-12-17T11:00:00")] });
    expect(today.blockedBy).toEqual(["FREQUENCY_CAP"]);
    expect(today.nextAllowedAt).toEqual(ist("2026-12-18T10:00:00"));

    const week = [ist("2026-12-12T11:00:00"), ist("2026-12-14T11:00:00"), ist("2026-12-16T11:00:00")];
    const capped = evaluateBuyerReminder("SMS", ist("2026-12-17T11:00:00"), { ...ctx, recentSends: week });
    expect(capped.blockedBy).toEqual(["FREQUENCY_CAP"]);
    // The 12 Dec send drops out of the 7-day window after 19 Dec 11:00; 20 Dec is a Sunday.
    expect(capped.nextAllowedAt).toEqual(ist("2026-12-21T10:00:00"));
  });

  it("blocks for good when the buyer opted out or the channel has no consent", () => {
    const out = evaluateBuyerReminder("SMS", ist("2026-12-17T11:00:00"), { ...ctx, optedOut: true });
    expect(out).toMatchObject({ allowed: false, blockedBy: ["BUYER_OPTED_OUT"], nextAllowedAt: null });
    const wa = evaluateBuyerReminder("WHATSAPP", ist("2026-12-17T11:00:00"), { ...ctx, whatsappOptIn: false });
    expect(wa).toMatchObject({ blockedBy: ["CHANNEL_CONSENT"], nextAllowedAt: null });
  });
});

describe("channel, invoices and tone", () => {
  it("prefers WhatsApp with opt-in, then SMS, then email", () => {
    expect(chooseChannel({ whatsappOptIn: true, hasPhone: true, hasEmail: true })).toBe("WHATSAPP");
    expect(chooseChannel({ whatsappOptIn: false, hasPhone: true, hasEmail: true })).toBe("SMS");
    expect(chooseChannel({ whatsappOptIn: false, hasPhone: false, hasEmail: true })).toBe("EMAIL");
  });

  it("holds disputed and settled invoices out of the message", () => {
    const { sendable, held } = splitInvoicesForReminder([
      { id: 1, status: "open" }, { id: 2, status: "disputed" }, { id: 3, status: "paid" }, { id: 4, status: "part_paid" },
    ]);
    expect(sendable.map((s) => s.id)).toEqual([1, 4]);
    expect(held.map((h) => [h.invoice.id, h.check.rule])).toEqual([[2, "DISPUTE_HOLD"], [3, "INVOICE_OPEN"]]);
  });

  it("uses the strongest buyer tone and never escalation", () => {
    expect(strongestTone(["FRIENDLY", "FIRM"])).toBe("FIRM");
    expect(strongestTone(["FIRM", "STATUTORY", "FRIENDLY"])).toBe("STATUTORY");
    expect(strongestTone(["ESCALATE"])).toBe("FRIENDLY");
  });
});

describe("renderReminderMessage", () => {
  const msg: ReminderMessageInput = {
    language: "en",
    tone: "FRIENDLY",
    contactName: "Mehul",
    buyerName: "Demo Buyer",
    sellerName: "Demo Seller",
    asOf: "2026-12-17",
    invoices: [
      { number: "INV1", outstanding: 125000, dueDate: "2026-12-20" },
      { number: "INV2", outstanding: 2500.5, dueDate: "2026-12-10" },
    ],
    payUrl: "https://example.com/b/abc",
    statutory: { msmed: true, s43bh: true },
  };

  it("lists every invoice with its state, the total and one link", () => {
    const text = renderReminderMessage(msg);
    expect(text).toContain("Namaste Mehul, a reminder from Demo Seller");
    expect(text).toContain("- Invoice INV1: ₹1,25,000, due 20 Dec 2026 (due in 3 days)");
    expect(text).toContain("- Invoice INV2: ₹2,501, due 10 Dec 2026 (7 days overdue)");
    expect(text).toContain("Total: ₹1,27,501");
    expect(text.match(/https:\/\/example\.com\/b\/abc/g)).toHaveLength(1);
    expect(text).toContain("Reply STOP");
    expect(text).not.toContain("MSMED"); // statutory lines only in a STATUTORY message
  });

  it("adds the statutory lines only for a statutory message from an eligible seller", () => {
    expect(renderReminderMessage({ ...msg, tone: "STATUTORY" })).toMatch(/MSMED Act 2006[\s\S]*37\(2\)\(g\)[\s\S]*43B\(h\)/);
    expect(renderReminderMessage({ ...msg, tone: "STATUTORY", statutory: { msmed: false, s43bh: false } })).not.toContain("MSMED");
  });

  it("writes Hindi and Gujarati, and falls back to English", () => {
    expect(renderReminderMessage({ ...msg, language: "hi" })).toContain("नमस्ते Mehul");
    expect(renderReminderMessage({ ...msg, language: "gu" })).toContain("નમસ્તે Mehul");
    expect(renderReminderMessage({ ...msg, language: "mr" })).toContain("Namaste Mehul");
  });
});

describe("parseInvoiceContactPolicy", () => {
  it("keeps valid values and falls back on invalid ones", () => {
    const p = parseInvoiceContactPolicy({ hours: { start: "09:30", end: "25:00" }, workingDays: [1, 2, 9], capsPerBuyer: { perDay: 2 } });
    expect(p.hours).toEqual({ start: "09:30", end: "19:00" });
    expect(p.workingDays).toEqual([1, 2, 3, 4, 5, 6]);
    expect(p.capsPerBuyer).toEqual({ perDay: 2, perWeek: 3 });
  });
});
