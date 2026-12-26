import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { fromPglite, migrate, mockGateway, upsertSeller, type Db } from "@rinmukti/db";
import { DEMO_SELLER } from "@rinmukti/seed";
import { createApp } from "../src/app";
import { hostingSettings } from "../src/hosting";
import { createScheduler, runJob } from "../src/scheduler";

const secret = "s".repeat(64);
const base = "https://api.example.org";
const path = "/internal/scheduler/tick";
let db: Db;
beforeAll(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
});
afterAll(() => db.close());
beforeEach(() => db.exec("update scheduler_jobs set next_due='-infinity', lease_id=null, lease_until=null, failures=0"));
const app = (enabled = true) => createApp({
  db, authSecret: new Uint8Array(32), gateway: mockGateway({ publicBaseUrl: base }),
  scheduler: enabled ? { secret, tick: createScheduler(db, base, undefined, 15, true) } : undefined,
});
const post = (token = secret) => app().request(path, { method: "POST", headers: { Authorization: "Bearer " + token } });

it("requires a separate credential and disables timers in external mode", async () => {
  expect(hostingSettings({ SCHEDULER_SECRET: secret }).timers).toBe(false);
  expect(() => hostingSettings({ SCHEDULER_SECRET: "demo" })).toThrow();
  expect(() => hostingSettings({ SCHEDULER_SECRET: secret, AUTH_SECRET: secret })).toThrow();
  expect((await app(false).request(path, { method: "POST" })).status).toBe(404);
  expect((await app().request(path)).status).toBe(404);
  expect((await app().request(path, { method: "POST" })).status).toBe(401);
  expect((await post("x".repeat(64))).status).toBe(401);
  expect((await db.query("select job from scheduler_jobs where last_started is not null")).rows).toEqual([]);
});

it("persists independent cadences across instances and coalesces missed ticks", async () => {
  const response = await post();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ ok: true, reminders: "ok", briefings: "ok" });
  expect(await (await post()).json()).toMatchObject({ reminders: "waiting" });
  const { rows } = await db.query("select job, extract(epoch from next_due-date_trunc('minute',last_started))::int as seconds from scheduler_jobs where job in ('briefings', 'reminders') order by job");
  expect(rows).toEqual([{ job: "briefings", seconds: 60 }, { job: "reminders", seconds: 900 }]);
  await db.exec("update scheduler_jobs set next_due=now()-interval '2 days'");
  expect(await createScheduler(db, base, undefined, 15, false)()).toMatchObject({ reminders: "off", briefings: "ok" });
  expect(await (await post()).json()).toMatchObject({ reminders: "ok" });
  expect(await (await post()).json()).toMatchObject({ reminders: "waiting" });
});

it("blocks overlaps and fences a stalled worker after lease recovery", async () => {
  const run = (work: Parameters<typeof runJob>[3]) => runJob(db, "reminders", 15, work);
  let runs = 0;
  const work = async () => { runs++; return 0; };
  const stale = await run(async (_, renew) => {
    await renew();
    expect(await run(work)).toBe("busy");
    await db.exec("update scheduler_jobs set lease_until=now()-interval '1 minute' where job='reminders'");
    expect(await run(work)).toBe("ok");
    await expect(renew()).rejects.toThrow();
    return 0;
  });
  expect(stale).toBe("failed");
  expect(runs).toBe(1);
  expect(await run(work)).toBe("waiting");
});

