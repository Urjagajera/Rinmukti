import { zohoConfig } from "./books";
import { postgresOptions } from "@rinmukti/db";
import { hostingSettings } from "./hosting";
import { emailConfig } from "./email";
import { monitorSecret } from "./monitor";
import { EMAIL_ADDRESS } from "@rinmukti/db";
import { providerConfig } from "./providerConfig";

export type Finding = { area: string; level: "pass" | "warn" | "fail"; message: string };

// Inspect configuration only. Findings must never include input values or connection errors.
export function preflight(env: NodeJS.ProcessEnv, hosted: boolean): Finding[] {
  const findings: Finding[] = [];
  const report = (area: string, level: Finding["level"], message: string) =>
    findings.push({ area, level, message });
  const target = hosted ? { ...env, NODE_ENV: "production", K_SERVICE: "preflight" } : env;
  try {
    const settings = hostingSettings(target);
    report("API", "pass", settings.hosted ? "Hosted settings valid" : "Development settings valid");
    if (env.SCHEDULER_SECRET) {
      report("Scheduler", "warn", "External trigger configured. Verify Cron and job completion separately.");
    } else if (settings.timers) {
      report("Scheduler", "pass", "Local timers enabled");
    } else {
      report("Scheduler", "warn", "Manual runs only");
    }
  } catch (error) {
    // hostingSettings uses fixed validation messages.
    report("API", "fail", (error as Error).message);
  }
  if (env.REMINDERS_SCHEDULE === "off") report("Reminders", "warn", "Scheduled buyer contact disabled");
  else if (env.REMINDERS_SCHEDULE) report("Reminders", "warn", "Only off disables scheduled buyer contact");
  if (env.REMINDERS_INTERVAL_MINUTES && !(Number.isFinite(Number(env.REMINDERS_INTERVAL_MINUTES)) &&
      Number(env.REMINDERS_INTERVAL_MINUTES) >= 1)) {
    report("Reminders", "fail", "Set REMINDERS_INTERVAL_MINUTES to at least one minute");
  }
  try {
    const pg = postgresOptions(env);
    if (!pg && (hosted || env.K_SERVICE || env.NODE_ENV === "production")) {
      report("Database", "fail", "Set SUPABASE_POOLER_URL or DATABASE_URL");
    } else if (pg) {
      report("Database", "warn", "PostgreSQL selected. Confirm the target before running migrations or seeding.");
    } else {
      report("Database", "pass", "Local PGlite selected");
    }
  } catch {
    report("Database", "fail", "Check PostgreSQL URL and Supabase session pooler host and port");
  }
  const bookKeys = [env.ZOHO_CLIENT_ID, env.ZOHO_CLIENT_SECRET, env.ZOHO_REDIRECT_URI].filter(v => v?.trim());
  if (bookKeys.length && bookKeys.length < 3) {
    report("Zoho Books", "warn", "Incomplete OAuth settings. Zoho Books is disabled.");
  } else if (bookKeys.length === 3) {
    try {
      const url = new URL(zohoConfig(env)!.redirect);
      const dashboard = env.DASHBOARD_ORIGIN?.trim().replace(/\/$/, "");
      if (url.username || url.password || url.search || url.hash ||
          (hosted && (url.protocol !== "https:" || (dashboard && url.origin !== dashboard)))) {
        report("Zoho Books", "fail", "Use the dashboard callback without credentials, query or fragment. Hosted callbacks require HTTPS.");
      } else {
        report("Zoho Books", "warn", "Callback configured. Verify OAuth registration and read-only sync separately.");
      }
    } catch {
      report("Zoho Books", "fail", "Check ZOHO_REGION and ZOHO_REDIRECT_URI against the dashboard callback.");
    }
  }

  if (hosted) {
    const origin = (value?: string) => {
      const url = URL.parse(value ?? "");
      return url?.protocol === "https:" && url.origin === value?.replace(/\/$/, "") ? url.origin : undefined;
    };
    const api = origin(env.RINMUKTI_API_URL);
    if (!api || api !== origin(env.PUBLIC_BASE_URL)) {
      report("Dashboard", "fail", "Set RINMUKTI_API_URL to the PUBLIC_BASE_URL HTTPS origin for this demo");
    } else if (env.RINMUKTI_PUBLIC_URL && !origin(env.RINMUKTI_PUBLIC_URL)) {
      report("Dashboard", "fail", "RINMUKTI_PUBLIC_URL must be an HTTPS origin");
    } else report("Dashboard", "pass", "Dashboard and API origins agree");
  }
  const keys = [env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET];
  if (keys.some(Boolean) && !keys.every(value => value?.trim())) {
    report("Payments", "fail", "Supply all three Razorpay settings or clear them for mock checkout");
  } else if (keys[0] && !keys[0].startsWith("rzp_test_")) {
    report("Payments", "fail", "Live payments are unsafe for the demo. Use test keys or mock checkout.");
  } else report("Payments", keys[0] ? "warn" : "pass", keys[0] ? "Razorpay test mode" : "Mock checkout");
  try {
    const email = emailConfig(env);
    report("Email", email ? "warn" : "pass", !email ? "Reminders are only recorded"
      : `Real email enabled for ${email.everyone ? "every buyer" : "approved addresses"}.${email.webhookSecret ? "" : " Delivery reports are off without RESEND_WEBHOOK_SECRET."}`);
  } catch (error) {
    report("Email", "fail", (error as Error).message);
  }
  try {
    monitorSecret(env);
    const to = env.ALERT_EMAIL?.trim();
    const email = (env.EMAIL_PROVIDER?.trim() || "off") !== "off";
    if (to && !EMAIL_ADDRESS.test(to)) report("Alerts", "fail", "ALERT_EMAIL must be one email address");
    else report("Alerts", to ? (email ? "pass" : "warn") : hosted ? "warn" : "pass", to && email ? "The operator gets problem and recovery emails"
      : to ? "ALERT_EMAIL needs EMAIL_PROVIDER. Problems are only written to the log." : hosted ? "Set ALERT_EMAIL. Problems are only written to the log." : "Problems are written to the log");
  } catch (error) {
    report("Alerts", "fail", (error as Error).message);
  }
  try {
    const config = providerConfig(env);
    report("Voice", config.voice === "twilio" ? "fail" : "pass",
      config.voice === "twilio" ? "Real calls enabled. Select simulated voice and disable speech for rehearsal." : "Simulated calls");
    report("Assistant", config.aiRoute.length ? "warn" : "pass",
      config.aiRoute.length ? "External AI configured. Check data sharing and cost before use." : "Local rules");
    if (config.paid) report("Providers", "warn", "Paid provider permission enabled");
  } catch (error) {
    report("Providers", "fail", (error as Error).message);
  }
  return findings;
}
