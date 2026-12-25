# Why a business would use Rinmukti

[Claim a milestone](../MODULES.md#product-roadmap) · [M49–M55](09-business-platform-plan.md) · [M56–M67](11-product-milestones.md) · [Original challenge checklist](05-build-to-lead-checklist.md) · [M68–M71 performance](12-performance-plan.md)

## The problem

From the [project brief](09-business-platform-plan.md#the-problem-we-are-solving):

> MSMEs lose working capital to invoices that are paid late. Build a solution that predicts which customers are likely to pay late, automates follow ups and offers convenient digital payment options, so that businesses shorten their cash cycle.

Our first user is an owner or accountant at a small business selling on credit to other businesses. Their buyer also needs an easy way to check a bill, pay it or explain a problem. This is a product hypothesis to test with real users.

**The promise to test** — Open Rinmukti in the morning, know who needs attention and why, approve what happens next, and see what actually reached the bank. Spend less time chasing payments without straining buyer relationships.

## What should get easier

| Business question | What the person should see or do | How we will judge it |
|---|---|---|
| Who might pay late? | See the amount, due date, reason and a sensible next step before the bill is overdue. Show limited history when evidence is thin. | M54 compares predictions with actual paid dates and a simple baseline on unseen records. Report missed late bills and false alarms. |
| Who needs a follow-up today? | Review a short action list, preview the message and pause it for a dispute or promise. See whether it actually arrived. | M53, M57 and M62 track confirmed delivery, unknown outcomes, duplicates and owner minutes spent following up. |
| How can my buyer settle this? | Open a link on a phone, inspect the bill, pay all or part, request time or flag a problem. Find the receipt later. | M53, M58 and M59 check payment completion, accurate balances, time to match transfers and whether a buyer can find a receipt unaided. |
| Am I getting paid sooner? | Compare time to payment, money received and the overdue balance. Separate expected cash from confirmed receipts. | M55 and M60 compare equivalent periods and show how many bills support the result. Clearly label sample data and insufficient history. |

## Product sequence

1. **Prove the core journey.** Follow [M48](08-release-checklist.md) for the hosted synthetic demo. Prioritize prediction evidence (M54), one working delivery and test payment path (M53 step 1), and the cash cycle comparison (M55). Keep the original demo scope separate from the longer roadmap.
2. **Make it safe to pilot.** Start M51 with owner-approved defaults. Build M49 before giving staff access, then M50 and M52 for team use. Pair M56 with account work, M57 with the first real channel, M58 with the first bank transfer, and M62–M63 with operations. Test isolation and a restore before importing real business records. Keep live funds out of the shared demo. Per-business payment setup belongs to M53 step 2.
3. **Remove recurring work.** Use observed problems to choose M59, M60, M61 or M65. A buyer struggling to find receipts points to M59. An accountant retyping payments points to M58 or M61. Keep CSV available for businesses without a connector.
4. **Expand only when justified.** Test willingness to pay before M64. Check whether owners miss time-sensitive tasks on phones before investing in M66. Start M67 language and accessibility reviews now and repeat them on every release.

A new feature should remove a manual step, reduce a measurable risk or improve one of the four outcomes above. If the team cannot name the user, their current workaround and a way to measure improvement, defer it.

## Design for an owner who needs no technical help

- Ask only for information needed to take the next step. Offer **Add one bill**, **Import my bills** and **Try sample data**. Let owners correct a row without losing the rest of the import.
- Default to a short list of decisions. Show buyer, amount, due date, reason and one primary action. Let the owner expand the calculation. Keep advanced rules under Settings.
- Use words people already use. Prefer “Buyers took 40 days to pay on average” only for an actual average. For DSO, use “Estimated days to collect outstanding sales” with the calculation available. Never present a prediction as a guarantee.
- Show the recipient, language, timing and any cost before real contact. Respect an opt-out, dispute, active promise or settlement. A new user starts in a clearly marked practice flow.
- Keep technical setup with the operator. Owners should never need to paste API keys, configure Cron, run commands or understand a webhook to complete an everyday task.
- Every error should explain what happened, what stayed safe and what the user can do. Example — “We couldn’t confirm the transfer. The bill is still open. Check the bank entry before recording it again.”
- Use exact amounts and clear dates. Explain the current state in words as well as color. Check a narrow phone, keyboard navigation, large text, English, Hindi and Gujarati.

## The shared test

**Fictional scenario.** Rajesh sells ₹2,00,000 of fabric to Mehta on 30-day credit. He needs to pay his supplier next week. Mehta has paid late before. Use a dedicated fictional fixture with prior invoices and a due date three days away. Do not assume the standard TAPI seed has these names or amounts.

Give the participant the goal in the first column. Keep the other columns for the observer. Avoid telling participants which buttons to press.

| Task for the participant | What success looks like | If it fails, start with |
|---|---|---|
| “Put this bill in your books. What happens if you add it again?” | One bill and ₹2,00,000 outstanding. No duplicate. A new buyer can be added or imported without developer help. | M28, M43, M51, M65. M43 currently requires an existing buyer. |
| “Who might pay late and why?” | Finds Mehta, due date, reason and uncertainty. Can distinguish expected money from available cash. | M40, M54, M67 |
| “Arrange a polite reminder. Did it reach Mehta?” | Previews the recipient and timing. Distinguishes scheduled, simulated, sent and confirmed delivery. Can stop the next reminder. | M53, M57, M62 |
| “Mehta says ₹50,000 was transferred. What is still owed?” | A claim alone changes nothing. After matching one confirmed transfer the bill shows ₹1,50,000. Reimport leaves it unchanged. | M58, M61 |
| “Mehta says the goods were short. What happens now?” | In a separate run, report a dispute, pause this bill, review evidence and resume only after resolution. Other buyers stay unaffected. | M23, M59 |
| “Settle the rest and find proof of payment.” | As buyer, pay the remaining ₹1,50,000 in a test checkout. After confirmation the owner sees zero due and no pending contact. Find the receipt on a phone. | M10, M53, M59 |
| “Did collections improve this month?” | Reconcile ₹2,00,000 across the two receipts. Explain the comparison or why one bill is too little evidence. | M55, M60 |

### Pilot scorecard

**Proposed targets, not results.** Start with five nontechnical owners or accountants and separate buyer testers. Include a phone user and speakers of each supported language. Record the first attempt before coaching. Use synthetic data and consented, anonymous notes. A small round identifies confusion and cannot prove market demand.

| Measure | Proposed test |
|---|---|
| First useful result | At least 4 of 5 owners add or import the first bill and find the outstanding amount within five minutes without help. |
| Daily decision | At least 4 of 5 identify the buyer, reason and next safe action within one minute. |
| Buyer effort | At least 4 of 5 buyer testers locate the correct bill and find the receipt within two minutes of starting a successful test payment, excluding any simulated provider wait. |
| Trust | Any wrong-business disclosure, duplicate posting, false paid state or unwanted contact blocks pilot expansion. Investigate every case where a participant thinks a simulated message was delivered. |
| Ongoing value | With permission, compare weekly time spent on follow-ups, overdue amount as a share of outstanding balance and days to collect before and during a pilot. Record volume, terms, period, sample size and unpaid bills. Explain changes in the mix. Do not infer causality from a before-and-after chart. |

For each test record the build, task, language, device, elapsed time, success without help, first point of confusion, proposed fix, owner and retest result. Keep missing capabilities marked **Blocked**. A teammate rehearsing the flow cannot substitute for an owner test.
