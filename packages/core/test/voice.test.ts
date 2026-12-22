import { it, expect } from "vitest";
import { predict } from "../../../apps/dashboard/lib/voice";
it.each([
  ["Please call me tomorrow", "callback"],
  ["I already paid", "paid_claim"],
  ["गलत बिल", "dispute"],
  ["કાલે પૈસા આપીશ", "promise"],
  ["फोन मत करना", "stop"],
  ["I have not paid", "human"],
  ["unknown", "human"],
])("suggests a reviewable outcome for %s", (text, expected) => expect(predict(text)).toBe(expected));
