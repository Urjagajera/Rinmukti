import { getLabels } from "@/lib/lang";
import { rich } from "@/lib/rich";
import { Only } from "@/components/Only";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { WEEKDAYS, contactRules } from "@/components/owner";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { BAND_LABEL, type Band, type SellerSettings, type SettingsResponse } from "@/lib/ownerTypes";

const BANDS: Band[] = ["HIGH", "MEDIUM", "LOW"];
const MAX_STEPS = 8;
const TONES = [
  { value: "FRIENDLY", label: "Friendly reminder" },
  { value: "FIRM", label: "Firm reminder" },
  { value: "ESCALATE", label: "Task for you (call)" },
];

const num = (fd: FormData, name: string) => {
  const v = String(fd.get(name) ?? "").trim();
  return v === "" ? Number.NaN : Number(v);
};

/** Sends one section; the API checks it, saves it, rescores open invoices and replans reminders. */
async function save(section: keyof SellerSettings, value: unknown) {
  "use server";
  const r = await ownerPost<{ rescored: number }>("/api/owner/settings", { [section]: value });
  revalidatePath("/", "layout");
  if (!r.ok) redirect(`/settings?error=${encodeURIComponent(r.message ?? "The settings could not be saved.")}#${section}`);
  redirect(`/settings?saved=${section}&rescored=${r.data?.rescored ?? 0}#${section}`);
}

async function saveContact(fd: FormData) {
  "use server";
  await save("contact", {
    hours: { start: String(fd.get("start")), end: String(fd.get("end")) },
    workingDays: fd.getAll("day").map(Number),
    capsPerBuyer: { perDay: num(fd, "perDay"), perWeek: num(fd, "perWeek") },
  });
}

async function saveCredit(fd: FormData) {
  "use server";
  await save("credit", { goodScore: num(fd, "goodScore"), fairScore: num(fd, "fairScore"), lateAfterDays: num(fd, "lateAfterDays"), missedDates: num(fd, "missedDates"), newBuyerLimit: num(fd, "newBuyerLimit") });
}

async function saveBilling(fd: FormData) {
  "use server";
  const written = String(fd.get("writtenTerms") ?? "");
  await save("billing", {
    creditDays: String(fd.get("creditDays") ?? "").trim() === "" ? null : num(fd, "creditDays"),
    writtenTerms: written === "" ? null : written === "yes", language: String(fd.get("language") ?? "") || null,
  });
}

async function saveSchedule(fd: FormData) {
  "use server";
  const band = (b: Band) =>
    Array.from({ length: MAX_STEPS }, (_, i) => ({ off: String(fd.get(`${b}_${i}_off`) ?? "").trim(), tone: String(fd.get(`${b}_${i}_tone`)) }))
      .filter((s) => s.off !== "")
      .map((s) => ({ offsetDays: Number(s.off), tone: s.tone }));
  await save("schedule", { HIGH: band("HIGH"), MEDIUM: band("MEDIUM"), LOW: band("LOW") });
}

async function saveLatePay(fd: FormData) {
  "use server";
  await save("latePay", {
    bands: { high: num(fd, "high"), medium: num(fd, "medium") },
    graceDays: num(fd, "graceDays"),
    overdueFloor: { mediumAfterDays: num(fd, "floorMedium"), highAfterDays: num(fd, "floorHigh") },
  });
}

async function saveCollections(fd: FormData) {
  "use server";
  await save("collections", {
    ignoredReminder: { lookbackDays: num(fd, "lookbackDays"), responseDays: num(fd, "responseDays") },
    paymentLinkValidDays: num(fd, "paymentLinkValidDays"),
    promise: { maxDaysAhead: num(fd, "maxDaysAhead"), maxPerInvoice: num(fd, "maxPerInvoice") },
    cashWarning: {
      weeksAhead: num(fd, "cashWeeksAhead"),
      keepAtLeast: num(fd, "keepAtLeast"),
      askBalanceAfterDays: num(fd, "askBalanceAfterDays"),
    },
    cashView: {
      expectedWithinDays: num(fd, "expectedWithinDays"),
      dsoPeriodDays: num(fd, "dsoPeriodDays"),
      weeksAhead: num(fd, "weeksAhead"),
      ageingBucketDays: String(fd.get("ageingBucketDays") ?? "")
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number),
      trendMonths: num(fd, "trendMonths"),
      beforeWindowDays: num(fd, "beforeWindowDays"),
      minComparable: num(fd, "minComparable"),
    },
  });
}

