import { createHash } from "node:crypto";
import {
  classifyDefault,
  classifySma,
  parseDefaultRule,
  parseIntakeCsv,
  type DefaultRule,
  type IntakeRow,
  type RejectedRow,
} from "@rinmukti/core";
import type { Db } from "./client";
import { scoreCases } from "./scoring";
import { appendAudit } from "./audit";

export interface SkippedRow {
  rowNumber: number;
  accountNumber: string;
  reason: string;
}

export interface IntakeResult {
  batchId: number;
  totalRows: number;
  casesCreated: number;
  casesUpdated: number;
  skipped: SkippedRow[];
  rejected: RejectedRow[];
  /** Set when the exact same file content was already loaded. Loading it again is harmless. */
  duplicateOfBatchId: number | null;
}

type RowOutcome =
  | { kind: "created"; caseId: number }
  | { kind: "updated"; caseId: number }
  | { kind: "skipped"; reason: string };

const PORTFOLIO_NAMES: Record<string, string> = {
  TWO_WHEELER: "Two-wheeler loans",
  MSME: "Small business (MSME) loans",
};

/**
 * Loads a lender CSV export. Guarantees:
 * - exactly one case per loan account: re-uploads and later snapshots update the existing
 *   account and case instead of creating new ones (also enforced by unique constraints);
 * - invalid rows and in-file duplicates are rejected with a reason and stored for review;
 * - a row from an older snapshot never overwrites newer data;
 * - intake never marks a case paid or closed, and never touches a case that is already
 *   paid or closed: only a confirmed payment may close a case;
 * - an account missing from a newer snapshot is left as it was, for the same reason;
 * - every created or updated case is scored (risk, priority, channel) in the same transaction,
 *   so no case is ever visible without a score;
 * - the whole file is applied in one transaction: every valid row lands, or none do.
 */
