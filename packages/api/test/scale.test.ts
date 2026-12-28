import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { fromPglite, migrate } from "@rinmukti/db";
import { bookTotals, largeRegister } from "@rinmukti/seed";
import { measureScale } from "../src/scale";

it("M69: makes more than four years of bills with only the last months open, the same ones every time", () => {
  for (const shape of ["many", "few"] as const) {
    const rows = largeRegister(3000, shape, "2026-12-17");
    const t = bookTotals(rows, "2026-12-17");
    expect(t.bills).toBe(3000);
    expect(new Set(rows.map((r) => r.invoice_number)).size).toBe(3000);
    expect(rows[0]!.invoice_date < "2022-12-17").toBe(true);
    expect(rows.filter((r) => !r.paid_on).every((r) => r.invoice_date > "2026-06-01")).toBe(true);
    expect(t.buyers).toBe(shape === "few" ? 20 : 60);
    expect(t.open).toBeGreaterThan(40);
    expect(largeRegister(3000, shape, "2026-12-17")).toEqual(rows);
  }
});

it.each(["many", "few"] as const)("M69: every figure is right and nobody is contacted twice (%s buyers)", async (shape) => {
  const db = fromPglite(new PGlite());
  await migrate(db);
  const r = await measureScale(db, { bills: 600, shape, samples: 1 });
  expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  expect(r.checks).toHaveLength(6);
  await db.close();
}, 60_000);
