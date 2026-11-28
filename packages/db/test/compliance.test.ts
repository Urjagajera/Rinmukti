import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import {
  assignAgent,
  fromPglite,
  ingestCsv,
  migrate,
  readAuditLog,
  recordAgencyIntimation,
  recordMeeting,
  recordPause,
  requestContact,
  setContactPreference,
  verifyAuditLog,
  type Db,
} from "../src";

const ist = (s: string) => new Date(`${s.replace(" ", "T")}:00+05:30`);
const portfolio = generatePortfolio(20, 3, "2026-12-28");

let pg: PGlite;
let db: Db;
let caseId: number;
let borrowerId: number;
let agentId: number;
let agencyId: number;

beforeEach(async () => {
  pg = new PGlite();
  db = fromPglite(pg);
  await migrate(db);
  await ingestCsv(db, "a.csv", toCsv(portfolio.snapshot));
  const c = await db.query<{ id: number; borrower_id: number }>(
    `select c.id, la.borrower_id from cases c join loan_accounts la on la.id = c.loan_account_id order by c.id limit 1`,
  );
  caseId = Number(c.rows[0]!.id);
  borrowerId = Number(c.rows[0]!.borrower_id);
  agencyId = Number((await db.query<{ id: number }>(
    `insert into recovery_agencies (name, phone, grievance_officer_name, grievance_officer_phone, grievance_officer_email)
     values ('Sahyog Recovery Services', '+910000000001', 'Grievance Officer', '+910000000002', 'grievance@example.com') returning id`,
  )).rows[0]!.id);
  agentId = Number((await db.query<{ id: number }>(
    `insert into agents (agency_id, employee_code, full_name, phone, iibf_cert_no, iibf_valid_until, engaged_on)
     values ($1, 'AG-001', 'Field Agent One', '+910000000003', 'IIBF-DRA-0001', '2028-06-30', '2026-06-01') returning id`,
    [agencyId],
  )).rows[0]!.id);
});

describe("requestContact", () => {
  it("allows a nudge in hours and records the attempt and an audit entry", async () => {
    const r = await requestContact(db, caseId, { channel: "SMS", target: "BORROWER", at: ist("2027-01-05 10:00") }, "system:nudges");
    expect(r.allowed).toBe(true);
    const audit = await readAuditLog(db, { entityType: "case", entityId: String(caseId) });
    expect(audit.at(-1)).toMatchObject({ action: "contact.allowed", seq: r.auditSeq });
  });

  it("blocks a 19:05 nudge, records why, and suggests 08:00 next day", async () => {
    const r = await requestContact(db, caseId, { channel: "WHATSAPP", target: "BORROWER", at: ist("2027-01-05 19:05") }, "system:nudges");
    expect(r.allowed).toBe(false);
    expect(r.blockedBy).toEqual(["CONTACT_HOURS"]);
    expect(r.nextAllowedAt?.toISOString()).toBe(ist("2027-01-06 08:00").toISOString());
    const att = await db.query<{ allowed: boolean; blocked_by: string[] }>(
      "select allowed, blocked_by from contact_attempts where id = $1",
      [r.attemptId],
    );
    expect(att.rows[0]).toEqual({ allowed: false, blocked_by: ["CONTACT_HOURS"] });
  });

  it("enforces the daily cap from recorded history, and blocked attempts don't use it up", async () => {
    const at = (t: string) => ({ channel: "SMS" as const, target: "BORROWER" as const, at: ist(`2027-01-05 ${t}`) });
    expect((await requestContact(db, caseId, at("07:00"), "s")).allowed).toBe(false);
    expect((await requestContact(db, caseId, at("09:00"), "s")).allowed).toBe(true);
    const third = await requestContact(db, caseId, at("15:00"), "s");
    expect(third.blockedBy).toEqual(["FREQUENCY_CAP"]);
  });

  it("concurrent requests cannot both slip under the cap", async () => {
    const req = { channel: "SMS" as const, target: "BORROWER" as const, at: ist("2027-01-05 10:00") };
    const results = await Promise.all([1, 2, 3].map(() => requestContact(db, caseId, req, "s")));
    expect(results.filter((r) => r.allowed)).toHaveLength(1);
  });

  it("the demo story: home visit blocked until the borrower misses two meetings at their chosen place", async () => {
    await assignAgent(db, caseId, agentId, "manager:1");
    await setContactPreference(db, borrowerId, { chosenPlace: "Shop, Market Yard", source: "borrower_page" }, "borrower");
    const visit = { channel: "VISIT" as const, target: "BORROWER" as const, agentId, place: "RESIDENCE" as const };

    const noNotice = await requestContact(db, caseId, { ...visit, at: ist("2027-01-05 11:00") }, `agent:${agentId}`);
    expect(noNotice.blockedBy).toEqual(["AGENCY_INTIMATION", "VISIT_PLACE"]);

    await recordAgencyIntimation(db, caseId, { agencyId, channel: "SMS", sentAt: ist("2027-01-05 12:00") }, "system");
    await recordMeeting(db, caseId, { scheduledAt: ist("2027-01-06 11:00"), outcome: "NO_SHOW" }, `agent:${agentId}`);
    const oneMiss = await requestContact(db, caseId, { ...visit, at: ist("2027-01-07 11:00") }, `agent:${agentId}`);
    expect(oneMiss.blockedBy).toEqual(["VISIT_PLACE"]);

    await recordMeeting(db, caseId, { scheduledAt: ist("2027-01-08 11:00"), outcome: "NO_SHOW" }, `agent:${agentId}`);
    const twoMiss = await requestContact(db, caseId, { ...visit, at: ist("2027-01-09 11:00") }, `agent:${agentId}`);
    expect(twoMiss.allowed).toBe(true);
  });

  it("an attended meeting resets the no-show count", async () => {
    await assignAgent(db, caseId, agentId, "m");
    await setContactPreference(db, borrowerId, { chosenPlace: "Shop", source: "agent" }, "a");
    await recordAgencyIntimation(db, caseId, { agencyId, channel: "SMS", sentAt: ist("2027-01-01 10:00") }, "s");
    for (const [d, o] of [["02", "NO_SHOW"], ["03", "ATTENDED"], ["04", "NO_SHOW"]] as const) {
      await recordMeeting(db, caseId, { scheduledAt: ist(`2027-01-${d} 11:00`), outcome: o }, "a");
    }
    const r = await requestContact(db, caseId,
      { channel: "VISIT", target: "BORROWER", agentId, place: "RESIDENCE", at: ist("2027-01-05 11:00") }, "a");
    expect(r.blockedBy).toEqual(["VISIT_PLACE"]);
  });

  it("honours preferred time and pauses stored in the database", async () => {
    await setContactPreference(db, borrowerId, { windowStart: "17:00", windowEnd: "18:30", source: "borrower_page" }, "b");
    const early = await requestContact(db, caseId, { channel: "CALL", target: "BORROWER", at: ist("2027-01-05 10:00") }, "s");
    expect(early.blockedBy).toEqual(["BORROWER_PREFERRED_TIME"]);
    expect(early.nextAllowedAt?.toISOString()).toBe(ist("2027-01-05 17:00").toISOString());

    await recordPause(db, caseId, { reason: "MARRIAGE", fromDate: "2027-01-05", untilDate: "2027-01-07" }, "agent:1");
    const paused = await requestContact(db, caseId, { channel: "CALL", target: "BORROWER", at: ist("2027-01-05 17:30") }, "s");
    expect(paused.blockedBy).toEqual(["SENSITIVE_OCCASION"]);
  });
});

