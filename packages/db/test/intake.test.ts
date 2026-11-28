import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import { fromPglite, ingestCsv, migrate, type Db } from "../src";

const ASOF = "2026-11-28";
const portfolio = generatePortfolio(200, 7, ASOF);
const snapshotCsv = toCsv(portfolio.snapshot);

let db: Db;
beforeEach(async () => {
  db = fromPglite(new PGlite()); // fresh in-memory Postgres per test
  await migrate(db);
});

const count = async (table: string) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]!.n;

describe("case intake against Postgres", () => {
  it("creates exactly one case per account", async () => {
    const r = await ingestCsv(db, "a.csv", snapshotCsv);
    expect(r.casesCreated).toBe(200);
    expect(r.rejected).toHaveLength(0);
    expect(await count("cases")).toBe(200);
    expect(await count("loan_accounts")).toBe(200);
  });

  it("re-uploading the same file creates no duplicates and is flagged", async () => {
    const first = await ingestCsv(db, "a.csv", snapshotCsv);
    const second = await ingestCsv(db, "a-again.csv", snapshotCsv);
    expect(second.casesCreated).toBe(0);
    expect(second.casesUpdated).toBe(200);
    expect(second.duplicateOfBatchId).toBe(first.batchId);
    expect(await count("cases")).toBe(200);
  });

  it("rejects in-file duplicates and invalid rows, and stores them for review", async () => {
    const r = await ingestCsv(db, "dirty.csv", toCsv(portfolio.dirty));
    const bad = portfolio.dirty.length - portfolio.snapshot.length;
    expect(r.rejected).toHaveLength(bad);
    expect(r.casesCreated).toBe(200);
    expect(await count("cases")).toBe(200);
    expect(await count("intake_rejections")).toBe(bad);
    expect(r.rejected.some((x) => /duplicate of row/.test(x.reason))).toBe(true);
  });

  it("a later snapshot updates existing cases and adds only new accounts", async () => {
    await ingestCsv(db, "a.csv", snapshotCsv);
    const next = await ingestCsv(db, "b.csv", toCsv(portfolio.nextSnapshot));
    const newAccounts = portfolio.nextSnapshot.filter(
      (r) => !portfolio.snapshot.some((s) => s.account_number === r.account_number),
    ).length;
    expect(next.casesCreated).toBe(newAccounts);
    expect(next.casesUpdated).toBe(portfolio.nextSnapshot.length - newAccounts);
    expect(await count("cases")).toBe(200 + newAccounts);

    const acc = portfolio.nextSnapshot[0]!;
    const row = await db.query<{ dpd: number; sma_bucket: string }>(
      `select la.dpd, c.sma_bucket::text from loan_accounts la join cases c on c.loan_account_id = la.id
        where la.account_number = $1`,
      [acc.account_number],
    );
    expect(row.rows[0]!.dpd).toBe(Number(acc.dpd));
  });

  it("an older snapshot never overwrites newer data", async () => {
    await ingestCsv(db, "b.csv", toCsv(portfolio.nextSnapshot));
    const old = await ingestCsv(db, "a.csv", snapshotCsv);
    const overlap = portfolio.snapshot.filter((s) =>
      portfolio.nextSnapshot.some((n) => n.account_number === s.account_number),
    ).length;
    expect(old.skipped).toHaveLength(overlap);
    expect(old.skipped[0]!.reason).toMatch(/older snapshot/);
  });

  it("never touches a case that is already paid, and never closes cases missing from a snapshot", async () => {
    await ingestCsv(db, "a.csv", snapshotCsv);
    const acc = portfolio.snapshot[0]!.account_number;
    await db.query(
      `update cases set status = 'paid' where loan_account_id = (select id from loan_accounts where account_number = $1)`,
      [acc],
    );
    const again = await ingestCsv(db, "a-again.csv", snapshotCsv);
    expect(again.skipped.map((s) => s.accountNumber)).toEqual([acc]);

    await ingestCsv(db, "b.csv", toCsv(portfolio.nextSnapshot));
    const closed = await db.query<{ n: number }>(
      "select count(*)::int as n from cases where status in ('paid','closed')",
    );
    expect(closed.rows[0]!.n).toBe(1); // only the one we marked; cured accounts stay open until payment is confirmed
  });

  it("the database itself refuses a second case for the same account", async () => {
    await ingestCsv(db, "a.csv", snapshotCsv);
    await expect(
      db.query(
        `insert into cases (loan_account_id, sma_bucket, is_default)
         select id, 'SMA_0', false from loan_accounts limit 1`,
      ),
    ).rejects.toThrow(/duplicate key|unique/i);
  });

  it("a failing file leaves the database unchanged", async () => {
    await expect(ingestCsv(db, "broken.csv", "account_number\nLN1")).rejects.toThrow();
    expect(await count("cases")).toBe(0);
    expect(await count("intake_batches")).toBe(0);
  });

  it("applies the default rule stored in settings", async () => {
    await db.query(
      `update app_settings set value = '{"missedEmisThreshold": 1, "npaDpdThreshold": 90}' where key = 'default_rule'`,
    );
    await ingestCsv(db, "a.csv", snapshotCsv);
    expect((await db.query<{ n: number }>("select count(*)::int as n from cases where not is_default")).rows[0]!.n)
      .toBe(0);
  });
});
