import { HISTORY_LINES, historyActions, type HistoryGroup } from "@rinmukti/core";
import { HISTORY_ABOUT } from "./businessData";
import type { Db } from "./client";

export interface HistoryFilter { group?: HistoryGroup; q?: string; from?: string; to?: string; before?: number; limit: number }
export interface HistoryRow {
  seq: number; at: string; actor: string; action: string; payload: Record<string, unknown>;
  buyerCode: string | null; buyerName: string | null; invoiceNumber: string | null;
}

/** M82: what happened in this business, newest first. Dates are days in India. */
export async function getHistory(db: Db, sellerId: number, f: HistoryFilter): Promise<{ rows: HistoryRow[]; more: boolean }> {
  const kinds = f.group ? historyActions(f.group) : null;
  const rows = (await db.query<Omit<HistoryRow, "payload"> & { payload: unknown }>(
    `select a.seq::float8 as seq, to_char(a.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, a.actor, a.action, a.payload,
            b.buyer_code as "buyerCode", b.name as "buyerName", i.invoice_number as "invoiceNumber"
       from audit_log a
       join (${HISTORY_ABOUT}) mine on mine.type = a.entity_type and mine.id = a.entity_id
       left join invoices i on i.id = mine.bill
       left join buyers b on b.id = coalesce(mine.buyer, i.buyer_id)
      where ($2::bigint is null or a.seq < $2)
        and ($3::text[] is null or a.action = any($3) or (split_part(a.action, '.', 1) || '.*' = any($3) and not a.action = any($4)))
        and ($5::text is null or position(lower($5) in lower(concat_ws(' ', b.name, b.buyer_code, i.invoice_number, a.actor))) > 0)
        and ($6::date is null or a.at >= $6::date::timestamp at time zone 'Asia/Kolkata')
        and ($7::date is null or a.at < ($7::date + 1)::timestamp at time zone 'Asia/Kolkata')
      order by a.seq desc limit $8`,
    [sellerId, f.before ?? null, kinds, Object.keys(HISTORY_LINES), f.q || null, f.from ?? null, f.to ?? null, f.limit + 1],
  )).rows.map((r) => ({ ...r, payload: (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as Record<string, unknown> }));
  return { rows: rows.slice(0, f.limit), more: rows.length > f.limit };
}
