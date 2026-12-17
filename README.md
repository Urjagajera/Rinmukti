# Rinmukti

Smart collections for small businesses — Team Nirman, **Build to Lead Challenge 2026-27** (BIMTECH),
Fintech & Digital Payments track.

MSMEs lose working capital to invoices their customers pay late. Rinmukti predicts which buyers will pay late
**before** the due date, sends reminders with a UPI link on a schedule that fits each buyer's risk, marks an
invoice paid only when the payment gateway confirms it, and uses the MSMED Act (45-day limit, interest at 3x the
bank rate) and Income Tax s.43B(h) as polite leverage. The owner sees their cash cycle (DSO) shrink.

Rinmukti started as a loan-recovery platform for banks and NBFCs (M1-M7 below). Its engine carries over:
no-duplicate intake, explainable scoring, the Compliance Gate (quiet hours, frequency caps), gateway-confirmed
payments, promise-to-pay and disputes, and the hash-chained audit log. M8 onward builds the MSME invoice layer.

Build plan: [MODULES.md](MODULES.md) · MSME design: [docs/04-msme-invoice-collections.md](docs/04-msme-invoice-collections.md) ·
Planning docs: [docs/](docs)

## Status
| Part | State |
|---|---|
| Lender engine (M1-M7) | done, tested |
| MSME late-payment score, statutory terms, reminder plan, DSO (`packages/core/src/invoices.ts`) | done, tested |
| M8 invoice data model, synthetic MSME data, invoice intake, receivables queue | done, tested |
| M9 automated follow-ups: reminder plan, contact rules, one message per buyer, owner tasks | done, tested (mock outbox) |
| M10 invoice payments: buyer page from the reminder link, gateway-confirmed, receipts | done, tested (mock gateway; Razorpay test mode supported) |
| M11 owner dashboard: overview, who owes what, tasks, buyers, payments and reminders, CSV upload | done, tested |
| M12 cash cycle (DSO by month, before vs since reminders), reminders on schedule and on demand, late invoices never "On track" | done, tested |
| Deployment | not started |

## Requirements
- Node.js 22+
- No paid services. Without `DATABASE_URL` everything runs on a local Postgres (PGlite) stored in `.local-db/`.

## Quick start
```bash
npm install
npm test                                   # unit + database tests
npm run seed:generate                      # writes synthetic CSVs to data/generated/
npm run intake -- data/generated/portfolio_2026-11-28.csv
npm run queue                              # ranked work queue with reasons
npm run queue -- --channel field --branch AHM01 --limit 20
npm run queue -- --rescore                 # rescore all open cases (e.g. after a config change)
npm run gate:demo                          # Compliance Gate story on a throwaway database

# MSME invoice collections (M8)
npm run seed:invoices                      # synthetic sales register for one fictional Surat textile MSME
npm run invoices:intake -- data/generated/invoices_2026-12-17.csv --as-of 2026-12-17
npm run invoices:queue -- --as-of 2026-12-17          # receivables ranked by late-payment risk, with reasons
npm run invoices:queue -- --band HIGH --rescore       # after changing app_settings.late_pay_config
npm run invoices:remind -- --now 2026-12-17T11:00:00+05:30   # plan, check and send due reminders (mock outbox)
npm run invoices:remind -- --opt-in-whatsapp B021 --opt-out B007
npm run owner:demo                         # owner dashboard demo data in one step (code TAPI, PIN 2468)
npm run owner:demo -- --simulate-payments 6   # ...and 6 buyers pay through their reminder link (mock gateway)
```

To use Supabase instead of the local database, set `DATABASE_URL` to the project's Postgres connection string
(in `.env`, never committed) and run `npm run db:migrate`.

## Layout
| Path | What |
|---|---|
| `supabase/migrations/` | Postgres schema (Supabase-compatible) |
| `packages/core` | Domain rules: SMA buckets, default rule, CSV validation |
| `packages/db` | Database access, migrations, case intake |
| `packages/seed` | Synthetic Gujarat loan portfolio generator (all people and numbers fictional) |
| `packages/api` | Agent HTTP API (Hono): sign-in, worklist, gated contacts, check-ins, notes |
| `apps/agent` | Field agent mobile app (Expo / React Native) |
| `apps/dashboard` | MSME owner dashboard at `/` (M11); the older lender pages under `/lender` (Next.js) |
| `demo/agents.json` | Test sign-ins for the local demo |

