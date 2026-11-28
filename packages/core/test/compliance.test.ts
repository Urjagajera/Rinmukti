import { describe, expect, it } from "vitest";
import {
  DEFAULT_COMPLIANCE_POLICY,
  evaluateContact,
  formatIst,
  type AgentInfo,
  type ComplianceContext,
  type ContactRequest,
} from "../src";

/** "2027-01-05 19:05" in India Standard Time */
const ist = (s: string) => new Date(`${s.replace(" ", "T")}:00+05:30`);

const ctx = (over: Partial<ComplianceContext> = {}): ComplianceContext => ({
  caseStatus: "open",
  borrowerState: "Gujarat",
  assignedAgentId: null,
  agent: null,
  preferredWindow: null,
  hasChosenPlace: false,
  consecutiveNoShowsAtChosenPlace: 0,
  borrowerAuthorisations: [],
  activePauses: [],
  agencyIntimationSentAt: null,
  recentContacts: [],
  ...over,
});
const sms = (at: string, over: Partial<ContactRequest> = {}): ContactRequest => ({
  channel: "SMS",
  target: "BORROWER",
  at: ist(at),
  ...over,
});
const agencyAgent: AgentInfo = {
  id: 7, active: true, agencyId: 3, agencyActive: true, iibfValidUntil: "2028-06-30", engagedOn: "2026-05-01",
};
/** Agency agent, assigned, borrower informed two days earlier. */
const fieldCtx = (over: Partial<ComplianceContext> = {}) =>
  ctx({ agent: agencyAgent, assignedAgentId: 7, agencyIntimationSentAt: ist("2027-01-03 10:00"), ...over });
const visit = (at: string, over: Partial<ContactRequest> = {}): ContactRequest => ({
  channel: "VISIT", target: "BORROWER", at: ist(at), agentId: 7, place: "CHOSEN_PLACE", ...over,
});

describe("contact hours (08:00-19:00 IST)", () => {
  it("allows a nudge at 10:00", () => {
    const d = evaluateContact(sms("2027-01-05 10:00"), ctx());
    expect(d.allowed).toBe(true);
    expect(d.nextAllowedAt).toBeNull();
  });

  it("blocks at 19:05 and offers 08:00 next morning", () => {
    const d = evaluateContact(sms("2027-01-05 19:05"), ctx());
    expect(d.allowed).toBe(false);
    expect(d.blockedBy).toEqual(["CONTACT_HOURS"]);
    expect(formatIst(d.nextAllowedAt!)).toBe("2027-01-06 08:00 IST");
  });

  it("blocks at 07:30 and offers 08:00 the same day", () => {
    expect(formatIst(evaluateContact(sms("2027-01-05 07:30"), ctx()).nextAllowedAt!)).toBe("2027-01-05 08:00 IST");
  });

  it("treats 19:00:00 as inside and 19:00:30 as outside", () => {
    expect(evaluateContact(sms("2027-01-05 19:00"), ctx()).allowed).toBe(true);
    const late = { ...sms("2027-01-05 19:00"), at: new Date(ist("2027-01-05 19:00").getTime() + 30_000) };
    expect(evaluateContact(late, ctx()).allowed).toBe(false);
  });

  it("allows outside hours when the borrower expressly asked for that time", () => {
    const d = evaluateContact(sms("2027-01-05 19:30"), ctx({
      borrowerAuthorisations: [{ from: ist("2027-01-05 19:15"), to: ist("2027-01-05 20:00") }],
    }));
    expect(d.allowed).toBe(true);
    expect(d.checks.find((c) => c.rule === "CONTACT_HOURS")!.detail).toMatch(/expressly asked/);
  });
});

