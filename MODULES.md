# Rinmukti build modules

| Module | Scope | Status |
|---|---|---|
| M1 | Data model, synthetic portfolio, CSV case intake (one case per account, no duplicates) | done |
| M2 | Risk score with reasons, ranked queue, field/digital routing | done |
| M3 | Compliance Gate + audit entries | done |
| M4 | Agent app: worklist, case, GPS check-in, voice note | done |
| M5 | Razorpay test payment link + webhook, paid only on confirmation | done |
| M6 | Manager dashboard | done |
| M7 | Promise-to-pay tracking, broken-promise escalation, dispute routing | done |
| M8 | MSME invoice collections: invoice data model, synthetic MSME data, invoice intake, late-payment scoring, receivables queue | done |
| M9 | MSME follow-ups: reminder plan per invoice, contact rules per buyer, one consolidated message per buyer, outbox, ignored reminders fed into the score | done |
| M10 | MSME invoice payments: buyer payment page from the reminder link, gateway links per invoice set, paid only on gateway confirmation, allocation oldest-first, receipts | done |
| M11 | MSME owner dashboard: owner sign-in, cash position, receivables and ageing, buyers and contact rules, owner tasks, payments, invoice upload; lender pages moved under /lender | done |
| M12 | Build to Lead finish (no deployment): late invoices never shown as on track, cash-cycle measures (DSO by month, before vs after Rinmukti, days saved), send reminders now from the dashboard, wording and checklist cleanup | done |
| M13 | MSME-only repo: lender app moved out (kept at git tag lender-version); shared base schema, payments and helpers split from the lender code | done |
| M14 | Settings per business, and Round 2 readiness: no fixed business rules in code, current law wording, wrong-PIN limit, hosted PostgreSQL support, go-online guide | done |
| M15 | Send on WhatsApp: the owner messages a buyer from their own WhatsApp with the text and payment link already written; consent and opt-out respected | done |
| M16 | Promise to pay: a buyer who cannot pay today picks a date on the payment page; reminders pause until then; a missed date raises the score and gives the owner a call task | done |
| M17 | Upload any Excel or Tally file: columns are guessed, the owner checks a preview and corrects them once, the layout is remembered; files without phone, city, buyer code or due date work | done |
| M18 | Cash warning: from the bank balance, the bills the owner has to pay and when buyers are expected to pay, says when cash runs short, by how much, and which buyers to call to close the gap | done |
| M19 | Own design, the Today line: late money left of today in coral, coming money right of it in blue; new top bar and overview, then every page, dark mode and the payment page | done |

M1-M7 were built for the lender version. That app is kept at git tag `lender-version`.

## December sprint

[Team handoff, setup, dependencies and acceptance checks](docs/06-team-plan.md) · 22–30 December 2026. Replace “Open” with your handle and link your branch or PR when claiming work.

