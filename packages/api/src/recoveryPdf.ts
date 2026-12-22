import PDFDocument from "pdfkit";
import { createRequire } from "node:module";
import type { RecoveryFile } from "@rinmukti/db";

const resolve = createRequire(import.meta.url).resolve;
const font = (family: string, script: string, weight = 400) =>
  resolve(`@fontsource/${family}/files/${family}-${script}-${weight}-normal.woff`);

export async function recoveryPdf(file: RecoveryFile) {
  const doc = new PDFDocument({
    size: "A4",
    bufferPages: true,
    margins: { top: 62, bottom: 46, left: 46, right: 46 },
    info: { Title: "Recovery file - draft" },
  });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((ok, fail) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => ok(Buffer.concat(chunks)));
    doc.on("error", fail);
  });
  doc.registerFont("body", font("noto-sans", "latin"));
  doc.registerFont("strong", font("noto-sans", "latin", 700));
  doc.registerFont("gu", font("noto-sans-gujarati", "gujarati"));
  doc.registerFont("hi", font("noto-sans-devanagari", "devanagari"));
  let page = 0;
  const header = () => {
    doc.rect(0, 0, 596, 44).fill("#163947");
    doc
      .font("strong")
      .fontSize(10)
      .fillColor("white")
      .text("RINMUKTI    /    RECOVERY FILE     ·     DRAFT", 46, 15, { lineBreak: false });
    doc.text(`${file.today} IST     /     ${++page}`, 435, 15, { lineBreak: false });
    doc.x = 46;
    doc.y = 62;
  };

  const line = (value: string, strong = false, size = 10, color = "#233744") => {
    // Keep script runs together so the embedded fonts can shape Indic text.
    const parts = value
      .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
      .split(/([\u0a80-\u0aff\u200c\u200d]+|[\u0900-\u097f\u200c\u200d]+)/u)
      .filter(Boolean);
    parts.forEach((part, i) => {
      const name = /[\u0a80-\u0aff]/.test(part)
        ? "gu"
        : /[\u0900-\u097f]/.test(part)
          ? "hi"
          : strong
            ? "strong"
            : "body";
      doc
        .font(name)
        .fillColor(color)
        .fontSize(size)
        .text(part, { continued: i < parts.length - 1, lineGap: 2 });
    });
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
  // Draw headers after pagination to preserve text styling across automatic page breaks.
  const pages = doc.bufferedPageRange().count;
  for (let i = 0; i < pages; i++) {
    doc.switchToPage(i);
    header();
  }
  doc.end();
  return result;
}