## M1 guarantees (case intake)
- Exactly one case per loan account — enforced in code and by a unique constraint.
- Account numbers normalised (`ln-0010 0001` = `LN00100001`), so format variants never create duplicates.
- Invalid rows and repeats inside a file are rejected with a reason and stored for review.
- Re-uploading a file creates nothing new and is flagged as a repeat.
- Older snapshots never overwrite newer data.
- Intake never marks a case paid or closed, and never changes one that is — only a confirmed payment may.
- Whole file applies in one transaction.

## M2 risk score, channel and work queue
- **Risk score (0-100)**, rule-based and fully explained: every point comes from a named reason
  (days past due by RBI bucket, missed EMIs, time since last payment, early delinquency; broken promises and
  borrower sentiment are wired in for later modules). Bands: HIGH >= 60, MEDIUM >= 35.
- **Channel:** HIGH risk goes to field agents. SMA-2 and NPA accounts always go to the field (policy, configurable).
  LOW goes to digital self-cure. MEDIUM goes to the field when overdue is at least Rs 25,000, otherwise digital first.
- **Priority** = risk + urgency (about to roll into SMA-1/SMA-2, or within 5 days of NPA) + exposure (overdue amount,
  log scale, max 15). The queue is sorted by priority.
- Weights, bands and thresholds live in `app_settings.risk_config`, so they change without a code change.
- Every scoring run is stored in `case_scores` with inputs and reasons (audit trail and data for the learning loop).
- Intake scores every new or updated case in the same transaction; paid and closed cases are never rescored.

## M3 Compliance Gate and audit log
Every call, visit, SMS, WhatsApp and email goes through `requestContact()` first. All rules are checked, every
failure is reported with its source, and the attempt is stored with an audit entry, allowed or not.

| Rule | Source |
|---|---|
| Contact only 08:00-19:00 IST, unless the borrower expressly asked for another time | RBI recovery conduct directions, eff. 1 Jan 2027 |
| Honour the borrower's preferred time | RBI |
| Meet at the borrower's chosen place; home/work visit only after 2 successive no-shows | RBI |
| Agency details sent to the borrower before contact, at least 24h before the first visit | RBI |
| Only the assigned, active agent; agency agents need an IIBF certificate (existing agents until 31 Dec 2027) | RBI |
| No contact during bereavement, medical emergency, marriage etc. | RBI |
| Dues discussed only with borrower or guarantor | RBI |
| Frequency caps per channel (default calls 2/day 7/week; messages and visits 1/day 3/week) | Lender policy (RBI sets no number) |
| Hold on disputed cases; no contact on paid/closed cases | Lender policy |
| State packs: visits in Karnataka and Tamil Nadu need manager approval | Lender policy responding to state laws |

When a block is only about timing, the gate returns the next permitted time (e.g. 19:05 -> 08:00 next day).

The audit log is append-only (the database rejects UPDATE and DELETE) and hash-chained: each entry's SHA-256
covers its content and the previous hash. `verifyAuditLog()` finds the first changed, inserted or missing entry.
Intake batches, assignments, preferences, pauses, meetings, agency notices and every gate decision are logged.

Before quoting rules in the deck, check the NBFC directions' own paragraph numbers (see docs/03-reference-sheet.md).

## M4 Agent app
### Run it on your phone (free, no accounts)
1. Install **Expo Go** from the Play Store. The phone and laptop must be on the same Wi-Fi.
2. On the laptop, in two terminals:
   ```bash
   npm run demo:setup                     # once: demo portfolio, 3 test agents, assignments
   npm run api                            # agent API on port 8787
   ```
   ```bash
   npm run agent                          # Expo dev server; scan the QR code with Expo Go
   ```
3. Sign in with a code and PIN from `demo/agents.json`.

The app finds the API on the laptop that runs Expo. If Windows asks, allow Node.js on private networks,
otherwise the phone can't reach port 8787. To point at another server set `EXPO_PUBLIC_API_URL`.
To test check-ins from where you are: `npm run demo:setup -- --near <your lat>,<your lng>` moves each agent's
top 3 borrowers next to you.

