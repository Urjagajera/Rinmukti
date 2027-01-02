import { expect, it } from "vitest";
import { preflight } from "../src/preflight";

const hosted = {
  DATABASE_URL: "postgres://demo:private-secret@db.example.org/db",
  AUTH_SECRET: "private-secret".repeat(4),
  PUBLIC_BASE_URL: "https://api.example.org",
  RINMUKTI_API_URL: "https://api.example.org/",
};
const failures = (env: NodeJS.ProcessEnv, cloud = false) =>
  preflight(env, cloud).filter(row => row.level === "fail").map(row => row.area);

it("passes an empty local environment and requires explicit hosted settings", () => {
  expect(preflight({}, false).every(row => row.level === "pass")).toBe(true);
  expect(failures({}, true)).toEqual(["API", "Database", "Dashboard"]);
  expect(failures(hosted, true)).toEqual([]);
  expect(preflight(hosted, true)).toContainEqual({ area: "Scheduler", level: "warn", message: "Manual runs only" });
});

it.each([
  [{ AUTH_SECRET: "short" }, "API"],
  [{ SCHEDULER_SECRET: hosted.AUTH_SECRET }, "API"],
  [{ RINMUKTI_API_URL: "https://other.example.org" }, "Dashboard"],
  [{ RINMUKTI_PUBLIC_URL: "https://api.example.org/path" }, "Dashboard"],
  [{ SUPABASE_POOLER_URL: "postgres://private-secret@db.example.org/db" }, "Database"],
  [{ REMINDERS_INTERVAL_MINUTES: "0" }, "Reminders"],
  [{ RAZORPAY_WEBHOOK_SECRET: "private-secret" }, "Payments"],
  [{ RAZORPAY_KEY_ID: "rzp_live_private-secret", RAZORPAY_KEY_SECRET: "private-secret", RAZORPAY_WEBHOOK_SECRET: "private-secret" }, "Payments"],
  [{ AI_PROVIDER: "private-secret" }, "Providers"],
  [{ ALERT_EMAIL: "private-secret" }, "Alerts"],
  [{ MONITOR_SECRET: hosted.AUTH_SECRET }, "Alerts"],
] as const)("flags invalid configuration without exposing values %#", (change, area) => {
  const env = { ...hosted, ...change };
  expect(failures(env, true)).toContain(area);
  expect(JSON.stringify(preflight(env, true))).not.toContain("private-secret");
});

it("blocks real Twilio calls during rehearsal even with valid credentials", () => {
  const env = { ...hosted, VOICE_PROVIDER: "twilio", ALLOW_PAID_PROVIDERS: "on",
    TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32), TWILIO_AUTH_TOKEN: "private-secret",
    TWILIO_ALLOWED_NUMBERS: "+919876543210", TWILIO_FROM_NUMBER: "+12025550100" };
  expect(failures(env, true)).toEqual(["Voice"]);
  expect(JSON.stringify(preflight(env, true))).not.toMatch(/private-secret|9876543210/);
});

it("distinguishes optional services from local mocks", () => {
  const result = preflight({ ...hosted, SCHEDULER_SECRET: "s".repeat(64), REMINDERS_SCHEDULE: "off",
    RAZORPAY_KEY_ID: "rzp_test_demo", RAZORPAY_KEY_SECRET: "secret", RAZORPAY_WEBHOOK_SECRET: "secret",
    AI_PROVIDER: "groq", GROQ_API_KEY: "secret" }, true);
  expect(result.filter(row => row.level === "warn").map(row => row.area))
    .toEqual(["Scheduler", "Reminders", "Database", "Payments", "Alerts", "Assistant"]);
  expect(result.some(row => row.level === "fail")).toBe(false);
});

it("checks the Books callback against the dashboard, independently of the API", () => {
  const books = { ...hosted, DASHBOARD_ORIGIN: "https://shop.example.org/",
    ZOHO_CLIENT_ID: "private-secret", ZOHO_CLIENT_SECRET: "private-secret",
    ZOHO_REDIRECT_URI: "https://shop.example.org/settings/books/zoho" };
  expect(failures(books, true)).toEqual([]);
  expect(preflight(books, true)).toContainEqual(expect.objectContaining({ area: "Zoho Books", level: "warn" }));
  for (const change of [
    { ZOHO_REGION: "unknown" }, { ZOHO_REDIRECT_URI: "https://shop.example.org/wrong" },
    { ZOHO_REDIRECT_URI: "http://localhost/settings/books/zoho" },
    { ZOHO_REDIRECT_URI: "https://api.example.org/settings/books/zoho" },
    { ZOHO_REDIRECT_URI: "https://shop.example.org/settings/books/zoho?code=private-secret" },
  ]) {
    const env = { ...books, ...change };
    expect(failures(env, true)).toEqual(["Zoho Books"]);
    expect(JSON.stringify(preflight(env, true))).not.toContain("private-secret");
  }
  expect(preflight({ ZOHO_CLIENT_ID: "private-secret" }, false)).toContainEqual(
    expect.objectContaining({ area: "Zoho Books", level: "warn" }));
});
