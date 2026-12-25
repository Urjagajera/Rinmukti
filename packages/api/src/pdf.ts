/** An A4 page set with the embedded fonts, for the recovery file and statements. */
import PDFDocument from "pdfkit";
import { createRequire } from "node:module";

const resolve = createRequire(import.meta.url).resolve;
const font = (family: string, script: string, weight = 400) => resolve(`@fontsource/${family}/files/${family}-${script}-${weight}-normal.woff`);
// Keep script runs together so the embedded fonts can shape Indic text.
const RUNS = /([\u0a80-\u0aff\u200c\u200d]+|[\u0900-\u097f\u200c\u200d]+|[\u0100-\u02ff\u1e00-\u1eff\u20a0-\u20c0]+)/u;

/** Noto Sans. Every script is placed on this baseline, or Hindi and Gujarati sit higher than the words around them. */
const LATIN_ASCENT = 1.069;

export function startPdf(title: string) {
  const doc = new PDFDocument({ size: "A4", bufferPages: true, margins: { top: 62, bottom: 46, left: 46, right: 46 }, info: { Title: title } });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((ok, fail) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => ok(Buffer.concat(chunks)));
    doc.on("error", fail);
  });
  doc.registerFont("body", font("noto-sans", "latin"));
  doc.registerFont("strong", font("noto-sans", "latin", 700));
  doc.registerFont("body-ext", font("noto-sans", "latin-ext"));
  doc.registerFont("strong-ext", font("noto-sans", "latin-ext", 700));
  doc.registerFont("gu", font("noto-sans-gujarati", "gujarati"));
  doc.registerFont("hi", font("noto-sans-devanagari", "devanagari"));

  /** Text at the current place, or in a column when x, y and width are given. */
  const write = (value: string, { strong = false, size = 10, color = "#233744", at }: { strong?: boolean; size?: number; color?: string; at?: { x: number; y: number; width: number } } = {}) => {
    const parts = value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ").split(RUNS).filter(Boolean);
    const weight = strong ? "strong" : "body";
    parts.forEach((part, i) => {
      const name = /[\u0a80-\u0aff]/.test(part) ? "gu" : /[\u0900-\u097f]/.test(part) ? "hi" : /[\u0100-\u02ff\u1e00-\u1eff\u20a0-\u20c0]/.test(part) ? `${weight}-ext` : weight;
      doc.font(name).fillColor(color).fontSize(size);
      const options = { continued: i < parts.length - 1, lineGap: 2, baseline: -LATIN_ASCENT * size, ...(at ? { width: at.width } : {}) };
      if (at && i === 0) doc.text(part, at.x, at.y, options);
      else doc.text(part, options);
    });
  };
  /** Draws the band on every page, after the pages are known, then closes the file. */
  const finish = (left: string, right: string) => {
    const pages = doc.bufferedPageRange().count;
    for (let i = 0; i < pages; i++) {
      doc.switchToPage(i);
      doc.rect(0, 0, 596, 44).fill("#163947");
      doc.font("strong").fontSize(10).fillColor("white").text(left, 46, 15, { lineBreak: false });
      const place = `${right}     /     ${i + 1}`;
      doc.text(place, 549 - doc.widthOfString(place), 15, { lineBreak: false });
    }
    doc.end();
    return result;
  };
  return { doc, write, finish };
}
