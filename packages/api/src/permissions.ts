/** M49: the permission each signed-in route needs. A route that is not listed is refused, so a new one cannot be forgotten. */
import type { Permission } from "@rinmukti/core";

const TABLE: Record<Permission, string[]> = {
  self: ["GET /me", "POST /me/pin", "POST /me/tour", "GET /me/devices", "POST /me/devices/:id/end", "POST /me/devices/end-others", "POST /me/signout", "POST /notices/read", "GET /me/alerts", "POST /me/alerts", "POST /me/alerts/keep", "POST /me/alerts/stop", "GET /notices/latest"],
  read: [
    "GET /overview", "GET /menu", "GET /receivables", "GET /search", "GET /buyers", "GET /buyers/:code", "GET /bills/:id", "GET /tasks", "GET /payments", "GET /payment-proofs", "GET /payment-proofs/:id/file",
    "GET /deliveries", "GET /cash-cycle", "GET /prediction", "GET /notices", "GET /calendar", "GET /disputes", "GET /proof/:id", "GET /installments",
    "GET /recovery", "GET /recovery/:id/pdf", "GET /buyers/:code/statement", "GET /buyers/:code/statement/pdf", "GET /voice", "GET /whatsapp",
    "GET /ask/chats", "GET /ask/chats/:id", "POST /ask/chats/:id/delete", "POST /ask/voice", "POST /ask", // answers about cash and credit are checked again in the handler
  ],
  bills: ["POST /bills", "POST /bills/:id/correct", "POST /bills/:id/payments", "POST /payments/:id/undo", "POST /payment-proofs/:id/verify", "POST /payment-proofs/:id/refuse", "POST /payments/statement/preview", "POST /payments/statement", "POST /invoices/scan", "POST /invoices/scan/review", "POST /invoices/preview", "POST /invoices/import", "GET /books", "POST /books/read", "POST /books/approve", "POST /books/settle"],
  contacts: ["POST /buyers", "POST /buyers/:code/contact", "POST /buyers/:code/details"],
  collect: ["GET /buyers/:code/access", "POST /buyers/:code/access", "POST /buyers/:code/access/:id/end", "POST /reminders/run", "POST /deliveries/:id/retry", "POST /tasks/:id/contact", "POST /tasks/:id/done", "POST /voice", "POST /whatsapp"],
  prepare: ["POST /proof", "POST /disputes/:id/review"], // resolving is checked again in the handler
  approve: ["POST /buyer-changes/:id", "GET /installments/:id/cash", "POST /installments/:id", "GET /installments/bills", "POST /installments", "POST /installments/:id/cancel"],
  accounts: ["GET /statements", "GET /statements/csv", "GET /buyers/:code/statement/csv"],
  // The briefing contains the cash outlook.
  cashRead: ["GET /cash", "GET /briefing"],
  cashWrite: ["POST /cash/balance", "POST /cash/outgoings", "POST /cash/outgoings/:id/paid", "POST /cash/outgoings/:id/remove", "POST /briefing/generate"],
  creditRead: ["GET /credit", "GET /credit/:code/order"],
  creditWrite: ["GET /buyers/:code/identity", "POST /buyers/:code/identity", "POST /buyers/:code/check-pan", "GET /buyers/:code/passport", "POST /reviews/:id", "POST /credit/:code"],
  rulesRead: ["GET /settings", "GET /integrations", "GET /setup", "GET /usage"],
  rulesWrite: ["POST /settings", "POST /setup", "POST /setup/preview", "POST /email", "POST /briefing/schedule", "POST /books/tally", "POST /books/zoho", "POST /books/zoho/finish", "POST /books/zoho/choose", "POST /books/practice", "POST /books/pause", "POST /books/disconnect", "POST /usage/limits", "POST /usage/plan", "POST /usage/practice"],
  team: ["GET /history", "GET /history/csv", "GET /team", "POST /team", "POST /team/:id", "POST /team/:id/pin", "POST /team/:id/remove", "POST /team/invites", "POST /team/invites/:id/cancel", "POST /recovery-code",
    "GET /data", "POST /data/export", "POST /data/deletion", "POST /data/deletion/cancel"],
};

const exact = new Map<string, Permission>();
const patterns: Array<[RegExp, Permission]> = [];
for (const [permission, routes] of Object.entries(TABLE) as Array<[Permission, string[]]>) {
  for (const route of routes) {
    if (route.includes(":")) patterns.push([new RegExp(`^${route.replace(/:\w+/g, "[^/]+")}$`), permission]);
    else exact.set(route, permission);
  }
}

/** The permission for a request under /api/owner, or null when the route is not listed. */
export function permissionFor(method: string, path: string): Permission | null {
  const route = `${method === "HEAD" ? "GET" : method} ${path.replace(/^\/api\/owner/, "")}`;
  return exact.get(route) ?? patterns.find(([pattern]) => pattern.test(route))?.[1] ?? null;
}
