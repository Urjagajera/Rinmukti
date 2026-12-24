import type { Finding } from "./preflight";

function httpsOrigin(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.origin !== value.replace(/\/$/, "")) {
    throw new Error("Expected a public HTTPS origin without credentials, path, query or fragment");
  }
  return url.origin;
}

async function readBody(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return text + decoder.decode();
      size += part.value.byteLength;
      if (size > 1_000_000) throw new Error("Response too large");
      text += decoder.decode(part.value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

/** Explicit targets only. Never read .env, forward cookies, follow redirects or invoke the tick. */
export async function probeRelease(apiUrl: string, dashboardUrl: string, scheduler: boolean, request = fetch) {
  const api = httpsOrigin(apiUrl);
  const dashboard = httpsOrigin(dashboardUrl);
  async function check(area: string, url: string, expected: number, matches: (body: string) => boolean,
    hint: string, html = false): Promise<Finding> {
    try {
      const response = await request(url, {
        method: "GET", redirect: "manual", credentials: "omit", cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const kind = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (response.status !== expected || kind !== (html ? "text/html" : "application/json")) {
        await response.body?.cancel();
        return { area, level: "fail", message: `HTTP ${response.status}. ${hint}` };
      }
      const body = await readBody(response);
      if (!matches(body)) return { area, level: "fail", message: hint };
      return { area, level: "pass", message: `HTTP ${expected} and expected response` };
    } catch {
      return { area, level: "fail", message: "Request failed or response unreadable. " + hint };
    }
  }
  const healthy = (body: string) => JSON.parse(body)?.ok === true;
  const checks = [
    check("API", api + "/health", 200, healthy, "Check API availability."),
    check("Database", api + "/ready", 200, healthy, "Check database connectivity and deployment migrations."),
    check("Owner access", api + "/api/owner/overview", 401, body => JSON.parse(body)?.error === "unauthorized",
      "Check the unauthenticated owner route."),
    check("Dashboard", dashboard + "/login", 200, body =>
      body.includes(`data-api-origin="${api}"`) && body.includes('name="pin"') && body.includes("Sign in"),
      "Verify the M38 login page and rebuild with the correct RINMUKTI_API_URL.", true),
  ];
  if (scheduler) checks.push(check("Scheduler", api + "/health/scheduler", 200, healthy,
    "Check M38 deployment, external scheduler settings and recent Cron results."));
  const findings = await Promise.all(checks);
  if (!scheduler) findings.push({ area: "Scheduler", level: "warn", message: "Skipped. Use --scheduler if Cron is enabled." });
  return { ok: findings.every(item => item.level !== "fail"), findings };
}