### What it does
- Worklist ranked by priority with reasons; borrower phone masked (last 4 digits only).
- Visit check-in goes through the Compliance Gate and records GPS with a **visit confidence** score:
  fake-GPS flag (Android), distance from the address, impossible travel between check-ins, GPS accuracy,
  phone clock running ahead. Low confidence goes to manager review.
- Calls go through the gate first; the number is revealed only when the call is allowed.
- Borrower notes typed or recorded (Gujarati, Hindi, Marathi, English), time-stamped. Speech-to-text
  is added with the Borrower Voice module; recorded audio is kept with status "pending" until then.
- **Offline:** the worklist and a copy of each case's compliance data are saved on the phone. Without
  signal the phone applies the same rules (shared `@rinmukti/core` code) and queues the action. Every
  action has a client-generated id, so a queued action that is sent twice is recorded once. If the
  server's re-check disagrees with the phone, the visit is kept and flagged for manager review.

## M5 Payments: paid only when the gateway confirms
- The agent enters an amount and shows a **payment QR** on the case screen; the borrower pays on their own phone.
- A case becomes `paid` **only** from a signature-verified gateway event. No screen or API in the app can mark it paid.
- Gateways deliver webhooks at least once, so:
  - each event id is processed once (a repeat gets `duplicate_event`);
  - each gateway payment id is posted once, even inside a different event (`duplicate_payment`);
  - forged events (bad signature) are rejected and cannot block the real event later.
- Part payments are recorded; the case turns `paid` when confirmed payments cover the overdue amount.
- Every confirmed payment gets an instant receipt (`RNM-<year>-<number>`) at an unguessable public link `/r/<token>`.
- Once paid, the Compliance Gate stops all contact and intake leaves the case alone.

### Gateways
- **Mock (default, free):** checkout page at `/pay/mock/<link>` sends Razorpay-shaped signed events through the
  same code path. Its "Resend the same event" and "Same payment, new event id" buttons show duplicate protection live.
- **Razorpay test mode:** set the three `RAZORPAY_*` values in `.env` (see `.env.example`). Razorpay cannot send
  webhooks to localhost and blocks ngrok, so the server needs a public https URL (e.g. a free zrok tunnel or a
  deployment) registered as `<URL>/webhooks/razorpay` in the Razorpay test dashboard. Test mode allows 30 links.

## M6 Manager dashboard
### Run it
```bash
npm run demo:setup -- --simulate-activity   # once: demo data, agents, managers, a week of activity
npm run api                                  # terminal 1
npm run dashboard                            # terminal 2, then open http://localhost:3000
```
Manager sign-ins are in `demo/agents.json` (Level-2 Ahmedabad, Level-1 Gujarat, Executive).
The dashboard reads everything through the API (`RINMUKTI_API_URL`, default `http://localhost:8787`), so one process
owns the database.

### Roles (PS "Simple Permissions")
| Role | Sees |
|---|---|
| Level-2 manager | Own branch only: overview, queue, field map, reviews, case audit trails. Phones masked. |
| Level-1 manager | All branches, with a branch filter; full audit log. |
| Executive | Aggregates only (overview, agent board). Borrower-level pages explain that they are not available. |

### What it shows
- **Collection rate** = confirmed collections / (confirmed collections + amount still overdue on open cases).
  Only gateway-confirmed payments count as collected.
- **Ageing** by RBI bucket (SMA-0, SMA-1, SMA-2, NPA), with a table view.
- **Cost per recovery** = estimated contact spend in 30 days / cases fully recovered in 30 days. Unit costs are
  **assumptions** in `app_settings.cost_model` (visit Rs 250, call Rs 5, ...); replace them with real costs.
- **Field activity map** (OpenStreetMap) coloured by visit confidence, with a labelled legend.
- **Agent leaderboard** ranked only by gateway-confirmed collections; equal amounts share a rank; no confirmed money, no rank.
- **Compliance Gate** blocks in the last 7 days, by rule.
- **Visit reviews**: accept or reject flagged visits with a note (logged; one decision per visit).
- **Work queue** with reasons and **reassignment** to an agent in the same branch (logged).
- **Audit trail** per case, with live hash-chain verification.

