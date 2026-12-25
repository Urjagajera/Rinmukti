import type { RecoveryFile } from "@rinmukti/db";
import { startPdf } from "./pdf";

export async function recoveryPdf(file: RecoveryFile) {
  const { doc, write, finish } = startPdf("Recovery file - draft");
  const line = (value: string, strong = false, size = 10, color = "#233744") => {
    write(value, { strong, size, color });
    doc.moveDown(0.24);
  };
  const section = (name: string) => {
    if (doc.y > 720) doc.addPage();
    doc.moveDown(0.45);
    line(name, true, 12, "#087265");
  };
  const b = file.invoice;
  line(`Invoice ${b.bill}`, true, 18);
  line(`Seller   ${b.seller}`);
  line(`Buyer   ${b.buyer} (${b.code})`);
  line(`Issued ${b.issued}   ·   Accepted ${b.accepted}   ·   Due ${b.due}`);
  line(`${b.status.replaceAll("_", " ")}   ·   ${b.late} days overdue`);
  section(`Outstanding   INR ${b.balance}`);
  line(`Invoice total INR ${b.total}   ·   Recorded payments INR ${b.paid}`);
  if (b.estimate) line(`Estimated payment date   ${b.estimate} (estimate only)`);
  section("Owner review · draft");
  line(file.advice);
  line("Check original records before sharing. No notice has been sent or claim filed by this export.");
  section("Invoice history · IST");
  line("Only recorded events are listed. Contact attempts do not establish delivery.");
  if (!file.events.length) line("No events recorded.");
  for (const e of file.events) line(`${e.at}   /   ${e.kind}   /   ${e.detail}`);
  section("Delivery evidence · references only");
  if (!file.proof.length) line("No delivery evidence attached.");
  for (const p of file.proof) {
    if (doc.y > 722) doc.addPage();
    line(`#${p.id}   /   ${p.added}   /   ${p.kind}   /   ${p.filename}`);
    line(`SHA-256   ${p.digest}`, false, 9);
  }
  return finish("RINMUKTI    /    RECOVERY FILE     ·     DRAFT", `${file.today} IST`);
}
