/** Validate the hosted API before opening a DB connection. Development keeps LAN defaults. */
export function hostingSettings(env: NodeJS.ProcessEnv) {
  const hosted = env.NODE_ENV === "production" || Boolean(env.K_SERVICE);
  const port = Number(env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  const publicUrl = env.PUBLIC_BASE_URL?.replace(/\/$/, "");
  if (hosted) {
    if (!env.SUPABASE_POOLER_URL && !env.DATABASE_URL) throw new Error("Hosted API requires PostgreSQL");
    if (Buffer.byteLength(env.AUTH_SECRET?.trim() || "") < 32) throw new Error("AUTH_SECRET requires 32 or more bytes");
    const url = URL.parse(publicUrl || "");
    if (!url || url.protocol !== "https:" || url.origin !== publicUrl) {
      throw new Error("PUBLIC_BASE_URL must be the HTTPS API origin");
    }
  }
  if (env.SCHEDULER_SECRET && (!/^[A-Za-z0-9_-]{32,128}$/.test(env.SCHEDULER_SECRET) || env.SCHEDULER_SECRET === env.AUTH_SECRET)) {
    throw new Error("SCHEDULER_SECRET must be a separate 32–128 character URL-safe token");
  }
  // Cloud Run can suspend CPU between requests. Keep the local scheduler for development.
  // A public server takes new businesses only when someone decided so. Local development always does.
  const registration = env.ALLOW_REGISTRATION ? env.ALLOW_REGISTRATION === "on" : !hosted;
  return { hosted, port, publicUrl, registration, timers: !env.SCHEDULER_SECRET && !env.K_SERVICE && env.BACKGROUND_TIMERS !== "off" };
}