describe("borrower's own choices", () => {
  it("honours a preferred time window and offers its start", () => {
    const d = evaluateContact(sms("2027-01-05 10:00"), ctx({ preferredWindow: { start: "11:00", end: "13:00" } }));
    expect(d.blockedBy).toEqual(["BORROWER_PREFERRED_TIME"]);
    expect(formatIst(d.nextAllowedAt!)).toBe("2027-01-05 11:00 IST");
  });

  it("blocks a home visit when the borrower chose a place and has not missed meetings", () => {
    const d = evaluateContact(visit("2027-01-05 11:00", { place: "RESIDENCE" }), fieldCtx({ hasChosenPlace: true }));
    expect(d.blockedBy).toEqual(["VISIT_PLACE"]);
    expect(d.checks.find((c) => c.rule === "VISIT_PLACE")!.detail).toMatch(/needs 2 successive no-shows \(has 0\)/);
    expect(d.nextAllowedAt).toBeNull();
  });

  it("allows the home visit after 2 successive no-shows at the chosen place", () => {
    const d = evaluateContact(visit("2027-01-05 11:00", { place: "RESIDENCE" }),
      fieldCtx({ hasChosenPlace: true, consecutiveNoShowsAtChosenPlace: 2 }));
    expect(d.allowed).toBe(true);
  });

  it("allows a home visit when no place was chosen", () => {
    expect(evaluateContact(visit("2027-01-05 11:00", { place: "RESIDENCE" }), fieldCtx()).allowed).toBe(true);
  });
});

describe("who may be contacted, and when not", () => {
  it("never discusses dues with third parties", () => {
    const d = evaluateContact(sms("2027-01-05 10:00", { channel: "CALL", target: "THIRD_PARTY" }), ctx());
    expect(d.blockedBy).toEqual(["BORROWER_OR_GUARANTOR_ONLY"]);
    expect(d.nextAllowedAt).toBeNull();
  });

  it("allows the guarantor", () => {
    expect(evaluateContact(sms("2027-01-05 10:00", { target: "GUARANTOR" }), ctx()).allowed).toBe(true);
  });

  it("pauses contact during a bereavement", () => {
    const d = evaluateContact(sms("2027-01-05 10:00"), ctx({ activePauses: [{ reason: "BEREAVEMENT", until: "2027-01-15" }] }));
    expect(d.blockedBy).toEqual(["SENSITIVE_OCCASION"]);
    expect(d.checks.find((c) => c.rule === "SENSITIVE_OCCASION")!.detail).toBe("Contact paused until 2027-01-15 (bereavement)");
  });

  it("holds contact on a disputed case, and stops on a paid case", () => {
    expect(evaluateContact(sms("2027-01-05 10:00"), ctx({ caseStatus: "disputed" })).blockedBy).toEqual(["DISPUTE_HOLD"]);
    expect(evaluateContact(sms("2027-01-05 10:00"), ctx({ caseStatus: "paid" })).blockedBy).toEqual(["CASE_OPEN"]);
  });
});

describe("frequency caps (lender policy)", () => {
  it("allows one SMS a day and offers tomorrow 08:00 for the second", () => {
    const d = evaluateContact(sms("2027-01-05 15:00"), ctx({ recentContacts: [{ channel: "SMS", at: ist("2027-01-05 09:00") }] }));
    expect(d.blockedBy).toEqual(["FREQUENCY_CAP"]);
    expect(formatIst(d.nextAllowedAt!)).toBe("2027-01-06 08:00 IST");
  });

  it("counts per channel: an SMS today does not block a call", () => {
    const d = evaluateContact(sms("2027-01-05 15:00", { channel: "CALL" }), ctx({ recentContacts: [{ channel: "SMS", at: ist("2027-01-05 09:00") }] }));
    expect(d.allowed).toBe(true);
  });

  it("applies the weekly limit", () => {
    const recent = ["2027-01-01", "2027-01-02", "2027-01-03"].map((d) => ({ channel: "SMS" as const, at: ist(`${d} 10:00`) }));
    const d = evaluateContact(sms("2027-01-05 10:00"), ctx({ recentContacts: recent }));
    expect(d.checks.find((c) => c.rule === "FREQUENCY_CAP")!.detail).toMatch(/limit 3\/week/);
    // Rolling 7 days: the 1 Jan 10:00 SMS counts until 8 Jan 10:00, so the next morning slot is 9 Jan.
    expect(formatIst(d.nextAllowedAt!)).toBe("2027-01-09 08:00 IST");
  });
});

