# M89–M100 | Trade credit and buyer verification

Next steps · [Grand finale roadmap and team tracker, M101–M115](17-grand-finale-roadmap.md#team-tracker)

[Team tracker](#team-tracker) · [Existing features](features.md) · [Shared safeguards](#shared-safeguards) · [Release checklist](#release-checklist)

**A buyer wants ₹1,00,000 of goods on 45-day terms. What should I check before dispatch?** Help the seller verify who is ordering, understand earlier payments, review unusual events and work out an advance the business can afford. The owner decides the terms. This plan covers sales of goods or services on credit. Lending, loan underwriting, shared blacklists and automatic credit refusals are outside scope.

These are proposed changes against [M88, a1874d4](https://github.com/Urjagajera/Rinmukti/tree/a1874d4fea993c9bc2ba848065b41350f658109f). The implementation notes in [features.md](features.md) describe shipped work. Update them as each milestone lands.

## Team tracker

Claim one row with a GitHub handle and branch or draft PR. Change Open to In progress, In review and Merged. Record the deployed revision and live checks separately. P0 is the first release scope, P1 follows it. M94 is conditional. Estimates are planning ranges in person-days, excluding provider approval, obtaining permissioned data and scheduling owner interviews.

| ID | Deliverable | Priority | Start after | Days | Owner / PR | Status |
|---|---|---|---|---|---|---|
| [M89](#m89) | Fix contact eligibility and order dates | P0 first | M78–M80 | 1–2 | Unassigned | In review |
| [M90](#m90) | Optional business details and private PAN entry | P0 | M84, M86, M88 | 2–3 | Unassigned | In review |
| [M91](#m91) | Identity consistency and verification history | P0 | M90 | 2–4 | Unassigned | In review |
| [M92](#m92) | Synthetic dataset v2 | P0 | M74, M81 | 2–4 | Unassigned | In review |
| [M93](#m93) | Benchmark late-payment models | P0 | M92 | 3–5 | Unassigned | In review: [no model passed](m93-benchmark.md#result) |
| [M94](#m94) | Optional model trial with rules fallback | Conditional | M93 passes and real evaluation approved | 2–4 | Unassigned | [Rules retained](model-decision.md#m94-a-trial-in-the-live-app) |
| [M95](#m95) | Buyer payment reliability and trends | P0 | M24, M77 | 2–3 | Unassigned | In review |
| [M96](#m96) | Suspicious activity review | P0 | M91, M95, M86 | 3–5 | Unassigned | In review |
| [M97](#m97) | Buyer Trust Passport | P0 | M91, M95, M96 | 2–4 | Unassigned | In review |
| [M98](#m98) | Pre-sale trade credit assessment | P1 | M89, M97 | 2–3 | Unassigned | In review |
| [M99](#m99) | Monitor changes and alert the owner | P1 | M95–M97 | 2–4 | Unassigned | In review |
| [M100](#m100) | End-to-end validation and demo | P0 | Each release candidate | 2–3 | Unassigned | In review |

### Parallel work

- **Collections and cash** can start M89 immediately. Agree on the effective advance date and contact eligibility fields with the M98 owner.
- **Buyer records** can start M90 and draft M91 response fixtures. Agree with M96 on check statuses, safe reason codes and timestamps before adding tables.
- **Data and evaluation** can start M92 independently. M93 produces a decision even if no model qualifies. M94 may stay off indefinitely.
- **Product and QA** can start M95, sketch M97 with mock summaries and prepare M100 test cases now. Run M100 on the P0 cut, then repeat with M98 and M99. A disabled M94 never blocks a release.

## Existing code to preserve

Paths below use Core for [packages/core/src](../packages/core/src), DB for [packages/db/src](../packages/db/src), API for [packages/api/src](../packages/api/src), Seed for [packages/seed/src](../packages/seed/src) and dashboard for [apps/dashboard](../apps/dashboard). Owner screens are under `apps/dashboard/app/(owner)/`.

| Current behavior | Where to start | Compatibility requirement |
|---|---|---|
| Name-only creation, old-name matching and approval of imported changes | DB `buyerDetails.ts`, API `detailsBody.ts`, dashboard `buyers/new/page.tsx` and `buyers/[code]/DetailsForm.tsx` | Reuse GSTIN. Staff and buyer forms share validation. Keep private fields out of the shared contract. |
| Invoice CSV and spreadsheet imports handle GSTIN separately | Core `invoiceIntake.ts` and `tableImport.ts` | Test both existing import paths, including blanks and malformed values. No new required columns. |
| Buyer self-service, payment proof and signed records | DB `buyerAccess.ts`, `paymentProofs.ts`, `offlinePayments.ts` | No internal findings on buyer routes. A proof submission leaves the ledger unchanged until confirmed. |
| Seller-specific credit and owner limits | Core `credit.ts`, DB `credit.ts`, API `ownerRoutes.ts` | Preserve existing limits, including explicit zero. Higher buyer credit scores and higher invoice risk scores have opposite meanings. |
| Due dates, scoring, replay and candidate reminders | Core `invoices.ts`, `predictionCheck.ts`, DB `invoices.ts`, `reminders.ts` | Keep recorded due dates, balances, holds, opt-outs and contact checks authoritative. |
| Authorization | Core `roles.ts`, API `permissions.ts` and `ownerRoutes.ts` | The general buyer read route is available to every role. Register new routes explicitly and enforce permissions before selecting sensitive data. |

## Shared safeguards

1. **Separate four questions.** An unpaid balance past its due date is overdue. Predicting lateness before the due date is an estimate. Reliability describes observed payments. Identity or transaction inconsistencies require review. No one signal proves dishonest intent.
2. **Keep routine work simple.** A name still creates a buyer. Optional fields, unavailable providers and sparse history must not prevent invoicing, receiving payment or producing a receipt. Explain unknowns without converting them to zero scores.
3. **Use separate, seller-scoped data.** Every read, write, match and cache key must include the authenticated business. Verify the buyer belongs to it. Never match or share actual buyer records across businesses. Do not use PAN, GSTIN, names, contact details, language or location as ML features.
4. **Minimize identity data.** Prefer checking consistency without retaining raw PAN. Restrict verification actions and full evidence to the owner initially. Store masked summaries, status, source, actor, checked time and record version. If retention becomes necessary, document purpose, permission, expiry, encryption and key handling before enabling it. No raw identifiers in logs, URLs, analytics, AI prompts, notes, exports or test fixtures added by this work. Review existing GSTIN visibility because a GSTIN contains PAN characters.
5. **Make rollback possible.** New schema changes must be additive and nullable or default-safe. Allocate unique migration numbers from the latest main. At M88 the last file is `20261231000028_m87_ask_chats.sql`. Existing buyers start unchecked. Deploy compatible readers before enabling writers. Disable new reads, jobs and providers independently on rollback. Do not alter signed payments or historical audit records.
6. **Keep simulations separate.** Mark examples and provider fixtures clearly. No provider login, paid service, live message or production write is needed for the baseline tests. Keep new dependencies out of the default dashboard and server build unless reviewed.

## M89

### Correct three reproduced regressions first

**First PR.** Add failing tests next to Core `orderCash.test.ts`, `cashScenario.test.ts` and API `demoStory.test.ts` or `credit.test.ts`. Fix contact ranking and advance dates in separate commits. Use the same core calculation for the API and screen. Add boundary tests for due yesterday, due today, partial payment and fully settled. Keep the existing DB `invoices.ts` comparison of due date before the India business date for overdue balances, separate from the M54 prediction grace period.

- [x] **Opt-out.** In the M75 demo, record Mehta’s open balance and the first short day, then opt the buyer out. The buyer must disappear from “Which call helps most?” while the receivable and forecast remain intact. Review DB `cashBills.ts`, Core `cashScenario.ts` and `cashForecast.ts`, and dashboard `cash/Decide.tsx`. Keep financial receivables separate from eligible contact suggestions. Check voice stops, unresolved payment proof, disputes, promises and mixed eligible bills. Recheck at send time.
- [x] **Invalid date order.** Freeze today at 4 January 2027. Use ₹1,80,000 outstanding, ₹2,00,000 limit, ₹1,00,000 order, ₹60,000 cost due 8 January, ₹30,000 starting balance and ₹10,000 reserve. With the rest due 4 or 5 January and the advance blank, the old code suggests ₹80,000 on 5 January. A partial advance must precede the rest. Explain when dates need changing. Test full prepayment separately.
- [x] **Date shown differs from projection.** With the same facts, enter ₹80,000 advance, leave its date blank and set the rest to 20 January. The UI can show 4 January while the calculation uses 7 January, giving minima of ₹50,000 versus ₹30,000. Return the resolved date from Core `orderCash.ts`, validate in DB `orderCash.ts` and render it in `credit/OrderCheck.tsx`. Replaying the displayed terms must reproduce every figure. Cover explicit dates, same-day expenses and the 90-day boundary.

## M90

### Add optional business identity details without slowing down buyer entry

**First PR.** Preserve the normal M88 form and put optional business details behind a disclosure. Reuse name, contact, phone, email, GSTIN, city and language. Add optional legal name, business type, registered address, Udyam reference and preferred trade terms. Link to the existing owner credit limit. A preferred term is a draft default and cannot rewrite existing bills.

- [x] Owner can enter PAN for a specific check with an explanation of its use. Use a dedicated protected operation. Never append PAN to the shared `BuyerDetails` object, the generic buyer JSON or M86 self-service forms. Discard plaintext after the check by default. If GSTIN alone suffices, skip redundant PAN entry.
- [x] Keep existing staff permissions for ordinary buyer details. An omitted field preserves its value. Explicit clearing requires the appropriate role. Keep existing name and alias checks, seller locks and M84 change review. Imports must never mark a supplied identity as verified.
- [x] Test name-only creation by eligible roles, a buyer without GST registration, edit and clear, conflicting imports, duplicate names, another business and older clients. Inspect API responses, error messages, change history and export paths for unintended disclosure. Extend API `buyerDetails.test.ts`, `buyerHistory.test.ts` and `members.test.ts`.

## M91

### Explain what was checked and by whom

**First PR.** Add local format and consistency checks with a manual verification record. Use the existing GSTIN formats and fixtures to avoid changing import behavior silently. Compare the supplied PAN to the PAN segment of a supported GSTIN when both are present. Keep separate results for syntax, consistency and external evidence.

- [x] Distinguish missing, invalid format, locally consistent, mismatch, manually checked, provider verified, unavailable and stale. Show check type, source and date. Format alone cannot produce a verified badge. A change to relevant identity fields invalidates the corresponding result.
- [x] Within one seller, show a possible duplicate for a repeated GSTIN. Multiple registrations under one PAN may be legitimate branches. Support review, correction and dismissing a false match. Never auto-merge buyers or rewrite payment history.
- [x] Start with manual checks using the [GST taxpayer search guide](https://tutorial.gst.gov.in/userguide/taxpayersdashboard/Search_Taxpayer.htm) and [PAN verification guide](https://www.incometax.gov.in/iec/foportal/help/how-to-verify-pan). Any automated adapter requires authorized access, an explicit off switch, a timeout and a test double. Keep portal credentials and one-time codes outside Rinmukti.
- [x] Test malformed input, legal versus trade names, unavailable service, stale results, branch registrations, edits during a check and cross-business isolation. A delayed response must not verify a newer profile. A failed lookup must never imply fraud.

## M92

### Generate a second, reproducible dataset

[Generation commands, schema, checksums and frozen splits](trade-dataset.md)

**First PR.** Add a versioned generator alongside Seed `invoices.ts`, `evaluation.ts` and `large.ts`. Preserve M74 fixtures, seeds, scripts and the M69 performance dataset. Provide a fast smoke preset and a separate full run targeting 100 synthetic sellers, 5,000 buyers and 100,000 invoices over 24–36 months. Publish the command, seed, schema, generator version and counts. Generate files on demand outside Git.

- [x] Include reliable, habitually late, seasonal, financially stressed, partial-payment, dispute-heavy, broken-promise, new, deteriorating and high-exposure buyers. Vary terms, amounts, missing history, random shocks and business mix. Never feed hidden personas or generation parameters into predictors.
- [x] Use fictional keys and clearly simulated verification results. Separately generate benign branches, corrected typos, shared contacts, repeated references and unmatched proof. Record scenario truth for review tests only. Do not train a fraud classifier on these labels.
- [x] Preserve event dates, original amounts, allocations, balance changes, approvals and cancellations. At each checkpoint expose only facts then known. Exclude outcomes still undecided. Confirm no negative outstanding, duplicated payment, future leakage or cross-seller join.
- [x] Identical seeds reproduce the same manifest and totals. Freeze independent later-period and unseen-business test partitions before tuning. Report label prevalence, missingness and cases excluded. Do not export identifiers from any real business.

## M93

### Test whether ML improves early warnings

[Colab benchmark, inputs and decision protocol](m93-benchmark.md) · Hosted results pending.

**First PR.** Keep `npm run prediction:report` and `npm run prediction:compare` reproducible. Add a separate offline benchmark with the last-payment guess, current rules and M81 model. Start with logistic regression and a tree baseline. Compare Random Forest, XGBoost and LightGBM when available in an isolated, pinned environment. Evaluate delay regression separately on eligible paid bills.

- [ ] Predict seven days before due using the M54 short-term adjustment and configured grace rule. The live overdue flag still follows the actual due date and unpaid balance. Never use future payments, later disputes, post-check reminders, identifiers or final statuses as predictors.
- [ ] Compare on matching eligible bills. Use earlier periods for training, intermediate dates for tuning, then a frozen later test and separate unseen sellers. Report new buyers and fallback coverage separately. Candidate features include signed delays, late share, trend, relative invoice size, terms, existing exposure and prior commitments.
- [ ] Report sample counts, precision, recall, false warnings, F1, PR-AUC, date error, late rupees identified, runtime and uncertainty. Report calibration before any probability display. Keep synthetic findings separate from real evidence. Compare with the [M74 report](prediction-report.md) and [M81 decision](model-decision.md).
- [ ] Preserve the M81 trial criteria in Seed `model.ts`. Require at least 30 late and 30 on-time training examples, at least five percentage points more late bills caught than the rules, a 95% interval for improvement entirely above zero and no higher proportion of wrong warnings. Publish the decision and negative results. Synthetic success alone cannot enable M94.

## M94

### Trial a model only after it earns a place

**Entry decision.** Require an M93 pass, permissioned real-history evaluation meeting the same criteria, an identified maintainer and an approved rollback. Without these, record “rules retained” and continue M95–M100. Keep the default install free of training dependencies.

**First PR if eligible.** Run a versioned model in shadow mode for an opted-in test business. Compare predictions with current rules without changing visible bands, reminder dates, eligibility or customer contact. Record model version, decision time, fallback reason and aggregate error metrics without raw profile data.

- [ ] Missing artifacts, stale inputs, insufficient history, invalid output, timeout and disabled mode return the existing rule result. Verify the application starts without the model. Test one business enabled and another disabled.
- [ ] Review owner-facing explanations and calibration before any visible trial. A future promotion requires a separate PR with reminder-volume comparisons, human review and a tested switch back to rules. Never let a model authorize an order, change a balance or override a contact hold.
- [ ] Rehearse disabling the trial mid-run. Compare the resulting invoice bands, planned contacts and ledger totals with a rules-only replay and investigate any difference.

## M95

### Show payment reliability separately from identity

**First PR.** Extend DB `buyerProfile.ts`, `credit.ts` and `promiseHistory.ts` with a seller-local summary. Reuse M24 credit calculations and M77 resolved dates. Show bill count, on-time share, typical days late, recent trend, unpaid and disputed exposure, outstanding promises and missed dates. Explain each window and link to the contributing records.

- [ ] Count a resolved promised date once, even across multiple bills or an installment plan. Exclude active, replaced and cancelled commitments from the kept rate. Show outstanding promises separately. Keep M77’s 90-day scope visible.
- [ ] Compare comparable periods. Show the most recent three settled bills against the preceding three only when both groups exist. Give counts for sparse histories and “No payment history yet” for a new buyer. Preserve M24's own thresholds and distinguish its lateness definition from M54’s grace window.
- [ ] Test early payment, installments, unresolved disputes, a reversed payment, missed date later settled and same-name buyers at two sellers. Explain data corrections and the limits of recorded promise outcomes. Do not add an existing penalty twice or silently change credit limits.

## M96

### Flag unusual activity for review

**First PR.** Start with transparent, testable review reasons. A finding contains seller, buyer, source event, safe reason, observed date, evidence reference, suggested next check, state and reviewer. Run deterministic checks on local records first. Keep any experimental anomaly model offline.

| Evidence | Owner’s next step | Safeguard |
|---|---|---|
| PAN/GSTIN mismatch or registration status changed | Check the relevant document and source date | A typo, branch or unavailable source can explain a discrepancy |
| Contact change followed by an unusually large order | Confirm with the previously known contact through an appropriate channel | An ordinary edit alone does not imply wrongdoing |
| Rapid exposure increase or deteriorating payments | Review earlier bills and advance terms | Show payment risk separately from identity concerns |
| Reused reference or unmatched transfer proof | Compare amount, date, reference and bank entry using M58/M86 | Never post, reject or reverse money based on the flag alone |

- [ ] Reuse M84 change approvals and M86 proof review. Provide open, under review, resolved and dismissed states with an audit event. Deduplicate repeated events. Reopen only for materially new evidence. Give a clear correction path and preserve a record of why the owner dismissed a flag.
- [ ] Use M92 to test expected triggers and benign lookalikes. Measure false alerts, review time and missed scenarios. Document threshold assumptions. A repeated amount, missing registration, thin history or late payment alone cannot justify a fraud accusation.
- [ ] Compare simple outlier statistics with Isolation Forest offline only if useful. Synthetic events are engineering tests. Supervised fraud detection requires independently confirmed outcomes and a new evaluation decision. No public fraud badge, cross-business blacklist or automatic trade refusal.

## M97

### Put the evidence together in the Buyer Trust Passport

**First PR.** Extend the existing buyer detail page. Start with an owner-only view using three independent summaries from M91, M95 and M96. Add order context from the existing credit preview. Return only permitted fields from the server and set private responses to no-store. Do not make private data available through the general buyer route, Ask, buyer sign-in or public payment links.

- [ ] Answer “Who am I dealing with?”, “How have they paid us?”, “What needs checking?” and “What terms could work?” Each section shows source, date, evidence quality and one next action. No single trust score or definitive fraud verdict.
- [ ] Show a new business with no history, a reliable buyer with a recent contact edit, and a slow payer with matching details. A stale or unavailable check stays visibly distinct from a mismatch. Provide links to correct details, review evidence and check an order.
- [ ] Verify owner access, denied roles, switched businesses and masked output. Test English, Hindi and Gujarati, keyboard and 360 px layouts. Ask owners to explain why a verified identity can still carry payment risk. Record misunderstandings.

## M98

### Assess an order before selling on credit

**First PR.** Link the passport to M78’s existing order preview. Reuse Core `credit.ts` and `orderCash.ts`, DB `orderCash.ts`, API `GET /api/owner/credit/:code/order` and dashboard `credit/OrderCheck.tsx`. Keep existing credit-read and cash-read checks. Add private review context only for the permitted owner. Never put identifiers or review notes into simulator URLs.

- [ ] For a ₹1,00,000 order, ₹1,80,000 outstanding and ₹2,00,000 limit, show ₹20,000 available and ₹80,000 credit advance. With ₹30,000 starting cash, ₹60,000 cost before the remaining receipt and ₹10,000 reserve, cash alone requires ₹40,000. Show why ₹80,000 is the larger requirement and when it must clear.
- [ ] Compare no order, full credit, owner terms, suggested terms and delayed payment. Flag stale balance or missing costs. If a viable split does not exist, explain the constraint. Unknown credit is distinct from advance-only and already-over-limit.
- [ ] Let the owner review a discrepancy before choosing terms. A preview must never create a sale, change a limit, message a buyer or imply receipt of an advance. Re-run M89 tests and compare dashboard amounts against the API in paise.

## M99

### Notify owners when something materially changes

**First PR.** Reuse the private notice and briefing flows in DB `agenda.ts`, `briefing.ts` and API `scheduler.ts`. Keep operational incident alerts separate. Start with in-app notices for the owner only. The existing GET /notices route uses general read permission. Filter server-side before returning any private item, count, link or preview, including the latest-notice and push paths. Build from recorded changes. Do not start paid background registry calls.

- [ ] Trigger on an accepted sensitive detail change requiring recheck, newly unmatched evidence, new repeated missed commitments or meaningful deterioration across comparable periods. Describe what changed, when, why it matters and the next review action. Avoid alerts for ordinary edits or unchanged findings.
- [ ] Key each notice by business, buyer, reason and source revision. Retry or simultaneous runs must not duplicate it. Resolve or supersede stale notices and record dismissals. Enforce access again on open. Keep lock-screen text generic and respect notification preferences.
- [ ] Test a failed job, recovery, simultaneous workers, corrected data, changed role, removed user and two businesses. Measure alerts per owner, repeated alerts, dismissals and review time. Disable the new job without interrupting reminders or payments.

## M100

### Prove the trade credit journey end to end

**First PR.** Add an isolated fictional scenario beside API `demoStory.test.ts` and `collectionsJourney.test.ts`. Keep the [three-minute collections demo](demo-script.md) runnable unchanged. Create a separate trade credit walkthrough and mark every simulated lookup, order and receipt. Run the following as both a guided demo and an automated regression suite where practical.

1. Add a name-only buyer. Confirm invoices still work and missing history stays unknown. Add fictional verification evidence, correct a discrepancy and confirm older checks become stale.
2. Open an established buyer with eight resolved dates, three kept. Review a changed contact without accusing or automatically refusing the buyer. Verify the owner can dismiss a false match and another seller cannot see it.
3. Reproduce the M98 ₹80,000 advance example. Check the first feasible date, delay the receipt and show the resulting cash gap. Confirm this preview saved no money or order. With M98 disabled, use the existing M78 screen.
4. Create a separate test invoice through normal intake. Show the pre-due warning, then advance the test clock past due with a balance remaining. Explain why the overdue status is factual. Repeat with M94 disabled and with a missing model.
5. Opt out and verify contact recommendations and sends stop while balances remain. Review a submitted payment proof, confirm through the existing test route once and replay it. Check the remaining balance, receipt, forecast, promise history and audit trail.
6. Repeat with restricted roles and an unrelated seller. Confirm no private flags, raw tax details or cash facts appear in buyer pages, message drafts, exported samples, screenshots or assistant prompts. Verify M99 deduplication when enabled.

**Owner validation.** Invite 3–5 owners or accountants to try the fictional journey without coaching. Record counts, time, help needed, mistaken decisions and whether they can distinguish identity, payment history and a forecast. Obtain permission before recording or quoting. Report actual evidence and open issues, including untested integrations. Do not describe synthetic model results as business performance.

## Release checklist

- [ ] Link the milestone, PR, dependencies and tested revision. Give a before-and-after owner example, list changed permissions and note data retained. Claim one feature at a time and coordinate shared schema changes.
- [ ] Run focused tests, then `npm run typecheck`, `npm run typecheck -w @rinmukti/dashboard`, `npm test` and `npm run build -w @rinmukti/dashboard` for integrated app changes. Re-run both prediction commands for scoring changes. See [test instructions](../README.md#tests).
- [ ] Suggested focused suites include `npm test -- orderCash cashScenario credit demoStory`, `npm test -- buyerDetails buyerHistory members invoiceIntake tableImport` and `npm test -- predictionCheck promises paymentProofs reminders scheduler`. For M92–M94 also run `npm test -- predictionSet model`. Add regression tests for new behavior. Do not weaken existing assertions to make a change pass.
- [ ] Verify setup from a clean database and upgrade from M88. Test the old client against the new API, provider unavailable, stale results, missing optional fields, repeated actions, permission changes and rollback with new features off. Follow the [records runbook](14-records-runbook.md).
- [ ] Keep model experiments and demo fixtures reproducible without live credentials. Record pass counts and skipped checks. Publish the decision and limitations with any new metric. Do not claim deployment or external verification from passing local tests.
