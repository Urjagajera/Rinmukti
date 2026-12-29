/** M93 data preparation only. No fitting, tuning or test-set evaluation. */
import { CHECK_DAYS, replayFacts, scoreLatePayment, type PastBill, type MissedPromise } from "@rinmukti/core";
import { REPLAY_SETTINGS } from "./evaluation";
import { numbers } from "./model";
import { DESIGN, example, validateBills, type Bill } from "./trade";

export function* benchmarkRows(bills: Bill[], unseen: boolean) {
  validateBills(bills);
  if (CHECK_DAYS !== DESIGN.leadDays || REPLAY_SETTINGS.latePay.graceDays !== DESIGN.graceDays)
    throw Error("Replay settings differ from the frozen M92 design");
  // Each call handles one seller and one buyer. IDs below are local to this replay.
  const missed: MissedPromise[] = [];
  const history: PastBill[] = bills.map((b,i) => {
    const payments = b.events.filter(e => e.action === "paid").map(e => ({ on: e.on, amount: e.allocation/100 }));
    const paidOn = b.events.find(e => e.action === "paid" && e.balance === 0)?.on ?? null;
    for (const e of b.events) if (e.action === "promised" && e.promisedFor &&
      b.events.some(m => m.action === "broken" && m.on > e.promisedFor!)) {
      missed.push({ buyerId: 1, promisedOn: e.promisedFor });
    }
    return { id: i+1, number: b.invoice, buyerId: 1, buyerName: b.buyer,
      invoiceDate: b.issued, dueDate: b.due, amount: b.amount/100, payments, paidOn,
      status: paidOn ? "paid" : payments.length ? "part_paid" : "open",
      disputedInPast: b.events.some(e => e.action === "disputed" && paidOn !== null && e.on <= paidOn) };
  });
  // M92 determines eligibility (including unresolved disputes) at each partition cutoff.
  // M54 supplies only checkpoint inputs. Never export its end-of-ledger labels.
  const { facts } = replayFacts(history, [], missed, REPLAY_SETTINGS, DESIGN.endExclusive);
  const byId = new Map(facts.map(f => [f.bill.id, f]));
  for (const [i,b] of bills.entries()) {
    const row = example(b,bills,unseen);
    if (row.excluded) continue;
    const f = byId.get(i+1);
    if (!f || f.day !== row.day || Math.round(f.input.invoiceAmount*100) !== row.features.outstanding)
      throw Error("M54 and M92 checkpoints disagree");
    const rule = scoreLatePayment(f.input, REPLAY_SETTINGS.latePay);
    yield { seller: b.seller, buyer: b.buyer, invoice: b.invoice, ...row,
      rules: { warn: rule.band !== "LOW", score: rule.score, delay: rule.expectedDaysLate },
      last: f.lastTimeDaysLate, m81: numbers(f.input) };
  }
}
