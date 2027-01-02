# M101–M115 | Grand finale team plan

[Claim work](#team-tracker) · [Shared checks](#shared-checks) · [Pitch rehearsal](#m114) · [Submission](#m115) · [Earlier roadmap](16-trade-credit-roadmap.md)

**Can a textile supplier accept a buyer’s offer and still pay staff on time?** Start with this decision. Show the shortfall, one affordable counteroffer and the effect of a confirmed payment. A small business owner should be able to explain the recommendation without our help.

This is a plan against [d7f6e97](https://github.com/Urjagajera/Rinmukti/tree/d7f6e97ce3cc3d22c955061599ff8afe60405bd8). Code inspection establishes what exists. Deployment, usability, customer demand and financial outcomes still need separate evidence. Follow [features and limitations](features.md) when describing what ships.

## Team tracker

Claim a row with your handle and draft PR, branch or private task reference. Move Open → In progress → In review → Done when the checks below pass. Record the tested commit and deployment separately. Use Deferred for cuts and give a reason. Keep sensitive evidence in the team’s private workspace. Estimates are focused person-hours for the minimum scope, excluding recruitment, external approvals and travel.

| ID | Deliverable | Priority | Start after | Hours | Owner / PR | Status |
|---|---|---|---|---:|---|---|
| [M101](#m101) | Product audit and integration verification | P0 | Now | 4–6 | [Audit evidence](18-product-audit.md) | In review |
| [M102](#m102) | MSME interviews and business validation | P0 | Now | 4–6 | Unassigned | Open |
| [M103](#m103) | Usability and language fixes | P0 | M101 triage, M102 findings | 3–5 | Unassigned | Waiting for M102 |
| [M104](#m104) | Guided onboarding | P1 | M103 | 2–4 | Unassigned | Open |
| [M105](#m105) | Daily action centre | P1 | M106, M109 | 3–5 | Unassigned | Open |
| [M106](#m106) | Cash flow digital twin and scenario comparison | P0 | M101 cash baseline | 4–6 | [Scenario guide](features.md#m106-compare-cash-scenarios) | In review |
| [M107](#m107) | Explainable collection strategy | P1 | M106, M109 | 3–5 | Unassigned | Open |
| [M108](#m108) | Multilingual conversational assistant | P1 | M107, M112 | 4–8 | Unassigned | Open |
| [M109](#m109) | Buyer relationship protection | P1 | M101 contact audit | 2–4 | [Contact checks](features.md#m109-protect-the-buyer-relationship) | In review, limits still need M102 |
| [M110](#m110) | Business impact and ROI | P0 | M101 cash-cycle baseline | 2–4 | [Impact guide](features.md#m110-show-the-impact-honestly) | In review |
| [M111](#m111) | Advanced ML evaluation | P2 | After finale | 8–16 | Unassigned | Deferred |
| [M112](#m112) | Security, privacy and release checks | P0 | Now, repeat on candidate | 4–6 | Unassigned | Open |
| [M113](#m113) | Market, pricing and unit economics | P0 | M102 findings, reconcile with M110 | 4–6 | Unassigned | Waiting for M102 |
| [M114](#m114) | Live demonstration and fallback | P0 | Rehearse now, lock after M103, M106, M112 | 3–5 | Unassigned | Open |
| [M115](#m115) | Submission, pitch and jury preparation | P0 | Draft now, finish after P0 evidence | 5–8 | Unassigned | Open |

## Delivery order

- **Engineering** starts M101 and M112. Give the other tracks a working revision and a list of demo-safe integrations first. Then cover M106 and critical defects. M112 signs off again on the final candidate.
- **Product and validation** recruits for M102 immediately, observes tasks, prioritises M103 and checks M110. Share anonymised findings with the pitch owner. Coordinate changes to shared screens with engineering.
- **Pitch and demo** starts M113, M114 and the M115 deck outline in parallel. Use the exact screens and amounts from the chosen revision. Agree one submission owner and one independent link checker.
- **Cut line.** P0 means deliver the minimum evidence or fix the blocking defect. Reuse a proven screen if a redesign risks the demo. Take P1 only when P0 is safe, in dependency order. Drop optional changes if there is no time for review and rehearsal. Carry unfinished work to after the finale.

**Team calendar (IST, January 2027).** By 4 January at 11:59 PM, send applicable travel details from outside Delhi NCR and any team changes through the organisers’ email thread. Maximum three members. Target a feature freeze on 4 January and submission by 6 PM on 5 January. The official Reskilll deadline is **5 January, 11:59 PM**. After 5 January, only minor fixes such as a small bug or text correction are allowed. Defer new features and project changes. Use 6–8 January for rehearsals, link checks and Q&A. Confirm current instructions privately with the organisers. Keep the handbook, invitations, travel details and personal contacts out of Git.

## Shared checks

Paths below are relative to [Core](../packages/core/src), [DB](../packages/db/src), [API](../packages/api/src) and [owner screens](../apps/dashboard/app/%28owner%29). Test names refer to [Core tests](../packages/core/test) and [API tests](../packages/api/test). Read the existing implementation and applicable dashboard guidance before editing.

1. For each code PR, capture a failing case or baseline first. List affected roles, seller boundaries, data changes, test output and rollback. Prefer small changes that can be reverted independently. Any schema change needs explicit compatibility and restore evidence.
2. Keep the API authoritative. Check `permissions.ts`, `ownerRoutes.ts` and `roles.ts` together. Test direct requests and page rendering for allowed and denied roles, including another seller. Keep identity checks and the buyer passport owner-only.
3. Preserve units at existing boundaries. Calculate in integer paise where expected, convert rupee inputs once and compare dates on the India business day. Keep predicted lateness separate from an actual unpaid balance past due. Simulations never move money, approve terms or send messages.
4. Use in-memory demo data for rehearsals. No real recipient, paid call, production restore or live charge is part of the default checks. Keep secrets, buyer links, IDs, statements, raw interviews and test credentials out of public PRs. Store only sanitised evidence with consent.
5. Recheck the affected tests plus this minimum regression set from the repo root. For dashboard changes, also check the production build and the affected screens on phone and laptop. Run individual test files by path for narrower checks.

```sh
npm run typecheck
npm run typecheck -w @rinmukti/dashboard
npm test -- demoStory tradeCredit collectionsJourney cashScenario orderCash planPreview members
npm run build -w @rinmukti/dashboard
```

**Colab only for all ML fitting.** The full test suite includes `packages/seed/test/model.test.ts`. Avoid unfiltered tests, `release:verify` and `prediction:compare` locally. Use the targeted checks here and the hosted protocol in M111. Do not claim a full-suite pass from a targeted run.

## M101

### Product audit and integration verification

- [x] Create a coverage table from [features](features.md) for M1–M100. Record workflow, role, build SHA, environment, test case, observed result, mode (live, test, simulated, disabled or unverified), failure owner and evidence. Treat M94 as deliberately inactive.
- [x] Trace sign-in → buyer → import → reminder → payment → receipt → cash and the separate credit journey. Review API `preflight.ts`, `releaseProbe.ts`, `providerConfig.ts`, `scheduler.ts` and the [hosting guide](../deploy/README.md). Compare deployed API, dashboard and migration state with the release candidate. Record cold and warm load times and mobile errors.
- [x] Check AI fallback, Twilio, WhatsApp, email, Razorpay, Tally and Zoho individually. A configured key does not prove delivery. Use approved test environments or stubs and state what remains untested.
- [ ] **Accept** when the two demo journeys are repeatable, every critical path has a result and every blocker is fixed and retested or removed from the pitch. Cover `preflight`, `releaseProbe`, `providers`, `books`, `scheduler` and `collectionsJourney`. Give M112 and M114 the exact candidate revision.

## M102

### Real MSME interviews and business validation

- [ ] Target 3–5 owners or accountants, starting with textile suppliers. Ask how they handled their last overdue invoice, the time spent, tools used and how they decided whether to wait. Ask about willingness to pay after the tasks.
- [ ] Use the same fictional records for everyone. Ask each participant to add a buyer, find the first shortage, choose a payment split and explain the order advance. Record time, first attempt, prompts, misunderstandings and confidence. Never ask for portal credentials or real tax IDs.
- [ ] **Accept** a dated, anonymised summary with actual sample size, task completion counts, objections, price feedback, consent for any quote and decisions for M103 and M113. If recruitment falls short, label the evidence gap. Never substitute a teammate rehearsal for customer validation.

## M103

### Usability and language fixes

- [ ] Rank observed blockers by severity and frequency. Start with `page.tsx`, `buyers/[code]/DetailsForm.tsx`, `receivables/BillForm.tsx` and `installments/CashCheck.tsx`. Preserve name-only buyer entry, optional business details and owner-only checks.
- [ ] Improve unclear labels, next steps, empty states and recoverable errors through dashboard `lib/i18n.ts` and Core `words.ts`. Check English, Hindi and Gujarati, keyboard focus and a narrow phone viewport. Never hide a warning to simplify a screen.
- [ ] **Accept** when the top blockers have repeatable before/after evidence. Target unassisted buyer entry within 30 seconds, a bill within 60 and identifying a shortage within 30. Report actual results against targets. Run `dashboardLabels`, `words`, `buyerDetails` and `buyersAndBills`.

## M104

### Guided onboarding

- [ ] Walk a fresh owner through existing setup preview, role tour, one buyer or import, first bill and first useful forecast. Inspect Core and DB `setup.ts` and API `/setup/preview` and `/me/tour`. Add guidance only where users get stuck.
- [ ] **Accept** skip, resume, refresh and role-change tests. Preview creates no records, repeated submission creates no duplicate bill, missing cash stays unknown and optional integrations never block entry. Check `setup`, `members` and `importApi`.

## M105

### Intelligent daily action centre

- [ ] Bring one ranked next action to Today using existing `briefing.ts`, `cashStory.ts` and `rankCalls`. Show the first short day, eligible amount, remaining gap, why this buyer and a link to the permitted workflow. Distinguish potential receipts from cash already received.
- [ ] **Accept** when Today, Briefing and Cash agree for the same business date and inputs. Test no balance, no shortage, no eligible call, a broken commitment and a payment arriving after generation. Recheck eligibility before action. Never duplicate scheduler jobs or expose amounts to restricted roles. Run `briefing`, `cashStory`, `agenda` and `members`.

## M106

### Cash flow digital twin and scenario comparison

- [x] **Minimum cut** connect the existing previews with clear navigation and a consistent baseline, proposed change, lowest balance, first shortage and reserve gap. Use `cash/Scenario.tsx` and `cash/Decide.tsx` with Core `cashScenario.ts`, DB `cashBills.ts`, `planCash.ts` and `orderCash.ts`. Keep each route’s cash, credit and approval checks.
- [x] Compare a delayed receipt, partial collection, installment offer and new credit order. Reuse `compareCash`, `decideCash`, `previewPlan` and `previewOrder`. If simultaneous shocks or hypothetical expenses require new calculation logic, defer them. Separate previews cannot be added together.
- [x] **Accept** the payroll example with ₹70,000 cash, ₹1,20,000 wages and ₹10,000 reserve. A ₹20,000 receipt leaves a ₹40,000 reserve gap. A ₹60,000 receipt covers it. In the separate trade example, ₹80,000 required by credit and ₹40,000 required by cash yield an ₹80,000 advance.
- [x] Test duplicate receipts, opted-out balances, same-day costs, blank dates, impossible partial dates and forecast limits. Clear the preview and confirm all real balances, limits and reminders remain unchanged. Run `cashForecast`, `cashScenario`, `planPreview`, `orderCash`, `credit` and `tradeCredit`.

## M107

### Explainable collection strategy

- [ ] Extend `contactAdvice.ts` in Core and DB. Present one reasoned suggestion such as wait, request a smaller payment, resolve a dispute or ask the owner to review. Connect to existing installment, proof and recovery screens. Keep an owner approval step for sensitive decisions.
- [ ] **Accept** examples for a loyal buyer with a first delay, repeated missed dates, an open dispute and a pending payment proof. Show the supporting facts and what would change the advice. No automatic refusal, escalation or message. Verify `contactAdvice`, `installments`, `paymentProofs` and `disputes`.

## M108

### Multilingual conversational assistant

- [ ] Trace `askOwner` in DB `ask.ts`, API `askAi.ts` and `askMay`, chat history and the existing voice route. Support a small set of tested questions about cash gaps, delayed receipts and next actions. Reuse M106 calculations and M107 reasons. Ask for clarification when a buyer or date is ambiguous.
- [ ] **Accept** equivalent answers in English, Hindi and Gujarati against exact dashboard amounts and dates. Check follow-ups, unavailable AI or speech, missing history and loss of permissions mid-chat. Keep typed input and deterministic fallback. Never send private identity evidence to a provider or let a reply execute a payment or contact action. Test `ask`, `askAi`, `askChats` and `members`.

## M109

### Buyer relationship protection

- [ ] Review the M79 advice thresholds with M102 participants. Show recent contacts, channel permission, tone and the reason to wait. Core `invoiceReminders.ts` and DB `voice.ts` remain responsible for delivery eligibility. Advice alone cannot authorise sending.
- [x] **Accept** a matrix for opt-out, voice stop, channel consent, quiet hours, contact cap, active promise, dispute, pending proof and mixed eligible bills. Check once at suggestion and again at dispatch, including a stop between the two. Suppressed amounts still count as receivables. Run `contactAdvice`, `invoiceReminders`, `demoStory`, `twilioVoice` and `whatsapp`.

## M110

### Business impact and ROI

- [x] Reuse M55’s cash-cycle observations and M76’s `cash-cycle/Sooner.tsx` → Core `paidSooner.ts`. Separate measured before/after figures from editable assumptions. Include periods, sample sizes, exclusions and the insufficient-history state. Do not label mean paid-invoice days as DSO. A DSO measure requires average receivables and net credit sales over the same period.
- [x] **Minimum cut** prepare a labelled example and one shareable, sanitised summary. Add overdue trends, kept promises or staff time only with documented inputs and comparable periods. Defer a new report export if it risks release.
- [x] **Accept** ₹3.65 crore annual credit sales and 10 days earlier collection yielding ₹10 lakh released once. At 14% annual borrowing cost, full replacement of borrowing implies ₹1.4 lakh estimated annual interest saved before subscription cost. Never add released cash to profit. Test missing rate, zero improvement, invalid days, annualised fees and insufficient observations with `paidSooner` and `soonest`.

## M111

### Advanced ML evaluation after the finale

- [ ] Keep [M93’s negative result](m93-benchmark.md#result) and M94 disabled. Use the [dataset protocol](trade-dataset.md) and [benchmark notebook](../notebooks/Rinmukti_M93.ipynb) only in hosted Google Colab for training. Record input digest, seed, package versions and candidate policy. Never upload real records without explicit permission and an approved data handling plan.
- [ ] Pre-register a cost-sensitive or hybrid candidate, calibration, paid-only delay evaluation, fallback for new buyers and a fresh untouched evaluation set before tuning. Keep identification fields, future events and simulated review truth out of predictors. Prediction cannot define overdue status or prove dishonesty.
- [ ] **Accept** a reproducible report of coverage, error counts, calibration, recall, wrong-warning share and paired intervals, including negative findings. Retain the minimum 30 examples per class, at least five percentage points recall gain, positive lower 95% bound and no higher wrong-warning share on both holdouts. Require a separate approved real evaluation before any trial. No runtime model changes here.

## M112

### Security, privacy and production hardening

- [ ] Use `permissions.ts`, `buyerPassport.ts`, `buyerIdentity.ts`, `businessData.ts` and the existing [incident](13-incident-runbook.md) and [records](14-records-runbook.md) procedures. Verify role removal, expired sessions, seller separation, private links, rate limits, validation and redacted exports. Review GSTIN visibility and confirm submitted PAN stays out of logs, URLs, reports and chats.
- [ ] Check webhook verification, duplicate payment events, retries, scheduler overlap, paid-provider opt-in, limits and fallback using isolated fixtures. Exercise a restore only in a disposable environment. Identify a release owner, alert path, last known good revision and rollback procedure.
- [ ] **Accept** redacted evidence for `members`, `devices`, `dataControls`, `invoicePayApi`, `scheduler`, `providers` and `tradeCredit`. Block release for exposed private data, duplicate money movement, uncontrolled sending or broken sign-in. Rerun M101 checks after remediation. Report any untested hosted controls explicitly.

## M113

### Business model, pricing and unit economics

- [ ] Start with Surat textile suppliers as a hypothesis. Use M102 to identify the buyer, user, current tools, objections and price sensitivity. Compare accounting, collections and financing alternatives with dated primary sources. Test accountant referrals and trade associations as acquisition channels.
- [ ] Build a bottom-up TAM/SAM/SOM worksheet with sourced customer counts, segment filters, reachable customers and annual price. Core `plans.ts` currently proposes Pilot ₹0, Starter ₹499 and Growth ₹1,499 monthly. Reconcile alternative price ideas with these plans and DB `plans.ts`. Do not imply paying customers or live subscription billing.
- [ ] **Accept** low/base/high cases over three years with price mix, churn, acquisition spend, support, hosting, voice minutes, messaging, AI, currency assumptions and taxes. Show contribution per account, CAC, estimated LTV, payback and break-even. Flag non-positive contribution and unknown costs. Check units against `providerBudget.ts` and usage limits. Keep estimated owner savings from M110 separate from Rinmukti revenue.

## M114

### Interactive demonstration

- [ ] Adapt the [three-minute script](demo-script.md) to a two-minute live segment. Use API `demo.ts` and `demoStory.ts` with `npm run demo` and a prebuilt dashboard. One presenter operates Today and Installments. A second teammate plays Mehta on a phone. Keep the [trade story](trade-credit-walkthrough.md) with `npm run demo -- trade` for Q&A, using a separate reset. Never combine the two businesses’ balances.
- [ ] Show a late warning and its reason, the ₹20,000 offer, ₹60,000 counteroffer, buyer response, owner approval, simulated UPI and updated balance. Verify ₹1,40,000 remains due and replaying the same event creates no extra payment. Clearly identify synthetic data and simulated delivery or payment. Never expose payroll details in the buyer message.
- [ ] **Accept** three timed runs from restart, using the dates printed at launch. Check phone Wi-Fi, a second browser fallback, projector visibility, offline deck and recorded video. Repeat `demoStory` and `tradeCredit` on the candidate. If over time, cut optional screens first. Keep the live prototype ready.

## M115

### Submission, pitch and jury preparation

- [ ] Assign a submission owner. Submit all five on Reskilll by the deadline above. Use the final project title, written brief (problem, users, solution and workflow), actual stage deck, short working-demo video link and working prototype link. Put dedicated synthetic test login details in the submitted brief if required. Test every link in a private browser without access requests. Save private confirmation, final revision and backup copies.
- [ ] Map the deck to technical execution (25%), problem and business relevance (20%), innovation (20%), business model and scalability (20%) and communication (15%). Include one verified business story, a clear point of difference, a live demo, pricing and growth. Label simulated examples and unsupported assumptions. Keep architecture, alternatives and M93 evidence in backup slides.
- [ ] **Rehearsal target** 0:00–0:55 problem and evidence, 0:55–1:15 difference, 1:15–3:15 live demo, 3:15–3:45 technical choices, 3:45–4:25 business and growth, 4:25–4:40 close. The five-minute cap includes the demo. Practise three minutes of jury questions. The two-minute changeover is reserved for the following transition.
- [ ] **Accept** independent link verification, submission receipt, two timed mock juries and named speakers for payment failure, owner consent, differentiation, synthetic evidence and margins. On 9 January the whole team reports at BIMTECH, Greater Noida at 8:30 AM. Naan Stop is slot 25, scheduled 4:00–4:10 PM. Follow announcements and stay through the 6 PM close. Bring college and government photo IDs, charged devices, charger, working prototype and offline materials.
