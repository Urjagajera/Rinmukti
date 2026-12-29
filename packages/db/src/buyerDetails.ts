/**
 * M84: a buyer's own details: name, contact person, phone, email, GSTIN, city and language.
 * - changeBuyer is the only code that replaces one that is already saved, and a person always asked for it.
 * - saveImportedBuyers adds new buyers and fills blanks. Anything that differs waits for the owner in buyer_changes.
 */
import { createHash } from "node:crypto";
import { buyerNameKey, GSTIN } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { NotFoundError, RuleError } from "./errors";
import { lockBusiness } from "./lockBusiness";

const CODE_CHARS = 20;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** A stable code for a buyer the file knows only by name: the same name always gives the same code. */
export function codeFromName(name: string): string {
  const key = buyerNameKey(name);
  const ascii = key.replace(/[^A-Z0-9]/g, "");
  return ascii === key && ascii.length <= CODE_CHARS ? ascii : `${ascii.slice(0, CODE_CHARS) || "BUYER"}-${sha256(key).slice(0, 6).toUpperCase()}`;
}
/** The code for a new buyer, when another one, called `holder`, may already have the usual code for this name. */
export function freeCode(name: string, holder?: string): string {
  const code = codeFromName(name), key = buyerNameKey(name);
  return holder && buyerNameKey(holder) !== key ? `${code.slice(0, CODE_CHARS)}-${sha256(key).slice(0, 6).toUpperCase()}` : code;
}

/** Each detail and its column. */
const COLUMN = { name: "name", contact: "contact_name", phone: "phone", email: "email", gstin: "gstin", city: "city", language: "preferred_language" } as const;
export type BuyerField = keyof typeof COLUMN;
export const BUYER_FIELDS = Object.keys(COLUMN) as BuyerField[];
export type BuyerDetails = Record<BuyerField, string | null>;
const SELECT = BUYER_FIELDS.map((f) => `b.${COLUMN[f]} as "${f}"`).join(", ");

/** Written differently, but not a different detail: "M/s. Om Textiles" and "OM TEXTILES". */
const same = (field: BuyerField, a: string, b: string) =>
  field === "name" ? buyerNameKey(a) === buyerNameKey(b) : a.trim().toLowerCase() === b.trim().toLowerCase();

interface Seen { buyer: number; field: BuyerField; value: string }

export type ImportedBuyer = { code: string; name: string; /** For a new buyer whose language the file does not say. */ firstLanguage?: string | undefined } & Partial<Record<Exclude<BuyerField, "name">, string | undefined>>;

/** Call with the business locked. The same few questions to the database for one buyer or five hundred. */
export async function saveImportedBuyers(tx: Db, sellerId: number, incoming: ImportedBuyer[], source: string): Promise<void> {
  const saved = new Map((await tx.query<{ id: number; code: string } & BuyerDetails>(
    `select b.id::int, b.buyer_code as code, ${SELECT} from buyers b where b.seller_id = $1 and b.buyer_code = any($2::text[]) for update`,
    [sellerId, incoming.map((b) => b.code)])).rows.map((b) => [b.code, b]));
  const seen = (await tx.query<Seen>("select buyer_id::int as buyer, field, value from buyer_changes where buyer_id = any($1::bigint[])", [[...saved.values()].map((b) => b.id)])).rows;
  const seenBy = new Map<number, Seen[]>();
  for (const s of seen) seenBy.set(s.buyer, [...(seenBy.get(s.buyer) ?? []), s]);

  const fills: Array<{ id: number } & Partial<BuyerDetails>> = [];
  const waits: Seen[] = [];
  for (const b of incoming) {
    const old = saved.get(b.code);
    if (!old) continue;
    const fill: Partial<BuyerDetails> = {};
    for (const field of BUYER_FIELDS) {
      const value = b[field];
      // A blank never erases, and a value dealt with before is not brought back, even when the owner emptied the field.
      if (!value || (old[field] && same(field, old[field], value)) || seenBy.get(old.id)?.some((s) => s.field === field && same(field, s.value, value))) continue;
      if (old[field]) waits.push({ buyer: old.id, field, value });
      else fill[field] = value;
    }
    if (Object.keys(fill).length) fills.push({ id: old.id, ...fill });
  }
  await tx.query(
    `insert into buyers (seller_id, buyer_code, name, contact_name, phone, email, gstin, city, preferred_language)
     select $1, r.code, r.name, r.contact, r.phone, r.email, r.gstin, r.city, coalesce(r.language, r."firstLanguage", 'en')
       from jsonb_to_recordset($2::jsonb) as r(code text, name text, contact text, phone text, email text, gstin text, city text, language text, "firstLanguage" text)`,
    [sellerId, JSON.stringify(incoming.filter((b) => !saved.has(b.code)))]);
  await tx.query(
    `update buyers b set contact_name = coalesce(b.contact_name, r.contact), phone = coalesce(b.phone, r.phone), email = coalesce(b.email, r.email),
            gstin = coalesce(b.gstin, r.gstin), city = coalesce(b.city, r.city), updated_at = now()
       from jsonb_to_recordset($1::jsonb) as r(id bigint, contact text, phone text, email text, gstin text, city text) where b.id = r.id`,
    [JSON.stringify(fills)]);
  await holdBuyerChanges(tx, waits, source);
}

