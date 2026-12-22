import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { parseScan, scanFields, type CheckedScan } from "@rinmukti/core";
import { importInvoices, previewImport, RuleError, type Db } from "@rinmukti/db";

// Pipe bytes over stdin. Never pass filenames, document text or seller settings to a shell.
function run(tool: "pdfinfo" | "pdftoppm" | "tesseract", args: string[], input: Buffer, maxBuffer: number) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      tool,
      args,
      {
        encoding: "buffer",
        maxBuffer,
        timeout: 20000,
        killSignal: "SIGKILL",
        env: { PATH: process.env.PATH, LC_ALL: "C", OMP_THREAD_LIMIT: "1" },
      },
      (err, out) => {
        if (err)
          return reject(
            new RuleError(
              err.code === "ENOENT"
                ? `OCR needs ${tool} installed on the API server. You can still upload a CSV.`
                : "Cannot read this document. Try a clear, unlocked single-page invoice or use CSV.",
            ),
          );
        resolve(out);
      },
    );
    child.stdin?.on("error", () => {
      /* Early exits are handled by the process callback. */
    });
    child.stdin?.end(input);
  });
}

let active = 0;
export async function recognizeInvoice(bytes: Buffer) {
  if (active >= 2) throw new RuleError("The scanner is busy. Please try again in a moment.");
  active++;
  try {
    let image = bytes;
    if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") {
      const meta = (await run("pdfinfo", ["-"], bytes, 65536)).toString();
      if (!/^Pages:\s+1\s*$/m.test(meta)) throw new RuleError("Upload one PDF page with one invoice at a time.");
      image = await run("pdftoppm", ["-singlefile", "-scale-to", "2400", "-png", "-"], bytes, 24_000_000);
    } else if (
      bytes.subarray(0, 3).toString("hex") !== "ffd8ff" &&
      bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    ) {
      throw new RuleError("Choose a single-page PDF, JPEG or PNG invoice.");
    }
    const source = sharp(image, { limitInputPixels: 32_000_000 });
    const meta = await source.metadata();
    if ((meta.pages ?? 1) > 1 || !["png", "jpeg"].includes(meta.format))
      throw new RuleError("Choose a single still image.");
    const png = await source
      .rotate()
      .resize(2400, 2400, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" })
      .greyscale()
      .png()
      .toBuffer();
    const text = (await run("tesseract", ["stdin", "stdout", "-l", "eng", "--psm", "6"], png, 64000))
      .toString("utf8")
      .trim();
    if (!text) throw new RuleError("No text found. Try a sharper, upright photo with the full invoice visible.");
    return { text, fields: scanFields(text) };
  } catch (err) {
    if (err instanceof RuleError) throw err;
    throw new RuleError("Could not decode this image. Use a JPEG or PNG up to 32 megapixels.");
  } finally {
    active--;
  }
}

// Bind the source digest to this owner without storing the document or trusting client-supplied hashes.
export async function draftScan(bytes: Buffer, seller: number, secret: Uint8Array) {
  const draft = await recognizeInvoice(bytes);
  const ticket = await new SignJWT({ digest: createHash("sha256").update(bytes).digest("hex") })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("invoice-scan")
    .setSubject(String(seller))
    .setExpirationTime("30m")
    .sign(secret);
  return { ...draft, ticket };
}
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,12}(?:\.\d{1,2})?$/)
  .refine((v) => Number(v) > 0);
const fields = z
  .object({
    invoice_number: z.string().trim().min(1).max(60),
    buyer_name: z.string().trim().min(1).max(200),
    invoice_date: z.iso.date(),
    due_date: z.iso.date(),
    amount,
    amount_pending: amount,
  })
  .strict();
export async function reviewScan(
  db: Db,
  seller: number,
  secret: Uint8Array,
  body: unknown,
  today: string,
  actor: string,
) {
  const { ticket, values, confirm } = z
    .object({ ticket: z.string().max(2048), values: fields, confirm: z.boolean() })
    .strict()
    .parse(body);
  const verified = await jwtVerify(ticket, secret, {
    algorithms: ["HS256"],
    audience: confirm ? "invoice-reviewed" : "invoice-scan",
    subject: String(seller),
  }).catch(() => null);
  const digest = verified?.payload.digest;
  if (typeof digest !== "string") throw new RuleError("Scan expired or unavailable. Read the original document again.");
  const revision = createHash("sha256").update(JSON.stringify(values)).digest("hex");
  if (confirm && verified?.payload.revision !== revision)
    throw new RuleError("Fields changed. Check the invoice again.");
  const parsed = parseScan(values);
  if (!parsed.rows.length)
    throw new RuleError(parsed.rejected[0]?.reason ?? "Check the buyer, bill number, dates and amounts.");
  const preview = await previewImport(db, seller, parsed);
  if (preview.rejected.length) throw new RuleError(preview.rejected[0]!.reason);
  if (!preview.newBills) throw new RuleError("This bill number already exists. Scans cannot change existing bills.");
  const prior = await db.query("select 1 from invoice_intake_batches where seller_id=$1 and file_sha256=$2 limit 1", [
    seller,
    digest,
  ]);
  if (prior.rows.length) throw new RuleError("This document has already been imported.");
  const row = preview.sample[0]!;
  const check: CheckedScan = {
    number: row.invoiceNumber,
    buyer: row.buyerName,
    issued: row.invoiceDate,
    due: row.dueDate,
    total: row.amount,
    pending: Math.round(row.pending * 100) / 100,
  };
  if (!confirm) {
    const approval = await new SignJWT({ digest, revision })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(String(seller))
      .setAudience("invoice-reviewed")
      .setExpirationTime("15m")
      .sign(secret);
    return { check, approval };
  }
  await importInvoices(
    db,
    seller,
    { name: "Reviewed invoice scan", sha256: digest, createOnly: true },
    parsed,
    today,
    actor,
  );
  return { saved: check };
}