## M7 Promise to pay, escalation and disputes
- Agents record a **promise to pay** (amount + date within 30 days) from the case screen; a new promise replaces the open one.
- Promises count only **gateway-confirmed** money. A promise is **kept** the moment a confirmed payment covers it; after
  the promised date + 1 grace day it becomes **broken** (or partly kept) and raises an **escalation** with a next action:
  - first miss: back to the agent (a digital-track case moves to a field visit and stays there);
  - two misses in 90 days: to the branch manager.
- Broken promises raise the case's **risk score** (the factor was already in the formula).
- **Disputes** (already paid, amount wrong, not my loan, conduct complaint, other) are routed by reason: conduct complaints
  and denied loans go to the Level-1 manager, the rest to the branch manager. Recovery contact is on hold while a dispute is open.
- Dashboard: **Escalations** page (close with a note; disputes need an outcome) and a **promises kept** figure on the overview.
- The API checks promises at start-up and every 10 minutes; every step is in the audit log.

## M8 MSME invoice collections: intake, late-payment score, receivables queue
Design and reasoning: [docs/04-msme-invoice-collections.md](docs/04-msme-invoice-collections.md).

**Model:** sellers (the MSME) -> buyers (its customers) -> invoices -> invoice payments; every score run stored in
`invoice_scores`. Separate from the lender tables; shares the audit log and `app_settings`.

**Intake guarantees** (same as M1): one invoice per seller and invoice number (`INV/2026-27/0042` = `inv 2026-27 0042`);
invalid rows and in-file repeats rejected with a reason and stored; an invoice already paid or written off is never
changed; the amount paid never goes down; settled history is recorded once as a `books_import` payment (anything new
must come from the gateway, the M5 rule); every open invoice is rescored in the same transaction.

**Late-payment score (0-100):** from the buyer's own history with this seller: average days late, share paid late,
worsening trend, this invoice already overdue, other overdue invoices, unusually large invoice, past disputes,
ignored reminders / broken promises, thin history. Every point has a reason. Bands: HIGH >= 55, MEDIUM >= 30.
Weights in `app_settings.late_pay_config`. Also: **expected pay date** (recency-weighted, never before today for an
unpaid invoice).

**Statutory terms:** for a micro/small Udyam-registered seller, the MSMED due date (agreed date capped at 45 days from
acceptance, 15 days without a written agreement) and whether Income Tax s.43B(h) applies (not for traders).

**Receivables queue:** riskiest first; summary of outstanding, overdue, at risk (HIGH), expected in 30 days and DSO
over 90 days.

**Demo data:** 40 buyers with payment habits (punctual, slightly late, chronic, worsening, new) and six months of
invoices. All names and numbers are fictional; phones are not valid mobile numbers and the Udyam number is a
deliberately invalid `UDYAM-DEMO-...`.

## M9 Automated follow-ups
- **Plan:** every open invoice gets reminder steps from its late-payment band (riskier buyers hear earlier and more
  often), plus a statutory notice the day after the MSMED due date. Rescoring replans: steps that no longer apply are
  cancelled, none is ever duplicated; a paid invoice's plan is cancelled.
- **One message per buyer:** everything due for a buyer on a day goes out as one message listing each invoice, its
  state (due in N days / N days overdue) and the total, with **one payment link** (`/b/<token>`, see M10).
  Older due steps of the same invoice are superseded, so a late-loaded overdue invoice gets one message, not five.
- **Languages:** English, Hindi and Gujarati (others fall back to English). Native speakers on the team should review
  the wording in `packages/core/src/invoiceReminders.ts` before any real use.
- **Contact rules per buyer** (configurable in `app_settings.invoice_contact_policy`):

| Rule | Default | If blocked |
|---|---|---|
| Business hours | 10:00-19:00 IST | retried at the next permitted time |
| Working days | Monday-Saturday | retried |
| Frequency cap per buyer (not per invoice) | 1 a day, 3 in 7 days | retried |
| Buyer replied STOP | - | blocked for good |
| WhatsApp needs the buyer's opt-in (WhatsApp Business policy) | SMS used without opt-in | blocked |
| Disputed / paid invoice | left out of the message | blocked for that invoice |