/** The newest value of a detail is the one that waits. */
async function holdBuyerChanges(tx: Db, waits: Seen[], source: string) {
  const rows = JSON.stringify(waits);
  await tx.query("delete from buyer_changes c using jsonb_to_recordset($1::jsonb) as r(buyer bigint, field text) where c.waiting and c.buyer_id = r.buyer and c.field = r.field", [rows]);
  await tx.query(
    `insert into buyer_changes (buyer_id, field, value, waiting, source)
     select r.buyer, r.field, r.value, true, $2 from jsonb_to_recordset($1::jsonb) as r(buyer bigint, field text, value text)
     on conflict (buyer_id, field, value) do update set waiting = true, source = excluded.source, seen_at = now()`, [rows, source.slice(0, 200)]);
}

/** The source of what a buyer asked for on their own page. */
export const BUYERS_PAGE = "the buyer's page";

/** Details as the buyer wants them. The language they read is theirs to choose; everything else waits for the business. */
export async function askBuyerChange(db: Db, buyerId: number, to: Partial<BuyerDetails>, at: Date): Promise<BuyerField[]> {
  return db.transaction(async (tx) => {
    const b = (await tx.query<{ seller: number; code: string }>("select seller_id::int as seller, buyer_code as code from buyers where id = $1", [buyerId])).rows[0]!;
    await lockBusiness(tx, b.seller);
    if (to.language) await changeBuyer(tx, b.seller, b.code, { language: to.language }, `buyer:${buyerId}`, at);
    const old = (await tx.query<BuyerDetails>(`select ${SELECT} from buyers b where b.id = $1 for update`, [buyerId])).rows[0]!;
    const asked = BUYER_FIELDS.filter((f) => f !== "language" && to[f] && !(old[f] && same(f, old[f], to[f])));
    const waiting = await listBuyerChanges(tx, b.seller, b.code);
    const fresh = asked.filter((f) => !waiting.some((w) => w.field === f && w.value === to[f]));
    await holdBuyerChanges(tx, fresh.map((field) => ({ buyer: buyerId, field, value: to[field]! })), BUYERS_PAGE);
    if (fresh.length) await appendAudit(tx, { actor: `buyer:${buyerId}`, action: "buyer.details_asked", entityType: "buyer", entityId: buyerId, payload: { fields: fresh }, at });
    return fresh;
  });
}

/** Names each buyer had, or has in a file or the books, so bills that still carry one find the same buyer. */
export async function otherNames(db: Db, sellerId: number) {
  return (await db.query<{ code: string; name: string }>(
    "select b.buyer_code as code, c.value as name from buyer_changes c join buyers b on b.id = c.buyer_id where b.seller_id = $1 and c.field = 'name'", [sellerId])).rows;
}

