# Rinmukti team plan for M40–M48

The starting point is [M39](../README.md#m39-owner-dashboard-redesign). The owner dashboard already has 17 destinations, grouped navigation, page search, a chart and table switch, dark mode and mobile records. Use those components. Buyer payment pages are served by the API. Hosted deployment and live provider verification remain pending.

## Claim a milestone

1. Pick an Open row in the [tracker](../MODULES.md#next-milestones). Add your GitHub handle and branch or draft PR, then change Proposed to In progress. Use one branch per milestone, for example `feat/m41-search`.
2. Start from current main. Follow the [local setup](06-team-plan.md#run-the-baseline) with fictional data. Check the [M37 environment guidance](../README.md#m37-demo-release-checks) before seeding.
3. Put the acceptance results, screenshots for UI changes, tests and outstanding limitations in the PR. Link the PR in the tracker. Mark Ready for review when the checks pass, then Merged after merge. Track live verification separately.

## Parallel work

- M40 and M41 should agree on a shareable overdue filter before connecting the Overview link. M41 and M42 should agree on buyer links. M43 can start with existing buyer codes.
- M44 and M45 can work independently against scheduler fixtures. Coordinate owner permissions with M46. Avoid editing the same migration or duplicating the scheduler.
- M46 and M47 should agree on sign-in labels. M47 can start with the shared language selector while other pages are in progress.
- M48 can start rehearsal now. Agree on the exact set of merged features and the deployment owner before the hosted run. Keep the local demo available for 30 December. These proposals do not commit the team to shipping all nine by that date.

## Code map

Dashboard routes live under `apps/dashboard/app/(owner)/`. Shared dashboard files are relative to `apps/dashboard/`. API, db and core refer to `packages/api/src/`, `packages/db/src/` and `packages/core/src/`. Coordinate edits to `ownerRoutes.ts`, dashboard `lib/ownerTypes.ts` and `components/NavLinks.tsx`. Use a unique migration under `supabase/migrations/` when needed. Enforce business isolation on the server and cover it in tests.

## M40

**Dashboard analytics and navigation** · Depends on M39.

Compare receipts for the last 30 days with the previous 30. Link overdue totals to the matching unpaid bills. Reuse the Overview, sidebar and page finder already built in M39.

**Start in** dashboard page.tsx and components/TodayLine.tsx, db owner.ts.

**Acceptance checks**

Reconcile totals with a dated fixture. Show an empty comparison when there is no history. Opening the overdue figure shows only overdue balances, including a partial payment.

## M41

**Global search and advanced filters** · Depends on M39.

Find buyers by name or code and bills by number. Add due-date, status and risk filters to Bills. Keep the existing page finder usable.

**Start in** dashboard receivables/ and buyers/, dashboard components/NavLinks.tsx, API ownerRoutes.ts.

**Acceptance checks**

Search a shared buyer name in two businesses and see only the signed-in business. Combine filters, refresh, clear them and verify the result count and amount.

## M42

**Buyer profiles and activity timeline** · Depends on M39.

Give each buyer a detail page with open bills, balance, credit warnings, promises, disputes, payments and contact history. Agree on the buyer link with M41 and M43.

**Start in** dashboard buyers/, db owner.ts, credit.ts and promises.ts.

**Acceptance checks**

Open a buyer from Bills or Buyers. Verify a partial payment reduces the balance once, newest activity appears first, an empty history is readable and another business cannot access the profile.

## M43

**Invoice creation and management** · Depends on M39.

Add a single-bill form for an existing buyer. Reuse import validation, duplicate detection and reminder planning. Allow audited corrections to eligible unpaid bills. Keep paid history intact.

**Start in** dashboard receivables/ and upload/, core invoiceIntake.ts, db invoices.ts.

**Acceptance checks**

Reject invalid dates and amounts. Double submission creates one bill. A correction updates the balance and future reminders once. Reject edits to settled bills.

## M44

**Notification centre and payment calendar** · Depends on M36, M39.

Combine due bills, promised dates, installment dates, scheduled calls and disputes in an owner inbox and IST calendar. Link each entry to its source. Keep viewing and dismissal separate from dispatch.

**Start in** dashboard tasks/ and briefing/, db installments.ts and voice.ts, API scheduler.ts.

**Acceptance checks**

Check a due date near midnight IST. Mark an item read, reload and verify it stays read for that owner. A paid bill leaves the pending list. Opening the calendar sends nothing.

## M45

**Integration management** · Depends on M31, M36–M39.

Add a read-only Settings view for AI, voice, WhatsApp, payments and scheduling. Distinguish simulated, configured, disabled, failing and unverified states. Reuse existing provider validation and scheduler health.

**Start in** dashboard settings/, API providerConfig.ts, preflight.ts and scheduler.ts.

**Acceptance checks**

Test missing credentials, a stale scheduler and simulated delivery. Configuration alone never claims successful delivery. Return no keys, phone lists, connection strings or secret fragments to the dashboard.

## M46

**Authentication, registration and onboarding** · Depends on M39.

Extend existing owner sign-in with business registration, a first-run checklist, an initial invoice and a recovery flow. Agree on ownership verification before enabling account recovery. Keep demo access separate.

**Start in** dashboard app/login/ and lib/ownerApi.ts, API ownerRoutes.ts, db pin.ts.

**Acceptance checks**

A new business reaches its own empty Overview and can add its first bill through the existing upload flow. Test duplicate registration, failed login limits, expired recovery links, sign-out and cross-business isolation.

## M47

**Multilingual interface and mobile polish** · Depends on M39.

Start with English, Hindi and Gujarati for login, navigation, Overview, Bills and Buyers. Extract labels for reuse and preserve the selected language. Extend the M39 mobile layouts to remaining forms and tables.

**Start in** dashboard app/layout.tsx, app/system.css and components/NavLinks.tsx.

**Acceptance checks**

Verify the core flow in all three languages at 360px, 390px and desktop widths. Check both themes, keyboard focus, long names, Indian currency and dates. Record untranslated screens.

## M48

**Production testing and deployment** · Depends on M32, M36–M38 and selected release features.

Maintain a release checklist now. Rehearse one synthetic collection journey locally. Verify the approved release candidate against a dedicated hosted demo when available, including a rollback plan.

**Start in** deploy/README.md, scripts/hosting-smoke.sh, scripts/amplify-smoke.mjs, packages/api/test/collectionsJourney.test.ts.

**Acceptance checks**

Record commit, test results, demo URLs, provider modes and rollback steps. Check login, duplicate import, payment replay, opt-out and settlement. Mark inaccessible hosted checks pending. Never treat local success as a deployed release.

## Verification

Run `npm run typecheck`, `npm run typecheck -w @rinmukti/dashboard` and `npm test` from the root. Include tests for new behavior. For the demo configuration, `npm run release:verify` combines these checks with the offline preflight. Report configuration failures separately from code failures.

M48 should also run `npm run test:hosting` and `npm run test:amplify`. Follow the [hosting guide](../deploy/README.md) for environment setup and the [M38 probe](../README.md#m38-read-only-deployment-verification) after deployment. Keep credentials out of branches, screenshots and PRs. Use simulated providers for routine tests.
