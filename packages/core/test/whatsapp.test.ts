import { expect, it } from "vitest";
import { whatsappIntent } from "../src";
const day = "2026-12-31";
it.each(["I will pay tomorrow", "कल पैसे दूंगा", "કાલે પૈસા આપીશ"])(
  "asks to confirm tomorrow across a year boundary: %s",
  (text) => {
    expect(whatsappIntent(text, day)).toEqual({ intent: "promise", date: "2027-01-01" });
  },
);
it.each(["STOP", "Please stop messages", "संदेश बंद करो", "મેસેજ બંધ કરો"])("recognizes explicit opt-outs: %s", (text) => {
  expect(whatsappIntent(text, day).intent).toBe("stop");
});
it.each(["Can I stop by tomorrow?", "I can't pay tomorrow", "I will pay ₹100 tomorrow", "Don't stop my reminders"])(
  "does not commit to ambiguous text: %s",
  (text) => {
    const result = whatsappIntent(text, day);
    expect(result.date).toBeUndefined();
    expect(result.intent).not.toBe("stop");
  },
);
