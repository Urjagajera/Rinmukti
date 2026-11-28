/**
 * Plays the Compliance Gate story on a throwaway in-memory database (your data is untouched):
 *   npm run gate:demo
 */
import { PGlite } from "@electric-sql/pglite";
import { formatIst, RULE_SOURCE, type ContactRequest } from "@rinmukti/core";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import { fromPglite } from "../client";
import {
  assignAgent, recordAgencyIntimation, recordMeeting, recordPause, requestContact, setContactPreference,
} from "../compliance";
import { readAuditLog, verifyAuditLog } from "../audit";
import { ingestCsv } from "../intake";
import { migrate } from "../migrate";

const ist = (s: string) => new Date(`${s.replace(" ", "T")}:00+05:30`);
const db = fromPglite(new PGlite());
await migrate(db);
await ingestCsv(db, "demo.csv", toCsv(generatePortfolio(50, 42, "2026-12-28").snapshot));

const c = (await db.query<Record<string, unknown>>(
  `select c.id, la.borrower_id, la.account_number, b.full_name, b.city from cases c
     join loan_accounts la on la.id = c.loan_account_id join borrowers b on b.id = la.borrower_id
    where c.channel = 'FIELD' order by c.priority_score desc limit 1`,
)).rows[0]!;
const caseId = Number(c.id);
const agencyId = Number((await db.query<{ id: number }>(
  `insert into recovery_agencies (name, phone, grievance_officer_name, grievance_officer_phone, grievance_officer_email)
   values ('Sahyog Recovery Services', '+910000000001', 'Grievance Officer', '+910000000002', 'grievance@example.com') returning id`,
)).rows[0]!.id);
const agentId = Number((await db.query<{ id: number }>(
  `insert into agents (agency_id, employee_code, full_name, phone, iibf_cert_no, iibf_valid_until, engaged_on)
   values ($1, 'AG-001', 'Field Agent One', '+910000000003', 'IIBF-DRA-0001', '2028-06-30', '2026-06-01') returning id`,
  [agencyId],
)).rows[0]!.id);

console.log(`Case #${caseId}: ${c.account_number} ${c.full_name} (${c.city})\n`);

async function attempt(label: string, req: ContactRequest, actor: string) {
  const r = await requestContact(db, caseId, req, actor);
  console.log(`${r.allowed ? "ALLOWED" : "BLOCKED"}  ${label}  [${formatIst(req.at)}]`);
  for (const ch of r.checks.filter((x) => !x.passed)) console.log(`   x ${ch.detail}\n     source: ${RULE_SOURCE[ch.rule]}`);
  if (r.nextAllowedAt) console.log(`   -> can retry at ${formatIst(r.nextAllowedAt)}`);
  console.log("");
}

const wa = (at: string): ContactRequest => ({ channel: "WHATSAPP", target: "BORROWER", at: ist(at) });
const homeVisit = (at: string): ContactRequest => ({ channel: "VISIT", target: "BORROWER", at: ist(at), agentId, place: "RESIDENCE" });

await attempt("WhatsApp reminder with payment link", wa("2027-01-04 19:05"), "system:nudges");
await attempt("WhatsApp reminder with payment link", wa("2027-01-05 08:00"), "system:nudges");
await attempt("Second WhatsApp the same day", wa("2027-01-05 16:00"), "system:nudges");
await attempt("Agent calls borrower's brother about the dues", { channel: "CALL", target: "THIRD_PARTY", at: ist("2027-01-05 11:00") }, "agent");

await assignAgent(db, caseId, agentId, "manager:1");
await setContactPreference(db, Number(c.borrower_id), { chosenPlace: "Shop, Market Yard", windowStart: "10:00", windowEnd: "17:00", source: "borrower_page" }, "borrower");
await attempt("Home visit by agency agent", homeVisit("2027-01-05 11:00"), `agent:${agentId}`);

await recordAgencyIntimation(db, caseId, { agencyId, channel: "SMS", sentAt: ist("2027-01-05 12:00") }, "system");
await recordMeeting(db, caseId, { scheduledAt: ist("2027-01-06 11:00"), outcome: "NO_SHOW" }, `agent:${agentId}`);
await recordMeeting(db, caseId, { scheduledAt: ist("2027-01-08 11:00"), outcome: "NO_SHOW" }, `agent:${agentId}`);
await attempt("Home visit after two missed meetings at the shop", homeVisit("2027-01-09 11:00"), `agent:${agentId}`);

await recordPause(db, caseId, { reason: "BEREAVEMENT", fromDate: "2027-01-10", untilDate: "2027-01-20", note: "Death in family" }, `agent:${agentId}`);
await attempt("Follow-up call", { channel: "CALL", target: "BORROWER", agentId, at: ist("2027-01-12 11:00") }, `agent:${agentId}`);

const log = await readAuditLog(db);
const check = await verifyAuditLog(db);
console.log(`Audit log: ${log.length} entries, chain ${check.ok ? "verified" : `BROKEN at ${check.brokenAt}`}`);
for (const e of log.slice(-4)) console.log(`  #${e.seq} ${e.action.padEnd(24)} ${e.hash.slice(0, 16)}... <- ${e.prevHash.slice(0, 16)}...`);
await db.close();
