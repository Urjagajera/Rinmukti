/** M74: prints the prediction report, or writes it with --out. Run: npm run prediction:report -- --out docs/prediction-report.md */
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { CHECK_DAYS, summarisePredictions, type Tally } from "@rinmukti/core";
import { EVALUATION, evaluationSet, REPLAY_SETTINGS } from "./evaluation";

const { values } = parseArgs({ options: { out: { type: "string" } } });
const set = evaluationSet();
const checked = set.flatMap((b) => b.checked);
const grace = REPLAY_SETTINGS.latePay.graceDays;
const s = summarisePredictions(checked, grace);
const sum = (of: (b: (typeof set)[number]) => number) => set.reduce((n, b) => n + of(b), 0);
const all = sum((b) => b.bills.length), early = sum((b) => b.left.paidBeforeCheck), disputed = sum((b) => b.left.disputedOrWrittenOff);
const n = (x: number) => x.toLocaleString("en-IN");
const share = (part: number, of: number) => `${((100 * part) / of).toFixed(1)}% (${n(part)} of ${n(of)})`;
const both = (label: string, of: (t: Tally) => string) => `| ${label} | ${of(s.watchOrWorse)} | ${of(s.lastTime)} |`;
// Buyers with a paid bill: the only ones either method can say something about.
const known = { bills: s.bills - s.newBuyers.bills, late: s.late - s.newBuyers.late };
const rule = "packages/core/src/invoices.ts";
const revision = execFileSync("git", ["log", "-1", "--format=%h, %cs", "--", rule], { encoding: "utf8" }).trim();

const report = `# Does the warning beat a simple guess?

Every bill is judged ${CHECK_DAYS} days before it was due, with only what was known by then, and compared with what happened. The simple guess is: this buyer pays as late as last time. Both judge the same bills.

**These bills are generated, with built-in payment habits.** The figures show that the method works. They say nothing about how accurate it is for a real business.

| ${n(s.bills)} generated bills, ${n(s.late)} of them late | Rinmukti | Same as last time |
|---|---:|---:|
${both("Late bills it warned about (recall)", (t) => share(t.caught, s.late))}
${both("Late bills it missed", (t) => n(s.late - t.caught))}
${both("Warnings that were right (precision)", (t) => share(t.caught, t.flagged))}
${both("Warnings that were wrong", (t) => share(t.falseAlarms, t.flagged))}
${both(`Typical error in the payment date, ${n(s.datesCompared)} bills`, (t) => `${t.medianErrorDays} days`)}

Leaving out buyers with nothing paid yet, about whom neither method knows anything, Rinmukti caught ${share(s.watchOrWorse.caught, known.late)} of the late bills and the guess ${share(s.lastTime.caught, known.late)}. Of the ${n(s.newBuyers.bills)} bills from such new buyers, ${n(s.newBuyers.late)} were late.

## How it was made

| | |
|---|---|
| Command | \`npm run prediction:report\` |
| Rules last changed | ${revision} (\`${rule}\`) |
| Bills | ${EVALUATION.businesses} made-up businesses with ${EVALUATION.buyersEach} buyers each, seeds ${EVALUATION.firstSeed} to ${EVALUATION.firstSeed + EVALUATION.businesses - 1}, as of ${EVALUATION.asOf} |
| Of ${n(all)} bills | ${n(s.bills)} judged; ${n(early)} already paid on the day of the check; ${n(disputed)} disputed or written off; ${n(all - s.bills - early - disputed)} not yet decided on the last day |
| Late | Paid more than ${grace} days after the due date, or still unpaid after that |
| Warning | Watch (score ${REPLAY_SETTINGS.latePay.bands.medium} or more, or expected more than ${grace} days late) or Likely late (score ${REPLAY_SETTINGS.latePay.bands.high} or more) |
| Typical error | The middle one of all errors, on bills that were paid and had an earlier paid bill |

The seeds were fixed before the first run and are the same for every method we compare. The score is points, not a percentage: 60 does not mean 60% likely to be late.
`;
if (values.out) await writeFile(values.out, report, "utf8");
else console.log(report);
