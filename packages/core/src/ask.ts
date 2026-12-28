import { localize } from "./words";

/** Match a whole question. Unknown dates, filters and actions must never silently become portfolio totals. */
export const questions = {
  calls: "Who should I call?",
  overdue: "How much is overdue?",
  outstanding: "How much is outstanding?",
  received: "How much did I receive in the last 30 days?",
  promises: "How much have buyers promised?",
  forecast: "How much do I expect to collect?",
  cash: "Will I run short of cash?",
  credit: "Which buyers have credit warnings?",
  disputes: "How many disputes are open?",
} as const;
export type Topic = keyof typeof questions;
export type Answer = {
  aiOptions?: string[];
  /** Set when the question was put into English first: which one it was taken for. */
  understood?: Topic;
  suggestion?: { topic: Topic; provider: string };
  asOf: string;
  topic: Topic | "buyer" | "unknown";
  status: "answer" | "missing" | "unsupported";
  headline: string;
  detail: string;
  amount?: number; // Rupees, same as OwnerOverview
  records: { label: string; detail: string; href: string }[];
  source?: { label: string; href: string };
};

const variants: Record<Topic, RegExp> = {
  calls:
    /^(?:which (?:buyer|customer) should (?:i|we) (?:call|contact)|who (?:should|can|do|must) (?:i|we) (?:call|contact|follow up with)|whom should i call|who needs a follow up|who should i call first|calls?|call list|(?:आज )?(?:मुझे )?(?:किसे|किसको) (?:कॉल|फोन) (?:करूं|करना चाहिए|करना है)|(?:આજે )?(?:મારે )?કોને (?:ફોન|કૉલ|કોલ) (?:કરું|કરવો જોઈએ|કરવાનો છે))(?: today| first)?$/,
  overdue:
    /^(?:(?:how much (?:money )?is (?:currently )?|what is (?:my |the )?(?:total )?|(?:total |my )?)overdue(?: amount| balance| payments?)?|how much (?:is )?past due|how much (?:money |payment )?is (?:late|stuck)|how much money of mine is stuck|how much do (?:buyers|customers) owe me in overdue payments|कितना (?:पैसा |भुगतान )?(?:ओवरड्यू|लेट) है|કેટલા (?:પૈસા |પેમેન્ટ )?(?:ઓવરડ્યૂ|મોડા) છે|show (?:me )?(?:my )?overdue (?:amount|balance|payments))(?: today| right now)?$/,
  outstanding:
    /^(?:outstanding|(?:mujhe )?kitna (?:paisa )?(?:lena )?(?:baki|baaki) hai|(?:मुझे )?कितना पैसा लेना (?:बाकी )?है|(?:(?:ગ્રાહકો|ખરીદદારો) પાસેથી )?કેટલા પૈસા લેવાના (?:બાકી )?છે|(?:कुल )?कितना (?:पैसा )?(?:बकाया|बाकी) है|(?:કુલ )?કેટલ(?:ું|ા પૈસા) બાકી છે|how much (?:money |payment |amount )?is (?:pending|outstanding|remaining|due)|total outstanding|what is (?:my |the )?(?:total )?outstanding(?: balance)?|how much (?:money )?(?:am i owed|do (?:buyers|customers|people) owe (?:me|us)|is outstanding))$/,
  received:
    /^(?:payments received|receipts|how much (?:money |payment )?(?:was received|came in|did (?:i|we) (?:receive|collect|get)|have (?:i|we) (?:received|collected)))(?: in)?(?: the)? (?:last|past) 30 days$/,
  promises:
    /^(?:active promises|promised payments|how much (?:money |payment )?(?:is promised|have (?:the )?(?:buyers|customers) promised(?: to (?:pay|give))?)|what have buyers promised)$/,
  forecast:
    /^(?:expected receipts|how much (?:money |payment )?(?:do i expect to (?:collect|receive)|can i expect(?: to (?:collect|receive))?|is expected)|what payments are expected)$/,
  cash: /^(?:(?:क्या )?(?:पैसे|कैश) (?:कम|की कमी) (?:पडेंगे|होगी)|શું (?:પૈસા|રોકડ) (?:ખૂટશે|ઓછા પડશે)|will i (?:be short of|have a shortage of|run out of) (?:cash|money)|cash (?:forecast|flow|shortfall)|will (?:i|we) (?:run short of cash|run out of cash|have a cash shortfall))(?: in the next 30 days)?$/,
  credit: /^(?:credit warnings|which (?:buyers|customers) have credit warnings|which (?:buyer|customer) (?:should not be given|is risky to give) (?:a loan|credit)(?: to)?)$/,
  disputes: /^(?:open disputes|how many (?:disputes are (?:open|there|pending)|open disputes are there|bills are (?:disputed|in dispute|there objections to)|controversies are open))$/,
};
/** The same question with other punctuation, or with the dots and dashes of Hindi letters left out, is the same question. */
const plain = (text: string) => text
  .normalize("NFKC")
  .toLowerCase()
  .trim()
  .replace(/[?!.।]+$/u, "")
  .trim()
  .replace(/\s+/g, " ")
  .replace(/\u093c/g, "")
  .replace(/\u0901/g, "\u0902")
  .replace(/^please /, "")
  .replace(/^what['’]s /, "what is ");
/** The questions on the page, as the page shows them in each language. */
const SAID = new Map((Object.keys(questions) as Topic[]).flatMap((topic) => (["en", "hi", "gu"] as const).map((l) => [plain(localize(questions[topic], l)), topic] as const)));

export function askIntent(input: string): { topic: Topic | "unknown" } | { topic: "buyer"; code: string } {
  const q = plain(input);
  const said = SAID.get(q);
  if (said) return { topic: said };
  const buyer =
    /^(?:buyer |credit for |(?:overdue|outstanding) for |how much does )([a-z0-9_-]{1,30})(?: owe(?: me)?)?$/.exec(q);
  if (buyer) return { topic: "buyer", code: buyer[1]!.toUpperCase() };
  for (const topic of Object.keys(questions) as Topic[]) if (variants[topic].test(q)) return { topic };
  return { topic: "unknown" };
}
