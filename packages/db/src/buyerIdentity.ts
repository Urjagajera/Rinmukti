import { GSTIN } from "@rinmukti/core";
import type { Db } from "./client";
import { lockBusiness } from "./lockBusiness";
import { NotFoundError, RuleError } from "./errors";

type Person = { id: number; version: number; code: string; name: string; legalName: string | null; gstin: string | null };
type Manual = { source: "gst" | "pan"; outcome: "checked" | "mismatch" | "unavailable" };
export type IdentityInput = { version: number } & (Manual | { source: "comparison"; pan: string } |
  { source: "duplicate"; other: string; otherVersion: number });
type Check = {
  source: IdentityInput["source"] | "provider";
  outcome: Manual["outcome"] | "match" | "verified" | "dismissed";
  actor: string; at: string; stale: boolean; other: string | null;
};
const fields = 'id::int, identity_version as version, buyer_code as code, name, legal_name as "legalName", gstin';
async function person(tx: Db, seller: number, code: string) {
  const row = (await tx.query<Person>(`select ${fields} from buyers where seller_id=$1 and buyer_code=$2 for share`, [seller, code.toUpperCase()])).rows[0];
  if (!row) throw new NotFoundError("No such buyer");
  return row;
}
const format = (b: Person) => !b.gstin ? "missing" : GSTIN.test(b.gstin) ? "valid" : "invalid";

/** One owner-only snapshot. A dismissal applies to this pair in either direction, at these versions only. */
export async function buyerIdentity(db: Db, seller: number, code: string, now: Date) {
  return db.transaction(async tx => {
    const b = await person(tx, seller, code);
    const duplicates = format(b) !== "valid" ? [] : (await tx.query<Pick<Person,"code" | "name" | "version">>(
      `select o.buyer_code as code, o.name, o.identity_version as version from buyers o
       where o.seller_id=$1 and o.id<>$2 and o.gstin=$3 and not exists (
         select 1 from buyer_identity_checks c where c.source='duplicate' and
         ((c.buyer_id=$2 and c.version=$4 and c.other_id=o.id and c.other_version=o.identity_version)
           or (c.other_id=$2 and c.other_version=$4 and c.buyer_id=o.id and c.version=o.identity_version)))
       order by o.name, o.id`, [seller,b.id,b.gstin,b.version])).rows;
    const history = (await tx.query<Check>(
      `select c.source,c.outcome,c.actor,c.checked_at as at,
         (c.version<>a.identity_version or (c.other_id is not null and c.other_version<>o.identity_version)) as stale,
         case when c.other_id is null then null when c.buyer_id=$2 then o.buyer_code else a.buyer_code end as other
       from buyer_identity_checks c join buyers a on a.id=c.buyer_id
       left join buyers o on o.id=c.other_id
       where a.seller_id=$1 and (c.other_id is null or o.seller_id=$1) and (c.buyer_id=$2 or c.other_id=$2)
       order by c.id desc limit 50`, [seller,b.id])).rows;
    return { version: b.version, name: b.name, legalName: b.legalName, gstin: b.gstin,
      format: format(b), asOf: now.toISOString(), history, duplicates };
  });
}
export type BuyerIdentity = Awaited<ReturnType<typeof buyerIdentity>>;

/** Only structured results are retained. Never send the supplied PAN to SQL. */
export async function recordIdentity(db: Db, seller: number, code: string, input: IdentityInput, actor: string, at: Date) {
  return db.transaction(async tx => {
    await lockBusiness(tx, seller);
    const b = await person(tx, seller, code);
    const changed = () => new RuleError("Buyer details changed. Reload and check again.");
    if (b.version !== input.version) throw changed();
    if (format(b) !== "valid") throw new RuleError("Save a valid GSTIN first.");
    let other: Person | undefined;
    let outcome: Check["outcome"];
    if (input.source === "duplicate") {
      other = await person(tx, seller, input.other);
      if (other.version !== input.otherVersion || other.id === b.id || other.gstin !== b.gstin) throw changed();
      outcome = "dismissed";
    } else if (input.source === "comparison") {
      outcome = b.gstin!.slice(2,12) === input.pan ? "match" : "mismatch";
    } else {
      outcome = input.outcome;
    }
    await tx.query(
      `insert into buyer_identity_checks (buyer_id,version,source,outcome,actor,checked_at,other_id,other_version)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [b.id,b.version,input.source,outcome,actor,at,other?.id ?? null,other?.version ?? null]);
    return outcome;
  });
}