describe("agents", () => {
  it("only the assigned, active agent may contact", () => {
    const d = evaluateContact(visit("2027-01-05 11:00"), fieldCtx({ assignedAgentId: 99 }));
    expect(d.blockedBy).toEqual(["AGENT_AUTHORISED"]);
  });

  it("needs the agency's details sent before the first visit, with 24h notice", () => {
    expect(evaluateContact(visit("2027-01-05 11:00"), fieldCtx({ agencyIntimationSentAt: null })).blockedBy)
      .toEqual(["AGENCY_INTIMATION"]);
    expect(evaluateContact(visit("2027-01-05 11:00"), fieldCtx({ agencyIntimationSentAt: ist("2027-01-05 09:00") })).blockedBy)
      .toEqual(["AGENCY_INTIMATION"]);
    expect(evaluateContact(visit("2027-01-05 11:00"), fieldCtx({ agencyIntimationSentAt: ist("2027-01-04 10:59") })).allowed)
      .toBe(true);
  });

  it("a call needs the details sent first, but no 24h notice", () => {
    const d = evaluateContact(visit("2027-01-05 11:00", { channel: "CALL", place: undefined }),
      fieldCtx({ agencyIntimationSentAt: ist("2027-01-05 10:59") }));
    expect(d.allowed).toBe(true);
  });

  it("applies the IIBF certificate rule from 1 Jan 2027, with a one-year window for existing agents", () => {
    const noCert = { ...agencyAgent, iibfValidUntil: null };
    expect(evaluateContact(visit("2027-01-05 11:00"), fieldCtx({ agent: noCert })).allowed).toBe(true); // existing agent, grace
    expect(evaluateContact(visit("2026-12-20 11:00"), fieldCtx({ agent: noCert, agencyIntimationSentAt: ist("2026-12-18 10:00") })).allowed)
      .toBe(true); // rule not yet in force
    expect(evaluateContact(visit("2027-01-05 11:00"), fieldCtx({ agent: { ...noCert, engagedOn: "2027-01-02" } })).blockedBy)
      .toEqual(["AGENT_CERTIFIED"]); // new agent
    expect(evaluateContact(visit("2028-01-03 11:00"), fieldCtx({ agent: noCert, agencyIntimationSentAt: ist("2028-01-01 10:00") })).blockedBy)
      .toEqual(["AGENT_CERTIFIED"]); // grace over
    expect(evaluateContact(visit("2028-07-01 11:00"), fieldCtx({ agencyIntimationSentAt: ist("2028-06-28 10:00") })).blockedBy)
      .toEqual(["AGENT_CERTIFIED"]); // certificate expired
  });

  it("the lender's own employees skip agency-only rules", () => {
    const staff = { ...agencyAgent, agencyId: null, iibfValidUntil: null, engagedOn: "2027-01-02" };
    const d = evaluateContact(visit("2027-01-05 11:00"), ctx({ agent: staff, assignedAgentId: 7 }));
    expect(d.allowed).toBe(true);
    expect(d.checks.map((c) => c.rule)).not.toContain("AGENCY_INTIMATION");
    expect(d.checks.map((c) => c.rule)).not.toContain("AGENT_CERTIFIED");
  });
});

describe("state rule packs", () => {
  it("visits in Karnataka need manager approval", () => {
    const d = evaluateContact(visit("2027-01-05 11:00"), fieldCtx({ borrowerState: "Karnataka" }));
    expect(d.blockedBy).toEqual(["STATE_RULES"]);
    expect(evaluateContact(visit("2027-01-05 11:00", { managerApprovalId: 5 }), fieldCtx({ borrowerState: "Karnataka" })).allowed)
      .toBe(true);
  });
  it("Gujarat has no extra pack", () => {
    expect(evaluateContact(visit("2027-01-05 11:00"), fieldCtx()).checks.map((c) => c.rule)).not.toContain("STATE_RULES");
  });
});

describe("decision shape", () => {
  it("evaluates every rule and reports all failures with their source", () => {
    const d = evaluateContact(
      visit("2027-01-05 20:00", { place: "RESIDENCE", agentId: 7 }),
      fieldCtx({ assignedAgentId: 1, hasChosenPlace: true, activePauses: [{ reason: "MEDICAL_EMERGENCY", until: "2027-01-08" }] }),
    );
    expect(d.blockedBy).toEqual(["CONTACT_HOURS", "SENSITIVE_OCCASION", "AGENT_AUTHORISED", "VISIT_PLACE"]);
    expect(d.checks.every((c) => c.source.length > 0)).toBe(true);
    expect(d.nextAllowedAt).toBeNull(); // not only a timing problem
  });

  it("uses the configured contact hours", () => {
    const policy = { ...DEFAULT_COMPLIANCE_POLICY, contactHours: { start: "09:00", end: "18:00" } };
    expect(evaluateContact(sms("2027-01-05 18:30"), ctx(), policy).allowed).toBe(false);
  });
});
