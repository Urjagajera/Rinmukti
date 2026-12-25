# Rinmukti team handoff · 22–30 December 2026

**Current roadmap** · [Business outcomes and owner tasks](10-product-direction.md) · [M49–M55 priorities](09-business-platform-plan.md#order) · [Claim M56–M71](../MODULES.md#product-roadmap) · [Implementation briefs](11-product-milestones.md) · [M68–M71 performance](12-performance-plan.md)

**Goal for 30 December** — Demonstrate one small business collecting an overdue invoice, responding to a broken promise and deciding whether to extend more credit. The original M20–M29 prototype plan is preserved below. The repository includes local work through M48. See the [release checklist](08-release-checklist.md) for pending hosted checks and the roadmap above for new assignments.

## Start here

Rajesh sells fabric on credit. Mehta owes him ₹2 lakh. A reminder can help someone who forgot, but it cannot settle a dispute or make a buyer pay. Rajesh needs to know who promised what, what cash he can count on and when to intervene. Use this fictional story across the demo. The existing TAPI seed generates its own buyers, so pick one shared test invoice or add a dedicated fixture.

This branch is MSME-only. The lender app is archived at the `lender-version` tag. See the [invoice design](04-msme-invoice-collections.md) and [hosting guide](../deploy/README.md).

**Already shipped through M19** — Keep the Today line dashboard design and per-business settings. Extend M15 owner-initiated WhatsApp with two-way replies, M16 promises with installments, M17 Excel/Tally imports with OCR, and M18 cash warnings with scenarios. The [tracker](../MODULES.md) preserves the existing numbers. The ten sprint items originally drafted as M13–M22 now run from M20 to M29 in the same order.

### Run the baseline

Use Node 22+ and a fresh checkout without a root `.env` and with both `DATABASE_URL` and `SUPABASE_POOLER_URL` unset for local PGlite. Run these from the repository root. The demo sets the local TAPI PIN and creates fictional data. Keep it off shared databases.

```sh
npm ci
npm run owner:demo
npm run api
```

In a second terminal run `npm run dashboard`. Open [the dashboard](http://localhost:3000) and sign in with **TAPI / 2468** locally. The API listens on 8787. Stop it before running other commands against the same local database. For repeatable manual reminder tests start it with `REMINDERS_SCHEDULE=off npm run api` and use **Send due reminders now**.

### Pick up work

1. Claim a row in [MODULES.md](../MODULES.md#december-sprint) with your handle and branch or PR. Use a branch such as `feat/m21-installments`. Mark blockers with the decision or input you need.
2. Agree on shared data shapes before changing migration files, owner routes or navigation. Use a unique migration timestamp and coordinate changes to shared files. Keep each PR focused on one working flow.
3. Include setup changes, a reproducible demo, tests and a screenshot for UI changes. Run `npm run typecheck` and `npm test` from the root. Record results and any untested provider paths. Update the tracker after merge.

## Where to work

| Area | Starting points relative to repo root |
|---|---|
| Scoring, dates and contact rules | `packages/core/src/invoices.ts`, `invoiceReminders.ts` |
| Data and audit | `supabase/migrations/`, `packages/db/src/` including `reminders.ts`, `invoicePayments.ts`, `owner.ts`, `audit.ts` |
| Existing MSME features | `packages/db/src/promises.ts`, `cash.ts`, `invoiceImport.ts`, `settings.ts` |
| API and scheduling | `packages/api/src/ownerRoutes.ts`, `pages.ts`, `server.ts` |
| Owner interface | `apps/dashboard/app/(owner)/` and `apps/dashboard/lib/ownerTypes.ts` |
| Demo and imports | `packages/db/src/cli/owner-demo.ts`, `packages/seed/src/`, `packages/core/src/invoiceIntake.ts` |

## Suggested parallel work

Dates in the tracker are integration targets. Start shared interfaces and provider checks on 22 December. Teammates can work against fixtures while upstream modules are open.

- **Communications · M20, M22** — Reuse the M9 dispatcher and owner tasks. The API already checks reminders every 15 minutes by default. Use one scheduling path for manual and automatic runs.
- **Buyer responses · M21, M23, M26** — Define the invoice commitment and dispute lifecycle first. Give communications a fixture for each outcome. Give M26 a timeline of events.
- **Decision support · M24, M25, M27, M29** — Start with existing buyer history and weekly expected receipts. Share seller-scoped totals so the assistant, briefing and dashboard agree.
- **Imports and integration · M28, demo and hosting** — Prepare sample files and the shared scenario early. Verify credentials, hosting and callback availability before the final day.

### Proposed handoff between modules

M20 and M22 produce a contact outcome with seller, buyer, invoice references, channel, unique event ID, timestamp and outcome. Include amount in paise, currency and agreed date where relevant. Confirm ambiguous dates or amounts with the buyer. Use IST for scheduling and display. Align conversions with existing storage before implementation.

| Outcome | Handler and expected effect |
|---|---|
| Promise or installment request | M21 records a commitment or pending proposal. Owner approves revised terms. |
| Dispute | M23 pauses collection on affected invoices and creates an owner review task. |
| Claims payment | Check M10 records. Flag unmatched claims for review and leave the balance unchanged. |
| Callback, opt-out or no answer | M20/M22 record the preference or bounded retry. Recheck eligibility immediately before contact. |
| Broken promise | M21 raises one owner task. M24 and M26 can read the event. |

Derive seller access from the authenticated session or verified provider mapping. Reject cross-seller references. Deduplicate retries and check for intervening payments. Respect channel consent, quiet hours, frequency limits and opt-outs. Identify the AI before conversation and verify the recipient before disclosing invoice details. Use fictional data and mock delivery by default. Keep secrets out of Git and verify provider requirements before live outreach.

## Acceptance checks by module

| Module | Dependency | Demo passes when… |
|---|---|---|
| M20 Voice | M9, M21 outcome format | Owner selects 2 or 3 days before due or a custom time. A browser voice demo handles English, Hindi and Gujarati, logs a summary and callback, and skips a paid or opted-out buyer. Show provider call status separately. |
| M21 Commitments | M16 promises, M10 | A ₹2 lakh balance can be proposed as four ₹50,000 installments. Invalid totals fail. Confirmed payments reduce the balance. A missed date creates one task even after rerun. |
| M22 WhatsApp | M15, M9, M20/M21 shared outcomes | A two-way sandbox or simulated conversation records a promise, sends a buyer link and honors a stop request. Replaying an inbound event creates no duplicate. |
| M23 Disputes | M9, M11 | A buyer flags a wrong invoice. The seller attaches delivery evidence, reviews and resolves it. Unrelated invoices remain eligible. Another seller cannot read the attachment. |
| M24 Credit | M8 history, M21 | Show buyer score, reasons, overdue exposure and suggested advance for a new order. Missing history is visible. The owner decides whether to proceed. |
| M25 Forecast | M18 cash warnings, M21 | Compare the existing forecast with a delayed-payment scenario. Show the first projected shortfall over 30 days. A promise and its invoice count once. Separate expected cash from receipts. |
| M26 Recovery | M10, M21, M23 | Download a seller-scoped PDF with invoice, payments, contact attempts, promises, evidence references and outstanding amount. Label estimates and drafts. No automatic filing. |
| M27 Ask Rinmukti | M11, M24, M25 | Read-only answers to “Who should I call?” and “How much is overdue?” link to supporting records and match dashboard totals. Missing data gets an explicit answer. |
| M28 Imports | M17 imports | Preview a PDF or photo through OCR, correct fields and import sample Tally and Zoho exports through CSV mapping. Flag invalid rows and prevent duplicates. Track live sync separately. |
| M29 Briefing | M20–M25, M27 totals | At a configurable time, generate one daily owner summary with confirmed receipts, promises, overdue amounts and tasks. Preview in the mock outbox and verify retry safety. |

## Integration and demo

Run `npm run release:verify` before rehearsing. Use the [demo release checks](../README.md#m37-demo-release-checks) to check local settings. After deployment run the [read-only verification](../README.md#m38-read-only-deployment-verification) before sharing the demo link.

Aim for feature code by 28 December. Use 29 December to integrate M29, polish the dashboard and rehearse. On 30 December verify the hosted demo if available, run regression checks and prepare the presentation. Keep a local demo ready. Record whether each external path is live, sandboxed, simulated or unavailable.

1. Import the same invoice twice and verify one balance. Schedule the call three days before due.
2. Capture a promise, then simulate a missed date. Show one escalation and the impact on the forecast and buyer recommendation.
3. Branch the demo. For a dispute, pause reminders and review evidence. For continued non-payment, export the recovery file.
4. Confirm a partial payment through the mock gateway. Replay the event and verify the outstanding balance changes only once. Settle the rest and verify pending outreach stops.
5. Compare the owner briefing and assistant answers with the dashboard. Show the remaining human decisions and the limits of the demo.
