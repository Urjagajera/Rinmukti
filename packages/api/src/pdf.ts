/** An A4 page set with the embedded fonts, for the recovery file and statements. */
import PDFDocument from "pdfkit";
import { createRequire } from "node:module";

const resolve = createRequire(import.meta.url).resolve;
const font = (family: string, script: string, weight = 400) => resolve(`@fontsource/${family}/files/${family}-${script}-${weight}-normal.woff`);
// Keep script runs together so the embedded fonts can shape Indic text.
const RUNS = /([\u0a80-\u0aff\u200c\u200d]+|[\u0900-\u097f\u200c\u200d]+|[\u0100-\u02ff\u1e00-\u1eff\u20a0-\u20c0]+)/u;

/** Noto Sans. Every script is placed on this baseline, or Hindi and Gujarati sit higher than the words around them. */
const LATIN_ASCENT = 1.069;

/** The colours of the website, on white paper. */
export const INK = { text: "#0b2583", soft: "#3d4f8c", blue: "#123cc8", red: "#c02a1b", line: "#d0d8f4" };
export const [LEFT, RIGHT, BOTTOM] = [46, 549, 770];
/** "₹1,25,000.50" */
export const money = (paise: number) => `${paise < 0 ? "-" : ""}₹${(Math.abs(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
export interface TableRow { first: string; text: string; cells?: string[]; strong?: boolean }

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
  const write = (value: string, { strong = false, size = 10, color = INK.text, at }: { strong?: boolean; size?: number; color?: string; at?: { x: number; y: number; width: number } } = {}) => {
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
  const line = (text: string, o: Parameters<typeof write>[1] = {}) => { doc.x = LEFT; write(text, o); doc.moveDown(0.2); };
  const heading = (text: string) => { if (doc.y > BOTTOM - 60) doc.addPage(); doc.moveDown(0.8); line(text, { strong: true, size: 12, color: INK.blue }); };
  /** The rupee sign is in the second font file, so an amount is set in two parts. */
  const right = (text: string, edge: number, y: number, strong = false) => {
    const parts = text.split(/(₹)/).filter(Boolean);
    const set = (part: string) => doc.font(`${strong ? "strong" : "body"}${part === "₹" ? "-ext" : ""}`).fontSize(9).fillColor(INK.text);
    let x = edge - parts.reduce((n, part) => n + set(part).widthOfString(part), 0);
    for (const part of parts) { set(part).text(part, x, y, { lineBreak: false, baseline: -LATIN_ASCENT * 9 }); x += doc.widthOfString(part); }
  };
  /** The one figure to read first. */
  const figure = (label: string, amount: string, note: string, late = false) => {
    doc.moveDown(0.5);
    const y = doc.y;
    doc.roundedRect(LEFT, y, RIGHT - LEFT, 58, 8).fill("#fcf1dc");
    write(label, { size: 9, color: INK.soft, at: { x: LEFT + 14, y: y + 9, width: 220 } });
    write(amount, { size: 18, strong: true, color: late ? INK.red : INK.blue, at: { x: LEFT + 14, y: y + 23, width: 240 } });
    write(note, { size: 10, at: { x: 310, y: y + 21, width: RIGHT - 310 - 14 } });
    doc.x = LEFT; doc.y = y + 64;
  };
  /** Rows with the first two columns as text and the rest as amounts. The column names repeat on each page. */
  const table = (names: string[], edges: number[], rows: TableRow[]) => {
    const width = (edges[0] ?? RIGHT + 66) - 66 - 128;
    const top = () => {
      const y = doc.y;
      names.slice(0, 2).forEach((n, i) => write(n, { size: 9, strong: true, color: INK.soft, at: { x: i ? 128 : LEFT, y, width: i ? width : 78 } }));
      names.slice(2).forEach((n, i) => right(n, edges[i]!, y, true));
      doc.y = y + 16;
      doc.moveTo(LEFT, doc.y - 2).lineTo(RIGHT, doc.y - 2).strokeColor(INK.blue).lineWidth(0.8).stroke();
    };
    if (doc.y > BOTTOM - 50) doc.addPage();
    top();
    for (const r of rows) {
      if (doc.y > BOTTOM - 45) { doc.addPage(); top(); }
      const y = doc.y + 3;
      write(r.first || " ", { size: 9, at: { x: LEFT, y, width: 78 } });
      write(r.text || " ", { size: 9, strong: r.strong, at: { x: 128, y, width } });
      const end = doc.y;
      r.cells?.forEach((c, i) => right(c, edges[i]!, y, r.strong));
      doc.y = Math.max(end, y + 13) + 2;
      doc.moveTo(LEFT, doc.y).lineTo(RIGHT, doc.y).strokeColor(INK.line).lineWidth(0.5).stroke();
    }
    doc.x = LEFT;
  };
  /** The title at the top and the page number at the foot of every page, after the pages are known. Then closes the file. */
  const finish = (left: string, right: string) => {
    const pages = doc.bufferedPageRange().count;
    for (let i = 0; i < pages; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0; // The foot is outside the text area, and would start a new page.
      doc.font("strong").fontSize(9).fillColor(INK.blue).text(left, LEFT, 26, { lineBreak: false });
      doc.font("body").fillColor(INK.soft).text(right, RIGHT - doc.widthOfString(right), 26, { lineBreak: false });
      doc.moveTo(LEFT, 44).lineTo(RIGHT, 44).strokeColor(INK.line).lineWidth(0.7).stroke();
      const place = `Page ${i + 1} of ${pages}`;
      doc.text(place, RIGHT - doc.widthOfString(place), 806, { lineBreak: false });
    }
    doc.end();
    return result;
  };
  return { doc, line, heading, figure, table, finish };
}
