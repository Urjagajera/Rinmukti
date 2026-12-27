/**
 * What Today and the public sample say about cash, in English, Hindi and Gujarati. Kept apart from i18n.ts so that the
 * public pages do not have to download every label of the signed-in app.
 */
import type { CashForecast } from "../../../packages/core/src/cashForecast";
import { translatorOf, type Lang, type Row } from "../../../packages/core/src/words";
import { inr } from "./format";
import type { ThreadWords } from "./threads";

const ROWS = [
  ["today", "आज", "આજે"],
  ["tomorrow", "कल", "આવતીકાલે"],
  ["Monday", "सोमवार", "સોમવાર"],
  ["Tuesday", "मंगलवार", "મંગળવાર"],
  ["Wednesday", "बुधवार", "બુધવાર"],
  ["Thursday", "गुरुवार", "ગુરુવાર"],
  ["Friday", "शुक्रवार", "શુક્રવાર"],
  ["Saturday", "शनिवार", "શનિવાર"],
  ["Sunday", "रविवार", "રવિવાર"],
  ["on {weekday}", "{weekday} को", "{weekday}ે"],
  ["on {day}", "{day} को", "{day}ના રોજ"],
  ["by {day}", "{day} तक", "{day} સુધીમાં"],
  ["by tomorrow", "कल तक", "આવતીકાલ સુધીમાં"],

  // The headline and the line under it
  ["You’ll be {amount} short {when}", "{when} आपके {amount} कम पड़ेंगे", "{when} તમને {amount} ખૂટશે"],
  ["You could be {amount} short {when}", "{when} आपके {amount} कम पड़ सकते हैं", "{when} તમને {amount} ખૂટી શકે છે"],
  ["Your payments come to {pay}. You’ll have {have}.", "आपको कुल {pay} चुकाने हैं। आपके पास {have} होंगे।", "તમારે કુલ {pay} ચૂકવવાના છે. તમારી પાસે {have} હશે."],
  ["Your payments come to {pay} and you want to keep {keep}. You’ll have {have}.", "आपको कुल {pay} चुकाने हैं और {keep} बचाकर रखने हैं। आपके पास {have} होंगे।", "તમારે કુલ {pay} ચૂકવવાના છે અને {keep} બચાવી રાખવાના છે. તમારી પાસે {have} હશે."],
  ["This happens only if buyers who are likely to pay late don’t pay. Your payments come to {pay}. You’d have {have}.", "ऐसा तभी होगा जब देर से चुकाने वाले खरीदार पैसे न दें। आपको कुल {pay} चुकाने हैं। आपके पास {have} होंगे।", "મોડું ચૂકવે તેવા ખરીદદારો પૈસા ન આપે તો જ આવું થશે. તમારે કુલ {pay} ચૂકવવાના છે. તમારી પાસે {have} હશે."],
  ["This happens only if buyers who are likely to pay late don’t pay. Your payments come to {pay} and you want to keep {keep}. You’d have {have}.", "ऐसा तभी होगा जब देर से चुकाने वाले खरीदार पैसे न दें। आपको कुल {pay} चुकाने हैं और {keep} बचाकर रखने हैं। आपके पास {have} होंगे।", "મોડું ચૂકવે તેવા ખરીદદારો પૈસા ન આપે તો જ આવું થશે. તમારે કુલ {pay} ચૂકવવાના છે અને {keep} બચાવી રાખવાના છે. તમારી પાસે {have} હશે."],
  ["Counting what fell due since you entered your balance, you are already {amount} below zero.", "बैलेंस दर्ज करने के बाद जो भुगतान आए उन्हें गिनकर आप पहले से शून्य से {amount} नीचे हैं।", "બૅલેન્સ દાખલ કર્યા પછી જે ચુકવણી આવી તે ગણતાં તમે પહેલેથી શૂન્યથી {amount} નીચે છો."],
  ["No due bill can cover this.", "कोई देय बिल इसे पूरा नहीं कर सकता।", "કોઈ બાકી બિલ આ પૂરું કરી શકે તેમ નથી."],
  ["Without more money, it grows to {amount} {when}.", "और पैसे न आएँ तो {when} यह कमी {amount} हो जाएगी।", "વધુ પૈસા ન આવે તો {when} આ ઘટ {amount} થશે."],
  ["You’re covered {when} if {name} pays", "{name} चुका दें तो {when} पैसे पूरे पड़ेंगे", "{name} ચૂકવે તો {when} પૈસા પૂરા પડશે"],
  ["They already owe you {amount}. You’d have {left} left over.", "उन पर आपके {amount} बकाया हैं। चुकाने के बाद भी {left} बचेंगे।", "તેમની પાસે તમારા {amount} બાકી છે. ચૂકવ્યા પછી પણ {left} બચશે."],
  ["They already owe you {amount}, exactly what is missing.", "उन पर आपके {amount} बकाया हैं, ठीक उतने ही जितने कम हैं।", "તેમની પાસે તમારા {amount} બાકી છે, બરાબર જેટલા ખૂટે છે તેટલા."],
  ["You’d still be {amount} short if {name} pays", "{name} चुका दें तब भी {amount} कम पड़ेंगे", "{name} ચૂકવે તો પણ {amount} ખૂટશે"],
  ["They owe you {amount}. Ask another buyer too.", "उन पर आपके {amount} बकाया हैं। किसी और खरीदार से भी माँगें।", "તેમની પાસે તમારા {amount} બાકી છે. બીજા ખરીદદાર પાસે પણ માગો."],
  ["You’re covered until {day}", "{day} तक पैसे पूरे हैं", "{day} સુધી પૈસા પૂરતા છે"],
  ["The gap is closed. You’re covered until {day}", "कमी पूरी हो गई। {day} तक पैसे पूरे हैं", "ઘટ પૂરી થઈ. {day} સુધી પૈસા પૂરતા છે"],
  ["You can make every payment you entered, even if buyers who are likely to pay late don’t pay.", "देर से चुकाने वाले खरीदार पैसे न दें तब भी आप दर्ज किए सभी भुगतान कर सकते हैं।", "મોડું ચૂકવે તેવા ખરીદદારો પૈસા ન આપે તો પણ તમે નોંધેલી બધી ચુકવણી કરી શકશો."],
  ["Cash stays above {keep}, even if buyers who are likely to pay late don’t pay.", "देर से चुकाने वाले खरीदार पैसे न दें तब भी नकदी {keep} से ऊपर रहेगी।", "મોડું ચૂકવે તેવા ખરીદદારો પૈસા ન આપે તો પણ રોકડ {keep} થી ઉપર રહેશે."],

  // The picture
  ["Money you’ll have", "आपके पास होंगे", "તમારી પાસે હશે"],
  ["What you must pay", "आपको चुकाना है", "તમારે ચૂકવવાનું છે"],
  ["Who could pay", "कौन दे सकता है", "કોણ આપી શકે"],
  ["still missing", "अब भी कम", "હજી ખૂટે છે"],
  ["left over", "बचेंगे", "બચશે"],
  ["In your bank", "आपके बैंक में", "તમારી બૅન્કમાં"],
  ["Amount to keep", "बचाकर रखने की रकम", "બચાવી રાખવાની રકમ"],
  ["Already overdrawn", "बैंक से ज़्यादा निकाला", "બૅન્કમાંથી વધુ ઉપાડેલા"],
  ["{n} buyers", "{n} खरीदार", "{n} ખરીદદાર"],
  ["{n} other payments", "{n} और भुगतान", "બીજી {n} ચુકવણી"],
  ["due today", "आज देय", "આજે ચૂકવવાનું"],
  ["due {day}", "{day} को देय", "{day}ના રોજ ચૂકવવાનું"],
  ["1 day late", "1 दिन देर", "1 દિવસ મોડું"],
  ["{n} days late", "{n} दिन देर", "{n} દિવસ મોડું"],
  ["Tap a buyer, or drag their threads to the gap.", "किसी खरीदार पर टैप करें, या उनके धागे खाली जगह तक खींचें।", "કોઈ ખરીદદાર પર ટૅપ કરો, અથવા તેમના દોરા ખાલી જગ્યા સુધી ખેંચો."],
  ["Try {name}", "{name} को आज़माएँ", "{name} અજમાવો"],
  ["Choose someone else", "किसी और को चुनें", "બીજા કોઈને પસંદ કરો"],
  ["Show as table", "टेबल दिखाएँ", "કોષ્ટક બતાવો"],
  ["Amount", "रकम", "રકમ"],
  ["When", "कब", "ક્યારે"],
] as const;
export type CashKey = (typeof ROWS)[number][0];
export const CASH_TRANSLATIONS: ReadonlyArray<Row> = ROWS;
export const cashWords = translatorOf<CashKey>(ROWS);

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const daysFrom = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** "4 Jan". The translator changes the month's name to the reader's language. */
const plain = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const weekday = (iso: string) => DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]!;

