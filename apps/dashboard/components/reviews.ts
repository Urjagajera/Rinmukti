import type { Key } from "@/lib/i18n";
import type { BuyerReview, ReviewReason } from "../../../packages/db/src/buyerReviews";

/** M96: what was seen, and what the owner can check. Facts and a next step, never a verdict about the buyer. */
export const REVIEW: Record<ReviewReason, { label: Key; why: Key; next: Key; href?: (r: BuyerReview) => string }> = {
  identity_mismatch: { label: "Tax details differ", why: "A check of the saved GSTIN did not match. A typing mistake or another branch can explain it.", next: "Compare the saved GSTIN with the buyer’s document." },
  recheck: { label: "Details changed since the last check", why: "The name, GSTIN or registered details were edited, so the earlier check no longer counts.", next: "Check the new details once." },
  contact_then_order: { label: "Large bill after a new phone or email", why: "Bill {bill} of {paise} came after the contact changed on {on}. Their usual bill is {usualPaise}.", next: "Call the number you used before and confirm the order.", href: (r) => `/receivables/${r.facts.billId}` },
  exposure_jump: { label: "They owe much more than a month ago", why: "They owe {paise} now. It was {usualPaise} 30 days ago.", next: "Look at the older bills before you add another.", href: () => "#unpaid" },
  paying_slower: { label: "They are paying later than before", why: "The last three bills were paid {recent} days late on average. The three before were {before} days late.", next: "Ask for an advance on the next order.", href: () => "#paid" },
  missed_dates: { label: "They missed several promised dates", why: "{dates} promised dates were missed in 90 days, the last one on {on}.", next: "Agree on a date with an advance, or fewer goods on credit.", href: () => "#paid" },
  reused_reference: { label: "A payment reference was used before", why: "The proof of {paise} has a reference that is already on another payment. One transfer for two bills can explain it.", next: "Compare the amount, date and reference with your bank account.", href: () => "/activity#proofs" },
  unmatched_proof: { label: "A payment proof is not matched yet", why: "The proof of {paise} has waited for three days or more, and no payment is recorded for it.", next: "Look for the money in your bank account.", href: () => "/activity#proofs" },
};