it("isolates a failing seller, reports a safe error and retries on the next minute", async () => {
  await upsertSeller(db, DEMO_SELLER);
  await upsertSeller(db, { ...DEMO_SELLER, code: "OTHER", udyamNumber: "UDYAM-DEMO-0000002", gstin: undefined });
  await db.exec(`update sellers set owner_pin_hash='test', briefing_enabled=true, briefing_time='00:00';
    create function reject_first() returns trigger language plpgsql as $$
    begin
      if new.seller_id=(select min(id) from sellers) then raise exception 'private detail'; end if;
      return new;
    end $$;
    create trigger reject_first before insert on owner_briefings for each row execute function reject_first()`);
  const result = await post();
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ ok: false, briefings: "failed", reminders: "ok" });
  expect((await db.query("select seller_id from owner_briefings")).rows).toHaveLength(1);
  expect((await db.query("select failures from scheduler_jobs where job='briefings'")).rows).toEqual([{ failures: 1 }]);
  await db.exec("drop trigger reject_first on owner_briefings; update scheduler_jobs set next_due=now() where job='briefings'");
  expect(await (await post()).json()).toEqual({ ok: true, briefings: "ok", reminders: "waiting" });
  expect((await db.query("select seller_id from owner_briefings")).rows).toHaveLength(2);
});

it("runs the installed Cron command against local Vault and pg_net stand-ins", async () => {
  const { readFile } = await import("node:fs/promises");
  const sql = await readFile(new URL("../../../supabase/cron/install.sql", import.meta.url), "utf8");
  await db.exec(`create schema cron; create schema net; create schema vault;
    create table vault.decrypted_secrets(name text, decrypted_secret text);
    create table cron.job(jobname text primary key, schedule text, command text);
    create function cron.schedule(text,text,text) returns void language sql as $$
      insert into cron.job values ($1,$2,$3) on conflict(jobname) do update set command=$3 $$;
    create table net.requests(url text, headers jsonb);
    create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int)
      returns void language sql as $$ insert into net.requests values ($1,$2) $$;`);
  await db.exec(sql);
  await db.exec(sql);
  const { rows } = await db.query<{ command: string }>("select command from cron.job where schedule='* * * * *'");
  expect(rows).toHaveLength(1);
  const command = rows[0]!.command;
  await expect(db.exec(command)).rejects.toThrow();
  await db.query("insert into vault.decrypted_secrets values ('rinmukti_api_url','http://unsafe.example'),('rinmukti_scheduler_secret',$1)", [secret]);
  await expect(db.exec(command)).rejects.toThrow();
  await db.query("update vault.decrypted_secrets set decrypted_secret=$1 where name='rinmukti_api_url'", [base]);
  await db.exec(command);
  expect((await db.query("select * from net.requests")).rows).toEqual([
    { url: base + path, headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" } },
  ]);
});

it("reports aggregate scheduler health without executing work or exposing records", async () => {
  const endpoint = "/health/scheduler";
  const status = async () => {
    const result = await app().request(endpoint);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ ok: result.status === 200 });
    return result.status;
  };
  expect((await app(false).request(endpoint)).status).toBe(404);
  await db.exec("update scheduler_jobs set last_success=null, last_started=null");
  expect(await status()).toBe(503);
  expect((await db.query("select job from scheduler_jobs where last_started is not null")).rows).toEqual([]);
  expect((await post()).status).toBe(200);
  expect(await status()).toBe(200);
  await db.exec("update scheduler_jobs set failures=1 where job='reminders'");
  expect(await status()).toBe(503);
  const briefingsOnly = createApp({
    db, authSecret: new Uint8Array(32), gateway: mockGateway({ publicBaseUrl: base }),
    scheduler: { secret, reminders: false, tick: createScheduler(db, base, undefined, 15, false) },
  });
  expect((await briefingsOnly.request(endpoint)).status).toBe(200);
  await db.exec("update scheduler_jobs set failures=0, next_due=now()-interval '3 minutes' where job='briefings'");
  expect(await status()).toBe(503);
  await db.exec("update scheduler_jobs set failures=0, next_due=now(), lease_id=gen_random_uuid(), lease_until=now()-interval '1 second'");
  expect(await status()).toBe(503);
  await db.exec("update scheduler_jobs set lease_id=null, lease_until=null");
  expect(await status()).toBe(200);
});