/** "today", "tomorrow", "on Saturday" within the week, then "on 4 Jan". */
export function when(iso: string, today: string, lang: Lang): string {
  const t = cashWords(lang), n = daysFrom(today, iso);
  return n === 0 ? t("today") : n === 1 ? t("tomorrow") : n > 1 && n < 7 ? t("on {weekday}", { weekday: t(weekday(iso)) }) : t("on {day}", { day: plain(iso) });
}

export function threadWords(today: string, lang: Lang): ThreadWords {
  const t = cashWords(lang);
  return {
    bank: t("In your bank"), keep: t("Amount to keep"), overdrawn: t("Already overdrawn"),
    buyers: (n) => t("{n} buyers", { n }), others: (n) => t("{n} other payments", { n }),
    on: (iso) => when(iso, today, lang),
    by: (iso) => {
      const n = daysFrom(today, iso);
      return n === 0 ? t("today") : n === 1 ? t("by tomorrow") : t("by {day}", { day: n > 1 && n < 7 ? t(weekday(iso)) : plain(iso) });
    },
    late: (iso) => {
      const n = daysFrom(iso, today);
      return n === 0 ? t("due today") : n === 1 ? t("1 day late") : n > 1 ? t("{n} days late", { n }) : t("due {day}", { day: plain(iso) });
    },
  };
}

