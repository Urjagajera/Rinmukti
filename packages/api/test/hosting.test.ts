import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { fromPglite, migrate, mockGateway, postgresOptions, verifyMigrations } from "@rinmukti/db";
import { hostingSettings } from "../src/hosting";
import { createApp } from "../src/app";

const env = {
  K_SERVICE: "rinmukti", PORT: "8080", AUTH_SECRET: "x".repeat(32),
  PUBLIC_BASE_URL: "https://api.example.org/",
  SUPABASE_POOLER_URL: "postgresql://postgres.project:demo@aws-0-example.pooler.supabase.com:5432/postgres",
};

it("keeps local defaults and disables timers on request-based hosts", () => {
  expect(hostingSettings({ PORT: "" })).toMatchObject({ hosted: false, port: 8787, timers: true });
  expect(hostingSettings({ BACKGROUND_TIMERS: "off" }).timers).toBe(false);
  expect(hostingSettings(env)).toMatchObject({ hosted: true, port: 8080, timers: false, publicUrl: "https://api.example.org" });
});

it.each([
  { PUBLIC_BASE_URL: "http://example.org" }, { PUBLIC_BASE_URL: "https://user@example.org" },
  { PUBLIC_BASE_URL: "https://example.org/api" }, { PORT: "70000" },
  { AUTH_SECRET: "short" }, { SUPABASE_POOLER_URL: "" },
])("rejects unsafe hosted settings %#", change => {
  expect(() => hostingSettings({ ...env, ...change })).toThrow();
});

it("prefers a verified TLS session pooler with limited connections", () => {
  const options = postgresOptions({ ...env, SUPABASE_POOLER_URL: env.SUPABASE_POOLER_URL + "?sslmode=disable",
    DATABASE_URL: "postgresql://localhost/ignored" })!;
  expect(options.max).toBe(4);
  expect(new URL(options.connectionString).searchParams.get("sslmode")).toBe("verify-full");
  const root = new X509Certificate(readFileSync(new URL(options.connectionString).searchParams.get("sslrootcert")!));
  expect(root.subject).toContain("Supabase Root 2021 CA");
  expect(root.ca).toBe(true);
  expect(() => postgresOptions({ SUPABASE_POOLER_URL: env.SUPABASE_POOLER_URL.replace("5432", "6543") })).toThrow("5432");
  expect(postgresOptions({})).toBeNull();
});

it("checks schema without applying it, protects tables and reports database failure without details", async () => {
  const db = fromPglite(new PGlite());
  try {
    const app = createApp({ db, authSecret: new Uint8Array(32), gateway: mockGateway({ publicBaseUrl: env.PUBLIC_BASE_URL }) });
    await expect(verifyMigrations(db)).rejects.toThrow();
    expect((await app.request("/health")).status).toBe(200);
    const failed = await app.request("/ready");
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ ok: false });
    await migrate(db);
    await verifyMigrations(db);
    expect((await app.request("/ready")).status).toBe(200);
    expect((await db.query("select tablename from pg_tables where schemaname='public' and not rowsecurity")).rows).toEqual([]);
    await db.exec("delete from schema_migrations");
    await expect(verifyMigrations(db)).rejects.toThrow("Missing migrations");
  } finally {
    await db.close();
  }
});
