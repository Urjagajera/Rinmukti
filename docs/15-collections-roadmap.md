# M72–M81 • Collections and cash decisions

[Current features](features.md) · [Local setup](../README.md#run-it) · [How to ship a change](#review-checklist)

**Can I give my buyer more time and still pay my staff on Friday?** Start with that question. The owner needs the smallest workable request, the consequences of agreeing, and a way to revise the offer without sharing payroll details. The buyer needs a realistic way to settle. A suggestion never moves money or commits either party.

This is a plan. The current product already handles payment plans, cash warnings, credit previews and historical prediction checks. The new work connects those features at the moment someone makes a decision. Numbering starts at M72 to avoid reusing earlier performance and WhatsApp work.

## Team tracker

Claim a row by replacing **Open** with your handle and branch or draft PR. Change Planned to In progress, then In review and Merged. Record live verification separately. Use one PR per independently testable change. Estimates are person-hours for someone familiar with the project, excluding recruitment, data acquisition, release and live provider checks.

| ID | Deliverable | Priority | Start or dependency | Estimate | Owner / PR | Status |
|---|---|---|---|---|---|---|
| [M72](#m72) | Owner interviews and usability tests | P0 | Start now with the example below | 4–6 h | Script: Heet / `new-look`. Interviews: open | Script in review, [0 interviews done](owner-interviews.md) |
| [M73](#m73) | Cash preview before approving installments | P0 | M18, M21, M25. Test wording with M72 | 14–22 h | dhrumil246 / `feat/m73-cash-preview` | In review |
| [M74](#m74) | Prediction quality and baseline report | P0 | M54. Start with generated history | 3–5 h | Heet / `new-look` | In review |
| [M75](#m75) | Three-minute demo and release rehearsal | P0 | Script now. Use verified M73 and M74 results | 2–3 h | Heet / `new-look` | In review |
| [M76](#m76) | Working capital and cost calculator | P1 | M12, M55. Independent of M73 | 3–5 h | Heet / `new-look` | In review |
| [M77](#m77) | Buyer promise history and reliability | P1 | M16, M21. Share counts with M73 and M79 | 5–8 h | Heet / `new-look` | In review |
| [M78](#m78) | Order acceptance simulator | P1 | M24, M25. Agree on cash inputs with M73 | 6–10 h | Heet / `new-look` | In review |
| [M79](#m79) | Buyer relationship protection | P1 | M9, M16, M23, M57. Use M77 when available | 8–12 h | Heet / `new-look` | In review |
| [M80](#m80) | Compare 30-day collection scenarios | P1 | M25, M55. Reuse M73 scenarios | 8–14 h | Heet / `new-look` | In review |
| [M81](#m81) | Compare hybrid ML with current rules | P2 | M74 and sufficient eligible historical data | 3–5 days | Heet / `new-look` | In review. Rules kept: [decision](model-decision.md) |

**P0** is the first demo and validation cycle, about 23–36 hours total. **P1** is committed follow-up work, about 30–49 hours. M78 and M79 each have an independent first PR. **P2** is an experiment requiring evidence before adoption. Defer runtime changes and further integrations while these owner decisions remain untested.

**Parallel work.** One teammate can run M72 and prepare M75. Another can build M73 calculations and the read-only endpoint. A third can reproduce M74 and prototype the review screen with fixture data. Coordinate edits to Cash, Installments, buyer detail and translations. For P1, split order modeling, contact preferences and the impact calculator into separate branches.

## Shared example

Use fictional data in an isolated test business. Freeze today at Monday 4 January 2027 in India. Sample Fabrics has ₹70,000 available, payroll of ₹1,20,000 on Friday 8 January and a ₹10,000 reserve. Mehta Garments owes ₹2,00,000 on SF-118. Assume no other expenses or receipts and no existing expected receipt before payroll. All cases below assume the stated receipts actually clear on those days.

| Scenario | Thu 7 Jan | Mon 11 Jan | Friday after payroll | Gap to reserve |
|---|---:|---:|---:|---:|
| Buyer request | ₹20,000 | ₹1,80,000 | −₹30,000 | ₹40,000 |
| Revised request | ₹60,000 | ₹1,40,000 | ₹10,000 | ₹0 |
| First payment slips to Monday | ₹0 | ₹2,00,000 | −₹50,000 | ₹60,000 |

The buyer's proposal leaves payroll short by ₹30,000. Keeping the reserve requires another ₹10,000. The owner therefore needs ₹40,000 **more** on Thursday, for ₹60,000 **total**. A clear buyer-facing draft is “Could you pay ₹60,000 by 7 January and ₹1,40,000 on 11 January for SF-118? If that works, please submit the revised plan through your payment link.”

## Shared implementation decisions

- Core means `packages/core/src/`, DB means `packages/db/src/`, API means `packages/api/src/`, and owner pages live under `apps/dashboard/app/(owner)/`. Keep the calculations independent of the UI. Reuse the existing roles and seller-scoped reads.
- Run comparisons on one consistent snapshot. Calculate in integer paise, convert once at boundaries where existing cash functions take rupees, and use India calendar dates. Keep the current forecast, hypothetical scenarios and confirmed receipts distinct.
- For M73, M78 and M80 agree on a common result containing the as-of date, balance age, horizon, inputs changed, first short day, greatest shortfall, closing balance and exclusions. Reuse the existing daily projection. Do not add a separate ledger or count the same receipt twice.
- A preview never creates an order, approves an agreement, changes a limit, sends a message or writes a payment. Buyer-visible text must exclude internal cash figures, scores and staff notes. Recheck eligibility and balances when a person acts.
- Measures below are proposed tests. Record actual results, failures and sample sizes before making public claims.

## M72

**Validate the decision with business owners.** Can an owner judge the proposal without help?

Recruit 3–5 owners or accountants who sell on credit. Use fictional bills and ask how they handled their last late buyer. Obtain permission for notes, recordings and any quotation separately. Keep identities and raw customer records out of Git.

**First PR.** Add a short script and anonymized results template. Ask participants to import a bill, find the buyer needing attention, assess the original proposal, suggest a split, and record a test payment. Show the preview only after their initial answer. Ask what they would do if Thursday’s money never arrives.

- [ ] Record time, correct answer, assistance, misunderstood wording and willingness to use the workflow for each task. Report counts with denominators.
- [ ] Check that people distinguish ₹30,000 payroll shortfall from ₹40,000 reserve gap and promised money from received money. If fewer than 3 of the first 5 can explain the decision independently, revise the screen and repeat. For smaller samples report observations only.
- [ ] Hand the most frequent problems to M73 and M75. Use a separate question about advance payments and unwanted contact to inform M78 and M79.

## M73

**Preview a payment plan before approval.** Would accepting these dates leave enough money for other obligations?

Today DB `cashBills.ts` includes approved plans and excludes pending schedules from the normal forecast. Preserve that behavior. Add a separate owner-only preview to the pending card in `installments/page.tsx`. Start with two payments. Keep manual review for three or four.

1. **Calculation, 4–6 h.** Reuse Core `cashForecast.ts` and `cashScenario.ts`. Compare unchanged forecast, buyer proposal, revised split and a late first receipt. Replace the selected invoice’s original projection in each hypothetical case. Include other buyers and recurring expenses unchanged.
2. **API and DB, 3–5 h.** Add a read-only preview alongside the installment routes in API `ownerRoutes.ts`. Require both approval and cash-read permissions. Load the pending plan, current unpaid balance and cash facts in one seller-scoped snapshot using DB `installments.ts`, `cash.ts` and `cashBills.ts`. Never put the result on a buyer route or the shared plan list.
3. **Review screen, 3–5 h.** Show the first affected expense, gap, revised amounts, dates and missed-payment case. Let the owner edit the split and copy a plain-language draft into the existing decline-and-revise flow. The buyer must resubmit and the owner must approve. Retain all existing approval-time checks.
4. **Tests, 4–6 h.** Extend Core cash tests and API `installments.test.ts`. Include a second seller and an unauthorized member.

**Minimum split.** Remove this invoice’s expected receipts. From the first payment day through the day before the second, take the largest daily deficit against the reserve. The minimum first amount is that deficit or the existing ₹1 installment minimum, whichever is higher. Round only for display. Keep at least ₹1 for the second payment. Recompute the entire horizon. A shortfall before the first date or after the full amount arrives cannot be solved by changing the split alone.

- [ ] Reproduce every row of the shared example. Reducing the reserve to zero changes the required first amount to ₹50,000. With an already sufficient proposal, avoid asking for more.
- [ ] Explain an impossible split, unavailable or stale balance, missing expense information or dates outside the supported window. Never present a same-day inflow as guaranteed before an expense clears.
- [ ] Test a changed buyer, dispute, partial payment during review, duplicate approval, cancellation, earlier expense, late installment and exact paise conservation. Opening the preview leaves the real forecast and reminder plan unchanged.
- [ ] Measure correct decisions and time to select a workable split in M72. Keep salary details out of drafts, notifications and buyer pages.

## M74

**Check whether warnings beat a simple guess.** Extend M54 instead of rebuilding it.

**First PR.** Reproduce the replay in Core and DB `predictionCheck.ts` and document the command, revision, fixture seed, eligible counts, exclusions and thresholds. Compare the same eligible bills using the buyer’s last delay as the baseline. Use the existing seven-day checkpoint, short-term adjustment and grace rule. Separate buyers with no history.

- [ ] Report caught and missed late bills, incorrect warnings, precision, recall and median absolute date error. State denominators and preserve small-sample safeguards. Never convert risk points into probabilities.
- [ ] The [existing report](features.md#m54-prediction-check) describes 4,660 generated bills. It reports 72% versus 68% of late bills caught, 10% versus 9% wrong warnings and 2 versus 3 days of typical date error. Flag discrepancies. Keep synthetic results separate from any consented, de-identified business data.
- [ ] Test that later payments cannot influence earlier predictions. Include missing dates and incomplete outcomes. Share a one-screen report with M75 and an unchanged evaluation set with M81.

## M75

**Show one complete decision in three minutes.** Prepare a rehearsal script and backup recording with fictional data. Use the public sample for its supported steps and a separate test business for pending plans, payroll and receipts. Label any prototype or recording. Use simulated providers throughout rehearsal.

| Time | Show | Evidence to verify |
|---|---|---|
| 0–40 s | Payroll deadline, open invoices and Mehta’s warning | Explain a reason and the limits of M74 evidence |
| 40–80 s | Reminder preview and buyer’s proposed dates | Explain consent, a dispute hold and why pending is different from approved |
| 80–130 s | Compare the two splits and delay Thursday’s payment | Show ₹40,000 gap, ₹60,000 first request and the fallback if it slips |
| 130–180 s | Confirm the revised first payment once and refresh | ₹1,40,000 left on SF-118, one receipt, remaining schedule and updated cash |

- [ ] Time two runs, test a narrow screen and rehearse offline. If M73 is unfinished, use a labelled mock-up. Never describe a mock receipt as a bank transfer.
- [ ] Verify duplicate confirmation does not alter totals. Keep credentials, active payment URLs and private customer data out of recordings. Include limitations and a tested fallback in the handoff.

## M76

**Estimate the value of earlier receipts.** What could a shorter collection cycle mean in rupees?

**First PR.** Add a pure calculator and an optional section on `cash-cycle/page.tsx` beside M55. Ask for annual credit sales, current collection days, assumed reduction, optional annual borrowing rate and monthly product cost. Use editable assumptions. Keep observed outcomes in a separate section.

- [ ] Estimated capital released = annual credit sales × days reduced ÷ 365. At ₹1 crore and 10 days the rounded result is ₹2,73,973. This represents cash available earlier. It is neither profit nor an observed saving.
- [ ] Only estimate annual interest avoided if that cash replaces borrowing. Subtract annual product cost separately. Show hours saved separately if the owner supplies before and after time. Avoid double counting and undefined ratios at zero cost.
- [ ] Test zero sales, negative entries, reductions larger than current days, missing rates, rounding and large Indian currency amounts. Verify users can explain the assumptions before citing an estimate.

## M77

**Show how often commitments were kept.** Can I rely on the proposed date?

**First PR.** Read the buyer’s last resolved commitments in DB `promises.ts` and `installments.ts`. Use a visible 90-day window and show the number of resolved promises. Count kept and broken outcomes only. Exclude active, replaced and cancelled records. Count each plan once, without also counting each installment as another promise.

- [ ] Show “3 of 8 commitments kept” with five missed in the fixture. Show “No settled promises yet” when empty. For small samples prefer counts and flag limited evidence.
- [ ] Show typical delay for eventually settled misses with a separate denominator. Surface still-unpaid commitments separately. Test late settlement, partial payment, replacement, dispute and repeated settlement jobs.
- [ ] Add private context on buyer detail and the M73 review card. Do not double count broken promises already used by the score, change a credit limit or deny terms automatically. Hand a count summary to M79.

## M78

**Build the order acceptance simulator.** A buyer already owes money and wants another shipment. What advance keeps exposure within the limit, and can we afford to supply the order?

M24 already computes available credit, gross exposure and an advance in Core `credit.ts` → `orderPreview`. Extend that decision with timing and costs. Start in `credit/page.tsx` or the buyer detail view. Keep the current credit recommendation and owner override intact.

**First PR.** Reuse the credit calculation. Ask for the new order amount, advance amount and receipt date, cost to fulfil and its due date, and expected date for the remaining payment. Compare no order, full credit and a proposed advance. Add a late-balance scenario using the shared cash projection. Require both credit-read and cash-read permission for the combined view.

- [ ] **Credit example.** ₹1,80,000 outstanding against a ₹2,00,000 limit leaves ₹20,000 available. A ₹1,00,000 order needs ₹80,000 advance to stay within the limit. Gross exposure is ₹2,80,000. Exposure after receiving that advance is ₹2,00,000.
- [ ] **Cash example.** In a separate fixture start with ₹30,000, a ₹10,000 reserve and ₹60,000 fulfilment cost before final payment. With no advance the projected balance is −₹30,000. If ₹80,000 clears before the cost, it is ₹50,000. If the advance arrives later, warn about the earlier gap even when credit exposure looks acceptable.
- [ ] Separate the advance needed for the credit limit from the amount needed for cash timing. Count advance plus remaining receipt exactly once. If already over limit, even full prepayment cannot erase existing exposure. Do not treat an unknown limit as zero or infer costs from revenue.
- [ ] Test zero limit, manual override, disputed exposure, insufficient history, overpayment, late receipts and amounts outside the horizon. Extend `credit.test.ts` and `cashScenario.test.ts`. No order, payment or credit change may be saved by a simulation.
- [ ] Ask an owner to identify both the amount to request and when it must arrive. Record whether they recognize a timing problem even if the order fits the limit.

## M79

**Build buyer relationship protection.** Would another automated reminder today damage a good customer relationship?

**First PR.** Add an explainable recommendation beside the reminder preview and Calls task. Reuse Core `invoiceReminders.ts`, DB `reminders.ts`, `deliveries.ts` and buyer history. Begin with deterministic rules and reason text. Use M77 when available. No model, new provider or inferred personal traits are required.

| Situation | Owner guidance | Enforcement |
|---|---|---|
| STOP, missing channel consent, or restricted time or frequency | Explain why this channel cannot be used now | Preserve existing blocks. Never switch channels to evade them |
| Disputed invoice, active promise or current plan | Show the hold and the next review point | Exclude the affected bill. Keep other bills subject to their own rules |
| Recent attempt with uncertain delivery | Check delivery history before sending again | Avoid an immediate duplicate. Show who needs to review it |
| Long-standing buyer with prior on-time payments and a first delay | Offer a gentle, factual reminder if eligible | Preview only. Never override stronger holds |
| Repeated missed commitments or a sensitive reply | Suggest personal review of the record | Human contact still requires eligibility. No automatic harsher wording |
| Little history | Explain the evidence is limited | Use the ordinary policy and avoid a relationship rating |

- [ ] Show the underlying dates, contact count and reason. Document the lookback and any thresholds in the PR as hypotheses to validate. Keep business-only information out of every buyer-facing message.
- [ ] Check the same hard restrictions at preview and execution for manual and scheduled routes. Recheck after a payment, opt-out or dispute. Verify that a hold on one invoice does not reveal or chase it inside a grouped message.
- [ ] Test a loyal buyer’s first delay, missing history, recent contact on another channel, an unknown delivery result, and simultaneous manual and scheduled attempts. Cover voice and WhatsApp where available. Use simulated sends.
- [ ] Measure owner agreement with recommendations, unnecessary repeat attempts, opt-outs and missed eligible follow-ups. Review wording with business owners before changing automatic behavior.

## M80

**Compare 30 days of collection decisions.** Which action changes the first cash shortage?

**First PR.** Extend Core `cashScenario.ts` and `cash/page.tsx`. M25 already supports delayed receipts by buyer or risk group. Add a comparison between an unchanged schedule and explicit owner assumptions about selected payments. Reuse M73 for a revised plan and include a missed-first-payment case. Do not assume every reminder succeeds.

- [ ] Keep the same starting balance, outgoings, buyer set, reserve and dates across cases. Show first short day, peak gap, projected receipts, closing cash, amounts pushed beyond the window and projected outstanding balance. Identify exclusions.
- [ ] Reproduce the shared example. Show that Friday’s position can improve even when the 30-day totals match. Zero changes must produce identical projections.
- [ ] Test overlapping promises, partial receipts, overdue installments, dispute holds and rounding. Reset restores original assumptions. Make no writes or sends. Never describe the difference as a measured effect of Rinmukti.

## M81

**Evaluate a hybrid prediction model only when the evidence supports it.** Can we identify more late bills without overwhelming owners with false alarms?

**Entry condition.** M74 has a reproducible baseline and enough permitted historical outcomes in both classes to evaluate separate time periods. Agree on minimum sample sizes, acceptable wrong-warning rate and a meaningful improvement before training. If data is unsuitable, document why and keep the current rules.

**First PR.** Build an offline comparison. Retain the rules for sparse histories. Compare the last-payment guess, current score and a simple trained model on the same untouched later period. Train on older records and tune on an intermediate period. Use only information available at the prediction date. Do not pool private histories across businesses without permission.

- [ ] Report coverage, precision, recall, false alarms, date error where supported and uncertainty. Check new buyers separately. If displaying probabilities, evaluate calibration. Show explanations a seller can understand.
- [ ] Measure runtime and cost. Test fallback for unavailable models, missing facts and changed input formats. A model must never override consent, payment evidence or dispute holds.
- [ ] Publish a decision record. Only consider a separate opt-in rollout after measurable gains on real held-out data, review of failure cases and a tested rollback to current rules. A synthetic benchmark alone cannot justify release.

## Review checklist

- [ ] Link the tracker row and feature dependencies. Give one before-and-after owner example, the assumptions used, evidence of completion and anything still unverified. Update [feature notes](features.md) only for shipped behavior.
- [ ] For code changes run relevant focused tests plus `npm run typecheck`, `npm run typecheck -w @rinmukti/dashboard` and `npm test`. Use the [test guide](../README.md#tests) for hosting changes. For research and script PRs verify the links, example arithmetic and absence of private data.
- [ ] Test cross-business isolation, roles, missing data, retry behavior and no side effects for previews. Document migration and rollback if storage changes. Use fictional records and simulated gateways for automated tests.
- [ ] Review English, Hindi and Gujarati, Indian number grouping, rupees and paise, mobile layouts, keyboard navigation and accessible text for charts and warnings. Show one clear next action and an explanation when the system cannot recommend one.
- [ ] Keep live verification separate from a passing local test. Record the deployed revision and environment before describing an integration as live.