| Module | Scope | Target (Dec) | Owner / PR | Status |
|---|---|---|---|---|
| M20 | [Multilingual voice agent](README.md#m20-voice-agent) and scheduled calls | 22 | Browser prototype | In progress |
| M21 | [Payment negotiation and installments](README.md#m21-installment-plans) | 23 | Local implementation | Ready for review |
| M22 | [Two-way WhatsApp agent](README.md#m22-whatsapp-agent) | 24 | Local simulator | Ready for review |
| M23 | [Disputes and proof of delivery](README.md#m23-disputes-and-proof-of-delivery) | 25 | Local implementation | Ready for review |
| M24 | [Buyer credit health, limits and early warnings](README.md#m24-buyer-credit-intelligence) | 25 | Local implementation | Ready for review |
| M25 | [Advanced cash flow forecasting](README.md#m25-advanced-cash-flow-forecasting) | 26 | Local implementation | Ready for review |
| M26 | [Recovery assistant and evidence export](README.md#m26-recovery-assistant) | 27 | Local implementation | Ready for review |
| M27 | [Ask Rinmukti business assistant](README.md#m27-ask-rinmukti) | 28 | Local implementation | Ready for review |
| M28 | [Smart invoice imports](README.md#m28-smart-invoice-imports) | 28 | Local implementation | Ready for review |
| M29 | [Daily business briefing and analytics](README.md#m29-daily-business-briefing) | 29 | Local implementation | Ready for review |
| M30 | [End-to-end collections testing](README.md#m30-end-to-end-collections-testing) | 30 | Local implementation | Ready for review |
| M31 | [Provider configuration and spending controls](README.md#m31-provider-configuration-and-spending-controls) | 30 | Local implementation | Ready for review |
| M32 | [Amplify dashboard, Cloud Run API and Supabase](deploy/README.md) | 30 | Local implementation | Cloud deployment pending |
| M33 | [AI question matching and fallback](README.md#m33-ai-question-matching-and-fallback) | 30 | Local implementation | Ready for review |
| M34 | [Twilio voice reminders](README.md#m34-twilio-voice-reminders) | 30 | Local implementation | Live account testing pending |
| M35 | [Conversational voice reminders](README.md#m35-conversational-voice-reminders) | 30 | Local implementation | Live speech testing pending |
| M36 | [Supabase Cron and reliable scheduled execution](deploy/README.md#m36-supabase-cron) | 30 | Local implementation | Hosted activation pending |
| M37 | [Demo release checks](README.md#m37-demo-release-checks) | 30 | Local implementation | Hosted verification pending |
| M38 | [Read-only deployment verification](README.md#m38-read-only-deployment-verification) | 30 | Local implementation | Hosted checks pending |
| M39 | [Owner dashboard redesign](README.md#m39-owner-dashboard-redesign) | 30 | Local implementation | Ready for team review |
| Release | Regression tests, hosting, demo and presentation | 30 | Open | Planned |

## Next milestones

[Team plan and acceptance checks](docs/07-next-milestones.md) · Claim an open row with your GitHub handle and branch or PR. Dates and assignments are open. The December demo remains a separate release target.

| Module | Scope | Depends on | Owner / PR | Status |
|---|---|---|---|---|
| M40 | [Dashboard analytics and navigation](docs/07-next-milestones.md#m40) | M39 | feat/m40-m48 | Ready for review |
| M41 | [Global search and advanced filters](docs/07-next-milestones.md#m41) | M39 | feat/m40-m48 | Ready for review |
| M42 | [Buyer profiles and activity timeline](docs/07-next-milestones.md#m42) | M39 | feat/m40-m48 | Ready for review |
| M43 | [Invoice creation and management](docs/07-next-milestones.md#m43) | M39 | feat/m40-m48 | Ready for review |
| M44 | [Notification centre and payment calendar](docs/07-next-milestones.md#m44) | M36, M39 | feat/m40-m48 | Ready for review |
| M45 | [Integration management](docs/07-next-milestones.md#m45) | M31, M36–M39 | feat/m40-m48 | Ready for review |
| M46 | [Authentication, registration and onboarding](docs/07-next-milestones.md#m46) | M39 | feat/m40-m48 | Ready for review |
| M47 | [Multilingual interface and mobile polish](docs/07-next-milestones.md#m47) | M39 | feat/m40-m48 | Ready for review |
| M48 | [Production testing and deployment](docs/07-next-milestones.md#m48) | M32, M36–M38 and selected release features | feat/m40-m48 | Local rehearsal done. Hosted checks pending |

## Business platform

[Plan, order and acceptance checks](docs/09-business-platform-plan.md) · Proposed on 24 December 2026. Rows are in working order. The core problem comes first: predict, follow up, get paid, shorten the cash cycle. Deploying the current version comes before all of them.

| Order | Module | Scope | Depends on | Owner / PR | Status |
|---|---|---|---|---|---|
| 1 | M54 | [Prove the prediction](docs/09-business-platform-plan.md#m54) | M8 | feat/m54-prediction-check | Ready for review. Real data pending |
| 2 | M53 step 1 | [Email, one real call, Razorpay test mode](docs/09-business-platform-plan.md#m53) | Deployed API, provider accounts | feat/m53-email | Email ready for review, one live email received. Delivery reports, call and Razorpay need the deployed API |
| 3 | M55 | [The cash cycle story](docs/09-business-platform-plan.md#m55) | M12 | feat/m55-cash-cycle | Ready for review |
| 4 | M51 | [Business onboarding](docs/09-business-platform-plan.md#m51) | M46, M49 for one question | feat/m51-onboarding | Ready for review |
| 5 | M49 | [Members and roles](docs/09-business-platform-plan.md#m49) | M46 | feat/m49-members | Ready for review |
| 6 | M50 | [Invites and team page](docs/09-business-platform-plan.md#m50) | M49 | feat/m50-invites | Ready for review |
| 7 | M52 | [Role dashboards and tour](docs/09-business-platform-plan.md#m52) | M49, M51 | feat/m52-role-dashboards | Ready for review |
| 8 | M53 step 2 | [WhatsApp and per-business payments](docs/09-business-platform-plan.md#m53) | Business verification | Open | Proposed |

## Product roadmap

[Why this matters and how to test it](docs/10-product-direction.md) · [Implementation briefs and team handoffs](docs/11-product-milestones.md)

Proposed work after the core plan. Start accessibility and reliability work alongside the features they support. Claim one row by replacing Open with your handle and branch or PR. The phase describes priority, not a delivery date.

| Module | Scope | Phase | Dependencies | Owner / PR | Status |
|---|---|---|---|---|---|
| M56 | [Identity and session controls](docs/11-product-milestones.md#m56) | Pilot | M46, M49 for members | feat/m56-sessions | Ready for review |
| M57 | [Delivery history, failures and retries](docs/11-product-milestones.md#m57) | Pilot | M36, M45, M53 step 1 for live tests | feat/m57-delivery-history | Ready for review. Checked with fake providers, live check pending |
| M58 | [Bank reconciliation and offline payments](docs/11-product-milestones.md#m58) | Pilot | M10, M43, M49 for permissions | feat/m58-offline-payments | Ready for review |
| M59 | [Buyer self-service and payment history](docs/11-product-milestones.md#m59) | Adoption | M10, M21, M23, M56 for history access | feat/m59-buyer-self-service | Ready for review |
| M60 | [Statements, reports and accounting exports](docs/11-product-milestones.md#m60) | Adoption | M12, M42, M55, M58 for offline entries | feat/m60-statements | Ready for review |
| M61 | [Tally and Zoho synchronization](docs/11-product-milestones.md#m61) | Adoption | M28, M43, M58, provider access | Open | Proposed |
| M62 | [Monitoring, alerts and incident response](docs/11-product-milestones.md#m62) | Pilot | M36, M38, M45, M57 for delivery events | feat/m62-monitoring | Ready for review. Drilled locally. Live alert email and an outside checker wait for deployment |
| M63 | [Backup, restore and data controls](docs/11-product-milestones.md#m63) | Pilot | M32, M46, M49 for member access | feat/m63-data-controls | Ready for review. Drilled locally and on Postgres 17. Not yet tried on Supabase; retention rules need approval |
| M64 | [Plans, usage and billing controls](docs/11-product-milestones.md#m64) | Later | M49, M53, M57, validated customer demand | Open | Proposed |
| M65 | [Public introduction, guided demo and help](docs/11-product-milestones.md#m65) | Adoption | M46, M51, M54 and M55 for evidence | feat/m65-introduction | Ready for review. Not yet tried by a first-time user |
| M66 | [Installable mobile app and notifications](docs/11-product-milestones.md#m66) | Later | M44, M49, M56, M62 | Open | Proposed |
| M67 | [Complete localization and accessibility](docs/11-product-milestones.md#m67) | Across all work | M47, M39, reviewers for each language | feat/m67-languages-accessibility | Buyer pages and all owner screens ready for review. Native-speaker and screen-reader review remain |
| M68 | [Batch reminder planning and optimize prediction replay](docs/12-performance-plan.md#m68) | Start now | M9, M54 for replay only | Open | Proposed |
| M69 | [Test 10,000 to 100,000 invoices](docs/12-performance-plan.md#m69) | Start fixtures now | M68 for comparison, M62 for monitoring handoff | Open | Proposed |
| M70 | [Compare Rust with optimized TypeScript](docs/12-performance-plan.md#m70) | Conditional | M69 identifies a CPU bottleneck | Open | Proposed |
| M71 | [Roll out one proven Rust calculation](docs/12-performance-plan.md#m71) | Conditional | M70 passes, M62 monitoring, M32 deployment | Open | Proposed |
