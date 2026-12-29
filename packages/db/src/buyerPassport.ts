/**
 * M97: the Buyer Trust Passport. Four questions the owner asks before selling on credit, each answered from its own records.
 * For the owner only. There is no score over all of it: a buyer whose papers match can still pay late, and the other way round.
 */
import { istDate, type CreditProfile } from "@rinmukti/core";
import { buyerIdentity, type BuyerIdentity } from "./buyerIdentity";
import { buyerReliability } from "./buyerReliability";
import { listReviews, refreshReviews } from "./buyerReviews";
import type { Db } from "./client";
import { buyerCredit } from "./credit";
import { NotFoundError } from "./errors";

/** Only checks of the details as they are now count. One that differs outweighs one that matches. */
function standing(id: BuyerIdentity): { state: "differs" | "checked" | "compared" | "unavailable" | "outdated" | "unchecked"; at: string | null; by: string | null } {
  const checks = id.history.filter((h) => h.source !== "duplicate"), current = checks.filter((h) => !h.stale);
  const latest = [...new Map([...current].reverse().map((h) => [h.source, h])).values()].reverse();
  const pick = (outcomes: string[]) => latest.find((h) => outcomes.includes(h.outcome));
  const found = ([["differs", ["mismatch"]], ["checked", ["checked", "verified"]], ["compared", ["match"]], ["unavailable", ["unavailable"]]] as const)
    .map(([state, outcomes]) => ({ state, check: pick([...outcomes]) })).find((f) => f.check);
  const check = found?.check ?? checks[0];
  return { state: found?.state ?? (checks.length ? "outdated" : "unchecked"), at: check ? new Date(check.at).toISOString() : null, by: check?.actor ?? null };
}

/** Not known is not the same as nothing left, and neither is being over the limit already. */
const room = (c: CreditProfile) => c.limit === null ? "unknown" : c.outstanding > c.limit ? "over" : c.available === 0 ? "advance" : "open";

export async function buyerPassport(db: Db, seller: number, code: string, now: Date) {
  const today = istDate(now);
  const buyer = (await db.query<{ id: number; code: string }>("select id::int, buyer_code as code from buyers where seller_id = $1 and buyer_code = $2", [seller, code.toUpperCase()])).rows[0];
  if (!buyer) throw new NotFoundError("No such buyer");
  await refreshReviews(db, seller, now);
  const identity = await buyerIdentity(db, seller, buyer.code, now);
  const credit = (await buyerCredit(db, seller, today)).find((b) => b.code === buyer.code)!;
  return {
    asOf: today,
    identity, standing: standing(identity),
    reliability: await buyerReliability(db, seller, buyer.id, credit, today),
    reviews: await listReviews(db, seller, buyer.id),
    terms: { room: room(credit), limit: credit.limit, available: credit.available, outstanding: credit.outstanding, own: credit.ownerLimit !== null } as const,
  };
}
export type BuyerPassport = Awaited<ReturnType<typeof buyerPassport>>;
