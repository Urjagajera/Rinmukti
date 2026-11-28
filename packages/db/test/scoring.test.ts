import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import { fromPglite, getWorkQueue, ingestCsv, migrate, scoreCases, type Db } from "../src";

const portfolio = generatePortfolio(200, 11, "2026-11-28");
const snapshotCsv = toCsv(portfolio.snapshot);

let db: Db;
beforeEach(async () => {
  db = fromPglite(new PGlite());
  await migrate(db);
  await ingestCsv(db, "a.csv", snapshotCsv);
});

const one = async <T>(sql: string, params?: unknown[]) => (await db.query<T>(sql, params)).rows[0]!;

describe("scoring inside intake", () => {
  it("every case is scored, routed and explained right after intake", async () => {
    const r = await one<{ unscored: number; noreason: number }>(
      `select count(*) filter (where risk_score is null or channel is null or priority_score is null)::int as unscored,
              count(*) filter (where jsonb_array_length(risk_reasons) = 0)::int as noreason
         from cases`,
    );
    expect(r.unscored).toBe(0);
    expect(r.noreason).toBe(0);
  });

  it("uses both channels and routes every HIGH risk case to the field", async () => {
    const r = await one<{ field: number; digital: number; high_digital: number }>(
      `select count(*) filter (where channel = 'FIELD')::int as field,
              count(*) filter (where channel = 'DIGITAL')::int as digital,
              count(*) filter (where risk_band = 'HIGH' and channel = 'DIGITAL')::int as high_digital
         from cases`,
    );
    expect(r.field).toBeGreaterThan(0);
    expect(r.digital).toBeGreaterThan(0);
    expect(r.high_digital).toBe(0);
  });

  it("never sends an SMA-2 or NPA account to digital-only", async () => {
    const r = await one<{ n: number }>(
      "select count(*)::int as n from cases where sma_bucket in ('SMA_2','NPA') and channel = 'DIGITAL'",
    );
    expect(r.n).toBe(0);
  });

  it("records one history row per scoring", async () => {
    expect((await one<{ n: number }>("select count(*)::int as n from case_scores")).n).toBe(200);
    await db.transaction((tx) => scoreCases(tx));
    expect((await one<{ n: number }>("select count(*)::int as n from case_scores")).n).toBe(400);
  });
});

describe("work queue", () => {
  it("is ranked by priority, highest first", async () => {
    const q = await getWorkQueue(db, { limit: 200 });
    expect(q).toHaveLength(200);
    for (let i = 1; i < q.length; i++) expect(q[i - 1]!.priority).toBeGreaterThanOrEqual(q[i]!.priority);
    expect(q[0]!.reasons.length).toBeGreaterThan(0);
  });

  it("filters by channel and branch", async () => {
    const field = await getWorkQueue(db, { channel: "FIELD", limit: 500 });
    expect(field.every((x) => x.channel === "FIELD")).toBe(true);
    const branch = await getWorkQueue(db, { branchCode: "RAJ01", limit: 500 });
    expect(branch.length).toBeGreaterThan(0);
    expect(branch.every((x) => x.branchCode === "RAJ01")).toBe(true);
  });

  it("leaves paid cases out of the queue and does not rescore them", async () => {
    const top = (await getWorkQueue(db, { limit: 1 }))[0]!;
    await db.query("update cases set status = 'paid' where id = $1", [top.caseId]);
    await db.transaction((tx) => scoreCases(tx));
    const q = await getWorkQueue(db, { limit: 500 });
    expect(q.some((x) => x.caseId === top.caseId)).toBe(false);
    const hist = await one<{ n: number }>("select count(*)::int as n from case_scores where case_id = $1", [top.caseId]);
    expect(hist.n).toBe(1);
  });

  it("a manager's config change re-routes cases on the next scoring", async () => {
    await db.query(
      `update app_settings set value = jsonb_set(value, '{bands,high}', '0') where key = 'risk_config'`,
    );
    await db.transaction((tx) => scoreCases(tx));
    const r = await one<{ digital: number }>("select count(*) filter (where channel = 'DIGITAL')::int as digital from cases");
    expect(r.digital).toBe(0);
  });

  it("a later snapshot rescores cases whose DPD moved", async () => {
    const acc = portfolio.nextSnapshot[0]!.account_number;
    const before = await one<{ s: string }>(
      `select c.risk_score::text as s from cases c join loan_accounts la on la.id = c.loan_account_id where la.account_number = $1`,
      [acc],
    );
    await ingestCsv(db, "b.csv", toCsv(portfolio.nextSnapshot));
    const after = await one<{ s: string; n: number }>(
      `select c.risk_score::text as s, (select count(*)::int from case_scores cs where cs.case_id = c.id) as n
         from cases c join loan_accounts la on la.id = c.loan_account_id where la.account_number = $1`,
      [acc],
    );
    expect(after.n).toBe(2);
    expect(Number(after.s)).toBeGreaterThanOrEqual(Number(before.s));
  });
});
