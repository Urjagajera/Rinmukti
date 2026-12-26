/** Checks a running server from another machine, or acknowledges an incident. Exit code 1 means someone should look. */
import { parseArgs } from "node:util";
import { probeRelease } from "./releaseProbe";

const usage = 'Usage: MONITOR_SECRET=… npm run monitor -- --api https://api.example.org [--dashboard https://app.example.org] [--ack 3 --by "Name"]';
try {
  const { values } = parseArgs({ options: { api: { type: "string" }, dashboard: { type: "string" }, ack: { type: "string" }, by: { type: "string" } } });
  const url = URL.parse(values.api ?? "");
  const local = url?.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (!url || !(url.protocol === "https:" || local) || url.origin !== values.api!.replace(/\/$/, "") || !process.env.MONITOR_SECRET || (values.ack && !values.by)) throw new Error(usage);
  const post = (path: string, body: unknown) => fetch(url.origin + "/internal/monitor/" + path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(60_000), body: JSON.stringify(body),
    headers: { authorization: "Bearer " + process.env.MONITOR_SECRET, "content-type": "application/json" },
  }).catch(() => null);

  if (values.ack) {
    const res = await post(`incidents/${encodeURIComponent(values.ack)}/ack`, { by: values.by });
    const body = res?.ok ? ((await res.json()) as { acknowledgedBy: string }) : null;
    console.log(body ? `Incident ${values.ack} is with ${body.acknowledgedBy}.` : "No open incident with that number, or the server did not answer.");
    if (!body) process.exitCode = 1;
  } else {
    if (values.dashboard) {
      const probe = await probeRelease(url.origin, values.dashboard, false);
      for (const f of probe.findings) if (f.level === "fail") console.log(`[DOWN] ${f.area}: ${f.message}`);
      if (!probe.ok) process.exitCode = 1;
    }
    const res = await post("check", {});
    if (!res || ![200, 503].includes(res.status)) {
      console.log(res ? `[DOWN] Monitoring: HTTP ${res.status}` : "[DOWN] The API did not answer");
      process.exitCode = 1;
    } else {
      const { health, incidents } = (await res.json()) as { health: Record<string, string>; incidents: Array<{ id: number; component: string; openedAt: string; acknowledgedBy: string | null }> };
      for (const [component, state] of Object.entries(health)) console.log(`[${state.toUpperCase()}] ${component}`);
      for (const i of incidents) console.log(`Incident ${i.id}: ${i.component} since ${i.openedAt}, ${i.acknowledgedBy ? `with ${i.acknowledgedBy}` : "nobody on it yet"}`);
      if (incidents.length) process.exitCode = 1;
    }
  }
} catch (e) {
  console.error(e instanceof Error && e.message.startsWith("Usage") ? e.message : usage);
  process.exitCode = 2;
}
