/** M81: prints the comparison in docs/model-decision.md again. Run: npm run prediction:compare */
import { compareMethods, passes, type Method } from "./model";

const c = compareMethods();
const share = (part: number, of: number) => `${((100 * part) / of).toFixed(1)}% (${part} of ${of.toLocaleString("en-IN")})`;
const names: Record<Method, string> = { guess: "Same as last time", rules: "Current rules", own: "Model, own bills only", shared: "Model, 20 other businesses" };
console.log(`| ${c.bills.toLocaleString("en-IN")} later bills, ${c.late} late | Late bills caught | Warnings that were wrong | More caught than the rules, 95% range | Judged by the model |\n|---|---:|---:|---:|---:|`);
for (const m of Object.keys(names) as Method[]) {
  const r = c.results[m];
  const more = m === "own" || m === "shared" ? c.range[m].map((x) => (100 * x).toFixed(1)).join(" to ") + " in 100" : "";
  console.log(`| ${names[m]} | ${share(r.caught, c.late)} | ${share(r.wrong, r.warned)} | ${more} | ${r.byModel.toLocaleString("en-IN")} |`);
}
console.log(`\nBusinesses with enough bills of their own to learn from: ${c.models.own.filter((m) => m.model).length} of ${c.models.own.length}`);
console.log(`Good enough for a trial: own bills ${passes(c, "own") ? "yes" : "no"}, other businesses ${passes(c, "shared") ? "yes" : "no"}`);
