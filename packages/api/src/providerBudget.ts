import type { Db } from "@rinmukti/db";
import type { MeteredProvider, ProviderConfig } from "./providerConfig";

function validAmount(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}

/** Paid adapters must supply an upper bound, including rounding and fees.
 * Never hold a DB transaction across network I/O. Ambiguous failures keep their reservation.
 */
export function providerBudget(db: Db, config: ProviderConfig, now = () => new Date()) {
  /** With `half`, requests whose ID starts with it may use only half of each limit, so one business cannot use up everyone's. */
  async function reserve(provider: MeteredProvider, id: string, maximumMicros: number, half?: string) {
    if (!config.paid || !(provider === "twilio" ? config.voice === "twilio" : provider === "sarvam" ? config.speech
      : config.aiRoute.includes("openrouter"))) return "disabled";
    if (!validAmount(maximumMicros) || !maximumMicros || !/^[a-zA-Z0-9:_-]{1,128}$/.test(id)) {
      throw new Error("Invalid provider reservation");
    }
    const cap = config.budgets[provider];
    return db.transaction(async tx => {
      // Serialize decisions across workers sharing the same provider credentials.
      const lock = await tx.query("select provider from provider_budget_locks where provider=$1 for update", [provider]);
      if (!lock.rows.length) throw new Error("Missing provider budget lock");
      const day = now().toISOString();
      const result = await tx.query<{ status: "duplicate" | "daily" | "total" | "reserved" }>(
        `with today as (select ($2::timestamptz at time zone 'Asia/Kolkata')::date as day),
          usage as (
            select coalesce(sum(coalesce(charged_micros,reserved_micros)),0) as total,
              coalesce(sum(coalesce(charged_micros,reserved_micros)) filter (where business_day=today.day),0) as daily,
              coalesce(sum(coalesce(charged_micros,reserved_micros)) filter (where starts_with(request_id,$7)),0) as own_total,
              coalesce(sum(coalesce(charged_micros,reserved_micros)) filter (where starts_with(request_id,$7) and business_day=today.day),0) as own_daily,
              bool_or(request_id=$3) as duplicate
            from provider_spend, today where provider=$1
          ), decision as (
            select case when duplicate then 'duplicate'
              when total + $4::bigint > $5 or ($7::text is not null and (own_total + $4::bigint) * 2 > $5) then 'total'
              when daily + $4::bigint > $6 or ($7::text is not null and (own_daily + $4::bigint) * 2 > $6) then 'daily'
              else 'reserved' end as status from usage
          ), recorded as (
            insert into provider_spend(provider,request_id,business_day,reserved_micros)
              select $1,$3,today.day,$4 from today, decision where status='reserved'
          ) select status from decision`,
        [provider, day, id, maximumMicros, cap.totalMicros, cap.dailyMicros, half ?? null],
      );
      return result.rows[0]!.status;
    });
  }

  // Settle even if a provider has since been disabled. Count overruns at actual cost.
  async function settle(provider: MeteredProvider, id: string, chargedMicros: number) {
    if (!validAmount(chargedMicros)) throw new Error("Invalid provider charge");
    const { rows } = await db.query<{ overrun: boolean }>(
      `update provider_spend set charged_micros=$3
       where provider=$1 and request_id=$2 and (charged_micros is null or charged_micros=$3)
       returning charged_micros > reserved_micros as overrun`, [provider, id, chargedMicros],
    );
    if (!rows.length) throw new Error("Unknown reservation or conflicting charge");
    return rows[0]!;
  }

  // Use for synchronous billed requests. Async calls settle later from a verified callback.
  async function run<T>(
    provider: MeteredProvider, id: string, maximumMicros: number,
    send: () => Promise<{ value: T; chargedMicros: number }>, half?: string,
  ) {
    const status = await reserve(provider, id, maximumMicros, half);
    if (status !== "reserved") return { status } as const;
    const { value, chargedMicros } = await send();
    const { overrun } = await settle(provider, id, chargedMicros);
    return { status: "completed", value, overrun } as const;
  }

  return { reserve, settle, run };
}