/** M88: a buyer typed by hand, before their first bill. A later file or bill with this name finds them, with or without a code. */
export async function createBuyer(db: Db, sellerId: number, details: Partial<BuyerDetails> & { name: string }, actor: string, at: Date, business: BuyerBusiness = {}): Promise<string> {
  const key = buyerNameKey(details.name);
  if (!key) throw new RuleError("Enter the buyer's name.");
  return db.transaction(async (tx) => {
    await lockBusiness(tx, sellerId);
    const known = (await tx.query<{ code: string; name: string }>("select buyer_code as code, name from buyers where seller_id = $1", [sellerId])).rows;
    const earlier = (await otherNames(tx, sellerId)).find((o) => buyerNameKey(o.name) === key);
    const same = known.find((b) => buyerNameKey(b.name) === key) ?? known.find((b) => b.code === earlier?.code);
    if (same) throw new RuleError(`You already have ${same.name} (${same.code}). Open them from Buyers.`);
    const code = freeCode(details.name, known.find((b) => b.code === codeFromName(details.name))?.name);
    const filled = Object.fromEntries(Object.entries(details).filter(([, v]) => v));
    await saveImportedBuyers(tx, sellerId, [{ ...filled, code, name: details.name }], "typed");
    const id = (await tx.query<{ id: number }>("select id::int from buyers where seller_id = $1 and buyer_code = $2", [sellerId, code])).rows[0]!.id;
    await appendAudit(tx, { actor, action: "buyer.added", entityType: "buyer", entityId: id, payload: {}, at });
    await saveBusiness(tx, sellerId, code, business, actor, at);
    return code;
  });
}

