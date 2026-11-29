/**
 * Demo activity for dashboards: a week of field visits, digital nudges and payments.
 * Every record goes through the real code paths (Compliance Gate, check-in integrity checks,
 * signed gateway events), so nothing on the dashboard is written directly or invented.
 */
import { randomUUID } from "node:crypto";
import { rng } from "@rinmukti/seed";
import type { Db } from "../client";
import { requestContact } from "../compliance";
import { agentCheckIn } from "../field";
import { createPaymentLink, mockGateway, simulateMockPayment } from "../payments";
import { checkPromises, raiseDispute, recordPromise } from "../promises";

/** A moment `daysAgo` days back at hh:mm India time. */
function istAt(now: Date, daysAgo: number, hh: number, mm: number) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const day = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - daysAgo));
  return new Date(day.getTime() + (hh * 60 + mm - 330) * 60_000);
}

export async function simulateActivity(db: Db, now = new Date()) {
  const already = await db.query<{ n: number }>("select count(*)::int as n from visits");
  if (already.rows[0]!.n > 0) {
    console.log("Activity already present; not simulating again.");
    return;
  }
  const g = rng(2027);
  const gateway = mockGateway({ publicBaseUrl: "http://localhost:8787" });
  const agents = await db.query<{ id: number; code: string }>("select id, employee_code as code from agents where active order by id");
  let visits = 0;
  let blockedVisits = 0;
  let payments = 0;

  for (const a of agents.rows) {
    const agentId = Number(a.id);
    const cases = await db.query<Record<string, unknown>>(
      `select c.id, b.latitude, b.longitude, (la.overdue_amount * 100)::bigint::text as overdue
         from cases c join loan_accounts la on la.id = c.loan_account_id join borrowers b on b.id = la.borrower_id
        where c.assigned_agent_id = $1 order by c.priority_score desc`,
      [agentId],
    );
    for (const [i, c] of cases.rows.entries()) {
      if (c.latitude === null) continue;
      const caseId = Number(c.id);
      const daysAgo = 1 + (i % 6);
      const at = istAt(now, daysAgo, 10 + Math.floor(i / 6) * 2, g.int(0, 50));
      // Most check-ins are genuine; a few carry the problems the integrity checks are built to catch.
      const kind = i === 1 ? "mocked" : i === 4 ? "far" : i === 7 ? "offline_late" : "normal";
      const jitter = () => (g.next() - 0.5) * 0.004; // about +/-200 m
      const r = await agentCheckIn(db, agentId, {
        clientActionId: randomUUID(),
        caseId,
        at: kind === "offline_late" ? istAt(now, daysAgo, 19, 35) : at,
        lat: Number(c.latitude) + (kind === "far" ? 0.08 : jitter()),
        lng: Number(c.longitude) + (kind === "far" ? 0.06 : jitter()),
        accuracyMeters: kind === "normal" ? g.int(8, 40) : 25,
        mocked: kind === "mocked",
        place: "CHOSEN_PLACE",
        capturedOffline: kind === "offline_late",
      }, now);
      if (r.result.visitId) visits++;
      else blockedVisits++;

      // Roughly a third of visited cases pay through the QR link; one pays only part.
      if (r.result.visitId && i % 3 === 0) {
        const overdue = Number(c.overdue);
        const amount = i === 3 ? Math.max(100, Math.floor(overdue / 2)) : overdue;
        const link = await createPaymentLink(db, gateway, { caseId, amountPaise: amount, actor: `agent:${agentId}` });
        await simulateMockPayment(db, gateway, link.shortUrl!.split("/").pop()!);
        payments++;
      }
    }
  }

  // Digital track: reminders to low-risk cases, some attempted after hours (and blocked by the gate).
  const digital = await db.query<{ id: number }>(
    "select id from cases where channel = 'DIGITAL' and status not in ('paid','closed') order by priority_score desc limit 60",
  );
  let nudges = 0;
  for (const [i, d] of digital.rows.entries()) {
    const late = i % 5 === 0;
    await requestContact(db, Number(d.id), {
      channel: i % 2 ? "WHATSAPP" : "SMS",
      target: "BORROWER",
      at: istAt(now, 1 + (i % 6), late ? 19 : 11, late ? 20 : 15),
    }, "system:nudges");
    nudges++;
  }
  console.log(`Simulated: ${visits} visits (${blockedVisits} stopped by the gate), ${payments} gateway-confirmed payments, ${nudges} reminders`);
}

/**
 * Demo promises and disputes, made through the real promise, payment and dispute code. Promises are
 * recorded "in the past" (with an earlier clock) so the normal check can find some kept and some missed.
 */
export async function simulatePromises(db: Db, now = new Date()) {
  const already = await db.query<{ n: number }>("select count(*)::int as n from promises");
  if (already.rows[0]!.n > 0) {
    console.log("Promises already present; not simulating again.");
    return;
  }
  const gateway = mockGateway({ publicBaseUrl: "http://localhost:8787" });
  const cases = await db.query<{ id: number; agent_id: number; emi: string }>(
    `select c.id, c.assigned_agent_id as agent_id, (la.emi_amount * 100)::bigint::text as emi
       from cases c join loan_accounts la on la.id = c.loan_account_id
      where c.assigned_agent_id is not null and c.status not in ('paid', 'closed', 'disputed')
      order by c.priority_score desc limit 14`,
  );
  let made = 0;
  for (const [i, c] of cases.rows.entries()) {
    const madeAt = istAt(now, 8, 12, 0);
    const due = new Date(madeAt.getTime() + (2 + (i % 3)) * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    const amount = Math.max(100, Number(c.emi));
    if (i === 12) {
      await raiseDispute(db, { caseId: Number(c.id), reason: "ALREADY_PAID", note: "Says the EMI was paid in cash at the branch" }, `agent:${c.agent_id}`, madeAt);
      continue;
    }
    if (i === 13) {
      await raiseDispute(db, { caseId: Number(c.id), reason: "HARASSMENT", note: "Complains of calls to a relative" }, `agent:${c.agent_id}`, madeAt);
      continue;
    }
    await recordPromise(db, { caseId: Number(c.id), amountPaise: amount, promisedDate: due, source: "field_visit" }, `agent:${c.agent_id}`, madeAt);
    made++;
    // About a third keep their promise through a gateway-confirmed payment.
    if (i % 3 === 0) {
      const link = await createPaymentLink(db, gateway, { caseId: Number(c.id), amountPaise: amount, actor: `agent:${c.agent_id}` });
      await simulateMockPayment(db, gateway, link.shortUrl!.split("/").pop()!);
    }
  }
  await checkPromises(db, now);
  // Count from the table: some promises were already kept the moment their payment was confirmed.
  const s = (await db.query<{ kept: number; missed: number; open: number }>(
    `select count(*) filter (where status = 'KEPT')::int as kept,
            count(*) filter (where status in ('BROKEN', 'PARTLY_KEPT'))::int as missed,
            count(*) filter (where status = 'OPEN')::int as open from promises`,
  )).rows[0]!;
  console.log(`Simulated: ${made} promises (${s.kept} kept, ${s.missed} missed, ${s.open} open) and 2 disputes`);
}
