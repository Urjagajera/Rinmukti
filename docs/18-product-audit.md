# M101 | Product audit and integration verification

2 January 2027 IST · [Finale tracker](17-grand-finale-roadmap.md#team-tracker) · [Product inventory](features.md)

**Go for a local rehearsal with fictional businesses. Hold the hosted demo.** Show the owner protecting payroll with a counteroffer, then checking a new credit sale. Leave external sends, settlement, live accounting sync, ML scoring and claims of customer impact out of the pitch.

## Build and release decision

M112 and M114 should use [ef672a9a49b0b3e7d8894dac8e4042c65e2d527e](https://github.com/Urjagajera/Rinmukti/tree/ef672a9a49b0b3e7d8894dac8e4042c65e2d527e) as the product baseline. The audit rerun includes the M101 test harness and offline preflight changes on top. No application route, money calculation, schema, permission, provider setting or deployment changed. Record the merged SHA with `git rev-parse HEAD` and rerun before signing off a new build.

| Target | Observation | Action and owner |
|---|---|---|
| Local candidate | Clean checkout without project secrets, in-memory PGlite, production Next build, headless Chrome. Both TypeScript checks and webpack build passed. | Demo lead prebuilds with network available for fonts. Rehearse both stories again on the presentation laptop. |
| Public dashboard | [Login](https://rinmukti-phi.vercel.app/login) returned 200 with sign-in controls and expected API origin. Vercel reported ready, 29 Dec at 17:45 IST. | Release lead must associate both deployments with a source SHA. Neither exposed a verified match. |
| Public API | Cloud Run revision 00016-b8l, 100% traffic, 29 Dec at 17:46 IST. Health and readiness returned 200. Signed-out owner overview returned 401. Scheduler status returned 200. | Engineering must verify signed-in behaviour in an isolated hosted test tenant before a hosted demo. No scheduler tick requested. |
| Configured Supabase pooler | Read-only migration check found all 46 expected migration names. Readiness only checks DB connectivity and the migration table. | DB lead confirms the service targets that same database. Names alone cannot establish schema contents or deployment parity. |
| Operator environment | Local preflight passed with warnings. Applying hosted checks to the development file flagged the public API address, dashboard API setting and local Zoho callback. | Release lead keeps separate settings and runs hosted preflight against intended production values. Leave the development file unchanged. |

**Timings in milliseconds.** Public HTTP first request from this client to login 1,604, repeats 205 and 146. Warm health 105 and 102, readiness 170 and 128. A platform cold start could not be forced or confirmed. Local browser cold-cache login 123 after server readiness, installments 73 then 63, buyer link 75 then 25, Today after replay 61, mobile trade login 100 and profile 91. These are individual navigation samples through load, excluding the later network-idle wait. No uncaught page errors or horizontal overflow on sampled finale screens at desktop 1366×768 and phone viewport 390×844. Physical phones, weak networks and production authenticated timings remain unverified.

## Rehearsal evidence

1. **Payroll.** SAMPLE signs in. Today shows a ₹60,000 need and the forecast identifies the payroll date. The proposed ₹20,000 leaves ₹40,000 missing. The owner counters at ₹60,000. On mobile the buyer requests ₹60,000 and ₹1,40,000, then the owner approves. Simulated UPI produces a receipt. The forecast clears the shortfall. Replaying the event leaves cash at ₹1,30,000 and ₹1,40,000 outstanding. Both browser runs passed. If it fails, stop before claiming payment and have payments engineering inspect the event and balance.
2. **Trade credit.** TRADE signs in on mobile and opens the seeded buyer profile. Check a ₹1,00,000 order with ₹60,000 cost. Verify the ₹80,000 advance recommendation and ₹40,000 cash figure. Both browser runs passed. The owner makes the decision. Credit engineering owns any discrepancy. [Walkthrough](trade-credit-walkthrough.md).
3. **From import to receipt.** The collectionsJourney API cases passed, including the recovery PDF and settlement from books. This path starts with a CSV and a simulated reminder. The two finale stories start with seeded records.

**Collections browser check passed.** The owner signed in and imported a buyer and ₹2,00,000 invoice. The recorded reminder linked to a mobile plan request. The owner approved four dates and a mock ₹50,000 payment produced a receipt. A missed installment created one task. The assisted question returned ₹1,50,000 overdue and the recovery download had a PDF header. After importing the paid balance, Today showed ₹2,00,000 received, the saved briefing still showed ₹1,50,000 overdue and the task cleared. Changing call mode or speech reset consent on a separate invoice. An injected dialer reached the calling state. No external call was made.

**Regression fixes.** The old test stopped at an ambiguous upload status. It now follows reminder history, current approval and chat controls, the PDF link, Today’s briefing, tour dismissal and the sole eligible bill radio. The new Zoho case failed before the offline check was added and passed after. Dashboard engineering owns selector drift. Integrations owns the callback check.

## Coverage by milestone

Each row inherits the candidate and local environment above unless explicitly marked live or historical. Test means the named automated cases passed with local fixtures. Simulated means the external effect was replaced. Unverified marks evidence limits. Names refer to [API](../packages/api/test), [DB](../packages/db/test), [core](../packages/core/test) or [seed](../packages/seed/test) files ending in `.test.ts`. Rows group related features. A passing API test does not establish every screen or role works in production. Owner in the last column means the team responsible if the check fails.

| Milestones | User and workflow | Mode, case and result | Failure owner |
|---|---|---|---|
| M1–7, M13 | Former lender and field agent workflows | Disabled. Historical lender version removed at 9e750bb. No lender tests or pitch. | Product |
| M8–9 | Owner imports invoices and schedules contact | Test. invoiceIntake, invoiceReminders, reminders passed. | Collections |
| M10–12 | Buyer pays, owner reviews account and cash | Simulated. invoicePayApi, ownerApi, cashApi and gatewayWebhook passed. | Payments |
| M14–17 | Owner adjusts settings, reviews WhatsApp, promises and spreadsheet rows | Test and simulated messaging. settings, whatsapp, promises and tableImport passed. | Collections |
| M18–19 | Owner checks future cash and Today | Test. cashForecast and payroll browser journey passed. | Cash |
| M20–22 | Buyer responds to voice, plan and chat | Simulated. voice, installments and whatsapp passed. | Messaging |
| M23–26 | Owner resolves disputes with delivery evidence, checks credit, forecasts and drafts recovery | Test. disputes, deliveries, credit, cashStory and recovery step in collectionsJourney. | Collections |
| M27–30 | Owner asks questions, imports records and checks briefing | Test. ask, importApi, scan, briefing and collectionsJourney passed. | API |
| M31–33 | Operator sets spend limits, hosting and fallback | Test. providers, hosting and askAi passed. Live dashboard uses Vercel, API uses Cloud Run. | Platform |
| M34–36 | Operator schedules calls and processes replies and recurring work | Simulated. twilioVoice and scheduler passed. No paid call or live tick. | Messaging |
| M37–38 | Operator validates release and probes endpoints | Test and live public reads. preflight and releaseProbe plus findings above. | Platform |
| M39–42 | Owner uses redesigned dashboard, analytics, search and buyer profile | Test. dashboardLabels, search and mobile profile passed. Full visual and analytics review unverified. | Dashboard |
| M43–45 | Staff manage bills, calendar, notices and connections | Test. buyersAndBills, agenda, alerts and books passed. Remote sync unverified. | API |
| M46–48 | Owner signs in and reads localised pages, operator rehearses | Test. accounts, words and browser login passed. Prior rehearsal historical. | Dashboard |
| M49–52 | Owner invites staff, assigns access and sets up shop | Test. members, invites and setup passed. Guided tour completion unverified. | Access |
| M53–55 | Owner sends email, compares predictions and observes cash cycle | Test. email, predictionCheck and cashApi passed. No delivery or real impact measured. | API |
| M56–60 | Owner reviews devices, reminders, bank receipts, history and statements | Test. devices, reminders, offlinePayments, buyerHistory and statements passed. | Payments |
| M61–64 | Owner connects books, reviews alerts, exports data and checks plan | Test. books, monitor, dataControls and ownerPlans passed. Billing simulated. No production restore. | Platform |
| M65–67 | New owner uses sample help, phone alerts and languages | Test. demoStory, alerts and buyerLanguages passed. Physical notifications and assistive technology unverified. | Dashboard |
| M68–71 | Operator checks batching, scale and Rust decision | Test. batching and scale passed. [Prior measurements](scale-report.md) remain historical. Rust deferred. | Platform |
| M72 | Business owner interview | Unverified. Interview guidance alone gives no customer outcome. M102 owns evidence. | Product |
| M73–76 | Owner previews plans, reviews predictions, rehearses and estimates savings | Test. planPreview, predictionSet, demoStory and paidSooner passed. Savings hypothetical. | Cash |
| M77–80 | Owner compares promises, new orders, contact advice and calls | Test. promises, orderCash, contactAdvice and soonest passed. | Cash |
| M81–83 | Owner signs up, reviews changes and negotiates with buyer | Rules retained. Test. accounts, history and two-sided browser plan passed. | API |
| M84–88 | Owner edits buyers, searches and asks questions. Buyer submits proof. | Test. buyerDetails, search, paymentProofs, askChats and buyersAndBills passed. Microphone unverified. | Dashboard |
| M89–91 | Owner reviews contact dates and private business identity | Test. contactAdvice, orderCash, buyerDetails and buyerReviews passed. No registry verification. | Credit |
| M92–94 | Analyst checks synthetic examples and model decision | Test. trade and benchmark fixtures passed. [M93 result](m93-benchmark.md) retained. M94 deliberately disabled. Training restricted to Colab. | Data |
| M95–100 | Owner reviews reliability, flags, passport, order and notices | Test. tradeCredit and mobile trade journey passed. Signals prompt review and cannot establish fraud. | Credit |

## Integration decisions for M112 and M114

Read [hosting](../deploy/README.md) alongside [preflight](../packages/api/src/preflight.ts), [public probes](../packages/api/src/releaseProbe.ts), [provider gates](../packages/api/src/providerConfig.ts) and [scheduler](../packages/api/src/scheduler.ts). Hosted observations below come from configuration inspection. The audit used public reads and isolated fixtures only.

| Integration | Local proof and hosted finding | Release owner and remaining check |
|---|---|---|
| AI | providers and askAi cover fallback and budget controls with fixtures. Local defaults to rules. Hosted Gemini and OpenRouter fallback configured. | Assistant team uses rules for rehearsal. Verify consent, spend and fallback with an approved test request before claiming live AI. |
| Twilio | twilioVoice uses substitutes. Local voice simulated. Hosted paid calls, speech and scheduled reminders enabled. | Messaging team excludes hosted dispatch from rehearsal. Verify allowlist, callback authentication and budget on an approved test number separately. |
| WhatsApp | whatsapp tests simulate incoming messages and replies. Manual sharing is available. | Messaging team labels it simulated. No proof of live inbound routing or delivery. |
| Email | email and deliveries use fixtures. Resend configured, hosted delivery webhook secret and operator alert recipient absent. | Operations verifies signed delivery status and recovery notifications in a controlled inbox before claiming either. |
| Razorpay | Hosted test configuration. Mock checkout and duplicate event replay passed. | Payments team must verify a signed test webhook and single ledger posting separately before showing gateway integration. |
| Tally | books and importApi exercise fixture data. | Integrations team uses a sample export. A running Tally connection remains unverified. |
| Zoho Books | books covers connector logic. Hosted callback matches dashboard. Offline checks now flag incomplete credentials, invalid region, incorrect path and hosted origin mismatch when DASHBOARD_ORIGIN is supplied. | Integrations team verifies registered redirect, per-business consent, read-only import and repeat sync in a test organisation. |
| Scheduler | scheduler tests passed. Public status read did not execute a run. | Operations verifies a successful scheduled invocation and retry behaviour in isolation. Do not press send on the hosted dashboard during rehearsal. |

## Repeat from the repository root

Use a disposable checkout with dependencies installed, a supported Node version and Python Playwright with Chromium installed. Set PLAYWRIGHT_CHANNEL=chrome for an installed Chrome. Keep local overrides and credentials out of the checkout. Both scripts start loopback servers and check the dashboard's API origin before entering fixture credentials. Run them sequentially.

```sh
npm run typecheck
npm run typecheck -w @rinmukti/dashboard
npm run test:audit
npm run build -w @rinmukti/dashboard -- --webpack
python3 scripts/finale_browser.py
RINMUKTI_TEST_NEXT=start python3 scripts/collections_browser.py
```

**647 passed across 82 files** in the scoped run. The command includes API, core, DB, seed trade and benchmark tests. It excludes the model training suite. Keep all training on Colab. Run `npm run release:check` with the intended configuration separately. Add `-- --hosted` for deployment checks. This command performs no network reads.

For manual rehearsal use `npm run demo` and then, after stopping it, `npm run demo -- trade`. In another terminal run `npm run dashboard` with its API pointed at the local demo server. Follow the printed local instructions. For rollback, revert the M101 preflight and test changes together. No database restore or provider reconfiguration is involved.
