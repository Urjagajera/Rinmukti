/** Opens an uploaded .xlsx or .csv file as plain text cells. Nothing in the file is executed. */
import { RuleError } from "@rinmukti/db";
import { strFromU8, unzipSync } from "fflate";
import Papa from "papaparse";
import readExcel from "read-excel-file/node";

const MAX_ROWS = 10_000;
const MAX_COLUMNS = 200;
/** An .xlsx is a zip: refuse one that would unpack to far more than any real sales register. */
const MAX_UNPACKED_BYTES = 100_000_000;

export interface TableSheet {
  name: string;
  rows: string[][];
}

const UNREADABLE = "This file could not be opened. In Excel or Tally, save it as .xlsx or .csv and upload that.";

function unpackedSize(buf: Buffer): number {
  let total = 0;
  for (let at = buf.indexOf("PK\x01\x02", 0, "latin1"); at !== -1 && at + 28 <= buf.length; at = buf.indexOf("PK\x01\x02", at + 4, "latin1")) {
    total += buf.readUInt32LE(at + 24);
  }
  return total;
}

/** Tally can write "Cr" only in the cell's number format, which is lost when the value is read. */
export function mayHideCredits(buf: Buffer): boolean {
  if (buf.subarray(0, 2).toString("latin1") !== "PK") return false;
  const styles = unzipSync(buf, { filter: (f) => f.name === "xl/styles.xml" })["xl/styles.xml"];
  return !!styles && /formatCode="[^"]*\bCr\b/i.test(strFromU8(styles).replace(/&quot;/g, " "));
}

function text(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "number") return String(Math.round(v * 1e6) / 1e6);
  return String(v).replace(/ /g, " ").trim();
}

function decode(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1252").decode(buf);
  }
}

export async function readTable(buf: Buffer): Promise<TableSheet[]> {
  let sheets: TableSheet[];
  if (buf.subarray(0, 4).toString("latin1") === "PK\x03\x04") {
    if (unpackedSize(buf) > MAX_UNPACKED_BYTES) throw new RuleError("This Excel file is too large to open. Export a shorter period.");
    try {
      sheets = (await readExcel(buf)).map((s) => ({ name: s.sheet, rows: s.data.map((r) => r.map(text)) }));
    } catch {
      throw new RuleError(UNREADABLE);
    }
  } else if (buf.subarray(0, 4).toString("hex") === "d0cf11e0") {
    throw new RuleError("This is an old .xls file, or it has a password. Open it in Excel and save it as .xlsx without a password.");
  } else {
    const s = decode(buf).replace(/^\uFEFF/, "");
    if (s.includes("\0") || /^\s*<|^%PDF/.test(s)) throw new RuleError(UNREADABLE);
    sheets = [{ name: "CSV", rows: Papa.parse<string[]>(s, { skipEmptyLines: false }).data.map((r) => r.map(text)) }];
  }
  sheets = sheets.filter((x) => x.rows.some((r) => r.some(Boolean)));
  if (sheets.length === 0) throw new RuleError("This file is empty.");
  for (const x of sheets) {
    if (x.rows.length > MAX_ROWS) throw new RuleError(`This file has more than ${MAX_ROWS.toLocaleString("en-IN")} rows. Export a shorter period.`);
    if (x.rows.some((r) => r.length > MAX_COLUMNS)) throw new RuleError(`This file has more than ${MAX_COLUMNS} columns.`);
  }
  return sheets;
}
