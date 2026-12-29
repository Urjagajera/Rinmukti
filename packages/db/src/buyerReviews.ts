/**
 * M96: things about a buyer that need the owner's eyes, found by plain rules on this business's own records.
 *
 * - A finding says what was seen and what to check next. It is not a verdict: there is no fraud label, no blacklist and no
 *   automatic refusal, and no other part of Rinmukti reads findings to change a bill, a limit, a reminder or a payment.
 * - The same evidence makes one finding, however often this runs. One the owner answered comes back only for new evidence.
 * - A finding closes by itself when its evidence goes away, for example when a wrong GSTIN is corrected.
 */
import { addDays, istDate, paymentTrend } from "@rinmukti/core";
import { appendAudit } from "./audit";
import type { Db } from "./client";
import { buyerCredit } from "./credit";
import { NotFoundError, RuleError } from "./errors";
import { lockBusiness } from "./lockBusiness";

/** The assumptions, in one place. docs/features.md (M96) says how they did on made-up records. */
export const REVIEW_RULES = {
  /** A bill this many times the buyer's usual one, within this many days of a new phone number or email. */
  largeOrder: 2.5, afterContactDays: 30, billsForUsual: 3,
  /** Owed now against 30 days ago. */
  exposureTimes: 2, exposureDays: 30, billsForExposure: 6,
  /** Missed dates in 90 days. */
  missedDates: 2,
  /** A proof of payment that nobody matched to money for this long. */
  proofDays: 3,
  /** Exposure and slower payment are not raised again this soon after an answer, unless they got this much worse. */
  quietDays: 90, muchWorse: 1.5,
};

export const REVIEW_REASONS = ["identity_mismatch", "recheck", "contact_then_order", "exposure_jump", "paying_slower", "missed_dates", "reused_reference", "unmatched_proof"] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];
export type ReviewState = "open" | "reviewing" | "resolved" | "dismissed";
export interface ReviewFacts {
  /** The records behind it. */
  billId?: number; bill?: string; proofId?: number;
  /** Amounts in paise. */
  paise?: number; usualPaise?: number;
  /** Average days late, now and before. */
  recent?: number; before?: number;
  dates?: number; on?: string;
  /** How bad it is, only to tell "much worse" from "still so". */
  size?: number;
}
interface Seen { buyer: number; reason: ReviewReason; source: string; facts: ReviewFacts }
export interface BuyerReview {
  id: number; reason: ReviewReason; facts: ReviewFacts; seenOn: string; state: ReviewState;
  note: string | null; reviewer: string | null; reviewedAt: string | null;
}

/** These describe how things are now, so a new day with the same picture is not new evidence. */
const PICTURE: ReviewReason[] = ["exposure_jump", "paying_slower"];