/** Saves the details that really change and says which. The earlier values are kept, so an old file does not ask about them. */
export async function changeBuyer(tx: Db, sellerId: number, code: string, to: Partial<BuyerDetails>, actor: string, at: Date, source?: string): Promise<BuyerField[]> {
  await lockBusiness(tx, sellerId);
  const old = (await tx.query<{ id: number } & BuyerDetails>(
    `select b.id::int, ${SELECT} from buyers b where b.seller_id = $1 and b.buyer_code = $2 for update`, [sellerId, code.toUpperCase()])).rows[0];
  if (!old) throw new NotFoundError("No such buyer");
  const changed = BUYER_FIELDS.filter((f) => to[f] !== undefined && (to[f] || null) !== (old[f] || null));
  if (!changed.length) return [];
  if (changed.includes("name") && !buyerNameKey(to.name ?? "")) throw new RuleError("Enter the buyer's name.");
  if (changed.includes("name") && !same("name", old.name!, to.name!)) {
    const others = (await tx.query<{ name: string }>("select name from buyers where seller_id = $1 and id <> $2", [sellerId, old.id])).rows;
    // Files without a buyer code find the buyer by name, so two with one name would leave bills out.
    if (others.some((b) => same("name", b.name, to.name!))) throw new RuleError("Another buyer already has this name. Add the city or branch to tell them apart.");
  }
  await tx.query(
    `update buyers set ${changed.map((f, i) => `${COLUMN[f]} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`, [old.id, ...changed.map((f) => to[f] || null)]);
  // Whatever waited for these details has its answer now.
  await tx.query("update buyer_changes set waiting = false where buyer_id = $1 and field = any($2::text[])", [old.id, changed]);
  await tx.query(
    `insert into buyer_changes (buyer_id, field, value, waiting, source, seen_at)
     select $1, r.field, r.value, false, 'before', $3 from jsonb_to_recordset($2::jsonb) as r(field text, value text)
     on conflict (buyer_id, field, value) do update set source = 'before', seen_at = excluded.seen_at`, // replaced again, so on a new day
    [old.id, JSON.stringify(changed.filter((f) => old[f]).map((field) => ({ field, value: old[field] }))), at]);
  // Which details, never the details themselves: the log cannot be erased.
  await appendAudit(tx, { actor, action: "buyer.details_changed", entityType: "buyer", entityId: old.id, payload: { fields: changed, ...(source ? { source } : {}) }, at });
  return changed;
}

/** An empty value clears the detail. A detail that is left out stays. */
export const setBuyerDetails = (db: Db, sellerId: number, code: string, to: Partial<BuyerDetails>, actor: string, at = new Date(), business: BuyerBusiness = {}) =>
  db.transaction(async (tx) => {
    const changed = await changeBuyer(tx, sellerId, code, to, actor, at);
    return [...changed, ...await saveBusiness(tx, sellerId, code, business, actor, at)];
  });

export interface BuyerChange { id: number; code: string; name: string; field: BuyerField; saved: string | null; value: string; source: string; seenOn: string }

/** What waits for the owner, for one buyer or for all of them. */
export async function listBuyerChanges(db: Db, sellerId: number, code?: string): Promise<BuyerChange[]> {
  return (await db.query<BuyerChange>(
    `select c.id::int, b.buyer_code as code, b.name, c.field, case c.field ${BUYER_FIELDS.map((f) => `when '${f}' then b.${COLUMN[f]}`).join(" ")} end as saved,
            c.value, c.source, (c.seen_at at time zone 'Asia/Kolkata')::date::text as "seenOn"
       from buyer_changes c join buyers b on b.id = c.buyer_id
      where b.seller_id = $1 and c.waiting and ($2::text is null or b.buyer_code = $2) order by b.name, b.id, c.id`,
    [sellerId, code?.toUpperCase() ?? null])).rows;
}

/** The owner's answer to one waiting detail. `value` is what they were shown, so a newer one is never accepted unseen. */
export async function answerBuyerChange(db: Db, sellerId: number, id: number, use: boolean, value: string, actor: string, at: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await lockBusiness(tx, sellerId);
    const c = (await listBuyerChanges(tx, sellerId)).find((x) => x.id === id && x.value === value);
    if (!c) throw new RuleError("This has changed since you opened the page. Look at it again.");
    if (use) await changeBuyer(tx, sellerId, c.code, { [c.field]: c.value }, actor, at, c.source);
    else {
      const r = await tx.query<{ buyer: number }>("update buyer_changes set waiting = false where id = $1 returning buyer_id::int as buyer", [id]);
      await appendAudit(tx, { actor, action: "buyer.details_kept", entityType: "buyer", entityId: r.rows[0]!.buyer, payload: { fields: [c.field], source: c.source }, at });
    }
  });
}

/** Buyers renamed in the books. The name here stays until the owner answers. */
export async function holdRenames(db: Db, sellerId: number, renames: Array<{ code: string; name: string }>, source: string) {
  if (!renames.length) return;
  await db.transaction(async (tx) => {
    await lockBusiness(tx, sellerId);
    await saveImportedBuyers(tx, sellerId, renames, source);
  });
}

// Owner-only fields never enter the import or self-service change queue.
const BUSINESS = { legalName: "legal_name", businessType: "business_type", registeredAddress: "registered_address", udyamReference: "udyam_reference", preferredDays: "preferred_days" } as const;
type BusinessKey = keyof typeof BUSINESS;
export type BuyerBusiness = Partial<Record<BusinessKey, string>>;
const businessKeys = Object.keys(BUSINESS) as BusinessKey[];

export async function readBusiness(db: Db, seller: number, code: string) {
  const result = await db.query<Record<BusinessKey, string | null>>(
    `select ${businessKeys.map(k => `${BUSINESS[k]}::text as "${k}"`).join(", ")} from buyers where seller_id=$1 and buyer_code=$2`,
    [seller, code.toUpperCase()]);
  return result.rows[0];
}

/** Called inside the seller lock, in the same transaction as ordinary edits. */
async function saveBusiness(tx: Db, seller: number, code: string, patch: BuyerBusiness, actor: string, at: Date) {
  if (!Object.keys(patch).length) return [];
  const old = await readBusiness(tx, seller, code);
  if (!old) throw new NotFoundError("No such buyer");
  const fields = businessKeys.filter(k => patch[k] !== undefined && (patch[k] || null) !== old[k]);
  if (!fields.length) return [];
  const result = await tx.query<{ id: number }>(
    `update buyers set ${fields.map((k,i) => `${BUSINESS[k]}=$${i+3}`).join(", ")}, updated_at=now()
     where seller_id=$1 and buyer_code=$2 returning id::int`, [seller, code.toUpperCase(), ...fields.map(k => patch[k] || null)]);
  await appendAudit(tx, { actor, action: "buyer.details_changed", entityType: "buyer", entityId: result.rows[0]!.id, payload: { fields }, at });
  return fields;
}

export async function compareBuyerPan(db: Db, seller: number, code: string, pan: string) {
  const row = (await db.query<{ gstin: string | null }>("select gstin from buyers where seller_id=$1 and buyer_code=$2", [seller, code.toUpperCase()])).rows[0];
  if (!row) throw new NotFoundError("No such buyer");
  if (!row.gstin || !GSTIN.test(row.gstin)) return "unavailable";
  return row.gstin.slice(2,12) === pan ? "match" : "mismatch";
}
