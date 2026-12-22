import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { DEMO_SELLER, generateInvoices, invoicesToCsv } from "@rinmukti/seed";
import {
  fromPglite,
  migrate,
  upsertSeller,
  ingestInvoiceCsv,
  dispatchVoice,
  finishVoice,
  scheduleVoice,
  voiceDesk,
} from "../src";

it("checks eligibility at dispatch, isolates sellers, deduplicates, schedules callbacks and respects stop", async () => {
  const db = fromPglite(new PGlite());
  try {
    await migrate(db);
    const id = await upsertSeller(db, DEMO_SELLER);
    await ingestInvoiceCsv(db, id, "a.csv", invoicesToCsv(generateInvoices(12, 42, "2026-12-17").rows), "2026-12-17");
    await db.query("update buyers set opted_out_at=null");
    const bills = (await voiceDesk(db, id)).bills;
    const now = new Date("2026-12-17T09:00:00+05:30");
    const at = new Date("2026-12-17T11:00:00+05:30");
    const invoice = Number(bills[0]!.id);
    const input = { invoice, language: "gu", consent: true, days: 2, time: "11:00" } as const;
    await db.query(
      "update invoices set due_date='2026-12-19',invoice_date='2026-12-01',acceptance_date='2026-12-01' where id=$1",
      [invoice],
    );
    await expect(scheduleVoice(db, id + 1, input, now)).rejects.toThrow();
    const call = await scheduleVoice(db, id, input, now);
    await expect(scheduleVoice(db, id, input, now)).rejects.toThrow();
    await dispatchVoice(db, id, now);
    const history = async () => (await voiceDesk(db, id)).history;
    expect((await history())[0]?.state).toBe("scheduled");
    await dispatchVoice(db, id, at);
    await dispatchVoice(db, id, at);
    expect((await history()).map((r) => r.state)).toEqual(["simulated"]);
    expect((await voiceDesk(db, id + 1)).history).toEqual([]);
    const action = { id: call.id, outcome: "callback", callback: "2026-12-17T12:00" } as const;
    await finishVoice(db, id, action, at);
    await expect(finishVoice(db, id, action, at)).rejects.toThrow();
    await dispatchVoice(db, id, new Date(+at + 3600000));
    expect((await history())[0]?.reason).toContain("FREQUENCY_CAP");
    await dispatchVoice(db, id, new Date(+at + 86400000));
    await finishVoice(db, id, { id: Number((await history())[0]?.id), outcome: "stop" }, new Date(+at + 86400000));
    await expect(scheduleVoice(db, id, input, now)).rejects.toThrow();
    for (const kind of ["paid", "optout", "disputed"]) {
      const next = Number((await voiceDesk(db, id)).bills[0]!.id);
      const job = await scheduleVoice(db, id, { ...input, invoice: next, days: null, date: "2026-12-17" }, now);
      if (kind === "optout")
        await db.query("update buyers set opted_out_at=$2 where id=(select buyer_id from invoices where id=$1)", [
          next,
          now,
        ]);
      else if (kind === "paid")
        await db.query("update invoices set amount_paid=amount,status='paid',paid_on='2026-12-17' where id=$1", [next]);
      else await db.query("update invoices set status='disputed' where id=$1", [next]);
      await dispatchVoice(db, id, at);
      expect((await history()).find((r) => r.id === job.id)?.state).toBe("skipped");
    }
  } finally {
    await db.close();
  }
});