/** Read only. Every query is limited to one business. */
async function look(tx: Db, seller: number, today: string): Promise<Seen[]> {
  const R = REVIEW_RULES, seen: Seen[] = [];
  const rows = async <T>(sql: string, ...more: unknown[]) => (await tx.query<T & { buyer: number }>(sql, [seller, ...more])).rows;

  // The latest answer from each source about the details as they are now, and checks an edit has made old.
  for (const c of await rows<{ id: number; outcome: string; version: number; current: boolean; checked: boolean }>(
    `select distinct on (c.buyer_id, c.source) c.buyer_id::int as buyer, c.id::int, c.outcome, b.identity_version as version, c.version = b.identity_version as current,
            exists (select 1 from buyer_identity_checks n where n.buyer_id = b.id and n.source <> 'duplicate' and n.version = b.identity_version) as checked
       from buyer_identity_checks c join buyers b on b.id = c.buyer_id
      where b.seller_id = $1 and c.source <> 'duplicate' order by c.buyer_id, c.source, c.id desc`)) {
    if (c.current && c.outcome === "mismatch") seen.push({ buyer: c.buyer, reason: "identity_mismatch", source: `check:${c.id}`, facts: {} });
    if (!c.checked && !seen.some((s) => s.buyer === c.buyer && s.reason === "recheck")) seen.push({ buyer: c.buyer, reason: "recheck", source: `version:${c.version}`, facts: {} });
  }

  // A phone number or email that replaced another one, then a bill far above this buyer's usual one.
  for (const b of await rows<{ id: number; number: string; paise: number; usual: number; on: string }>(
    `select distinct on (i.id) i.buyer_id::int as buyer, i.id::int, i.invoice_number as number, (i.amount * 100)::float8 as paise, (u.usual * 100)::float8 as usual, c.day::text as on
       from (select buyer_id, (seen_at at time zone 'Asia/Kolkata')::date as day from buyer_changes where source = 'before' and field in ('phone', 'email')) c
       join invoices i on i.buyer_id = c.buyer_id and i.seller_id = $1 and i.invoice_date between c.day and c.day + ${R.afterContactDays}
       cross join lateral (select percentile_cont(0.5) within group (order by p.amount) as usual, count(*) as n from invoices p
                            where p.buyer_id = i.buyer_id and p.invoice_date < c.day and p.status <> 'written_off') u
      where i.status <> 'written_off' and i.invoice_date > $2::date - 60 and u.n >= ${R.billsForUsual} and i.amount >= u.usual * ${R.largeOrder}
      order by i.id, c.day desc`, today))
    seen.push({ buyer: b.buyer, reason: "contact_then_order", source: `bill:${b.id}`, facts: { billId: b.id, bill: b.number, paise: b.paise, usualPaise: Math.round(b.usual), on: b.on } });

  // Owed now against what was owed 30 days ago, from the payments themselves.
  for (const e of await rows<{ now: number; then: number }>(
    `with b as (
       select i.buyer_id, i.amount, i.invoice_date <= $2::date - ${R.exposureDays} as old,
              case when i.status = 'paid' then 0 else i.amount - i.amount_paid end as now,
              case when i.invoice_date > $2::date - ${R.exposureDays} or (i.status = 'paid' and i.paid_on <= $2::date - ${R.exposureDays}) then 0
                   else greatest(0, i.amount - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id and p.paid_on <= $2::date - ${R.exposureDays}), 0)) end as then
         from invoices i where i.seller_id = $1 and i.status <> 'written_off' and i.invoice_date <= $2::date
     )
     select buyer_id::int as buyer, (sum(now) * 100)::float8 as now, (sum("then") * 100)::float8 as then from b group by buyer_id
     having count(*) filter (where old) >= ${R.billsForExposure} and sum("then") > 0 and sum(now) >= sum("then") * ${R.exposureTimes}
        and sum(now) - sum("then") >= 2 * percentile_cont(0.5) within group (order by amount)`, today))
    seen.push({ buyer: e.buyer, reason: "exposure_jump", source: `day:${today}`, facts: { paise: e.now, usualPaise: e.then, size: e.now } });

  // Slower payment and missed dates are the credit page's own figures, not a second opinion.
  const ids = new Map((await rows<{ code: string }>("select id::int as buyer, buyer_code as code from buyers where seller_id = $1")).map((b) => [b.code, b.buyer]));
  const lastMissed = new Map((await rows<{ on: string }>(
    "select buyer_id::int as buyer, max(promised_on)::text as on from invoice_promises where seller_id = $1 and status = 'broken' and promised_on <= $2::date group by buyer_id", today)).map((m) => [m.buyer, m.on]));
  for (const c of await buyerCredit(tx, seller, today)) {
    const buyer = ids.get(c.code)!, trend = paymentTrend(c.history);
    if (trend?.direction === "slower") seen.push({ buyer, reason: "paying_slower", source: `day:${today}`, facts: { recent: trend.recent, before: trend.before, size: trend.recent } });
    if (c.brokenDates >= R.missedDates) seen.push({ buyer, reason: "missed_dates", source: `date:${lastMissed.get(buyer)}`, facts: { dates: c.brokenDates, on: lastMissed.get(buyer)! } });
  }

  // A transfer reference that was used before, and proofs nobody matched. A payment that is already in the books under this
  // reference and amount is the good case: it is this very payment.
  for (const p of await rows<{ id: number; paise: number; reused: boolean; old: boolean }>(
    `select p.buyer_id::int as buyer, p.id::int, p.amount_paise::float8 as paise,
            p.reference is not null and (
              exists (select 1 from payment_proofs o where o.seller_id = p.seller_id and o.reference = p.reference and o.id < p.id and o.state <> 'refused')
              or exists (select 1 from offline_payments o where o.seller_id = p.seller_id and o.reference = p.reference and o.undone_at is null
                          and not (o.buyer_id = p.buyer_id and o.amount_paise = p.amount_paise and not exists (select 1 from payment_proofs x where x.offline_payment_id = o.id)))) as reused,
            (p.sent_at at time zone 'Asia/Kolkata')::date <= $2::date - ${R.proofDays} as old
       from payment_proofs p where p.seller_id = $1 and p.state = 'waiting'`, today)) {
    const facts = { proofId: p.id, paise: p.paise };
    if (p.reused) seen.push({ buyer: p.buyer, reason: "reused_reference", source: `proof:${p.id}`, facts });
    else if (p.old) seen.push({ buyer: p.buyer, reason: "unmatched_proof", source: `proof:${p.id}`, facts });
  }
  return seen;
}

