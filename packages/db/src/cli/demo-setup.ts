/**
 * Prepares the local database for an agent-app demo:
 *   npm run demo:setup                       (keeps existing data, adds what's missing)
 *   npm run demo:setup -- --near 22.56,72.93 (moves each agent's top 3 borrowers near this point,
 *                                             so a check-in from where you are shows "near the address")
 *   npm run demo:setup -- --simulate-activity (adds a week of visits, contacts and payments, made through
 *                                             the real gate, check-in and gateway code, for dashboard demos)
 * Agents, managers and PINs come from demo/agents.json.
 */
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { generatePortfolio, toCsv } from "@rinmukti/seed";
import { appendAudit } from "../audit";
import { connect } from "../client";
import { recordAgencyIntimation, setContactPreference } from "../compliance";
import { hashPin } from "../field";
import { simulateActivity, simulatePromises } from "./simulate-activity";
import { ingestCsv } from "../intake";
import { migrate } from "../migrate";

interface DemoConfig {
  agency: { name: string; phone: string; grievanceOfficerName: string; grievanceOfficerPhone: string; grievanceOfficerEmail: string };
  agents: Array<{ employeeCode: string; fullName: string; pin: string; branch: string; agency: boolean; iibfValidUntil: string | null; engagedOn: string }>;
  casesPerAgent: number;
  managers?: Array<{ employeeCode: string; fullName: string; pin: string; role: string; branch: string | null }>;
}

const { values } = parseArgs({
  options: { near: { type: "string" }, "simulate-activity": { type: "boolean", default: false } },
});
const cfg = JSON.parse(await readFile("demo/agents.json", "utf8")) as DemoConfig;
const db = await connect();

try {
  await migrate(db);
  const existing = await db.query<{ n: number }>("select count(*)::int as n from cases");
  if (existing.rows[0]!.n === 0) {
    const r = await ingestCsv(db, "demo_portfolio.csv", toCsv(generatePortfolio(500, 42, "2026-11-28").snapshot));
    console.log(`Loaded demo portfolio: ${r.casesCreated} cases`);
  }

  const agencyRow = await db.query<{ id: number }>("select id from recovery_agencies where name = $1", [cfg.agency.name]);
  const agencyId = agencyRow.rows[0]
    ? Number(agencyRow.rows[0].id)
    : Number((await db.query<{ id: number }>(
        `insert into recovery_agencies (name, phone, grievance_officer_name, grievance_officer_phone, grievance_officer_email)
         values ($1, $2, $3, $4, $5) returning id`,
        [cfg.agency.name, cfg.agency.phone, cfg.agency.grievanceOfficerName, cfg.agency.grievanceOfficerPhone, cfg.agency.grievanceOfficerEmail],
      )).rows[0]!.id);

  const near = values.near?.split(",").map(Number);
  if (near && (near.length !== 2 || near.some((x) => !Number.isFinite(x)))) throw new Error("--near must be lat,lng");

  for (const [i, a] of cfg.agents.entries()) {
    const agent = await db.query<{ id: number }>(
      `insert into agents (agency_id, branch_id, employee_code, full_name, phone, iibf_cert_no, iibf_valid_until, engaged_on, pin_hash)
       values ($1, (select id from branches where code = $2), $3, $4, $5, $6, $7, $8, $9)
       on conflict (employee_code) do update set pin_hash = excluded.pin_hash, active = true
       returning id`,
      [a.agency ? agencyId : null, a.branch, a.employeeCode, a.fullName, `+91000000010${i}`,
       a.iibfValidUntil ? `IIBF-DRA-${a.employeeCode}` : null, a.iibfValidUntil, a.engagedOn, hashPin(a.pin)],
    );
    const agentId = Number(agent.rows[0]!.id);

    const already = await db.query<{ n: number }>("select count(*)::int as n from cases where assigned_agent_id = $1", [agentId]);
    if (already.rows[0]!.n === 0) {
      // Simple demo assignment: the branch's highest-priority field cases. Real allocation (pin code,
      // DPD bucket, workload) is a later module.
      const picked = await db.query<{ id: number; borrower_id: number }>(
        `select c.id, la.borrower_id from cases c join loan_accounts la on la.id = c.loan_account_id
           join branches br on br.id = la.branch_id
          where br.code = $1 and c.channel = 'FIELD' and c.assigned_agent_id is null and c.status not in ('paid','closed')
          order by c.priority_score desc limit $2`,
        [a.branch, cfg.casesPerAgent],
      );
      await db.transaction(async (tx) => {
        for (const p of picked.rows) {
          await tx.query("update cases set assigned_agent_id = $2 where id = $1", [p.id, agentId]);
          await appendAudit(tx, { actor: "system:demo-setup", action: "case.assigned", entityType: "case", entityId: Number(p.id), payload: { agentId } });
        }
      });
      // Agency agents: borrower already told about the agency for all but the last two cases,
      // so the app can show both an allowed visit and a blocked one.
      if (a.agency) {
        const noticeSent = new Date(Date.now() - 10 * 86_400_000);
        for (const p of picked.rows.slice(0, -2)) {
          await recordAgencyIntimation(db, Number(p.id), { agencyId, channel: "SMS", sentAt: noticeSent }, "system:demo-setup");
        }
      }
      // One borrower has chosen a meeting place, to show the home-visit rule.
      const third = picked.rows[2];
      if (third) {
        await setContactPreference(db, Number(third.borrower_id), { chosenPlace: "Own shop, main market", source: "borrower_page" }, "borrower");
      }
      console.log(`${a.employeeCode} (${a.fullName}): assigned ${picked.rows.length} cases`);
    }

    if (near) {
      const top = await db.query<{ borrower_id: number }>(
        `select la.borrower_id from cases c join loan_accounts la on la.id = c.loan_account_id
          where c.assigned_agent_id = $1 order by c.priority_score desc limit 3`,
        [agentId],
      );
      for (const [k, t] of top.rows.entries()) {
        await db.query("update borrowers set latitude = $2, longitude = $3 where id = $1",
          [t.borrower_id, near[0]! + (k - 1) * 0.002, near[1]! + (k - 1) * 0.002]);
      }
      console.log(`  moved ${a.employeeCode}'s top ${top.rows.length} borrowers near ${near.join(",")}`);
    }
  }
  for (const mg of cfg.managers ?? []) {
    await db.query(
      `insert into managers (employee_code, full_name, role, branch_id, pin_hash)
       values ($1, $2, $3, (select id from branches where code = $4), $5)
       on conflict (employee_code) do update set pin_hash = excluded.pin_hash, active = true`,
      [mg.employeeCode, mg.fullName, mg.role, mg.branch, hashPin(mg.pin)],
    );
  }
  console.log(`Managers ready: ${(cfg.managers ?? []).map((m) => m.employeeCode).join(", ")}`);

  if (values["simulate-activity"]) {
    await simulateActivity(db);
    await simulatePromises(db);
  }

  console.log("\nSign-ins are in demo/agents.json. Start the API with: npm run api");
} finally {
  await db.close();
}