describe("audit log", () => {
  it("chains every action and verifies", async () => {
    await requestContact(db, caseId, { channel: "SMS", target: "BORROWER", at: ist("2027-01-05 10:00") }, "s");
    await requestContact(db, caseId, { channel: "SMS", target: "BORROWER", at: ist("2027-01-05 20:00") }, "s");
    const log = await readAuditLog(db);
    expect(log.map((e) => e.action)).toEqual(["intake.batch", "contact.allowed", "contact.blocked"]);
    expect(log[1]!.prevHash).toBe(log[0]!.hash);
    expect(await verifyAuditLog(db)).toMatchObject({ ok: true, entries: 3 });
  });

  it("verifies long chains in numeric order (more than 10 entries)", async () => {
    for (let d = 1; d <= 12; d++) {
      const day = String(d).padStart(2, "0");
      await requestContact(db, caseId, { channel: "SMS", target: "BORROWER", at: ist(`2027-02-${day} 10:00`) }, "s");
    }
    const log = await readAuditLog(db);
    expect(log.map((e) => e.seq)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
    expect(await verifyAuditLog(db)).toMatchObject({ ok: true, entries: 13 });
  });

  it("the database refuses edits and deletes", async () => {
    await expect(db.query("update audit_log set actor = 'someone' where seq = 1")).rejects.toThrow(/append-only/);
    await expect(db.query("delete from audit_log where seq = 1")).rejects.toThrow(/append-only/);
  });

  it("detects tampering even by someone who bypasses the trigger", async () => {
    await requestContact(db, caseId, { channel: "SMS", target: "BORROWER", at: ist("2027-01-05 20:00") }, "s");
    await requestContact(db, caseId, { channel: "CALL", target: "BORROWER", at: ist("2027-01-05 10:00") }, "s");
    await pg.exec("alter table audit_log disable trigger audit_log_no_update");
    // Rewrite history: pretend the blocked 20:00 contact was allowed.
    await pg.exec(`update audit_log set action = 'contact.allowed' where seq = 2`);
    expect(await verifyAuditLog(db)).toMatchObject({ ok: false, brokenAt: 2, problem: "entry content was changed" });
  });

  it("detects a deleted entry at the end", async () => {
    await requestContact(db, caseId, { channel: "SMS", target: "BORROWER", at: ist("2027-01-05 10:00") }, "s");
    await pg.exec("alter table audit_log disable trigger audit_log_no_update");
    await pg.exec("delete from audit_log where seq = 2");
    expect(await verifyAuditLog(db)).toMatchObject({ ok: false, problem: "entries missing from the end of the log" });
  });
});