/** Brings the list up to date. Safe to run twice, at the same moment, or after a run that failed half way. Gives back how many are new. */
export async function refreshReviews(db: Db, seller: number, at: Date): Promise<number> {
  const today = istDate(at), R = REVIEW_RULES;
  return db.transaction(async (tx) => {
    await lockBusiness(tx, seller);
    const seen = await look(tx, seller, today);
    const saved = (await tx.query<{ id: number; buyer: number; reason: ReviewReason; source: string; state: ReviewState; facts: ReviewFacts; seenOn: string }>(
      `select id::int, buyer_id::int as buyer, reason, source, state, facts, seen_on::text as "seenOn" from buyer_reviews where seller_id = $1`, [seller])).rows;
    const live = (s: { state: ReviewState }) => s.state === "open" || s.state === "reviewing";
    const known = (s: Seen) => saved.some((o) => o.buyer === s.buyer && o.reason === s.reason && (o.source === s.source
      || (PICTURE.includes(s.reason) && (live(o) || (o.seenOn > addDays(today, -R.quietDays) && s.facts.size! < o.facts.size! * R.muchWorse)))));
    const fresh = seen.filter((s) => !known(s));

    // The evidence went away, or newer evidence took its place. An unusual order stays until the owner answers.
    const gone = saved.filter((o) => live(o) && o.reason !== "contact_then_order"
      && !seen.some((s) => s.buyer === o.buyer && s.reason === o.reason && (s.source === o.source || PICTURE.includes(s.reason))));
    if (gone.length) await tx.query("update buyer_reviews set state = 'resolved', reviewer = 'rinmukti', reviewed_at = $2 where id = any($1::bigint[])", [gone.map((o) => o.id), at]);
    if (fresh.length) await tx.query(
      `insert into buyer_reviews (seller_id, buyer_id, reason, source, facts, seen_on, created_at)
       select $1, r.buyer, r.reason, r.source, r.facts, $3, $4 from jsonb_to_recordset($2::jsonb) as r(buyer bigint, reason text, source text, facts jsonb) on conflict do nothing`,
      [seller, JSON.stringify(fresh), today, at]);
    return fresh.length;
  });
}

/** One business that fails does not stop the others. Gives back how many failed. */
export async function refreshAllReviews(db: Db, at: Date, renew: () => Promise<void> = async () => {}): Promise<number> {
  let failed = 0;
  for (const { id } of (await db.query<{ id: number }>("select id::int from sellers where owner_pin_hash is not null order by id")).rows) {
    await renew();
    await refreshReviews(db, id, at).catch(() => { failed++; });
  }
  return failed;
}

const FIELDS = `r.id::int, r.reason, r.facts, r.seen_on::text as "seenOn", r.state, r.note, r.reviewer, r.reviewed_at as "reviewedAt"`;

/** For one buyer: what waits first, then the latest answers. */
export async function listReviews(db: Db, seller: number, buyerId: number): Promise<BuyerReview[]> {
  return (await db.query<BuyerReview & { reviewedAt: Date | null }>(
    `select ${FIELDS} from buyer_reviews r where r.seller_id = $1 and r.buyer_id = $2
      order by r.state in ('resolved', 'dismissed'), r.id desc limit 30`, [seller, buyerId])).rows
    .map(({ facts: { size: _, ...facts }, ...r }) => ({ ...r, facts, reviewedAt: r.reviewedAt && new Date(r.reviewedAt).toISOString() }));
}

/** What still waits, across all buyers. For the notices. */
export async function openReviews(db: Db, seller: number) {
  return (await db.query<{ id: number; reason: ReviewReason; seenOn: string; code: string; name: string }>(
    `select r.id::int, r.reason, r.seen_on::text as "seenOn", b.buyer_code as code, b.name from buyer_reviews r join buyers b on b.id = r.buyer_id
      where r.seller_id = $1 and r.state = 'open' order by r.id`, [seller])).rows;
}

/** The owner's answer. `from` is the state they were shown, so two people cannot answer over each other. */
export async function answerReview(db: Db, seller: number, id: number, from: ReviewState, to: ReviewState, note: string | null, actor: string, at: Date): Promise<void> {
  const why = note?.trim() || null;
  const closing = to === "resolved" || to === "dismissed";
  if (closing && (!why || why.length < 3 || why.length > 300)) throw new RuleError("Say what you found, in 3 to 300 characters.");
  await db.transaction(async (tx) => {
    await lockBusiness(tx, seller);
    const r = (await tx.query<{ buyer: number; reason: string; state: ReviewState }>("select buyer_id::int as buyer, reason, state from buyer_reviews where id = $1 and seller_id = $2", [id, seller])).rows[0];
    if (!r) throw new NotFoundError("No such check");
    if (r.state !== from) throw new RuleError("This has changed since you opened the page. Look at it again.");
    if (r.state === to) return;
    await tx.query("update buyer_reviews set state = $2, note = $3, reviewer = $4, reviewed_at = $5 where id = $1", [id, to, closing ? why : null, actor, at]);
    // The note stays out of the log, which cannot be erased.
    await appendAudit(tx, { actor, action: "buyer.reviewed", entityType: "buyer", entityId: r.buyer, payload: { reviewId: id, reason: r.reason, from, to }, at });
  });
}
