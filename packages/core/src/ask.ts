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
    /^(?:who (?:should|can|do|must) (?:i|we) (?:call|contact|follow up with)|whom should i call|who needs a follow up|who should i call first|calls?|call list|किसे कॉल करूं|કોને ફોન કરું)(?: today| first)?$/,
  overdue:
    /^(?:(?:how much (?:money )?is (?:currently )?|what is (?:my |the )?(?:total )?|(?:total |my )?)overdue(?: amount| balance| payments?)?|how much (?:is )?past due|how much do buyers owe me in overdue payments|show (?:me )?(?:my )?overdue (?:amount|balance|payments))(?: today| right now)?$/,
  outstanding:
    /^(?:outstanding|कितना बकाया है|કેટલું બાકી છે|total outstanding|what is (?:my |the )?(?:total )?outstanding(?: balance)?|how much (?:am i owed|do buyers owe me|is outstanding))$/,
  received:
    /^(?:payments received|receipts|how much (?:did (?:i|we) (?:receive|collect)|have (?:i|we) (?:received|collected)))(?: in)?(?: the)? (?:last|past) 30 days$/,
  promises:
    /^(?:active promises|promised payments|how much (?:is promised|have buyers promised)|what have buyers promised)$/,
  forecast:
    /^(?:expected receipts|how much (?:do i expect to collect|can i expect|is expected)|what payments are expected)$/,
  cash: /^(?:cash (?:forecast|flow|shortfall)|will (?:i|we) (?:run short of cash|run out of cash|have a cash shortfall))(?: in the next 30 days)?$/,
  credit: /^(?:credit warnings|which buyers have credit warnings)$/,
  disputes: /^(?:open disputes|how many (?:disputes are open|open disputes are there|bills are disputed))$/,
};
export function askIntent(input: string): { topic: Topic | "unknown" } | { topic: "buyer"; code: string } {
  const q = input
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/[?!.।]+$/u, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^please /, "")
    .replace(/^what['’]s /, "what is ");
  const buyer =
    /^(?:buyer |credit for |(?:overdue|outstanding) for |how much does )([a-z0-9_-]{1,30})(?: owe(?: me)?)?$/.exec(q);
  if (buyer) return { topic: "buyer", code: buyer[1]!.toUpperCase() };
  for (const topic of Object.keys(questions) as Topic[]) if (variants[topic].test(q)) return { topic };
  return { topic: "unknown" };
}
