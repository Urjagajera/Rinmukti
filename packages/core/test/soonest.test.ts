import { expect, it } from "vitest";
import { likelySoonest, type SoonCandidate } from "../src/index";

const bill = (id: number, o: Partial<SoonCandidate> = {}): SoonCandidate => ({ id, due: "2026-12-20", status: "open", owed: 100, promisedOn: null, missed: false, lates: [], ...o });
const pick = (...bills: SoonCandidate[]) => likelySoonest(bills, "2026-12-28", 3);

it("puts the bills first that the buyer's past says are nearest to being paid", () => {
  const found = pick(
    bill(1, { lates: [20, 22, 24] }), // 11 Jan
    bill(2, { lates: [9, 10, 11] }), // 30 Dec
    bill(3, { due: "2026-12-30", lates: [0, -1, 1] }), // on its due date
    bill(4, { promisedOn: "2026-12-29", status: "promise_to_pay" }),
  );
  expect(found.map((b) => [b.id, b.expected])).toEqual([[4, "2026-12-29"], [2, "2026-12-30"], [3, "2026-12-30"], [1, "2027-01-11"]].sort((a, b) => String(a[1]).localeCompare(String(b[1])) || Number(b[0] === 3) - Number(a[0] === 3)));
  expect(found.find((b) => b.id === 3)).toMatchObject({ usual: 0, onTime: 3, of: 3, promised: false });
});

it("only counts the times a late buyer took at least this long", () => {
  // Eight days late already. The two quick payments say nothing about this bill any more.
  expect(pick(bill(1, { lates: [0, 2, 12, 14] }))[0]).toMatchObject({ expected: "2027-01-02", usual: 7, onTime: 2, of: 4 });
});

it("leaves out bills that nothing in the past speaks for", () => {
  expect(pick(
    bill(1, { lates: [1, 2, 3] }), // already later than this buyer has ever been
    bill(2, { lates: [9, 9] }), // too few paid bills
    bill(3, { lates: [9, 9, 9], status: "disputed" }),
    bill(4, { lates: [9, 9, 9], missed: true }),
    bill(5, { lates: [9, 9, 9], status: "promise_to_pay" }), // paid in installments
    bill(6, { promisedOn: "2026-12-27", lates: [1] }), // the promised day has passed
  )).toEqual([]);
});

it("shows seven at most, and the larger bill first when the rest is equal", () => {
  const many = Array.from({ length: 9 }, (_, i) => bill(i + 1, { lates: [9, 9, 9], owed: i }));
  expect(pick(...many).map((b) => b.id)).toEqual([9, 8, 7, 6, 5, 4, 3]);
});
