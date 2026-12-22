export type Lang = "en" | "hi" | "gu";
export const labels = {
  callback: "Callback requested",
  promise: "Payment promised · verify date",
  paid_claim: "Payment reported · verify receipt",
  dispute: "Disputed · review bill",
  human: "Owner follow-up",
  stop: "Stop voice calls",
  no_answer: "No answer",
  cancel: "Cancelled",
};
export type Outcome = keyof typeof labels;

// Small local nearest-neighbour model over character trigrams. No transcript is sent to the API.
const examples = {
  callback: [
    "call me later",
    "call me tomorrow",
    "call back",
    "call on monday",
    "kal phone karna",
    "baad mein call karo",
    "बाद में कॉल करना",
    "कल फोन करना",
    "પછી ફોન કરજો",
    "કાલે કોલ કરો",
  ],
  promise: [
    "I will pay tomorrow",
    "I'll pay on Friday",
    "pay next week",
    "kal payment karunga",
    "kal de dunga",
    "कल भुगतान कर दूंगा",
    "कल पैसे दूंगा",
    "કાલે પૈસા આપીશ",
    "હું કાલે ચૂકવીશ",
  ],
  paid_claim: [
    "I already paid",
    "payment done",
    "paid yesterday",
    "payment kar diya",
    "भुगतान कर दिया",
    "पैसे भेज दिए",
    "ચૂકવી દીધું છે",
    "પૈસા મોકલી દીધા",
  ],
  dispute: [
    "wrong invoice",
    "amount is wrong",
    "goods never arrived",
    "bill galat hai",
    "बिल गलत है",
    "माल नहीं मिला",
    "બિલ ખોટું છે",
    "માલ મળ્યો નથી",
  ],
  stop: [
    "stop calling",
    "do not call",
    "don't call again",
    "call mat karo",
    "फोन मत करना",
    "कॉल बंद करो",
    "ફોન ન કરશો",
    "કોલ બંધ કરો",
  ],
};
function features(text: string) {
  const normalized = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\d]+/gu, " ")
    .trim();
  const padded = " " + normalized + " ";
  const grams = new Set<string>();
  for (let i = 0; i + 2 < padded.length; i++) grams.add(padded.slice(i, i + 3));
  return grams;
}
const training = Object.entries(examples).flatMap(([key, values]) =>
  values.map((v) => ({ key: key as Outcome, x: features(v) })),
);
export function predict(text: string): Outcome {
  if (/\bstop\b|don['’]?t call|do not call|mat karo|मत करना|ન કરશો/i.test(text)) return "stop";
  if (/\b(can't|cannot|not|haven't|won't|never paid)\b|नहीं दिया|નથી ચૂકવ/i.test(text)) return "human";
  const x = features(text);
  const scores = new Map<Outcome, number>();
  for (const item of training) {
    let shared = 0;
    for (const t of item.x) if (x.has(t)) shared++;
    const similarity = shared / Math.sqrt(x.size * item.x.size);
    scores.set(item.key, Math.max(scores.get(item.key) ?? 0, similarity || 0));
  }
  const [first, second] = [...scores].sort((a, b) => b[1] - a[1]);
  return first && first[1] >= 0.48 && first[1] - (second?.[1] ?? 0) > 0.08 ? first[0] : "human";
}