export async function ingestCsv(db: Db, fileName: string, csvText: string): Promise<IntakeResult> {
  const parsed = parseIntakeCsv(csvText);
  const sha = createHash("sha256").update(csvText).digest("hex");

  return db.transaction(async (tx) => {
    const ruleRow = await tx.query<{ value: unknown }>(
      "select value from app_settings where key = 'default_rule'",
    );
    const rule = parseDefaultRule(ruleRow.rows[0]?.value);

    const previous = await tx.query<{ id: number }>(
      "select id from intake_batches where file_sha256 = $1 order by id limit 1",
      [sha],
    );
    const duplicateOfBatchId = previous.rows[0] ? Number(previous.rows[0].id) : null;

    let created = 0;
    let updated = 0;
    const skipped: SkippedRow[] = [];
    const touched: number[] = [];
    for (const row of parsed.rows) {
      const outcome = await upsertRow(tx, row, rule);
      if (outcome.kind === "skipped") {
        skipped.push({ rowNumber: row.rowNumber, accountNumber: row.account_number, reason: outcome.reason });
        continue;
      }
      if (outcome.kind === "created") created++;
      else updated++;
      touched.push(outcome.caseId);
    }
    await scoreCases(tx, touched);

    const batch = await tx.query<{ id: number }>(
      `insert into intake_batches (file_name, file_sha256, as_of_date, rows_total, cases_created,
         cases_updated, rows_skipped, rows_rejected, duplicate_of_batch_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [fileName, sha, parsed.rows[0]?.as_of_date ?? null, parsed.totalRows, created, updated,
       skipped.length, parsed.rejected.length, duplicateOfBatchId],
    );
    const batchId = Number(batch.rows[0]!.id);

    await appendAudit(tx, {
      actor: "system:intake",
      action: "intake.batch",
      entityType: "intake_batch",
      entityId: batchId,
      payload: {
        fileName,
        sha256: sha,
        rows: parsed.totalRows,
        casesCreated: created,
        casesUpdated: updated,
        skipped: skipped.length,
        rejected: parsed.rejected.length,
        duplicateOfBatchId,
      },
    });

    for (const r of parsed.rejected) {
      await tx.query(
        "insert into intake_rejections (batch_id, row_number, reason, raw) values ($1, $2, $3, $4)",
        [batchId, r.rowNumber, r.reason, JSON.stringify(r.raw)],
      );
    }

    return {
      batchId,
      totalRows: parsed.totalRows,
      casesCreated: created,
      casesUpdated: updated,
      skipped,
      rejected: parsed.rejected,
      duplicateOfBatchId,
    };
  });
}

async function upsertRow(tx: Db, r: IntakeRow, rule: DefaultRule): Promise<RowOutcome> {
  // Lock the existing account (if any) so concurrent intakes of the same account serialise.
  const existing = await tx.query<{ newer: boolean; status: string | null }>(
    `select la.as_of_date > $2::date as newer, c.status::text as status
       from loan_accounts la left join cases c on c.loan_account_id = la.id
      where la.account_number = $1
      for update of la`,
    [r.account_number, r.as_of_date],
  );
  const current = existing.rows[0];
  if (current?.newer) {
    return { kind: "skipped", reason: "older snapshot than data already loaded" };
  }
  if (current && (current.status === "paid" || current.status === "closed")) {
    return { kind: "skipped", reason: `case already ${current.status}; not changed by intake` };
  }

  const branch = await tx.query<{ id: number }>(
    `insert into branches (code, name, city, state) values ($1, $2, $3, $4)
     on conflict (code) do update set code = excluded.code returning id`,
    [r.branch_code, `${r.city} branch`, r.city, r.state],
  );
  const portfolio = await tx.query<{ id: number }>(
    `insert into portfolios (code, name) values ($1, $2)
     on conflict (code) do update set code = excluded.code returning id`,
    [r.product, PORTFOLIO_NAMES[r.product] ?? r.product],
  );
  const borrower = await tx.query<{ id: number }>(
    `insert into borrowers (customer_id, full_name, phone, email, preferred_language, address_line,
                            pincode, city, state, latitude, longitude)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (customer_id) do update set
       full_name = excluded.full_name, phone = excluded.phone, email = excluded.email,
       preferred_language = excluded.preferred_language, address_line = excluded.address_line,
       pincode = excluded.pincode, city = excluded.city, state = excluded.state,
       latitude = excluded.latitude, longitude = excluded.longitude, updated_at = now()
     returning id`,
    [r.customer_id, r.borrower_name, r.phone, r.email ?? null, r.preferred_language, r.address,
     r.pincode, r.city, r.state, r.latitude ?? null, r.longitude ?? null],
  );
  const account = await tx.query<{ id: number }>(
    `insert into loan_accounts (account_number, borrower_id, portfolio_id, branch_id, sanctioned_amount,
       emi_amount, tenure_months, disbursed_on, outstanding_principal, overdue_amount, missed_emis, dpd,
       last_payment_date, last_payment_amount, as_of_date)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     on conflict (account_number) do update set
       borrower_id = excluded.borrower_id, portfolio_id = excluded.portfolio_id, branch_id = excluded.branch_id,
       sanctioned_amount = excluded.sanctioned_amount, emi_amount = excluded.emi_amount,
       tenure_months = excluded.tenure_months, disbursed_on = excluded.disbursed_on,
       outstanding_principal = excluded.outstanding_principal, overdue_amount = excluded.overdue_amount,
       missed_emis = excluded.missed_emis, dpd = excluded.dpd,
       last_payment_date = excluded.last_payment_date, last_payment_amount = excluded.last_payment_amount,
       as_of_date = excluded.as_of_date, updated_at = now()
     returning id`,
    [r.account_number, borrower.rows[0]!.id, portfolio.rows[0]!.id, branch.rows[0]!.id, r.sanctioned_amount,
     r.emi_amount, r.tenure_months, r.disbursed_on, r.outstanding_principal, r.overdue_amount, r.missed_emis,
     r.dpd, r.last_payment_date ?? null, r.last_payment_amount ?? null, r.as_of_date],
  );

  const sma = classifySma(r.dpd, rule.npaDpdThreshold);
  const def = classifyDefault({ missedEmis: r.missed_emis, dpd: r.dpd }, rule);

  const kase = await tx.query<{ id: number; inserted: boolean }>(
    `insert into cases (loan_account_id, sma_bucket, is_default, default_reason)
     values ($1, $2, $3, $4)
     on conflict (loan_account_id) do update set
       sma_bucket = excluded.sma_bucket, is_default = excluded.is_default,
       default_reason = excluded.default_reason, updated_at = now(), version = cases.version + 1
     returning id, (xmax = 0) as inserted`,
    [account.rows[0]!.id, sma, def.isDefault, def.reason],
  );
  const k = kase.rows[0]!;
  return { kind: k.inserted ? "created" : "updated", caseId: Number(k.id) };
}
