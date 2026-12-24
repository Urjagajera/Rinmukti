import { expect, it } from "vitest";
import { probeRelease } from "../src/releaseProbe";

const api = "https://api.example.org";
const dashboard = "https://app.example.org";
const login = (origin: string) => new Response(`<form data-api-origin="${origin}"><input name="pin">Sign in</form>`,
  { headers: { "content-type": "text/html; charset=utf-8" } });

it("uses only anonymous GETs to fixed routes and skips optional Cron", async () => {
  const calls: string[] = [];
  const report = await probeRelease(api + "/", dashboard, false, async (input, init) => {
    expect(init).toMatchObject({ method: "GET", credentials: "omit", redirect: "manual", cache: "no-store" });
    expect(init?.headers).toBeUndefined();
    const url = String(input);
    calls.push(url);
    if (url === dashboard + "/login") return login(api);
    if (url === api + "/api/owner/overview") return Response.json({ error: "unauthorized" }, { status: 401 });
    return Response.json({ ok: true });
  });
  expect(calls).toEqual([api + "/health", api + "/ready", api + "/api/owner/overview", dashboard + "/login"]);
  expect(report.ok).toBe(true);
  expect(report.findings.at(-1)?.level).toBe("warn");
});

it.each(["http://api.example.org", "https://user:secret@example.org", api + "/path", api + "?secret", ""])(
  "rejects malformed targets before any request %#", async target => {
    let requests = 0;
    const send = async () => { requests++; return Response.json({}); };
    await expect(probeRelease(api, target, true, send)).rejects.toThrow();
    await expect(probeRelease(target, dashboard, true, send)).rejects.toThrow();
    expect(requests).toBe(0);
  });

it("reports all failures without echoing bodies, redirect targets or exceptions", async () => {
  const report = await probeRelease(api, dashboard, true, async input => {
    switch (String(input)) {
      case api + "/health": return Response.redirect("https://secret.example.org");
      case api + "/ready": return Response.json({ ok: false, details: "secret" });
      case api + "/api/owner/overview": return Response.json({ records: "secret" });
      case dashboard + "/login": return login("https://secret.example.org");
      default: throw new Error("secret");
    }
  });
  expect(report.ok).toBe(false);
  expect(report.findings.filter(item => item.level === "fail")).toHaveLength(5);
  expect(JSON.stringify(report)).not.toContain("secret");
});