- **Escalation** steps are tasks for the owner (call the buyer, TReDS, MSME Samadhaan), never messages to the buyer.
- **Feedback:** a message the buyer neither opened nor paid within 3 days counts as an ignored reminder and raises
  that buyer's late-payment score (last 60 days).
- **Outbox:** a mock by default (messages shown by the CLI). Real WhatsApp needs a Meta WhatsApp Business account with
  approved templates; real SMS in India needs DLT-registered templates (TRAI). Every send, deferral and block is in the
  audit log.

## M10 Invoice payments
The link in every reminder opens a page on the API server (`/b/<token>`, unguessable, one per buyer):
the seller's name, every unsettled invoice with its state (due in N days / N days overdue, part paid, under review),
and **Pay all** or **Pay selected**. Opening the page counts as a response to the latest reminder (M9).

- **Paid only on gateway confirmation** (the M5 rule): the buttons create a payment link at the gateway (Razorpay test
  mode with the `RAZORPAY_*` keys, otherwise the free mock checkout) and send the buyer there. Nothing else can mark an
  invoice paid. The same webhook endpoint and checks as M5 apply: signature verified, each event processed once, each
  gateway payment posted once.
- **Same choice, same link:** asking again for the same invoices and amount reuses the link while it is valid.
- **Allocation:** the payment goes to the chosen invoices, oldest due date first, never more than each still owes.
  Anything above that (e.g. an invoice was paid another way meanwhile) is kept as **unallocated credit** on the receipt
  and in the audit log, for the seller to adjust or refund.
- Disputed invoices are shown but cannot be paid here; another buyer's invoices are refused.
- A settled invoice leaves the reminder plan at once. The buyer gets an instant receipt (`/ir/<token>`) listing the
  invoices it covered; numbering per seller (`TAPI-2026-000001`).

Try it: run `npm run invoices:remind -- --now <time>` (prints messages with links), then `npm run api` with
`PUBLIC_BASE_URL` set to the API's address and open a link from a message.

## M11 Owner dashboard
```bash
npm run owner:demo        # demo seller TAPI, owner PIN 2468, 40 fictional buyers, one reminder round at 11:00 IST
npm run api               # terminal 1
npm run dashboard         # terminal 2, then open http://localhost:3000 and sign in with TAPI / 2468
```
The owner signs in with the business code and a PIN (`/api/owner/*`, a token separate from lender staff).

- **Overview:** what buyers owe, already late, likely to be late, expected in the next 30 days, DSO, money received
  in the last 30 days (books entries and gateway-confirmed payments only); how late the money is (ageing); cash
  expected per week for 4 weeks; invoices past the MSMED 45-day limit; how the reminders did in the last 7 days
  (sent, link opened, paid within 7 days, buyers who opted out).
- **Who owes what:** open invoices ranked by late-payment risk with the reasons, filter by risk or buyer, expected
  pay date, MSMED limit and 43B(h).
- **Your tasks:** escalation steps from M9. The owner calls the buyer and closes the task with a note (audited).
- **Buyers:** what each owes and is late on, worst risk, paid in 90 days, last reminder; the owner can stop
  reminders or record WhatsApp consent (audited).
- **Payments & reminders:** money in with receipts for gateway payments, and the messages buyers received.
- **Upload invoices:** a books export (CSV); bad rows are listed and left out, re-uploads never count twice.

## M12 Cash cycle, reminders on schedule
- **Cash cycle page:** DSO at each month end for 6 months and today (what was owed then ÷ sales in the 90 days
  before × 90); average days paid after the due date and on-time share for the 90 days before the first reminder
  vs since; money paid through reminder links. Below 10 paid invoices since reminders started it says "too early".
  It is a before/after view, not proof of cause.
- **Reminders run by themselves:** the API server runs them every 15 minutes for every seller whose owner has
  signed up (`REMINDERS_SCHEDULE=off` to stop). The dashboard button **Send due reminders now** runs the same thing.
  Without a WhatsApp/SMS provider the messages are recorded and shown, not delivered.
- **Late is never "On track":** an unpaid invoice more than 3 days late is at least *Watch*, more than 30 days late
  *Likely late*, with the reason shown first (`app_settings.late_pay_config.overdueFloor`). The score is unchanged.

The lender pages from M6 still work under `/lender` (sign-in at `/lender/login`) and are not linked from the
owner dashboard.