/** The headings and totals in the picture. */
export function threadLabels(lang: Lang) {
  const t = cashWords(lang);
  return { sources: t("Money you’ll have"), bills: t("What you must pay"), helpers: t("Who could pay"), missing: t("still missing"), left: t("left over") };
}

export interface CashStory { title: string; text: string; /** A later day is worse than the first short one. */ more: string | null }

/** The state of the cash in two sentences. `who`: the buyer being considered; one who can no longer help is ignored. `closed`: it was short a moment ago. */
export function cashStory(f: CashForecast, { who, closed }: { who?: string | null; closed?: boolean }, lang: Lang): CashStory {
  const t = cashWords(lang), s = f.shortfall, keep = inr(f.keepAtLeast);
  if (!s) {
    const day = plain(f.until);
    return {
      title: t(closed ? "The gap is closed. You’re covered until {day}" : "You’re covered until {day}", { day }),
      text: f.keepAtLeast > 0 ? t("Cash stays above {keep}, even if buyers who are likely to pay late don’t pay.", { keep }) : t("You can make every payment you entered, even if buyers who are likely to pay late don’t pay."),
      more: null,
    };
  }
  const risky = f.level === "at_risk", worst = risky ? f.careful : f.expected;
  const more = worst.gap > s.missing ? t("Without more money, it grows to {amount} {when}.", { amount: inr(worst.gap), when: when(worst.lowestOn, f.today, lang) }) : null;
  const day = when(s.by, f.today, lang);
  const b = s.canHelp.find((x) => x.buyerCode === who);
  if (b) {
    const amount = inr(b.amount), name = b.buyerName, left = b.amount - s.missing;
    return left < 0
      ? { title: t("You’d still be {amount} short if {name} pays", { amount: inr(-left), name }), text: t("They owe you {amount}. Ask another buyer too.", { amount }), more }
      : { title: t("You’re covered {when} if {name} pays", { when: day, name }), text: left > 0 ? t("They already owe you {amount}. You’d have {left} left over.", { amount, left: inr(left) }) : t("They already owe you {amount}, exactly what is missing.", { amount }), more };
  }
  const total = (rows: Array<{ amount: number }>) => rows.reduce((n, r) => n + r.amount, 0);
  const sums = { pay: inr(total(s.going)), have: inr(f.startBalance + total(s.coming)), keep };
  const needs = f.keepAtLeast > 0
    ? t(risky ? "This happens only if buyers who are likely to pay late don’t pay. Your payments come to {pay} and you want to keep {keep}. You’d have {have}." : "Your payments come to {pay} and you want to keep {keep}. You’ll have {have}.", sums)
    : t(risky ? "This happens only if buyers who are likely to pay late don’t pay. Your payments come to {pay}. You’d have {have}." : "Your payments come to {pay}. You’ll have {have}.", sums);
  const text = [
    f.startBalance < 0 && t("Counting what fell due since you entered your balance, you are already {amount} below zero.", { amount: inr(-f.startBalance) }),
    (f.startBalance >= 0 || s.going.length > 0) && needs,
    s.canHelp.length === 0 && t("No due bill can cover this."),
  ].filter(Boolean).join(" ");
  return {
    title: t(risky ? "You could be {amount} short {when}" : "You’ll be {amount} short {when}", { amount: inr(s.missing), when: day }),
    text, more,
  };
}
