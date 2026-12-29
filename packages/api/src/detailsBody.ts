/** M84, M86: what a buyer's details may look like, for the business's form and for the buyer's own. */
import { GSTIN, LANGUAGES, parseLoosePhone } from "@rinmukti/core";
import { EMAIL_ADDRESS, type BuyerDetails } from "@rinmukti/db";
import { z } from "zod";

/** No line breaks or invisible characters, except the two joiners that Hindi and Gujarati spelling needs. */
export const oneLine = (max: number) => z.string().trim().min(2).max(max).regex(/^(?:[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]|[\u200c\u200d])+$/u);
const emptyOr = <T extends z.ZodType>(schema: T) => z.union([z.string().trim().length(0), schema]);
/** All the details of one buyer. An empty one is cleared; the name and the language always have a value. */
const detailsBody = z.object({
  name: oneLine(200), contact: emptyOr(oneLine(120)), phone: z.string().trim().max(40), email: emptyOr(z.string().trim().max(200).regex(EMAIL_ADDRESS)),
  gstin: emptyOr(z.string().trim().toUpperCase().regex(GSTIN)), city: emptyOr(oneLine(60)), language: z.enum(LANGUAGES),
}).partial().strict();
const DETAIL_ERROR: Record<string, string> = {
  name: "Enter the buyer's name.", contact: "Check the contact person's name.", email: "Enter a full email address, such as name@business.in.",
  gstin: "Enter the 15-character GSTIN, or leave it empty.", city: "Check the city.",
};

/** The details, or a sentence that says what to put right. */
export function readDetails(raw: unknown): { details: Partial<BuyerDetails> } | { message: string } {
  const body = detailsBody.safeParse(raw);
  if (!body.success) {
    const message = DETAIL_ERROR[String(body.error.issues[0]?.path[0])];
    if (!message) throw body.error;
    return { message };
  }
  const phone = body.data.phone && parseLoosePhone(body.data.phone);
  if (phone === null) return { message: "Enter a 10-digit phone number, or leave it empty." };
  return { details: { ...body.data, ...(phone === undefined ? {} : { phone }) } as Partial<BuyerDetails> };
}

const businessBody = z.object({
  legalName: emptyOr(oneLine(200)), businessType: emptyOr(oneLine(80)),
  registeredAddress: emptyOr(oneLine(400)), udyamReference: emptyOr(oneLine(40)),
  preferredDays: emptyOr(z.string().trim().regex(/^(0|[1-9]\d{0,2})$/).refine(s => Number(s) <= 180)),
}).partial();

/** Split private fields before using the shared M86 reader. */
export function readOwnerDetails(raw: unknown) {
  const parsed = detailsBody.extend(businessBody.shape).safeParse(raw);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0]);
    return { message: DETAIL_ERROR[field] ?? "Check the buyer details and payment days (0–180)." };
  }
  const business = businessBody.parse(parsed.data);
  const ordinary = { ...parsed.data };
  for (const key of Object.keys(business) as (keyof typeof business)[]) delete ordinary[key];
  const body = readDetails(ordinary);
  if ("message" in body) return body;
  return { details: body.details, business };
}
