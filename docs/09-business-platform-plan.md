# Rinmukti plan for M49–M55

**Current roadmap** · [Business outcomes and owner tasks](10-product-direction.md) · [M49–M55 priorities](09-business-platform-plan.md#order) · [Claim M56–M71](../MODULES.md#product-roadmap) · [Implementation briefs](11-product-milestones.md) · [M68–M71 performance](12-performance-plan.md)

Written 24 December 2026. **Status: proposed. No code has been written for these modules.**

## The problem we are solving

> MSMEs lose working capital to invoices that are paid late. Build a solution that predicts which customers are likely to pay late, automates follow ups and offers convenient digital payment options, so that businesses shorten their cash cycle.

Every module has to serve this. The core comes first, and team features come after it.

| The statement asks for | Today | Gap | Closed by |
|---|---|---|---|
| Predict who will pay late | Score, reasons and an expected date per bill, from hand-set rules | Never measured against what happened | M54 |
| Automate follow-ups | Timing, tone, limits and escalation work | Nothing is delivered | M53 step 1 |
| Convenient digital payments | Buyer page, part payments, installments, receipts | Practice checkout | M53 step 1 |
| Shorten the cash cycle | Days to get paid by month, before and after | Shown on made-up data only | M55 |

**Direction after that.** Any MSME that sells to other businesses on credit can sign up, answer a few questions, get rules that suit it and bring in its team.

## Where we start

`main` includes M40–M48. All rules are kept per business and no industry rule is in the code. Textiles appear only in the demo data.

| Already real | Not real yet |
|---|---|
| Scores, balances and forecasts come from each business's own bills | Reminders are recorded, not delivered (`memoryOutbox` everywhere) |
| Reminder timing, contact hours, limits and risk levels are settings | Payments use the practice checkout unless Razorpay keys are set |
| Businesses cannot see each other's data | Voice calls are simulated by default |
| | One PIN per business, and the audit log names only the business |
| | Buyer credit cut-offs are fixed in `packages/core/src/credit.ts` |

## Decisions to confirm first

These are assumptions until the team agrees.

1. **Who it is for.** Businesses that sell to other businesses on credit. Shops giving credit to individual customers need different rules and come later.
2. **Sign-in.** Business code, mobile number and a personal PIN. Mobile numbers stay unverified until SMS works.
3. **Roles.** Four fixed roles. No custom roles for now.

## Order

Module numbers are names, not the order. Work in this order:

1. **Deploy the current version** for the required prototype link.
2. **M54** · Prove the prediction.
3. **M53 step 1** · One real follow-up channel and Razorpay test mode.
4. **M55** · The cash cycle story.
5. **M51** · Onboarding, because it sets the rules that drive follow-ups. Its question about who follows up waits for M49.
6. **M49, then M50** · Members and roles, then invites.
7. **M52** · Role dashboards and tour.
8. **M53 step 2** · WhatsApp, and payments into each business's own account.

M54 and M53 step 1 touch different files and can run in parallel. Items 1 to 4 are the target for 30 December. The rest follows if time allows.

## M54

**Prove the prediction** · Depends on M8. Can start now.

Replay past bills using only what was known on a chosen day before each due date, then compare the prediction with what happened. Show the result to the owner.

**Start in** core `invoices.ts` (`scoreLatePayment`), db `invoices.ts` and a new page under Insights. `invoice_scores` already stores each score with its date, but nothing compares it with the payment.

**Show**

- Of the bills that were paid late, how many we flagged before the due date.
- Of the bills we flagged, how many were paid on time after all.
- The typical error in days between the expected and actual payment date.
- The same figures for a simple guess, such as "this buyer pays as late as last time". If we do not beat it, we say so and improve the rules.

**Acceptance checks**

- No later information leaks in. A test adds a later payment and the earlier prediction does not change.
- Late means the same thing here as in the score, including the grace days.
- With too few paid bills the page says so and shows no percentage.
- Another business's bills never count.
- Every figure is labelled with the data it came from. Demo buyers are generated with built-in habits, so good results on them show that the method works and not that it is accurate in real life.
- Changing the rules after seeing the results needs a check on bills that were not used to choose them.

**Needed from the team:** one real sales register from Tally or Excel with paid dates, shared with permission and with buyer names, phone numbers and GSTINs removed. Keep it out of Git.

## M49

**Members and roles** · Depends on M46.

Each person has their own login. The owner who registered becomes the first member. Existing businesses keep working with their current PIN.

| | Owner | Accountant | Collections | Viewer, such as a CA |
|---|---|---|---|---|
| Bills and buyers | Full | Full | See, update contacts | See |
| Calls, reminders, promises | Full | See | Full | See |
| Disputes and installments | Approve | Prepare | Prepare | See |
| Bank balance and cash forecast | Full | Full | Hidden | See |
| Credit limits, rules, connections | Full | See | Hidden | See |
| Team and invites | Full | None | None | None |

**Start in** API `ownerRoutes.ts`, db `accounts.ts`, `owner.ts` and `pin.ts`, plus a new migration. Actions currently recorded as `"owner:" + seller` in db `voice.ts`, `credit.ts`, `disputes.ts`, `installments.ts`, `whatsapp.ts` and `briefing.ts` need the member instead.

**Acceptance checks**

- Every `/api/owner` route has a stated permission. A route without one is refused, and a test lists them all.
- Each role gets 403 from the API for what it may not do, even when the address is typed by hand.
- Hidden cash figures do not appear in the Overview, Ask Rinmukti, the briefing or search for Collections.
- The audit log names the member. Its hash chain still verifies.
- Resetting a PIN or changing a role ends that member's sign-ins, not everyone's.
- A business always keeps at least one owner.

## M50

**Invites and team page** · Depends on M49.

The owner picks a role and gets a link and a short code to share by WhatsApp or email from their own phone. No email provider is needed.

**Start in** dashboard `settings/` and `components/AccountForms.tsx`, db `accounts.ts`.

**Acceptance checks**

- An invite works once, expires after 3 days and can be cancelled. Only its hash is stored.
- The role comes from the invite and cannot be changed by the person joining.
- Guessing codes is limited. A wrong, used or expired code gives the same answer.
- Changing a role or removing a member takes effect on their next request.
- One business cannot see or use another's invites.

## M51

**Business onboarding** · Depends on M46, and M49 for the last question.

A short setup after registration. Every answer changes something, or we do not ask it.

| We ask | It sets |
|---|---|
| Industry, and goods or services | Suggested starting rules |
| Manufacturer, trader or service, Udyam number and size | Which legal protections and notices apply |
| Usual credit days, and written terms or not | Default due dates and the legal limit |
| Typical bill size and number of buyers | Credit suggestions and alerts |
| Working days, hours and languages | When and how buyers are contacted |
| Tally, Zoho, Excel or paper | Which import to show first |
| Who follows up on payments | Suggested team invites |

**Start in** core `settings.ts` and `credit.ts`, db `settings.ts` and `loadSettings.ts`, dashboard `register/` and the first steps card on Overview.

**Acceptance checks**

- From a new, empty account the owner can add a first buyer while entering a single bill, or use an import. M43 currently assumes the buyer already exists. Check for existing buyer matches and protect against double submission.
- The owner sees the proposed rules and approves them before any reminder can go out.
- Presets are labelled as starting points. We do not claim they come from industry data.
- Skipping a question keeps today's default. Answers can be changed later in Settings.
- A trader or a medium enterprise is never offered a legal claim that does not apply to it.
- Three different businesses, such as a textile maker, a parts trader and a service firm, each end up with sensible and different rules.
- Credit cut-offs become settings, and existing scores do not change with the defaults.

## M52

**Role dashboards and tour** · Depends on M49 and M51.

- **Owner** lands on cash and risk. **Accountant** lands on bills, imports and payments. **Collections** lands on today's calls and promises. **Viewer** gets a read-only overview.
- The first sign-in gives a tour of 4 to 5 steps for that role.

**Start in** dashboard `(owner)/page.tsx`, `(owner)/layout.tsx` and `components/NavLinks.tsx`.

**Acceptance checks**

- The menu, search and home page show only what the role may open.
- The tour can be skipped and replayed, and works with a keyboard, on a 360px screen and in English, Hindi and Gujarati.
- It is remembered per member, not per browser.
- An empty business gets a tour that makes sense without data.

## M53

**Real delivery and payments** · Depends on provider accounts and the deployed API.

**Step 1, before 30 December**

1. **Email** as the first real reminder channel, as it needs the least approval.
2. **One Twilio call** from M34 to a consenting team member. The account and caller number were checked on 24 December. It needs the public HTTPS address and Twilio settings in the deploy script.
3. **Razorpay test mode.** A real checkout and signed confirmation without real money. The code supports it. It needs test keys and the public address.

**Step 2, later**

4. **WhatsApp** through an approved business sender, with approved templates and delivery status.
5. **Payments into each business's own account.** Today one Razorpay account serves the whole server. Each business has to connect its own before real money is taken.

**Start in** db `reminders.ts` (the `Outbox` interface) and `payments.ts`, API `integrations.ts`, `scheduler.ts` and `server.ts`.

**Acceptance checks**

- Simulated stays the default. A real channel needs the owner to turn it on.
- A retry never sends the same reminder twice. Failed messages are shown as failed.
- Opt-outs, consent, hours and limits apply to every channel.
- One business's payment keys are stored encrypted, never shown again and never used for another business.
- Settings → Connections says Working only after a real delivery or payment event.

## M55

**The cash cycle story** · Depends on M12. Better after M54 and M53 step 1.

One view that answers "is Rinmukti getting me paid sooner?". Days to get paid before and since reminders began, and which action came before each payment: a reminder, an opened link, a promise or a call.

**Start in** db `owner.ts` (`getCashCycle`) and dashboard `cash-cycle/`.

**Acceptance checks**

- Totals match the Overview and Cash cycle pages.
- A payment is counted once, against the last action before it.
- We say a payment came after a reminder, not because of it.
- With too few paid bills it says it is too early to compare, as today.
- Demo data is labelled as demo data.

## Before 30 December

- [ ] Deploy the current version for the prototype link.
- [ ] Finish M54, M53 step 1 and M55.
- [ ] Ask a real business for a past sales register with names removed.
- [x] Create Razorpay test keys.
- [ ] Record the demo video on the deployed app, following the four parts of the problem statement in order.
- [ ] Start the WhatsApp, SMS and Razorpay business verification. Approval times are outside our control, so M53 step 2 will probably land after the deadline.
- [ ] Have the Hindi and Gujarati checked by fluent readers.
- [ ] Say plainly in the demo which parts are simulated.

## Starting tomorrow

1. Deploy, or gather the Google Cloud project ID and number for it.
2. Claim M54 or M53 step 1 in the [tracker](../MODULES.md#business-platform).
3. Start from current `main`. Use the `api-local` entry in `.claude/launch.json`, which keeps work on a local database.
4. Confirm the three decisions above before M49 or M51 starts.
5. A new migration also has to be applied to Supabase before the hosted API can start on that version.
