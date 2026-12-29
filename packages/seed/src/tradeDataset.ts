import { DESIGN, example, generateSeller, PRESETS, validateBills, type Preset } from "./trade";

type Stream = "sellers" | "buyers" | "invoices" | "events" | "features" | "labels" | "exclusions" | "review" | "truth";
type Emit = (stream: Stream, row: object) => void;
const stats = () => ({ rows: 0, late: 0, noPaidHistory: 0, unsettled: 0 });

/** Separate review fixtures. They never post money to the invoice ledger. */
function reviewCases(group: ReturnType<typeof generateSeller>, emit: Emit) {
  const { seller, buyers } = group;
  const key = (suffix: string) => seller + "-" + suffix;
  const people = buyers.slice(0, 2).map(b => b.buyer);
  const cases = [
    ["branches", { registrations: [key("R1"), key("R2")], taxGroup: key("T1") }],
    ["correctedTypo", { before: key("R3X"), after: key("R3"), correctedOn: "2026-06-15" }],
    ["sharedContact", { contact: key("C1") }],
    ["repeatedReference", { references: [key("REF1"), key("REF1")] }],
    ["unmatchedProof", { submitted: key("REF2"), ledgerReferences: [key("REF3")] }],
  ] as const;
  cases.forEach(([scenario, evidence], i) => {
    const id = key("CASE"+i);
    emit("review", { seller, id, simulated: true, buyers: people, evidence,
      verification: ["consistent","corrected","unavailable","needsReview","unavailable"][i] });
    emit("truth", { seller, id, scenario });
  });
}

/** Emit one seller at a time so the full preset needs no large in-memory dataset. */
export function tradeDataset(preset: Preset, seed: number, emit: Emit) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error("Use an unsigned 32-bit seed");
  const size = PRESETS[preset];
  const splits = { train: stats(), tune: stats(), later: stats(), unseen: stats() };
  const excluded = { undecided: 0, crossesBoundary: 0, alreadyPaid: 0, disputed: 0 };
  const payments = new Set<string>();
  const totals = { billed: 0, allocated: 0, outstanding: 0 };
  for (let i = 1; i <= size.sellers; i++) {
    const group = generateSeller(i, preset, seed);
    const { seller, sector, buyers, unseen } = group;
    emit("sellers", { seller, sector, unseen });
    for (const { buyer, bills, habit } of buyers) {
      validateBills(bills, payments);
      emit("buyers", { seller, buyer });
      emit("truth", { seller, buyer, habit });
      for (const bill of bills) {
        const { events, ...invoice } = bill;
        const key = { seller, buyer, invoice: bill.invoice };
        emit("invoices", invoice);
        totals.billed += bill.amount;
        for (const [seq, e] of events.entries()) {
          emit("events", { ...key, seq, ...e });
          totals.allocated += e.allocation;
        }
        totals.outstanding += events.at(-1)?.balance ?? bill.amount;
        const result = example(bill, bills, unseen);
        if (result.excluded) {
          excluded[result.excluded]++;
          emit("exclusions", { ...key, reason: result.excluded });
          continue;
        }
        const { split, day, features, late, delay } = result;
        const count = splits[split];
        count.rows++;
        if (late) count.late++;
        if (!features.prior) count.noPaidHistory++;
        if (delay === null) count.unsettled++;
        emit("features", { ...key, split, day, features });
        emit("labels", { ...key, split, late, delay });
      }
    }
    reviewCases(group, emit);
  }
  if (totals.billed !== totals.outstanding + totals.allocated) throw Error("Ledger did not reconcile");
  const rates = Object.fromEntries(Object.entries(splits).map(([k,v]) => [k, v.rows ? v.late/v.rows : null]));
  return { synthetic: true, design: DESIGN, preset, seed, size, totals, splits, latePrevalence: rates, excluded, payments: payments.size };
}
