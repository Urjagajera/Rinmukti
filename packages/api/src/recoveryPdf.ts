import type { RecoveryFile } from "@rinmukti/db";
import { day, INK, money, startPdf } from "./pdf";

const paise = (rupees: string) => Math.round(Number(rupees) * 100);
const STATUS: Record<string, string> = { open: "Not paid", part_paid: "Part paid", promise_to_pay: "Date agreed", disputed: "In dispute" };

/** What is owed, then what happened, then the proof. One page for most bills. */
export async function recoveryPdf(file: RecoveryFile) {
  const { invoice: b, events, proof } = file;
  const { doc, line, heading, figure, table, finish } = startPdf(`Recovery file ${b.bill}`);
  line(`Recovery file: bill ${b.bill}`, { strong: true, size: 18 });
  line(`Owed by: ${b.buyer} (${b.code})`);
  line(`Owed to: ${b.seller}`);
  figure("Still owed", money(paise(b.balance)), b.late ? `${b.late} ${b.late === 1 ? "day" : "days"} past the due date of ${day(b.due)}` : `Due on ${day(b.due)}`, b.late > 0);
  table(["Bill date", "Status"], [], [{ first: day(b.issued), text: [
    STATUS[b.status] ?? b.status, `goods accepted ${day(b.accepted)}`, `bill total ${money(paise(b.total))}`, `received ${money(paise(b.paid))}`, b.estimate && `expected around ${day(b.estimate)} (estimate)`,
  ].filter(Boolean).join("  ·  ") }]);

  heading("Next step");
  line(file.advice);

  heading("What happened so far");
  if (events.length) table(["Date", "Event"], [], events.map((e) => ({ first: day(e.at), text: [e.kind, e.detail].filter(Boolean).join("  ·  ").replace(/\d{4}-\d{2}-\d{2}/g, day) })));
  else line("Nothing recorded yet.");

  heading("Proof of delivery");
  if (proof.length) table(["Added", "File"], [], proof.map((p) => ({ first: day(p.added), text: `${p.filename}  ·  ${p.kind}  ·  SHA-256 ${p.digest}` })));
  else line("None attached.");

  doc.moveDown(0.8);
  line(`Private draft, prepared on ${day(file.today)} from the seller's records. Nothing was sent or filed. Check it against the original papers before sharing. A reminder that was sent is not proof that it was read.`, { size: 9, color: INK.soft });
  return finish("Recovery file · private draft", b.bill.replace(/[^\x20-\x7e]/g, ""));
}
