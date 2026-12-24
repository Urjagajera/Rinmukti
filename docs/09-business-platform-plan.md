# Rinmukti plan for M49–M53: a system any MSME can run

Written 24 December 2026. **Status: proposed. No code has been written for these modules.**

**Direction.** Any MSME that sells to other businesses on credit can sign up, answer a few questions, get rules that suit it and bring in its team. Rinmukti then sends real messages and collects real payments.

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

M49 comes first because every other module depends on knowing who is signed in. M50 and M51 can then run in parallel. M52 needs both. M53 can start on its account applications today and on code at any time.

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

**Real delivery and payments** · Depends on provider accounts. Code can start before approval.

1. **Email** first, as the quickest to set up.
2. **WhatsApp** through an approved business sender, with approved templates and delivery status.
3. **Twilio calls** from M34, once the API has a public HTTPS address.
4. **Payments into each business's own account.** Today one Razorpay account serves the whole server. Each business has to connect its own before real money is taken.

**Start in** db `reminders.ts` (the `Outbox` interface) and `payments.ts`, API `integrations.ts`, `scheduler.ts` and `server.ts`.

**Acceptance checks**

- Simulated stays the default. A real channel needs the owner to turn it on.
- A retry never sends the same reminder twice. Failed messages are shown as failed.
- Opt-outs, consent, hours and limits apply to every channel.
- One business's payment keys are stored encrypted, never shown again and never used for another business.
- Settings → Connections says Working only after a real delivery or payment event.

## Before 30 December

- [ ] Deploy the current version for the prototype link. This does not wait for M49.
- [ ] Record the demo video on the deployed app.
- [ ] Start the WhatsApp, SMS and Razorpay business verification. Approval times are outside our control, so M53 may not be fully live by the deadline.
- [ ] Have the Hindi and Gujarati checked by fluent readers.
- [ ] Say plainly in the demo which parts are simulated.

## Starting tomorrow

1. Confirm the three decisions above.
2. Claim a row in the [tracker](../MODULES.md#business-platform).
3. Start M49 from current `main`. Use the `api-local` entry in `.claude/launch.json`, which keeps work on a local database.
4. A new migration also has to be applied to Supabase before the hosted API can start on that version.
