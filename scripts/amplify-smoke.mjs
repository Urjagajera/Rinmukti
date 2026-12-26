// Build a clean monorepo snapshot without copying local dashboard or API secrets.
import { cpSync, mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { spawn, execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "rmk-amplify-"));
try {
  for (const path of ["package.json", "package-lock.json", "apps/dashboard", "packages"]) {
    cpSync(path, join(dir, path), { recursive: true,
      filter: source => !/(^|\/)(node_modules|\.next|\.amplify|\.env[^/]*|.*\.tsbuildinfo|next-env\.d\.ts)$/.test(source) });
  }
  const cwd = join(dir, "apps/dashboard");
  const { deploy } = JSON.parse(readFileSync(join(cwd, "amplify.jsonc"), "utf8"));
  const api = "https://api.example.invalid";
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, RINMUKTI_API_URL: api,
    NEXT_TELEMETRY_DISABLED: "1", npm_config_prefer_offline: "true" };
  for (const command of [deploy.install, deploy.build]) {
    execFileSync("sh", ["-ec", command], { cwd, env, stdio: "inherit" });
  }
  const output = join(cwd, deploy.output_directory);
  const server = join(output, "compute/default/apps/dashboard/server.cjs");
  if (!existsSync(join(output, "deployment-manifest.json")) || !readFileSync(server, "utf8").includes(api)) {
    throw new Error("Amplify server package is missing the dashboard API origin");
  }
  const isolated = mkdtempSync(join(tmpdir(), "rmk-server-"));
  try {
    cpSync(join(output, "compute/default"), isolated, { recursive: true });
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const endpoint = "127.0.0.1:" + socket.address().port;
    socket.close();
    await once(socket, "close");
    const serverProcess = spawn(process.execPath, ["index.js"], {
      cwd: isolated, stdio: "inherit", env: { ...env, AWS_LAMBDA_HTTP_ENDPOINT: endpoint },
    });
    const closed = once(serverProcess, "close");
    try {
      let ready = false;
      for (let i = 0; i < 40 && serverProcess.exitCode === null; i++) {
        const res = await fetch("http://" + endpoint + "/login", { signal: AbortSignal.timeout(5000) }).catch(() => null);
        const html = res?.ok ? await res.text() : "";
        if (html.includes("Sign in") && html.includes(`data-api-origin="${api}"`)) {
          ready = true;
          break;
        }
        await pause(250);
      }
      if (!ready) throw new Error("Packaged login page failed");
      const intro = await fetch("http://" + endpoint + "/", { signal: AbortSignal.timeout(8000) });
      if (!intro.ok || new URL(intro.url).pathname !== "/welcome") throw new Error("A signed-out visitor did not reach the introduction");
      const signedIn = await fetch("http://" + endpoint + "/", { redirect: "manual", headers: { cookie: "rmk_owner=x" }, signal: AbortSignal.timeout(8000) });
      if (signedIn.headers.get("location")?.includes("/welcome")) throw new Error("A signed-in owner was sent to the introduction");
      for (const file of ["/sw.js", "/offline.html", "/manifest.webmanifest", "/icons/192.png"]) {
        const path = [join(output, "static", file), join(output, "compute/default/apps/dashboard/public", file)].find(existsSync);
        const res = path ? null : await fetch("http://" + endpoint + file, { redirect: "manual", signal: AbortSignal.timeout(8000) });
        if (!path && !res.ok) throw new Error("Missing for the home screen version: " + file);
      }
      console.log("Amplify adapter, public API configuration, login page and introduction passed.");
    } finally {
      serverProcess.kill();
      await closed;
    }
  } finally {
    rmSync(isolated, { recursive: true, force: true });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
