/**
 * M66: phone alerts for people in a business. An alert carries no names, bills or amounts: it only says there is
 * something to look at, and the page it opens checks who is asking again.
 */
import { istDate } from "@rinmukti/core";
import { getNotices } from "./agenda";
import type { Db } from "./client";
import { outreachHeld } from "./hold";
import type { Person } from "./signIns";

export interface AlertSender {
  /** Given to the browser, so only this server can send to it. */
  key: string;
  allows(endpoint: string): boolean;
  /** gone: the browser no longer takes alerts. retry: not sent now. */
  send(endpoint: string): Promise<"sent" | "gone" | "retry">;
}

/** A sign-in lasts hours, but alerts go on for people who do not open Rinmukti every day. Then they stop by themselves. */
const QUIET_AFTER_DAYS = 30;
const GIVE_UP = 20;
/** Not signed out, not removed, same PIN and role as when they signed in. */
const LIVE = `s.ended_at is null and s.expires_at > $1::timestamptz - interval '${QUIET_AFTER_DAYS} days' and s.version = case when s.member_id = 0
  then (select session_version from sellers where id = s.seller_id)
  else (select session_version from members m where m.id = s.member_id and m.seller_id = s.seller_id and m.removed_at is null) end`;

/** Late or due today, open disputes and calls to return. A planned automatic call needs nobody. */
const wanted = async (db: Db, p: Person, today: string) =>
  (await getNotices(db, p.sellerId, today, p.memberId)).items.filter((i) => !i.read && i.date <= today && i.kind !== "call");

export async function getAlerts(db: Db, signIn: string) {
  return (await db.query<{ from: number; to: number }>(`select from_hour as "from", to_hour as "to" from alert_devices where sign_in_id = $1`, [signIn])).rows[0] ?? null;
}

const owner = (db: Db, endpoint: string) => db.query<{ id: number; sellerId: number; memberId: number }>(
  `select d.id::int, s.seller_id::int as "sellerId", s.member_id::int as "memberId" from alert_devices d join sign_ins s on s.id = d.sign_in_id where d.endpoint = $1 for update of d`, [endpoint]);

/** Turns alerts on for this browser, or changes its hours. What is already in the list is not alerted about again. */
export async function saveAlerts(db: Db, p: Person, signIn: string, input: { endpoint: string; from: number; to: number }, at: Date) {
  await db.transaction(async (tx) => {
    const old = (await owner(tx, input.endpoint)).rows[0];
    const mine = old?.sellerId === p.sellerId && old.memberId === p.memberId;
    await tx.query("delete from alert_devices where (sign_in_id = $1 or endpoint = $2) and id is distinct from $3::bigint", [signIn, input.endpoint, mine ? old.id : null]);
    if (mine) {
      await tx.query("update alert_devices set sign_in_id = $2, from_hour = $3, to_hour = $4, failures = 0 where id = $1", [old.id, signIn, input.from, input.to]);
      return;
    }
    const id = (await tx.query<{ id: number }>(
      "insert into alert_devices (sign_in_id, endpoint, from_hour, to_hour, created_at) values ($1, $2, $3, $4, $5) returning id::int", [signIn, input.endpoint, input.from, input.to, at])).rows[0]!.id;
    await tx.query("insert into alert_sent (device_id, item_key, sent_at) select $1, key, to_timestamp(0) from unnest($2::text[]) as key", [id, (await wanted(tx, p, istDate(at))).map((i) => i.key)]);
  });
}

/** After a new sign-in on a browser that had alerts: they go on for the same person, and end for anyone else. */
export async function keepAlerts(db: Db, p: Person, signIn: string, endpoint: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const old = (await owner(tx, endpoint)).rows[0];
    if (!old) return false;
    if (old.sellerId !== p.sellerId || old.memberId !== p.memberId) {
      await tx.query("delete from alert_devices where id = $1", [old.id]);
      return false;
    }
    await tx.query("delete from alert_devices where sign_in_id = $1 and id <> $2", [signIn, old.id]);
    await tx.query("update alert_devices set sign_in_id = $2 where id = $1", [old.id, signIn]);
    return true;
  });
}

export const stopAlerts = async (db: Db, signIn: string) => { await db.query("delete from alert_devices where sign_in_id = $1", [signIn]); };

/** What the last alert on this browser was about, if it still needs someone. */
export async function lastAlert(db: Db, p: Person, signIn: string, now: Date) {
  const keys = new Set((await db.query<{ key: string }>(
    `select a.item_key as key from alert_sent a join alert_devices d on d.id = a.device_id
      where d.sign_in_id = $1 and a.sent_at > to_timestamp(0) and a.sent_at = (select max(sent_at) from alert_sent where device_id = d.id)`, [signIn])).rows.map((r) => r.key));
  return keys.size ? (await getNotices(db, p.sellerId, istDate(now), p.memberId)).items.filter((i) => keys.has(i.key)) : [];
}

/** One alert for each browser that has something new, however much is new. Gives back how many could not be sent. */
export async function sendAlerts(db: Db, now: Date, sender: AlertSender, renew: () => Promise<void> = async () => {}): Promise<number> {
  if (await outreachHeld(db)) return 0;
  const hour = Math.floor(((now.getTime() / 3_600_000 + 5.5) % 24 + 24) % 24), today = istDate(now);
  const devices = (await db.query<{ id: number; endpoint: string } & Person>(
    `select d.id::int, d.endpoint, s.seller_id::int as "sellerId", s.member_id::int as "memberId" from alert_devices d join sign_ins s on s.id = d.sign_in_id
      where d.from_hour <= $2 and d.to_hour > $2 and ${LIVE} order by d.id`, [now, hour])).rows;
  const seen = new Map<string, Promise<string[]>>();
  let failed = 0;
  for (const d of devices) {
    await renew();
    const who = `${d.sellerId}:${d.memberId}`;
    if (!seen.has(who)) seen.set(who, wanted(db, d, today).then((items) => items.map((i) => i.key)));
    // Written down before it is sent, so two runs cannot both send it. Someone signed out a moment ago gets nothing.
    const fresh = (await db.query<{ key: string }>(
      `insert into alert_sent (device_id, item_key, sent_at) select d.id, key, $1 from alert_devices d join sign_ins s on s.id = d.sign_in_id, unnest($3::text[]) as key
        where d.id = $2 and ${LIVE} on conflict do nothing returning item_key as key`, [now, d.id, await seen.get(who)!])).rows.map((r) => r.key);
    if (!fresh.length) continue;
    const result = await sender.send(d.endpoint).catch(() => "retry" as const);
    if (result === "sent") await db.query("update alert_devices set failures = 0 where id = $1 and failures > 0", [d.id]);
    else if (result === "gone") await db.query("delete from alert_devices where id = $1", [d.id]);
    else {
      failed++;
      // The browser shows one alert at a time, so a second try replaces the first and never adds to it.
      await db.query("delete from alert_sent where device_id = $1 and item_key = any($2::text[])", [d.id, fresh]);
      await db.query("update alert_devices set failures = failures + 1 where id = $1", [d.id]);
      await db.query("delete from alert_devices where id = $1 and failures >= $2", [d.id, GIVE_UP]);
    }
  }
  return failed;
}
