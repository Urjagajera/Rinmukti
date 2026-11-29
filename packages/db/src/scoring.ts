import {
  computePriority,
  decideChannel,
  parseDefaultRule,
  parseRiskConfig,
  RISK_RULE_VERSION,
  scoreRisk,
  type Channel,
  type Reason,
  type RiskBand,
  type RiskInput,
  type SmaBucket,
} from "@rinmukti/core";
import type { Db } from "./client";

interface CaseRow {
  case_id: number;
  dpd: number;
  missed_emis: number;
  overdue_amount: string;
  emi_amount: string;
  days_since_last_payment: number | null;
  emis_paid: number;
  channel_override: Channel | null;
  channel_override_reason: string | null;
  broken_promises: number;
  sma_bucket: SmaBucket;
}

/**
 * Scores open cases (all of them, or only the given ids) and records each result in the case
 * and in case_scores. Paid and closed cases are never rescored.
 * Call inside a transaction when consistency with other writes matters (intake does).
 */
export async function scoreCases(db: Db, caseIds?: number[]): Promise<number> {
  const settings = await db.query<{ key: string; value: unknown }>(
    "select key, value from app_settings where key in ('risk_config', 'default_rule')",
  );
  const cfg = parseRiskConfig(settings.rows.find((r) => r.key === "risk_config")?.value);
  const npa = parseDefaultRule(settings.rows.find((r) => r.key === "default_rule")?.value).npaDpdThreshold;

  const params: unknown[] = [];
  let filter = "";
  if (caseIds) {
    if (caseIds.length === 0) return 0;
    params.push(caseIds);
    filter = "and c.id = any($1::bigint[])";
  }
  const rows = await db.query<CaseRow>(
    `select c.id as case_id, c.sma_bucket::text as sma_bucket, c.channel_override::text as channel_override,
            c.channel_override_reason, la.dpd, la.missed_emis, la.overdue_amount::text, la.emi_amount::text,
            case when la.last_payment_date is null then null
                 else (la.as_of_date - la.last_payment_date) end as days_since_last_payment,
            (select count(*)::int from promises pr where pr.case_id = c.id and pr.status in ('BROKEN', 'PARTLY_KEPT')
               and pr.resolved_at >= now() - interval '90 days') as broken_promises,
            greatest(0, ((extract(year from age(la.as_of_date, la.disbursed_on)) * 12
                        + extract(month from age(la.as_of_date, la.disbursed_on)))::int) - la.missed_emis) as emis_paid
       from cases c join loan_accounts la on la.id = c.loan_account_id
      where c.status not in ('paid', 'closed') ${filter}`,
    params,
  );

  for (const r of rows.rows) {
    const input: RiskInput = {
      dpd: r.dpd,
      missedEmis: r.missed_emis,
      overdueAmount: Number(r.overdue_amount),
      emiAmount: Number(r.emi_amount),
      daysSinceLastPayment: r.days_since_last_payment,
      emisPaid: r.emis_paid,
      brokenPromises: Number(r.broken_promises), // promises broken or only partly kept in the last 90 days
      sentiment: null, // borrower voice notes arrive in a later module
      npaDpdThreshold: npa,
    };
    const risk = scoreRisk(input, cfg);
    // An event-driven decision (e.g. a missed promise moved the case to the field) wins over the score.
    const channel = r.channel_override
      ? { channel: r.channel_override, reason: r.channel_override_reason ?? "Set by a case event" }
      : decideChannel(risk, input.overdueAmount, cfg, r.sma_bucket);
    const priority = computePriority(risk, input, npa);

    await db.query(
      `update cases set risk_score = $2, risk_band = $3, risk_reasons = $4, priority_score = $5,
              priority_boosts = $6, channel = $7, channel_reason = $8, scored_at = now(), score_version = $9
        where id = $1`,
      [r.case_id, risk.score, risk.band, JSON.stringify(risk.reasons), priority.priority,
       JSON.stringify(priority.boosts), channel.channel, channel.reason, RISK_RULE_VERSION],
    );
    await db.query(
      `insert into case_scores (case_id, score_version, inputs, risk_score, risk_band, reasons,
                                priority_score, boosts, channel, channel_reason)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [r.case_id, RISK_RULE_VERSION, JSON.stringify(input), risk.score, risk.band, JSON.stringify(risk.reasons),
       priority.priority, JSON.stringify(priority.boosts), channel.channel, channel.reason],
    );
  }
  return rows.rows.length;
}

export interface QueueItem {
  caseId: number;
  accountNumber: string;
  borrowerName: string;
  city: string;
  branchCode: string;
  dpd: number;
  smaBucket: string;
  overdueAmount: number;
  riskScore: number;
  riskBand: RiskBand;
  priority: number;
  channel: Channel;
  channelReason: string;
  reasons: Reason[];
  boosts: Reason[];
}

export interface QueueFilter {
  channel?: Channel;
  branchCode?: string;
  limit?: number;
}

/** Ranked work queue of open cases: highest priority first, then larger overdue, then oldest case. */
export async function getWorkQueue(db: Db, f: QueueFilter = {}): Promise<QueueItem[]> {
  const rows = await db.query<Record<string, unknown>>(
    `select c.id, la.account_number, b.full_name, b.city, br.code as branch_code, la.dpd,
            c.sma_bucket::text as sma_bucket, la.overdue_amount::text as overdue_amount,
            c.risk_score::text as risk_score, c.risk_band::text as risk_band,
            c.priority_score::text as priority_score, c.channel::text as channel, c.channel_reason,
            c.risk_reasons, c.priority_boosts
       from cases c
       join loan_accounts la on la.id = c.loan_account_id
       join borrowers b on b.id = la.borrower_id
       join branches br on br.id = la.branch_id
      where c.status not in ('paid', 'closed')
        and c.priority_score is not null
        and ($1::text is null or c.channel::text = $1)
        and ($2::text is null or br.code = $2)
      order by c.priority_score desc, la.overdue_amount desc, c.id
      limit $3`,
    [f.channel ?? null, f.branchCode ?? null, f.limit ?? 50],
  );
  const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v) as Reason[];
  return rows.rows.map((r) => ({
    caseId: Number(r.id),
    accountNumber: String(r.account_number),
    borrowerName: String(r.full_name),
    city: String(r.city),
    branchCode: String(r.branch_code),
    dpd: Number(r.dpd),
    smaBucket: String(r.sma_bucket),
    overdueAmount: Number(r.overdue_amount),
    riskScore: Number(r.risk_score),
    riskBand: r.risk_band as RiskBand,
    priority: Number(r.priority_score),
    channel: r.channel as Channel,
    channelReason: String(r.channel_reason),
    reasons: json(r.risk_reasons),
    boosts: json(r.priority_boosts),
  }));
}
