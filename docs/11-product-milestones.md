# M56–M67 · From demo to everyday collections

**Status** — Proposed work, open for teammates. These are planning briefs. No delivery dates, staffing, measured outcomes or provider approvals are implied.

[Claim work](../MODULES.md#product-roadmap) · [Problem and product direction](10-product-direction.md) · [Earlier dependencies](09-business-platform-plan.md) · [Local setup](06-team-plan.md#run-the-baseline) · [M68–M71 performance](12-performance-plan.md)

## How to pick up work

1. Pick one open row in the tracker. Replace Open with your handle and branch or draft PR, for example `feat/m57-delivery-status`. Mark it In progress and list any dependency you need. Use separate PRs for independent slices.
2. Read the owner or buyer question aloud. Sketch the success, empty, pending and failure screens. Identify which existing workflow to extend before adding navigation. Keep developer settings and secrets out of owner setup.
3. Agree on event names, permissions, business scope, audit fields and any migrations with the affected teammates. Give every migration a unique timestamp. Use fixtures if upstream code is unfinished and record what still needs a live check.
4. Add tests alongside the code. Rehearse the [shared business scenario](10-product-direction.md#the-shared-test) and attach evidence to the PR. Update the tracker to Ready for review, then Merged. Record deployment, simulations and verified live behavior separately.

**Path key** — API means `packages/api/src/`, DB means `packages/db/src/`, Core means `packages/core/src/`, dashboard means `apps/dashboard/`, owner means `apps/dashboard/app/(owner)/`. API test and DB test mean `packages/api/test/` and `packages/db/test/`. These are starting points, not an exhaustive file list.

## Shared decisions before integration

| Teammates | Agree on | Work that can start now |
|---|---|---|
| M49, M56, M63, M66 | Member and business IDs, permissions, device revocation and removal | M46 session tests and isolated restore rehearsal |
| M53, M57, M62 | One identifier per intended delivery, provider event IDs, timestamps, status transitions and retry ownership | Fake callbacks and failure displays. Test manual and scheduled paths together |
| M55, M58, M59, M60, M61 | Payment source, amount in paise, currency, effective date, confirmation, allocation and reversals | Build one synthetic ledger and expected balances for all five |
| M51, M52, M65, M67 | Owner vocabulary, first-run tasks, languages, empty states and help | Test translated wireframes before connecting providers |
| M57, M64 | Distinguish attempts, confirmed delivery and provider-billed usage | Compare mock usage with the budget ledger |

Use one agreed event history for balances and reporting. A simulated reminder must never become evidence of a real delivery. A payment can follow a reminder without proving the reminder caused it.

## M56

**Identity and session controls** · Pilot · Depends on M46, M49 for members

> I lost my phone. Can I sign it out without locking my accountant out?

Add a plain-language account and devices screen. Show the last activity, identify this device and explain what signing out will do. Label unverified contacts honestly. Offer recovery using a verified method and a clear fallback.

**First PR and integration**

Start with a session list and revoke-one action. Reuse M46 recovery and move from business-wide invalidation to per-member sessions with M49. Coordinate verification and audit events with the account owner.

**Starting points** — API ownerRoutes.ts, DB accounts.ts and pin.ts, dashboard components/AccountForms.tsx, API test accounts.test.ts.

**Acceptance checks**

- [ ] Sign in on two devices. Revoking one ends access on its next request. The other stays signed in.
- [ ] Check recovery expiry, throttling, reuse, PIN changes, role changes and cross-business isolation. Never show another member’s recovery information.
- [ ] A nontechnical owner can identify the right device, revoke it, and explain how to regain access.

**Measure** — Unassisted recovery and revocation success. Count accidental lockouts.

## M57

**Delivery history, failures and retries** · Pilot · Depends on M36, M45, M53 step 1 for live tests

> Did Mehta receive my reminder? Should I call or wait?

Show one timeline per reminder with its channel, time, outcome and next safe action. Separate scheduled, simulated, submitted, delivered, failed and unknown. Show a reason and a retry time when available.

**First PR and integration**

First fix Connections so a closed Twilio call marked busy, failed, cancelled or unanswered cannot count as completed. Then share one durable delivery record between manual and scheduled runs. Reserve a unique attempt before contacting a provider. Reconcile ambiguous timeouts before retrying.

**Starting points** — API integrations.ts, twilioVoice.ts and scheduler.ts, DB reminders.ts, owner activity/, API test twilioVoice.test.ts.

**Acceptance checks**

- [ ] Replay duplicate and out-of-order callbacks. Concurrent manual and scheduled runs produce one provider submission for the same reminder.
- [ ] Distinguish a timeout from a confirmed failure. Bound retries, respect provider limits and stop on payment, dispute, withdrawn consent or opt-out. Recheck contact hours at dispatch.
- [ ] Show provider-confirmed delivery only when supported. A simulated message, an unanswered call and a completed call must look different.

**Measure** — Confirmed deliveries divided by eligible real sends, unknown outcomes, duplicate contacts and time to resolve failures.

## M58

**Bank reconciliation and offline payments** · Pilot · Depends on M10, M43, M49 for permissions

> Mehta transferred ₹50,000 directly. How do I stop chasing him for that amount?

Start with a bank CSV preview and a separate cash receipt form. Suggest bill matches by reference, buyer and amount. Show old balance, proposed amount and remaining balance. Ask for confirmation. Send uncertain matches for review.

**First PR and integration**

Build a read-only matching preview before adding an audited confirmation and reversal flow. Reuse payment allocation and receipt logic. Keep bank, cash, book imports and gateway confirmations distinguishable. Coordinate the event format with M55 and M60.

**Starting points** — DB invoicePayments.ts, payments.ts and ownerBills.ts, API ownerRoutes.ts, owner activity/, DB test gatewayWebhook.test.ts.

**Acceptance checks**

- [ ] Confirm ₹50,000 against a ₹2,00,000 bill. The remaining ₹1,50,000 agrees across bills, cash and reminders. A screenshot or buyer assertion never settles the bill.
- [ ] Import the same statement twice and replay an existing gateway transaction. Neither creates a second receipt. Flag ambiguous, split and excess payments for review.
- [ ] Verify reversal history, member permissions and tenant isolation. Final settlement cancels outstanding outreach. Test the race with a payment link already open.

**Measure** — Minutes to reconcile a statement, unmatched rows, corrected matches and duplicate postings.

## M59

**Buyer self-service and payment history** · Adoption · Depends on M10, M21, M23, M56 for history access

> What do I still owe, and where is the receipt for last week’s transfer?

Extend the existing buyer page with a clear balance, due dates, partial payments, receipts and next steps. Keep payment, promise, installment request and dispute options together. A buyer should be able to pay an eligible bill without installing an app.

**First PR and integration**

Start with a mobile bill summary using fictional data. Define an expiring, revocable access flow before exposing history. An existing reminder link must not silently grant access to a broader ledger.

**Starting points** — API pages.ts and app.ts, DB invoicePayments.ts and installments.ts, API test invoicePayApi.test.ts.

**Acceptance checks**

- [ ] On a phone, find the outstanding amount, pay a selected bill in test mode and reopen its receipt. Pending or failed payments never display as paid.
- [ ] A disputed bill is clearly on hold while other eligible bills remain payable. Refreshing after checkout cannot duplicate a payment.
- [ ] Test expired, revoked, forwarded and wrong-business links. Require verification before showing private history. Keep internal scores and staff notes private.

**Measure** — Unassisted payment and receipt retrieval, abandoned checkouts and requests for duplicate receipts.

## M60

**Statements, reports and accounting exports** · Adoption · Depends on M12, M42, M55, M58 for offline entries

> Can I send my buyer a statement and give my accountant matching figures?

Offer an as-of date, buyer and period. Preview opening balance, bills, credits, payments and closing balance. Separate overdue amounts, promises and estimated receipts. Provide a buyer PDF and an accountant CSV.

**First PR and integration**

Start with one shared statement calculation and a fixture covering partial payment and reversal. Generate both formats from the same result. Link to source bills. Downloads are owner-initiated and do not automatically contact buyers.

**Starting points** — DB owner.ts and buyerProfile.ts, API recoveryPdf.ts, owner cash-cycle/ and buyers/, API test buyersAndBills.test.ts.

**Acceptance checks**

- [ ] Opening amount plus charges less payments and credits equals closing amount. Reconcile to Overview with the same dates and filters. Test IST cutoffs and paise rounding.
- [ ] Check no-activity periods, reversals, Unicode names, multi-page PDFs and spreadsheet-safe CSV cells. Label simulated data.
- [ ] A buyer copy contains no risk notes, other buyers or internal actions. Enforce role and business checks on every export.

**Measure** — Time to prepare a statement, balance mismatches and manual corrections after export.

## M61

**Tally and Zoho synchronization** · Adoption · Depends on M28, M43, M58, provider access

> Can I keep using my books without uploading the same bills every week?

Keep the existing import route. Offer a guided connection, show the last successful update and preview new, changed, duplicate and rejected entries. Make pause, retry, disconnect and CSV fallback easy to find.

**First PR and integration**

Choose one connector with a pilot business. Start with read-only, one-way imports and recorded fixtures. Reuse M28 validation. Store source IDs per business and checkpoint only committed batches. Treat the other connector as a separate PR. No automatic write-back.

**Starting points** — Core invoiceIntake.ts and tableImport.ts, DB invoiceImport.ts and invoices.ts, owner upload/, API test importApi.test.ts.

**Acceptance checks**

- [ ] Sync the same batch twice, interrupt midway and resume. No duplicate bills, payments or reminders result.
- [ ] Show conflicts with manually corrected bills, changed totals and paid invoices. Review before applying. A failed sync preserves the last good data.
- [ ] Disconnect stops polling. Verify expired access, isolated business credentials and CSV fallback. Report Tally and Zoho readiness separately.

**Measure** — Time to first valid import, repeated data entry avoided, stale connections and unresolved conflicts.

## M62

**Monitoring, alerts and incident response** · Pilot · Depends on M36, M38, M45, M57 for delivery events

> Will I know if reminders stop or a payment is still waiting for confirmation?

Give owners a plain-language service status, last successful update and safe next step. Distinguish intentionally paused jobs from failures. Send technical diagnostics to the nominated operator, with a runbook for recovery.

**First PR and integration**

Start with an independent scheduled check of the M38 probes. Track late jobs, undelivered reminders, delayed payment confirmations and provider budget limits. Agree on alert thresholds, a responder and a recovery signal. Test with a fake alert destination.

**Starting points** — API releaseProbe.ts, scheduler.ts and integrations.ts, API test scheduler.test.ts, deploy/README.md.

**Acceptance checks**

- [ ] Simulate a missed tick, expired lease, provider failure and delayed confirmation. The correct component changes status. A paused service produces no false alarm.
- [ ] Group repeated failures into one incident. Verify one alert, acknowledgement and recovery notice. No customer identifiers, keys, PINs or private links in logs or alerts.
- [ ] Follow the runbook in a local drill. Confirm jobs recover without duplicate sends or payments. Record the responder and elapsed time.

**Measure** — Time to detect and restore service, false alerts and unresolved incidents.

## M63

**Backup, restore and data controls** · Pilot · Depends on M32, M46, M49 for member access

> If I lose my records or leave the service, can I recover or take my data with me?

Explain what is stored and when the last verified backup occurred. Offer owner-authorized export and a clearly scoped deletion request with identity confirmation, consequences and status. Explain what must be retained and why.

**First PR and integration**

Inventory business records, attachments, audit data, provider references and backups. Agree on recovery targets, retention and deletion rules before enabling deletion. Start with a synthetic restore drill in a separate environment with all dispatch disabled.

**Starting points** — DB client.ts, migrate.ts, disputes.ts and audit.ts, supabase/migrations/, scripts/hosting-smoke.sh, deploy/README.md.

**Acceptance checks**

- [ ] Restore synthetic data to an isolated database. Compare invoice counts, outstanding amounts, receipts, evidence and audit verification. No outreach fires after restore.
- [ ] Test an incomplete backup, failed restore and access by a different business. Record the last usable recovery point and time taken.
- [ ] Dry-run export and deletion with a second business present. Confirm scope, cancellation before execution, required retention and handling of restored deleted records. Rehearsals never delete production data.

**Measure** — Successful restore drills, elapsed recovery time and maximum observed data loss window.

## M64

**Plans, usage and billing controls** · Later · Depends on M49, M53, M57, validated customer demand

> What will this service cost me, and can I stop paid calls?

Show usage in plain units, remaining allowance, renewal date and estimated cost before enabling a paid option. Let the owner set limits and turn off new paid actions. Keep statements, receipts and data export accessible.

**First PR and integration**

Start with a read-only usage report and mock plan limits. Separate Rinmukti subscription charges from buyer invoice payments and infrastructure budgets. Confirm pricing with pilot owners before any billing integration.

**Starting points** — API providerBudget.ts and providerConfig.ts, owner settings/, API test providers.test.ts.

**Acceptance checks**

- [ ] Only an authorized owner can approve a plan or limit change. No charge on registration, trial expiry or silent renewal without agreed terms.
- [ ] Concurrent requests at the limit cannot overspend the configured allowance. Replayed events do not count twice. Explain failed calls and reserved versus billed units.
- [ ] Test upgrade, downgrade, cancellation and payment failure using fixtures. Existing receivables and access to receipts survive a plan change.

**Measure** — Owners who can correctly state their next charge, usage discrepancies and unexpected charges.

## M65

**Public introduction, guided demo and help** · Adoption · Depends on M46, M51, M54 and M55 for evidence

> Can I see whether this helps my business before sharing my books?

Show the four tasks with one sample bill, a clear language choice and a Try sample business action. Explain which actions are simulated. Put contextual help beside import errors, failed reminders and missing payments.

**First PR and integration**

Start with a resettable, isolated sample journey and short help articles. Separate public pages from the authenticated workspace. Preserve existing login and buyer URLs. Use only measured results with their sample and time period.

**Starting points** — Dashboard app/login/, app/register/ and components/SignInShell.tsx, DB cli/owner-demo.ts, scripts/amplify-smoke.mjs.

**Acceptance checks**

- [ ] A first-time visitor can explain the product, inspect a sample overdue bill, try a reminder and find a receipt without credentials or uploads.
- [ ] Sample actions cannot reach real buyers, trigger charges or appear in a real business. Reset clears sample changes. Do not publish the local demo PIN for hosted access.
- [ ] Ask a first-time user to resolve a rejected import using help. Check links, keyboard access and language consistency.

**Measure** — Unassisted sample completion, time to understand the next action and help tasks resolved.

## M66

**Installable mobile app and notifications** · Later · Depends on M44, M49, M56, M62

> Can I see today’s follow-ups on my phone even when my connection is poor?

Make the dashboard installable where supported. Offer optional owner alerts after explaining their purpose. Keep browser access available. Show offline and last-updated states. Require a fresh connection for any payment, reminder or balance change.

**First PR and integration**

Start with the app manifest, icons and an offline help screen. Cache public assets only. Add per-member notification preferences and revocation in a separate PR. No background replay of financial actions.

**Starting points** — Dashboard app/layout.tsx and app/icon.svg, owner notifications/ and calendar/, DB agenda.ts, API test agenda.test.ts.

**Acceptance checks**

- [ ] Test install, normal browser use, denied permission, lost connectivity, reconnect and update on target phones. Never show stale balances as current.
- [ ] No private HTML, buyer details, API responses or receipts in shared caches. Lock-screen text is generic. Sign-out or member removal stops alerts.
- [ ] Opening an alert rechecks access and opens the relevant record. Duplicate events do not repeat alerts. Respect quiet hours and opt-out.

**Measure** — Successful mobile task completion, duplicate alerts and unwanted notifications.

## M67

**Complete localization and accessibility** · Across all work · Depends on M47, M39, reviewers for each language

> Can I use Rinmukti in my language, with larger text or without a mouse?

Complete English, Hindi and Gujarati across the owner and buyer journeys. Include risk reasons, forms, errors, notifications, receipts, payment states and recovery. Use plain words and show exact rupee amounts, dates and next steps.

**First PR and integration**

Start with an inventory of untranslated screens and a glossary approved by fluent business users. Move API errors to stable codes with translated messages. Reuse the language picker, shared components and design tokens. Review each new milestone as it lands.

**Starting points** — Dashboard lib/i18n.ts, components/LanguagePicker.tsx and app/system.css, API pages.ts and recoveryPdf.ts, scripts/collections_browser.py.

**Acceptance checks**

- [ ] Run the business journey in all three languages. Check amounts, Indian grouping, dates, translated reasons and PDF glyphs. Language changes preserve context and entered values.
- [ ] Test keyboard-only use, visible focus, screen-reader labels, error announcements, contrast, reduced motion, 200% zoom and 360px layouts. Supply text equivalents for charts and audio.
- [ ] Have fluent reviewers complete the tasks independently. Track missing translations, clipped controls and confusing wording by screen and language. Close critical issues before claiming support.

**Measure** — Task completion by language and device, untranslated strings and unresolved accessibility blockers.

## PR evidence

- [ ] Link the tracker row. Include a short before-and-after example from the owner’s perspective and document any trade-off or deferred integration.
- [ ] Cover the successful task, empty data, recoverable errors, repeat actions, wrong role and another business. Check that amounts and contact preferences stay consistent.
- [ ] Run `npm run typecheck`, `npm run typecheck -w @rinmukti/dashboard` and `npm test`. Record exact results. Use [release verification](../README.md#m37-demo-release-checks) for demo configuration and the [release checklist](08-release-checklist.md) for deployment.
- [ ] For UI changes, attach small-screen and desktop evidence, keyboard checks and a result from the relevant [owner task](10-product-direction.md#the-shared-test). Document untested devices, languages and live paths.
- [ ] Include migration, rollback and recovery steps where relevant. Keep keys, contact details, payment links, bank files and customer records out of Git, screenshots and logs.
