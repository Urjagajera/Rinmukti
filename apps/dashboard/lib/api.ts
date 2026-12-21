/** Rinmukti API base URL (one server owns the database; the dashboard reads everything through it). */
export const API_URL = (process.env.RINMUKTI_API_URL ?? "http://localhost:8787").replace(/\/$/, "");
