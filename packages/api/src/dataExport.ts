/** M63: one business's records as a ZIP that opens without Rinmukti: a table per file and the proof files as they were added. */
import { strToU8, zipSync, type Zippable } from "fflate";
import Papa from "papaparse";
import { istDate } from "@rinmukti/core";
import type { BusinessExport } from "@rinmukti/db";
import { FORMULA } from "./statementFiles";

const cell = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);

export function exportZip(all: BusinessExport, at: Date): Uint8Array<ArrayBuffer> {
  const files: Zippable = {};
  for (const t of all.tables) {
    // The first character tells Excel that this is UTF-8.
    files[`${t.file}.csv`] = strToU8("\ufeff" + Papa.unparse({ fields: t.columns, data: t.rows.map((r) => t.columns.map((c) => cell(r[c]))) }, { escapeFormulae: FORMULA, newline: "\r\n" }));
  }
  for (const p of all.proofs) files[`proof/${p.name}`] = [p.content, { level: 0 }]; // photos and PDFs are compressed already
  files["READ ME.txt"] = strToU8([
    `Records of ${all.code} in Rinmukti, ${istDate(at)}`, "",
    "Each .csv file opens in Excel or Google Sheets. The proof folder has the files you added to bills.",
    "Amounts are in rupees. A column whose name ends in _paise is in paise: divide it by 100.",
    "The id columns connect the files. In bills.csv, buyer_id is the id in buyers.csv. Times are in UTC.",
    "A quote mark is put before text that a spreadsheet could run as a formula.", "",
    "This file has your buyers' contact details. Keep it somewhere private.", "",
    "What is in it:", ...all.tables.map((t) => `  ${t.file}.csv: ${t.rows.length} rows`), `  proof: ${all.proofs.length} files`, "",
    "Left out:", ...all.leftOut.map((x) => `  ${x}`), "  PINs, codes and private links, because anyone who has this file could use them", "",
  ].join("\r\n"));
  return zipSync(files) as Uint8Array<ArrayBuffer>;
}