async function Field({
  label,
  name,
  value,
  def,
  min,
  max,
  unit,
}: {
  label: string;
  name: string;
  value: number;
  def: number;
  min: number;
  max: number;
  unit?: string;
}) {
  const { t, say } = await getLabels();
  return (
    <label style={{ display: "block" }}>
      {label}
      <span style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4 }}>
        <input type="number" name={name} defaultValue={value} min={min} max={max} step={1} required style={{ width: 96 }} />
        {unit && <span className="hint">{say(unit)}</span>}
      </span>
      <span className="hint">{t("Default {def}", { def })}</span>
    </label>
  );
}

const fields: React.CSSProperties = { display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", margin: "12px 0" };

/** Field names for error messages ("contact.capsPerBuyer.perWeek: ..." -> "Messages per buyer per week: ..."). */
const FIELD_NAME: Record<string, string> = {
  hours: "Hours",
  start: "Send from",
  end: "Stop at",
  workingDays: "Working days",
  capsPerBuyer: "Messages per buyer",
  perDay: "Messages per buyer per day",
  perWeek: "Messages per buyer per week",
  HIGH: `${BAND_LABEL.HIGH} schedule`,
  MEDIUM: `${BAND_LABEL.MEDIUM} schedule`,
  LOW: `${BAND_LABEL.LOW} schedule`,
  offsetDays: "Day",
  bands: "Bands",
  high: `"${BAND_LABEL.HIGH}" from score`,
  medium: `"${BAND_LABEL.MEDIUM}" from score`,
  graceDays: "Paid on time if within",
  overdueFloor: "Overdue bands",
  mediumAfterDays: `At least "${BAND_LABEL.MEDIUM}" once overdue by`,
  highAfterDays: `"${BAND_LABEL.HIGH}" once overdue by`,
  lookbackDays: "Count ignored reminders from the last",
  responseDays: "Reminder ignored if no reply within",
  paymentLinkValidDays: "Payment link valid for",
  maxDaysAhead: "Buyer may promise a date up to",
  maxPerInvoice: "Dates a buyer may choose per invoice",
  keepAtLeast: "Cash ahead: keep at least",
  askBalanceAfterDays: "Cash ahead: ask for the balance again after",
  expectedWithinDays: "Expected money: days ahead",
  dsoPeriodDays: "DSO from sales of the last",
  weeksAhead: "Today line: weeks of coming money",
  ageingBucketDays: "Today line: late money split",
  trendMonths: "Cash cycle: months shown",
  beforeWindowDays: 'Cash cycle: "before" period',
  minComparable: "Cash cycle: paid invoices before comparing",
};

function readableError(message: string, say: (text: string) => string): string {
  const m = /^([\w.]+): (.*)$/.exec(message);
  if (!m) return say(message);
  const name = m[1]!.split(".").filter((k) => !/^\d+$/.test(k)).reverse().map((k) => FIELD_NAME[k]).find(Boolean);
  return name ? `${say(name)}: ${say(m[2]!)}` : say(m[2]!);
}

const SECTION_NAME: Record<string, string> = {
  contact: "Contact rules",
  schedule: "Reminder schedule",
  latePay: "Late-payment bands",
  collections: "Links and cash views",
  credit: "Buyer credit",
  billing: "New bills and buyers",
};

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { lang, t, say } = await getLabels();
  const sp = await searchParams;
  const { settings: s, defaults: d } = await ownerGet<SettingsResponse>("/api/owner/settings");
  const cv = s.collections.cashView;
  const dcv = d.collections.cashView;

  return (
    <Only may="rulesWrite" locked>
      <div className="topbar">
        <div>
          <h1>{t("Settings")}</h1>
          <p className="sub">{t("Your business rules. Saving applies them at once: open invoices are scored again and reminders replanned. Every change is kept in the audit log.")}</p>
          <p className="sub"><Link href="/settings/integrations">{t("Connections: what is live and what is simulated")}</Link>{" · "}<Link href="/settings/usage">{t("Plan and usage")}</Link><Only may="bills"> · <Link href="/settings/books">{t("Your books")}</Link></Only><Only may="rulesWrite"> · <Link href="/settings/recovery">{t("Recovery code")}</Link> · <Link href="/settings/data">{t("Your records")}</Link> · <Link href="/setup">{t("Answer the setup questions again")}</Link></Only></p>
        </div>
      </div>
      {sp.saved && (<div role="status" className="banner good">{t("{x} saved. {rescored} open invoices scored again with the new rules.", { x: (SECTION_NAME[sp.saved] && say(SECTION_NAME[sp.saved]!)) ?? t("Settings"), rescored: sp.rescored ?? "" })}</div>)}
      {sp.error && <div role="alert" className="banner critical">{t("Not saved. {error}", { error: readableError(sp.error, say) })}</div>}

      <div className="grid" style={{ gap: 16 }}>
        <form id="contact" action={saveContact} className="card">
          <h2>{t("Contact rules")}</h2>
          <p className="hint">{t("Now: {contact}. Default: {contact2}.", { contact: contactRules(s.contact, lang), contact2: contactRules(d.contact, lang) })}</p>
          <div style={fields}>
            <label style={{ display: "block" }}>{t("Send from (IST)")}<input type="time" name="start" defaultValue={s.contact.hours.start} required style={{ display: "block", marginTop: 4 }} />
            </label>
            <label style={{ display: "block" }}>{t("Stop at (IST)")}<input type="time" name="end" defaultValue={s.contact.hours.end} required style={{ display: "block", marginTop: 4 }} />
            </label>
            <Field label={t("Messages per buyer per day")} name="perDay" value={s.contact.capsPerBuyer.perDay} def={d.contact.capsPerBuyer.perDay} min={1} max={5} />
            <Field label={t("Messages per buyer per week")} name="perWeek" value={s.contact.capsPerBuyer.perWeek} def={d.contact.capsPerBuyer.perWeek} min={1} max={20} />
          </div>
          <fieldset style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
            <legend style={{ fontSize: 13, color: "var(--text-2)", marginBottom: 6 }}>{t("Working days")}</legend>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {WEEKDAYS.map((name, i) => (<label key={name} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <input type="checkbox" name="day" value={i} defaultChecked={s.contact.workingDays.includes(i)} />
                  {say(name)}
                </label>))}
            </div>
          </fieldset>
          <p className="hint" style={{ marginBottom: 12 }}>{t("Always on, whatever you set here: no message to a buyer who asked to stop, and WhatsApp only with the buyer’s consent.")}</p>
          <button type="submit">{t("Save contact rules")}</button>
        </form>

        <form id="schedule" action={saveSchedule} className="card">
          <h2>{t("Reminder schedule")}</h2>
          <p className="hint">{t("Days from the due date: -3 is three days before, 0 the due day, 5 five days after. Leave a row empty to drop it. Where the MSMED Act applies, a legal notice also goes out the day after its 45-day limit; that step is not part of this schedule.")}</p>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, margin: "12px 0" }}>
            {BANDS.map((b) => (<div key={b}>
                <h3 style={{ fontSize: 14, margin: "0 0 4px" }}>{say(BAND_LABEL[b])}</h3>
                <p className="hint" style={{ marginBottom: 6 }}>{t("Default: {join}", { join: d.schedule[b].map((x) => (x.offsetDays > 0 ? `+${x.offsetDays}` : x.offsetDays)).join(", ") })}</p>
                <table>
                  <thead>
                    <tr>
                      <th>{t("Day")}</th>
                      <th>{t("Step")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: MAX_STEPS }, (_, i) => {
                      const step = s.schedule[b][i];
                      return (
                        <tr key={i}>
                          <td>
                            <input
                              type="number"
                              name={`${b}_${i}_off`}
                              defaultValue={step?.offsetDays}
                              min={-60}
                              max={180}
                              step={1}
                              aria-label={t("{b} step {i}: day", { b: say(BAND_LABEL[b]), i: i + 1 })}
                              style={{ width: 72 }}
                            />
                          </td>
                          <td>
                            <select name={`${b}_${i}_tone`} defaultValue={step?.tone ?? "FRIENDLY"} aria-label={t("{b} step {i}: kind", { b: say(BAND_LABEL[b]), i: i + 1 })}>
                              {TONES.map((item) => (<option key={item.value} value={item.value}>
                                  {say(item.label)}
                                </option>))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>))}
          </div>
          <button type="submit">{t("Save schedule")}</button>
        </form>

        <form id="latePay" action={saveLatePay} className="card">
          <h2>{t("Late-payment bands")}</h2>
          <p className="hint">{t("Each invoice gets a score from 0 to 100 from the buyer’s payment history. These set where the bands start.")}</p>
          <div style={fields}>
            <Field label={t("\"{x}\" from score", { x: say(BAND_LABEL.HIGH) })} name="high" value={s.latePay.bands.high} def={d.latePay.bands.high} min={1} max={100} />
            <Field label={t("\"{x}\" from score", { x: say(BAND_LABEL.MEDIUM) })} name="medium" value={s.latePay.bands.medium} def={d.latePay.bands.medium} min={1} max={100} />
            <Field label={t("Paid on time if within")} name="graceDays" value={s.latePay.graceDays} def={d.latePay.graceDays} min={0} max={30} unit="days of due" />
            <Field
              label={t("At least \"{x}\" once overdue by", { x: say(BAND_LABEL.MEDIUM) })}
              name="floorMedium"
              value={s.latePay.overdueFloor.mediumAfterDays}
              def={d.latePay.overdueFloor.mediumAfterDays}
              min={0}
              max={365}
              unit="days"
            />
            <Field
              label={t("\"{x}\" once overdue by", { x: say(BAND_LABEL.HIGH) })}
              name="floorHigh"
              value={s.latePay.overdueFloor.highAfterDays}
              def={d.latePay.overdueFloor.highAfterDays}
              min={1}
              max={365}
              unit="days"
            />
          </div>
          <button type="submit">{t("Save bands")}</button>
        </form>

        <form id="collections" action={saveCollections} className="card">
          <h2>{t("Links, promises and cash views")}</h2>
          <div style={fields}>
            <Field label={t("Payment link valid for")} name="paymentLinkValidDays" value={s.collections.paymentLinkValidDays} def={d.collections.paymentLinkValidDays} min={1} max={30} unit="days" />
            <Field label={t("Buyer may promise a date up to")} name="maxDaysAhead" value={s.collections.promise.maxDaysAhead} def={d.collections.promise.maxDaysAhead} min={1} max={60} unit="days ahead" />
            <Field label={t("Dates a buyer may choose per invoice")} name="maxPerInvoice" value={s.collections.promise.maxPerInvoice} def={d.collections.promise.maxPerInvoice} min={1} max={10} unit="times" />
            <Field
              label={t("Reminder ignored if no reply within")}
              name="responseDays"
              value={s.collections.ignoredReminder.responseDays}
              def={d.collections.ignoredReminder.responseDays}
              min={1}
              max={30}
              unit="days"
            />
            <Field
              label={t("Count ignored reminders from the last")}
              name="lookbackDays"
              value={s.collections.ignoredReminder.lookbackDays}
              def={d.collections.ignoredReminder.lookbackDays}
              min={7}
              max={365}
              unit="days"
            />
            <Field label={t("Cash ahead: look forward")} name="cashWeeksAhead" value={s.collections.cashWarning.weeksAhead} def={d.collections.cashWarning.weeksAhead} min={1} max={26} unit="weeks" />
            <Field label={t("Cash ahead: keep at least (₹)")} name="keepAtLeast" value={s.collections.cashWarning.keepAtLeast} def={d.collections.cashWarning.keepAtLeast} min={0} max={1000000000} />
            <Field label={t("Cash ahead: ask for the balance again after")} name="askBalanceAfterDays" value={s.collections.cashWarning.askBalanceAfterDays} def={d.collections.cashWarning.askBalanceAfterDays} min={1} max={60} unit="days" />
            {/* Used by the reports, not shown on a page: saved unchanged. */}
            <input type="hidden" name="expectedWithinDays" value={cv.expectedWithinDays} />
            <Field label={t("Today line: coming money, next")} name="weeksAhead" value={cv.weeksAhead} def={dcv.weeksAhead} min={1} max={12} unit="weeks" />
            <Field label={t("DSO from sales of the last")} name="dsoPeriodDays" value={cv.dsoPeriodDays} def={dcv.dsoPeriodDays} min={30} max={365} unit="days" />
            <Field label={t("Cash cycle: months shown")} name="trendMonths" value={cv.trendMonths} def={dcv.trendMonths} min={2} max={24} />
            <Field label={t("Cash cycle: \"before\" period")} name="beforeWindowDays" value={cv.beforeWindowDays} def={dcv.beforeWindowDays} min={30} max={365} unit="days" />
            <Field label={t("Cash cycle: paid invoices before comparing")} name="minComparable" value={cv.minComparable} def={dcv.minComparable} min={1} max={1000} />
            <label style={{ display: "block" }}>{t("Today line: late money split at (days late)")}<input
                name="ageingBucketDays"
                defaultValue={cv.ageingBucketDays.join(", ")}
                required
                pattern="\s*\d+(\s*,\s*\d+)*\s*"
                style={{ display: "block", marginTop: 4, width: 160 }}
              />
              <span className="hint">{t("Default {join}", { join: dcv.ageingBucketDays.join(", ") })}</span>
            </label>
          </div>
          <button type="submit">{t("Save")}</button>
        </form>

        <form id="billing" action={saveBilling} className="card">
          <h2>{t("New bills and buyers")}</h2>
          <p className="hint">{t("Used when a bill or file does not say. Bills already saved do not change.")}</p>
          <div style={fields}>
            <label style={{ display: "block" }}>{t("Days to pay, empty to ask each time")}<input type="number" name="creditDays" min={0} max={180} defaultValue={s.billing.creditDays ?? ""} style={{ display: "block", marginTop: 4, width: 160 }} /></label>
            <label style={{ display: "block" }}>{t("Is the due date agreed in writing?")}<select name="writtenTerms" defaultValue={s.billing.writtenTerms === null ? "" : s.billing.writtenTerms ? "yes" : "no"} style={{ display: "block", marginTop: 4 }}>
                <option value="">{t("Only when the file says so")}</option><option value="yes">{t("Yes")}</option><option value="no">{t("No")}</option></select></label>
            <label style={{ display: "block" }}>{t("Language for new buyers")}<select name="language" defaultValue={s.billing.language ?? ""} style={{ display: "block", marginTop: 4 }}>
                <option value="">{t("English")}</option><option value="hi">{t("Hindi")}</option><option value="gu">{t("Gujarati")}</option></select></label>
          </div>
          <button type="submit">{t("Save")}</button>
        </form>

        <form id="credit" action={saveCredit} className="card">
          <h2>{t("Buyer credit")}</h2>
          <p className="hint">{rich(t("Used for the suggested limit under {link}. Suggestions never block an order."), { link: <Link href="/credit">{t("Buyer credit")}</Link> })}</p>
          <div style={fields}>
            <Field label={t("Suggest a full typical bill from score")} name="goodScore" value={s.credit.goodScore} def={d.credit.goodScore} min={1} max={100} />
            <Field label={t("Suggest half of it from score")} name="fairScore" value={s.credit.fairScore} def={d.credit.fairScore} min={1} max={100} />
            <Field label={t("No more credit once a bill is late by")} name="lateAfterDays" value={s.credit.lateAfterDays} def={d.credit.lateAfterDays} min={1} max={365} unit="days" />
            <Field label={t("No more credit after missed dates")} name="missedDates" value={s.credit.missedDates} def={d.credit.missedDates} min={1} max={20} unit="in 90 days" />
            <Field label={t("New buyers, 0 for no suggestion (₹)")} name="newBuyerLimit" value={s.credit.newBuyerLimit} def={d.credit.newBuyerLimit} min={0} max={1000000000} />
          </div>
          <button type="submit">{t("Save")}</button>
        </form>

        <div className="card">
          <h2>{t("Fixed by law")}</h2>
          <p className="hint">{t("These are not settings. MSMED Act: payment within the agreed date, never more than 45 days from acceptance (15 days with no written agreement); after that the buyer owes compound interest at three times the RBI bank rate (s.15, s.16), and you can file a case on the MSME Online Dispute Resolution portal. Income-tax Act 2025 s.37(2)(g), earlier s.43B(h): if a buyer pays after that limit, it can deduct the invoice only in the year it pays.")}</p>
        </div>
      </div>
    </Only>
  );
}
