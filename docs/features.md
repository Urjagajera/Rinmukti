# How each part of Rinmukti works

How to use each feature, its rules, its known limits and the tests that cover it. The M numbers are the order in which the parts were built. For a short overview, start with the [README](../README.md).

- **Predict who pays late:** [MSME invoice collections](#m8-msme-invoice-collections-intake-late-payment-score-receivables-queue), [Prediction check](#m54-prediction-check), [Prediction report](prediction-report.md), [Why no trained model](model-decision.md), [Buyer promise history](#m77-does-this-buyer-keep-their-dates), [Buyer credit intelligence](#m24-buyer-credit-intelligence)
- **Follow up:** [Automated follow-ups](#m9-automated-follow-ups), [Send on WhatsApp](#m15-send-on-whatsapp), [Promise to pay](#m16-promise-to-pay), [Voice agent](#m20-voice-agent), [WhatsApp agent](#m22-whatsapp-agent), [Twilio voice reminders](#m34-twilio-voice-reminders), [Conversational voice reminders](#m35-conversational-voice-reminders), [Reminder emails](#m53-reminder-emails), [Reminder history](#m57-reminder-history), [Should I remind them again?](#m79-should-i-remind-them-again)
- **Get paid:** [Payments](#payments-paid-only-when-the-gateway-confirms), [Invoice payments](#m10-invoice-payments), [Installment plans](#m21-installment-plans), [Can I wait for this money?](#m73-can-i-wait-for-this-money), [Disputes and proof of delivery](#m23-disputes-and-proof-of-delivery), [Cash, bank transfers and bank statements](#m58-cash-bank-transfers-and-bank-statements), [Buyer page and payment history](#m59-buyer-page-and-payment-history), [Recovery assistant](#m26-recovery-assistant)
- **Shorten the cash cycle:** [Cash cycle, reminders on schedule](#m12-cash-cycle-reminders-on-schedule), [The cash cycle story](#m55-the-cash-cycle-story), [Cash ahead](#m18-cash-ahead-will-i-run-short), [Advanced cash flow forecasting](#m25-advanced-cash-flow-forecasting), [Which call helps most?](#m80-which-call-helps-most), [Can I take this order?](#m78-can-i-take-this-order), [Being paid sooner](#m76-what-would-being-paid-sooner-be-worth), [The Today line](#m19-the-today-line-our-own-design)
- **Bring in and take out records:** [Upload any Excel or Tally file](#m17-upload-any-excel-or-tally-file), [Smart invoice imports](#m28-smart-invoice-imports), [Statements and accounting files](#m60-statements-and-accounting-files), [Find anything](#m85-find-anything-and-know-where-to-start), [Tally and Zoho Books](#m61-tally-and-zoho-books), [Backup, recovery and your records](#m63-backup-recovery-and-your-records)
- **Run the business:** [Owner dashboard](#m11-owner-dashboard), [Settings](#m14-settings-no-business-rule-fixed-in-code), [Ask Rinmukti](#m27-ask-rinmukti), [Chats, voice and languages](#m87-ask-rinmukti-chats-voice-and-languages), [Daily business briefing](#m29-daily-business-briefing), [Owner dashboard redesign](#m39-owner-dashboard-redesign), [Owner workspace](#m40m47-owner-workspace), [Members and roles](#m49-members-and-roles), [Invites](#m50-invites), [Business setup](#m51-business-setup), [Role home pages and tour](#m52-role-home-pages-and-tour), [Account and devices](#m56-account-and-devices), [Plan and usage](#m64-plan-and-usage), [On your phone](#m66-on-your-phone), [Introduction, sample business and help](#m65-introduction-sample-business-and-help), [Languages and accessibility](#m67-languages-and-accessibility)
- **Run the service:** [Audit log](#audit-log), [End-to-end collections testing](#m30-end-to-end-collections-testing), [Provider configuration and spending controls](#m31-provider-configuration-and-spending-controls), [AWS Amplify, Cloud Run and Supabase](#m32-aws-amplify-cloud-run-and-supabase), [AI question matching and fallback](#m33-ai-question-matching-and-fallback), [Supabase Cron and reliable scheduled execution](#m36-supabase-cron-and-reliable-scheduled-execution), [Demo release checks](#m37-demo-release-checks), [Three-minute demo](#m75-three-minute-demo), [Read-only deployment verification](#m38-read-only-deployment-verification), [Service alerts](#m62-service-alerts), [Many bills at a time](#m68-many-bills-at-a-time), [How many bills can it hold?](#m69-how-many-bills-can-it-hold)

## Payments: paid only when the gateway confirms
- An online payment counts **only** from a signature-verified gateway event. Nothing a buyer does or says can mark a bill paid.
- Cash and bank deposits are recorded by the business itself, from money it holds or its own bank statement ([M58](#m58-cash-bank-transfers-and-bank-statements)).
- Gateways deliver webhooks at least once, so:
  - each event id is processed once (a repeat gets `duplicate_event`);
  - each gateway payment id is posted once, even inside a different event (`duplicate_payment`);
  - forged events (bad signature) are rejected and cannot block the real event later.
- **Mock gateway (default, free):** checkout page at `/pay/mock/<link>` sends Razorpay-shaped signed events through
  the same code path. Its "Resend the same event" and "Same payment, new event id" buttons show duplicate
  protection live.
- **Razorpay test mode:** set the three `RAZORPAY_*` values in `.env` (see `.env.example`). The webhook secret is any
  long random text you choose. To go back to the mock checkout, clear all three.
- **Without a webhook:** Razorpay cannot reach localhost, and a webhook can be lost. So the server also asks Razorpay
  what a link received: when the buyer comes back from paying (`/paid`), when they open their page or start a payment
  (at most once per 20 seconds for each link), and before each reminder run, so a buyer who has paid is not chased.
  What it finds is posted by the same code, so a webhook that arrives later adds nothing. The return address must
  carry Razorpay's signature, and it never marks anything paid by itself.
- **When hosted:** register `<URL>/webhooks/razorpay` in the Razorpay test dashboard with the same secret and the
  `payment_link.paid` event. It confirms fastest. The checks above stay as the backup.

## Audit log
Every change that matters (intake batches, reminders, contact-rule changes, owner tasks, confirmed payments) is
written to an append-only, hash-chained audit log: each entry's hash covers the previous one, and the database
refuses updates and deletes.

## M8 MSME invoice collections: intake, late-payment score, receivables queue
Design and reasoning: [docs/04-msme-invoice-collections.md](04-msme-invoice-collections.md).

**Model:** sellers (the MSME) -> buyers (its customers) -> invoices -> invoice payments; every score run stored in
`invoice_scores`; shares the audit log and `app_settings` with the base schema.

**Intake guarantees** (same as M1): one invoice per seller and invoice number (`INV/2026-27/0042` = `inv 2026-27 0042`);
invalid rows and in-file repeats rejected with a reason and stored; an invoice already paid or written off is never
changed; the amount paid never goes down; settled history is recorded once as a `books_import` payment (anything new
must come from the gateway); every open invoice is rescored in the same transaction.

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
- **Languages:** English, Hindi and Gujarati (others fall back to English). Native speakers should review
  the wording in `packages/core/src/invoiceReminders.ts` before any real use.
- **Contact rules per buyer** (each business changes them on the Settings page, see M14):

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
  that buyer's late-payment score (last 60 days). Both windows are settings.
- **Outbox:** a mock by default (messages shown by the CLI). Real WhatsApp needs a Meta WhatsApp Business account with
  approved templates; real SMS in India needs DLT-registered templates (TRAI). Every send, deferral and block is in the
  audit log.

## M15 Send on WhatsApp
On **Your tasks**, the owner can open WhatsApp with the message already written in the buyer's language: every overdue
invoice, the total and the payment link. The owner presses send from their own number, so no Meta account is needed, and
Rinmukti does not record the message as sent. The button appears only if the buyer agreed to WhatsApp and has not asked
to stop; disputed invoices are left out. It also disappears when your limit of reminders for this buyer is used up, or while
the last message may or may not have arrived ([M79](#m79-should-i-remind-them-again)).

## M16 Promise to pay
A buyer who cannot pay today picks a date on the payment page, for the bills they choose.
- **Until that date** reminders and call tasks for those bills wait, the owner sees "Promised by ...", and cash forecasts
  use the date (or the buyer's usual delay, if later, when they missed a date recently). The bill's due date and legal
  terms do not change, and the buyer can pay earlier.
- **Paid in full by the date:** kept. **Not paid:** missed. It counts in the late-payment score with the reason, reminders
  start again, and the owner gets one task to call that buyer.
- **Limits, set by the owner:** at most 15 days ahead and 2 dates per invoice by default. A bill not due by the chosen date
  is left out, so nobody can miss a promise before the bill is due. Disputed bills cannot be promised.

## M17 Upload any Excel or Tally file
The owner uploads the file their books already give them (.xlsx or .csv, up to 10,000 rows).
- **Read:** title lines and totals are skipped, columns are matched by name, and Indian dates (1-Apr-26) and amounts
  (1,23,456.00 Dr) are understood. The owner corrects any column, and the choice is remembered for the next file.
- **Check before saving:** number of bills, total still to collect (to compare with the books), first rows, rows left out
  with the reason, and open bills that the file does not mention.
- **Missing details are fine:** without a due date the owner gives the days of credit; without a code, buyers are matched
  by name; without a phone, bills are saved and reminders wait until the owner adds a number under Buyers.
- **Money safety:** a pending-only report never counts a payment twice; credit (Cr) rows, bills split over item rows and
  a bill number reused for another buyer are left out, not guessed; blanks never erase saved details.
- Not supported: old `.xls` files and files with a password (the page says how to save them as .xlsx). The Excel sample in
  the tests is made by us in the style of a Tally report, not exported from Tally.

## M19 The Today line: our own design
One picture answers the owner's first question: which money is late, and which is coming?
- In the owner dashboard, overdue money appears in coral on the left. Teal bars show the next four weeks of expected payments. Past-due bills are excluded from the expected amounts.
- Use the table switch to see exact amounts. Both views support dark mode. The call list appears beside the chart on wide screens and below it on small screens.
- Bricolage Grotesque and DM Sans are fetched at build time and served by the dashboard.

## M18 Cash ahead: will I run short?
The owner types the money in the bank and lists what they have to pay (once, weekly or monthly).
- **Two cases, day by day:** buyers pay when their record or promise suggests; and the same, but buyers likely to be late
  pay nothing. The first short day, the amount missing and a chart are shown, with a warning on the Today page.
- **Whom to call:** the fewest, largest buyers whose due bills would cover the gap in time. Bills not yet due, disputed or
  already promised are not listed. If nothing is enough, the page says so.
- **Not hopeful on purpose:** a late bill whose expected date has passed is not counted as coming in, and neither are
  disputed bills or buyers without a record.
- **Between balances:** payments received later are added and the owner's own payments are taken off on their dates; after
  7 days the owner is asked for a fresh balance. Weeks ahead (6), amount to keep (0) and the 7 days are settings.
- Not connected to a bank: the owner types the balance. It is an estimate, not financial advice.

## M10 Invoice payments
The link in every reminder opens a page on the API server (`/b/<token>`, unguessable, one per buyer):
the seller's name, what is overdue and due next, every unsettled invoice with its state (due in N days / N days overdue, part paid, under review),
and **Pay all** or **Pay selected**. Opening the page counts as a response to the latest reminder (M9).

- **Paid only on gateway confirmation** (see Payments above): the buttons create a payment link at the gateway (Razorpay test
  mode with the `RAZORPAY_*` keys, otherwise the free mock checkout) and send the buyer there. Nothing else can mark an
  invoice paid. The webhook checks under Payments apply: signature verified, each event processed once, each
  gateway payment posted once.
- **Same choice, same link:** asking again for the same invoices and amount reuses the link while it is valid.
- **Allocation:** the payment goes to the chosen invoices, oldest due date first, never more than each still owes.
  Anything above that (e.g. an invoice was paid another way meanwhile) is kept as **unallocated credit** on the receipt
  and in the audit log, for the seller to adjust or refund.
- Disputed invoices are shown but cannot be paid here; another buyer's invoices are refused.
- A settled invoice leaves the reminder plan at once. The buyer gets an instant receipt (`/ir/<token>`) listing the
  invoices it covered; numbering per seller (`TAPI-2026-000001`). The page lists receipts from the last 30 days. Older
  ones, and cash or bank payments, need a code (see M59).

Try it: run `npm run invoices:remind -- --now <time>` (prints messages with links), then `npm run api` with
`PUBLIC_BASE_URL` set to the API's address and open a link from a message.

## M11 Owner dashboard
```bash
npm run owner:demo        # demo seller TAPI, owner PIN 2468, 40 fictional buyers, one reminder round at 11:00 IST
npm run api               # terminal 1
npm run dashboard         # terminal 2, then open http://localhost:3000/login and sign in with TAPI / 2468
```
The owner signs in with the business code and a PIN (`/api/owner/*`).

- **Today:** whether cash will fall short, by how much, on which day and which buyers could close the gap. While it is short, the page looks for new payments every 15 seconds. Then the Today line (see M19), the calls for today, what buyers owe, likely to be late,
  received in the last 30 days (books entries and gateway-confirmed payments only), days to get paid (DSO), bills past
  the MSMED 45-day limit, and how the reminders did in the last 7 days.
- **Bills:** unpaid bills ranked by late-payment risk with the reasons, filter by risk or buyer, expected pay date,
  MSMED limit and 43B(h).
- **Calls:** escalation steps from M9. The owner calls the buyer and closes the task with a note (audited).
- **Buyers:** what each owes and is late on, worst risk, paid in 90 days, last reminder; the owner can stop
  reminders or record WhatsApp consent (audited).
- **Payments and reminders:** money in with receipts for gateway payments, and the messages buyers received.
- **Upload bills:** any Excel or CSV export (see M17); bad rows are listed and left out, re-uploads never count twice.

## M12 Cash cycle, reminders on schedule
- **Cash cycle page:** DSO at each month end for 6 months and today (what was owed then ÷ sales in the 90 days
  before × 90); average days paid after the due date and on-time share for the 90 days before the first reminder
  vs since; money paid through reminder links. Below 10 paid invoices since reminders started it says "too early".
  It is a before/after view, not proof of cause.
- **Reminders run by themselves:** the API server runs them every 15 minutes (`REMINDERS_INTERVAL_MINUTES`) for every seller whose owner has
  signed up (`REMINDERS_SCHEDULE=off` to stop). The dashboard button **Send due reminders now** runs the same thing.
  Without a WhatsApp/SMS provider the messages are recorded and shown, not delivered.
- **Late is never "On track":** an unpaid invoice more than 3 days late is at least *Watch*, more than 30 days late
  *Likely late*, with the reason shown first. The score is unchanged. (Defaults; both are settings.)

## M14 Settings: no business rule fixed in code
Each business sets its own rules on the dashboard **Settings** page. Saving checks the values (a mistake is refused
with the reason), records the change with before and after in the audit log, then rescores open invoices and replans
reminders at once. Pages that mention a rule (contact hours, "next 30 days", DSO period) show the live value.

| Section | What it sets | Default |
|---|---|---|
| Contact rules | hours (IST), working days, messages per buyer per day and per week | 10:00-19:00, Mon-Sat, 1 a day, 3 a week |
| Reminder schedule | per band, which reminder goes out on which day from the due date | e.g. *On track*: -3, 0, +5, +15 (owner call) |
| Late-payment bands | score where *Watch* and *Likely late* start, on-time grace, overdue floor | 30 / 55, 3 days, 3 / 30 days late |
| Links and cash views | payment link validity, ignored-reminder windows, "expected" window, DSO period, weeks ahead, ageing buckets, cash-cycle months / before period / minimum | 3 days; 3 / 60 days; 30; 90; 4; 15, 30, 60; 6 / 90 / 10 |

Layers: defaults in `packages/core/src/settings.ts` <- `app_settings` (all businesses) <- `seller_settings` (one
business). Stored values are read leniently (a bad row falls back to the layer below, so reminders never stop).
Not settings: the MSMED Act terms (45 days, 15 without a written agreement, interest at 3x the RBI bank rate,
s.15/16/18) and Income Tax s.43B(h). They are the law.

Server values come from environment variables (see `.env.example`): `PORT`, `PUBLIC_BASE_URL`, `AUTH_SECRET`,
`DATABASE_URL`, `REMINDERS_SCHEDULE`, `REMINDERS_INTERVAL_MINUTES` (default 15), `OWNER_TOKEN_TTL` (default 12h),
`MAX_UPLOAD_MB` (default 4, read by the API and the dashboard), and the `RAZORPAY_*` keys.


## M20 Voice agent

Start the API and dashboard as above. The API applies the voice migration on startup. Sign in and open **Tools → Voice agent** or **Calls → Open voice agent**.

1. Pick English, Hindi or Gujarati under Practice call. Play the introduction, simulate verification and try “Call me tomorrow”, “बिल गलत है” or “કાલે પૈસા આપીશ”. Use fictional replies. Speech recognition may use a browser vendor service. Typed replies and written prompts work without speech support.
2. Choose a bill with a phone number and confirm voice permission for that buyer. Schedule two or three days before the due date or choose a future custom time in IST. For a quick test choose the next minute during working hours, wait until it passes and press **Check due calls**. The normal reminder timer checks the same queue.
3. Review the simulated attempt. The local example-based classifier suggests an outcome for owner review. Confirm a callback time to queue another attempt. Stop blocks further voice simulations for that buyer. Other outcomes are notes only and never settle payments, create promises or open disputes.

Simulation is the default. For opt-in phone delivery see [M34](#m34-twilio-voice-reminders). Simulated attempts do not start browser audio. Voice checks recent messages and simulated calls against the seller’s contact limits. Simulations do not consume the real messaging allowance. The history stores reviewed outcomes, not raw speech or transcripts.

## M21 Installment plans

Run the local owner demo, API and dashboard from the quick start with the mock gateway. Restart the API after upgrading so it applies the migration.

1. Under **Collections → Payments & reminders**, copy a fictional buyer's payment URL from a reminder. Open it in another tab. Anyone with the URL can act as that buyer, so keep real links private.
2. Open **Request an installment plan** on an eligible invoice. Pick 2 to 12 increasing dates from tomorrow through day 365 in India. Leave amounts blank for equal shares or enter every amount (at least ₹1 each). The last equal share absorbs rounding. The total must match the unpaid balance.
3. Under **Collections → Installments**, approve the plan or decline with suggested changes. The buyer can refresh their link to read the reply and submit a revised request after a decline. A pending request does not suspend reminders. Only one request or plan can be open per invoice.
4. Refresh the buyer page and pay the first installment through test checkout. The next installment appears after payment confirmation. The buyer can settle the full balance early. Payments apply to the earliest unpaid installment first.
5. The existing reminder run checks for missed payments. An approved plan pauses reminders while current. The first missed date ends the plan and returns an unpaid invoice to **Calls**. The original invoice due date stays unchanged.

The cash forecast counts each unpaid installment on its agreed date (M25). Owner replies appear on the buyer page without outbound messages.

## M22 WhatsApp agent

This is an owner-only simulator. No Meta account, API key or phone is needed. No WhatsApp messages are sent. The conversation and its effects are saved in the current database. Use the fictional TAPI demo on a local database with mock payments. Restart the API to apply the migration.

1. Open **Tools → WhatsApp agent** and select an overdue fictional bill. Record WhatsApp consent for the demo buyer. Consent is per buyer, not per invoice.
2. Choose English, Hindi or Gujarati. Try **Balance** and **Send payment link**. Open the returned buyer page to pay through the mock checkout or request installments. Keep payment links private.
3. Try **I will pay tomorrow**. Check the invoice, full balance and proposed date before confirming. Only confirmation saves an M16 promise. For other dates use **Propose date**. Existing promises and installment plans are protected.
4. Try **I already paid** or **Wrong invoice**. The owner can reply under the flagged message. A claim alone cannot settle an invoice or open a formal dispute.
5. Test **STOP** last. This clears WhatsApp consent and stops reminders across channels for the buyer. The owner can manage contact preferences under **Buyers**.

The API uses a local text classifier shared with Voice, plus explicit commands and confirmation rules. The authenticated owner simulates both sides. Incoming event IDs prevent duplicate processing. This does not expose a public webhook, schedule additional outbound reminders or deliver replies to a live WhatsApp account.

## M23 Disputes and proof of delivery

Restart the API to apply the migration. Use the local TAPI demo with fictional documents.

1. Open a buyer link from **Collections → Payments & reminders** in another tab. Choose **Report a problem**, select one invoice, give a reason and describe the issue. A WhatsApp dispute suggestion also points to this page. A chat classification alone does not place a hold.
2. The owner sees the review count on **Today**. Open **Collections → Disputes & delivery** to review the buyer's report. The affected bill is excluded from reminder messages, collection calls, new payment links and active promises. Other bills remain eligible.
3. Attach a delivery challan, signed acknowledgement, transport receipt or photo. The delivery records panel also accepts proof before a dispute exists. Upload PDF, JPEG or PNG within the configured upload limit (default 5 MB). Files are stored in the database and downloaded through authenticated owner routes. They are private to the business. File types are checked by header, without malware scanning.
4. **Reply and keep paused** posts the latest update on the buyer page. **Resolve dispute** closes the review and releases any unpaid balance for normal follow-up. Refresh the original buyer page to see the response. Neither action changes the amount owed, issues a refund or marks a bill paid.

A dispute cancels scheduled voice calls, pending or active installment agreements and active promises on that invoice. These do not automatically restart after resolution. Existing external payment links are not revoked. Confirmed payments are still recorded. Avoid including sensitive information in buyer-facing responses.

## M24 Buyer credit intelligence

Restart the API to apply the credit limit migration. In **Buyers**, select **Check credit** for a buyer or open **Insights → Buyer credit**. Filter for early warnings, over-limit accounts or limited history. Enter a new order such as ₹5,00,000 and compare exposure before and after the suggested advance. The preview does not create orders, change invoices or contact anyone.

- The score uses up to six most recently paid bills in the past 180 days for this seller. It excludes bills with a dispute history. Fewer than three qualifying bills gives **Limited history** with no score or suggested limit.
- From 100, subtract 50 times the fraction paid late (rounded), up to 30 points for days overdue on the oldest undisputed open bill, and 10 per distinct missed promise date in 90 days (maximum 20). Missed installments use M21's broken promise records.
- Scores of 80 or more suggest the median qualifying bill size. Scores from 60 to 79 suggest half. Lower scores, an undisputed bill at least 30 days late, or two or more missed dates suggest zero. Warnings also flag a seven-day rise in average payment delays across the latest two groups of three bills.
- Set an optional owner limit in rupees, including zero for advance only. Removing it restores the suggestion. Changes are seller-scoped and audited. All calculations use paise. Available credit is the nonnegative difference between the working limit and total outstanding, including amounts under dispute. The suggested advance is the part of the order above available credit.
- These are prototype rules for owner review. They have not been calibrated against future payment outcomes. Rinmukti does not approve or block orders.

## M25 Advanced cash flow forecasting

Open **Cash** and enter your current balance if prompted. Under **What if buyers pay late?**, select all buyers, high-risk bills or one buyer. Move the slider from 0 to 30 days. Try seven days and check whether a payment such as rent now falls before an expected receipt. Expand **Daily cash movements** to see when the balance drops below your minimum, even if the closing balance stays the same.

- The comparison covers today in India and the next 29 days. It shows the first end-of-day shortfall, largest shortfall, closing balance and receipts pushed beyond the window. Delays leave expenses, saved dates and reminders unchanged.
- Expand **Expected receipts** to see the invoice and source of each amount. An active promise takes precedence over an estimate. An approved installment schedule replaces the single promise. Payments recorded since approval reduce the earliest unpaid installment first.
- Disputed bills and past estimates are excluded. If an active plan has a missed installment or its total no longer matches the outstanding balance, the forecast leaves the whole plan out pending reconciliation.
- Receipts recorded in the past 30 days are shown for context. The projection starts with the existing Cash balance carried forward to today. It only includes known bills and scheduled expenses.

## M26 Recovery assistant

Run `npm ci` from the repository root for PDFKit and the bundled Noto fonts. Restart the API and dashboard. No migration or external PDF service is required.

1. Open **Bills → Recovery file** on an unpaid invoice, or go to **Collections → Recovery assistant** and choose a bill. The bills likely to be paid soonest come first ([M85](#m85-find-anything-and-know-where-to-start)).
2. Check the outstanding balance, payment dates, reminders, promises, installment plans and dispute history. The suggested next step uses the recorded status and missed commitments. An open dispute takes priority.
3. Add proof under **Disputes & delivery**, then reopen the bill. **Download PDF** reads a fresh snapshot. Verify the amounts and evidence references before sharing. Keep downloaded copies private.

The export covers one unpaid invoice for the signed-in business. Paid and written-off invoices are excluded. Times use IST. Payment dates are shown without an invented time. Contact attempts are recorded separately from proof of delivery. Simulated activity, estimates and drafts are labelled. The PDF includes filenames and SHA-256 checksums. Download original attachments separately from the dashboard. The export omits message bodies and payment links.

Generating a file does not contact the buyer, change collection status or file a claim. Test access isolation and evidence handling with `npm test -- disputes.test.ts`.

## M27 Ask Rinmukti

Open **Today → Ask Rinmukti** or **Workspace → Ask Rinmukti**. Choose a suggested question or type one. Answers use the signed-in business’s records and the current date in India. Chats, voice and other languages are in [M87](#m87-ask-rinmukti-chats-voice-and-languages).

- **Who should I call?** shows up to five distinct buyers from Calls in oldest-task order. Each answer links to the specific task and shows that bill’s balance. Buyers without a phone or with an opt-out or voice stop are excluded. Disputed bills and active promises stay off the list. The owner must still check timing and consent.
- **How much is overdue?** uses the full dashboard total, including overdue disputed and promised bills. It links to the five largest overdue buyer balances. Bills due today are excluded.
- **Buyer B001** shows one buyer’s outstanding and overdue balances and credit history summary. Use a code from **Buyers**. A missing buyer or limited credit history is identified.
- Ask about outstanding balances, payments recorded over the last 30 days, active promises, open disputes, credit warnings, expected receipts or the 30-day cash forecast. The expected receipts window follows business settings. The cash forecast needs an opening balance.

The assistant matches supported question patterns. Each question stands alone, also inside a chat. Unsupported requests and missing inputs get an explanation. The owner-only endpoint `POST /api/owner/ask` takes a `question` of up to 240 characters and, if wanted, the chat to add it to. It reads a consistent database snapshot and cannot place calls, send reminders or update business records. Run `npm test -- ask.test.ts` to check totals and business isolation.

## M28 Smart invoice imports

Run `npm ci` at the repository root and restart the API and dashboard. No database migration or cloud OCR key is required. The API host needs Tesseract with English data for scans, plus Poppler (`pdfinfo`, `pdftoppm`) for PDFs. On macOS use `brew install tesseract poppler`. On Debian or Ubuntu use `sudo apt install tesseract-ocr tesseract-ocr-eng poppler-utils`. Spreadsheet imports work without these commands.

Open **Tools → Upload bills**. The page links to three fictional examples. Use a demo business for testing because saving creates real entries in the selected business and updates reminder plans.

- **Invoice PDF** — Upload one unpaid INR invoice per single-page PDF, JPEG or PNG. Use a clear, upright image with English labels. The default file limit is 4 MB and the photo limit is 32 megapixels. Inspect the extracted text and correct the buyer, bill number, dates, total and amount still owed. The sample has ₹52,500.50 total and ₹40,000.25 outstanding. Choose **Check invoice**, verify the normalized number and amounts, then **Save reviewed bill**. Editing any field requires another check.
- **Tally CSV** — Export Bills Receivable with one row per bill. Check reference number, party, date, due date, opening amount and pending amount. The sample has two bills and ₹52,400.25 outstanding.
- **Zoho Books CSV** — Export invoices with invoice number, customer name, dates, total and balance in INR. The sample has two bills and ₹48,100.25 outstanding. Use **Invoice Status** and **Currency Code** columns to flag unissued invoices and unsupported currencies. Include the paid date for fully paid entries.

Check the column mapping and rejected rows before saving spreadsheets. Reimporting a spreadsheet can update existing bills. Scans only create new bills. The API checks both the document digest and normalized invoice number within the business. The original scan and raw OCR text are not saved as delivery evidence. Scan drafts expire after 30 minutes and reviewed approvals after 15 minutes.

These are sample export layouts. To read bills straight from Tally or Zoho Books, see [M61](#m61-tally-and-zoho-books). Test with `npm test -- scan.test.ts tableImport.test.ts importApi.test.ts` and upload the sample PDF to check native OCR on the API host.

## M29 Daily business briefing

Restart the API to apply the briefing migration. Open **Today → Daily briefing**. Since M85 it is part of Today, so the live figures are the page itself. Saved entries are private to the signed-in business. No email, WhatsApp, SMS or buyer messages are sent.

- **Try it now.** Select **Save today’s now**, then expand the entry. A manual save uses today’s slot, even when automatic generation is off. Refresh after recording a payment to compare the live figures with the unchanged saved summary.
- **Schedule it.** On a day without an entry, select **Save one every day**, choose a time in India and save the schedule. The default is off with 09:00 IST preselected. For a quick test, choose an earlier time today, wait one minute and refresh. Clear the checkbox and save to pause future runs.
- **Check the figures.** Overdue balances, active promises and open tasks use the same overview as Today and Ask Rinmukti. A saved entry lists the figures of that day and up to three buyers to call first. The cash forecast requires a starting balance.
- **Retry behavior.** The API checks at startup and every minute, independently of buyer reminders. It catches up for the current IST date only. The first successful manual or scheduled save wins for each business and date. A failed write leaves that day available for retry. Today shows the latest 14 entries. Older entries remain in the database.

Run `npm test -- briefing.test.ts` to check seller isolation, totals, scheduling, failed writes and duplicate prevention.

## M30 End-to-end collections testing

After `npm ci`, run `npm run test:journey` from the repository root for the API and database regression tests. They also run with `npm test`. The tests use a disposable database, a controlled clock and simulated reminders and payments.

The owner imports a ₹2,00,000 bill and approves four installments. The buyer pays ₹50,000 online and misses the next installment. The tests check payment retries, credit, cash, Ask Rinmukti, the recovery draft and the daily briefing. Saving a briefing now processes missed promises before taking the snapshot, even if reminders have yet to run. A later paid export records the remaining ₹1,50,000 and clears the call task. Existing historical payment records and saved briefings stay unchanged.

### Optional browser check

Stop any running dashboard dev server first so Next.js can use its development directory. From the repository root, run the following commands with Python 3.

```sh
python3 -m venv /tmp/rinmukti-browser
source /tmp/rinmukti-browser/bin/activate
python -m pip install playwright
python -m playwright install chromium
python scripts/collections_browser.py
```

With Chrome installed, you can skip the Chromium download and run `PLAYWRIGHT_CHANNEL=chrome python scripts/collections_browser.py`. The script starts its own loopback API and dashboard, opens separate desktop owner and mobile-sized buyer sessions, checks the PDF download and receipt totals, and shuts down both servers. No real payment credentials or customer contacts are needed.

## M31 Provider configuration and spending controls

Copy the M31 section from `.env.example` into your root `.env`. Keep keys on the API server. Never add keys to dashboard variables, Git or screenshots. Run `npm run providers:check` before starting the API. It validates local settings and reports which credentials are present without printing their values, contacting providers or opening the database. It cannot verify balances or key validity.

The default demo uses rules, simulated calls and no paid AI or voice access. The API validates settings at startup. To prepare Groq, set `AI_PROVIDER=groq` and `GROQ_API_KEY`. For Gemini use `gemini` and `GEMINI_API_KEY`. Choose free-tier accounts for these providers. M31 does not meter their usage. Setting `AI_FALLBACK=openrouter` or `AI_PROVIDER=openrouter` requires its key and `ALLOW_PAID_PROVIDERS=on`. Selecting `VOICE_PROVIDER=twilio` also requires the M34 settings below.

M33 uses this guard for OpenRouter and M34 uses it for live Twilio reminders. It does not change Razorpay behavior. Run `npm test -- providers.test.ts` to exercise the guard with a disposable database.

| Provider | Daily USD | Total USD | Initial request limit |
|---|---:|---:|---|
| OpenRouter | 0.10 | 1.00 | 500 output tokens |
| Sarvam | 0.25 | 1.00 | 30 seconds of speech or 240 characters |
| Twilio | 1.00 | 3.00 | 60 seconds |

These are starting limits, independent of the provider balance. Set a budget to zero to block new reservations. Daily limits reset at midnight IST. Totals persist across restarts. All businesses using one database share the ledger. Use the same persistent database and configuration across API instances. Separate local databases cannot coordinate spending, so use dedicated provider keys and account-side limits where available.

### Adapter integration

Apply migrations with `npm run db:migrate` or restart the API. In `packages/api/src/providerBudget.ts`, use `run` for synchronous requests. For asynchronous calls, `reserve` must succeed with `reserved` before any paid side effect. Supply a stable opaque operation ID and an upper bound in millionths of a US dollar. Include provider billing increments and fees, and enforce the configured duration or token ceiling in the adapter. Reuse the same ID on retries. Call `settle` with the confirmed cost, including zero for confirmed no-charge failures. Uncertain outcomes keep their full reservation until reconciled. Charges count against the reservation date. Overruns are recorded at actual cost. External usage, subscriptions and provider price changes can exceed application estimates.

## M32 AWS Amplify, Cloud Run and Supabase

See the [hosting guide](../deploy/README.md) for the local tests, environment variables, deployment steps and rollback. Run `npm run test:hosting` for a disposable PostgreSQL and API check and `npm run test:amplify` for an isolated dashboard build and login page. Neither command deploys.

Hosted instances require an HTTPS API origin, a stable signing secret and a migrated PostgreSQL database. Cloud Run disables background timers. The local dashboard and API still work without cloud accounts.

## M33 AI question matching and fallback

Open **Ask Rinmukti** and try “What money is past its due date?” With a provider configured, select **Suggest a question with AI** and check the suggested wording before selecting it. A match such as “How much is overdue?” runs the same read-only query as the corresponding preset. A suggestion may be wrong, especially for dates, filters and translations. The model can select only one of nine existing questions. It cannot supply amounts, SQL, links, buyer identifiers or actions.

Known questions and buyer lookups stay local. The default `AI_PROVIDER=rules` never contacts a model. To try Groq alone, set `AI_PROVIDER=groq`, `AI_FALLBACK=rules` and `GROQ_API_KEY` in the API environment. Run `npm run providers:check` and restart the API. No new migration is needed after M32.

| Primary | Allowed AI_FALLBACK values | Required primary key |
|---|---|---|
| rules | rules | None |
| groq | rules, gemini, openrouter or the literal `gemini,openrouter` | GROQ_API_KEY |
| gemini | rules or openrouter | GEMINI_API_KEY |
| openrouter | rules | OPENROUTER_API_KEY |

Each fallback needs its own key. An unavailable provider, timeout (five seconds per attempt) or malformed response advances to the next configured provider. An explicit unknown stops the chain. If no match is available, use the local presets. The browser sends a UUID as `suggestId` only on opt-in. API clients must reuse this ID for retries of the same request to prevent another OpenRouter charge.

**Privacy.** Only the typed question and a fixed list of topics and instructions go to external models. No invoice records or login tokens are appended. Questions with digits, email addresses and many identifier formats are ineligible. Names and sensitive free text can still pass this filter. Use fictional examples, particularly with free-tier accounts. Keep all keys on the API server.

**Costs.** Groq and Gemini are unmetered by Rinmukti. Verify their account billing settings before enabling them. OpenRouter also needs `ALLOW_PAID_PROVIDERS=on`. It uses the M31 limits ($0.10 per IST day and $1 total by default), reserves for up to 4,096 input tokens and the configured output ceiling, and sends per-million-token price ceilings of $0.25 input and $0.50 output. A confirmed response settles at reported cost rounded up to microdollars. Missing usage or uncertain failures consume the reservation. Use a dedicated capped provider key as well.

The adapter uses [Groq chat completions](https://console.groq.com/docs/api-reference) and [OpenRouter](https://openrouter.ai/openai/gpt-oss-20b) with GPT-OSS 20B, plus [Gemini's OpenAI-compatible interface](https://ai.google.dev/gemini-api/docs/openai) with Gemini 3.1 Flash-Lite. See [OpenRouter price filters](https://openrouter.ai/docs/features/provider-routing).

Run `npm test -- askAi.test.ts providers.test.ts` or the M30 browser check for simulated responses without API keys.

## M34 Twilio voice reminders

**Safe local test.** Run `npm ci` and `npm test -- twilioVoice.test.ts voice.test.ts providers.test.ts`. The M30 browser test also exercises the scheduling form using an injected fake dialer. No Twilio account or network call is needed for these tests. The M34 migration keeps all existing calls and browser callbacks simulated. Development startup migrates automatically. Hosted deployments require `npm run db:migrate` before release.

**Checked on real calls, 28 December 2026.** Two calls in English to consenting people in India, about made-up bills. Both were completed. Pressing 1 was saved as acknowledged. Pressing 2 was saved as a request for a person and added a follow-up in Calls. Pressing 9, spoken replies, Hindi and Gujarati have not been tried on a real call.

**Before a live test**, use a private test business, synthetic invoices and a consenting team member’s approved mobile number. Confirm the account permits calling India, the recipient is verified if required, and voice geographic permissions and caller ID are set. Check [India voice guidelines](https://www.twilio.com/en-us/guidelines/in/voice) and [trial restrictions](https://www.twilio.com/docs/usage/tutorials/how-to-use-your-free-trial-account). Check your actual route, voice and tax charges before enabling paid calls. A balance alone does not establish eligibility.

1. On the API server set `PUBLIC_BASE_URL` to the public HTTPS API origin, without a path, and supply `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM_NUMBER` (non-Indian E.164). Set `TWILIO_ALLOWED_NUMBERS` to a comma-separated list of consented Indian mobile numbers in +91 format. The list applies across the deployment. Keep all credentials out of Amplify and Git.
2. Set `VOICE_PROVIDER=twilio` and `ALLOW_PAID_PROVIDERS=on`. Run `npm run providers:check` and restart the API. The check validates configuration locally. It cannot confirm account access. The default mode is simulated. Live calls still require selecting real delivery and checking consent for each bill.
3. In **Voice agent**, select an eligible invoice and English, Hindi or Gujarati. Choose two or three days before the due date or a future custom time in India. Choose **Place a real call with Twilio**, confirm consent and schedule. Cancel in the queue before dispatch. Changing the number invalidates consent. Paid bills, disputes, contact holds and active promises block calls. Contact windows and frequency limits also apply.
4. The API checks due reminders every 15 minutes by default. **Run due calls, including live** and **Send due reminders now** can both dial due live jobs. Cloud Run disables in-process timers, so use manual dispatch there until external scheduling is configured. Refresh the Voice page for callback updates.
5. The automated prompt omits customer names, amounts and invoice identifiers. Press 1 to acknowledge, 2 to request a human follow-up in Calls, or 9 to stop this buyer's voice calls. No recording is requested and no keypad response marks a bill paid. Completed calls without a digit are not acknowledgments.

Twilio receives the answer and status URLs when the API creates the call. Allow form POSTs to `/webhooks/twilio/voice/<id>/answer`, `/webhooks/twilio/voice/<id>/digits` and `/webhooks/twilio/voice/<id>/status` without redirects. The API checks [Twilio signatures](https://www.twilio.com/docs/usage/webhooks/webhooks-security), account, phone pair and call SID. A changed public URL or auth token can invalidate in-flight callbacks.

**Spending.** Each call reserves `TWILIO_RESERVE_PER_MINUTE_USD` (default $0.10) times the configured time limit rounded up to whole minutes. The default `TWILIO_MAX_CALL_SECONDS` is 60, with a $1 daily IST limit and $3 total across the shared database. Raise the reserve if the all-in cost may exceed it. These are local estimates, not Twilio billing records. A confirmed rejection releases the reservation. Accepted calls and uncertain failures retain the full reservation, including after a normal completion. If delivery is uncertain, check Twilio's call log before further action. The scheduler never automatically retries a claimed call. Use a shared database and account-level spending controls.

## M35 Conversational voice reminders

This opt-in extension to [M34](#m34-twilio-voice-reminders) handles one short spoken reply and one confirmation. Twilio handles speech recognition and playback. Rinmukti uses its local contact classifier and fixed prompts in the selected language (English, Hindi or Gujarati). No LLM key is required.

**Try it without calling anyone.** Run `npm test -- twilioVoice.test.ts` for signed, simulated callbacks. The [M30 browser test](#m30-end-to-end-collections-testing) uses a fake dialer to exercise scheduling and the consent reset. These checks do not test speech recognition accuracy or actual call duration.

**Enable a live pilot.** Apply the M35 migration before hosted deployment. Keep the M34 permissions, allowlist and spending limits in place. Set `TWILIO_SPEECH=on` in the API environment and restart. In addition to the M34 endpoints, allow signed form POSTs under `/webhooks/twilio/voice/<id>/` for `menu`, `listen`, `confirm` and `fallback`. Select **Place a real call with Twilio**, then **Offer spoken replies**, and confirm consent again. Existing keypad jobs remain keypad-only. Disabling speech before dispatch returns pending speech jobs to keypad delivery.

1. The opening keypad menu lets the buyer press 3 to consent to Twilio transcription. Keys 1, 2 and 9 still acknowledge, request a person or stop calls.
2. The buyer can say “I already paid”, “बिल गलत है” or “કાલે પૈસા આપીશ”. The assistant reads back the category and asks for a yes or no. Pressing 1 at confirmation also accepts it. Low-confidence or unclear input offers a keypad exit. An opt-out takes effect immediately.
3. Confirmed claims, disputes, promises, callback requests and requests for a person create or reuse a review task in **Calls**. Review the category in **Voice agent** history. An owner must verify the details. The conversation does not mark invoices paid, change terms, create a dispute or place another call. No exact date is extracted.

Rinmukti stores the dialogue step and an intent category, without audio or transcript text. Twilio and its recognition provider process the spoken reply. Use synthetic data with a consenting tester and check provider data handling before a wider rollout. Test each locale on the actual route. See [Twilio Gather](https://www.twilio.com/docs/voice/twiml/gather).

**Cost control.** Each selected speech call reserves two turns up front, even if the buyer chooses keypad only. The default `TWILIO_SPEECH_PER_TURN_USD=0.03` adds $0.06 to the default $0.10 one-minute reservation. This is an estimate. Check [Twilio rates](https://www.twilio.com/en-us/voice/pricing/in) and increase the configured reserves if needed. The existing time limit and daily and total caps still apply.

## M36 Supabase Cron and reliable scheduled execution

Cloud Run can now run reminders, due voice jobs and daily briefings via one authenticated POST per minute. [Setup, monitoring and rollback](../deploy/README.md#m36-supabase-cron) are opt-in. The migration only creates scheduler state. Local timers remain the default in development.

Run `npm test -- packages/api/test/scheduler.test.ts` without credentials. Run `npm run test:hosting` with Docker for concurrent requests against PostgreSQL. Neither command sends real reminders.

## M37 Demo release checks

From the repository root, install dependencies with `npm ci` and use Node 22 or newer.

| Command | What it checks |
|---|---|
| `npm run release:check` | Offline review of the current API settings, database selection, scheduling and provider modes |
| `npm run release:verify` | The same check followed by both TypeScript checks and the regression suite, including the collections journey |
| `npm run release:check -- --hosted` | Rehearsal of production Cloud Run settings and the Amplify API origin on your machine |
| `npm run --silent release:check -- --hosted --json` | Machine-readable hosted findings with exit code 1 for failures and 0 for passes or warnings |

The check reads the root `.env` and respects shell overrides. For the hosted rehearsal supply `RINMUKTI_API_URL` alongside the API settings. It should match `PUBLIC_BASE_URL` for this deployment. Only public origins belong in Amplify. The hosted check does not inspect deployed secrets or cloud state.

Resolve failures before rehearsal. In particular, use simulated calls and mock or test checkout. Review warnings about external AI, database selection and scheduling. These checks report configuration and do not disable providers or change settings. A passing check does not confirm connectivity, migrations, provider balances or Cron installation.

For a release candidate, run the [Docker and Amplify checks](../deploy/README.md#reproduce-the-local-checks), verify the [hosted database](../deploy/README.md#prepare-a-separate-supabase-demo-project) and inspect [scheduler completion](../deploy/README.md#check-execution) if enabled. Rehearse the demo with synthetic records.

## M38 Read-only deployment verification

After deploying the M38 dashboard and API, replace both examples with your public HTTPS origins.

```sh
npm run release:probe -- --api https://api.example.org --dashboard https://app.example.org
```

Add `--scheduler` to require recent successful scheduled work when using Supabase Cron. Without that flag the report explicitly skips scheduling. Use `npm run --silent release:probe -- --api https://api.example.org --dashboard https://app.example.org --scheduler --json` for automation. Exit codes are 0 for checks passed, 1 for a failed check and 2 for invalid arguments.

The check uses anonymous GET requests only. It reads no project environment file, submits no PIN, follows no redirects and never invokes the scheduler tick. It checks API health, database readiness, rejection of anonymous owner requests and the API origin embedded in the dashboard login form. It does not verify a signed-in session or delivery to a buyer. See [deployment troubleshooting](../deploy/README.md#m38-deployment-checks).

## M39 Owner dashboard redesign

Sign in with a demo business. Today links to outstanding bills, overdue buyers, payments and the cash cycle. Upload bills and Ask Rinmukti are available beside the date. Use the sidebar or mobile menu for all 17 destinations. Press Cmd+K or Ctrl+K to find a page by name. Use the moon or sun to change theme and the account menu to sign out.

The shared styles live in [system.css](../apps/dashboard/app/system.css) and [globals.css](../apps/dashboard/app/globals.css). Reuse the theme variables for text, surface, status and chart colors. Pair status colors with explicit text. Use the shared [Icon](../apps/dashboard/components/Icon.tsx) and label icon-only buttons. For responsive records give each table cell a data-label matching the column heading.

For review, open Bills and Buyers at 390px and check that amounts and actions fit each record. Check the collection outlook in both views, open the page finder with the keyboard and dismiss it with Escape. Verify sign-in, theme persistence and sign-out before sharing a demo. The buyer payment pages are served separately by the API.

## M40–M47 Owner workspace

Restart the API to apply the M44 and M46 migrations locally. A hosted database needs `npm run db:migrate` first. To try everything without touching the database in `.env`, use the `api-local` entry in `.claude/launch.json`. It runs on a separate local database with all providers simulated.

- **Today (M40).** Received compares the last 30 days with the 30 before, in rupees. With no older payment it says there is nothing to compare. **Overdue** opens exactly the bills in that total.
- **Search and filters (M41).** Press ⌘K or Ctrl+K to find buyers by name or code and bills by number, paid ones too. Bill numbers match with or without dashes and slashes. Filters on **Bills** combine, stay in the address and show the matching count and amount.
- **Buyer page (M42).** Balance, credit warnings, unpaid bills and the latest 100 events, newest first.
- **Add or correct a bill (M43).** **Bills → Add bill** works for buyers you already have. Sending the form twice saves one bill. Open a bill to correct its dates or total with a reason, which is audited. Money received cannot be edited. Settled, disputed, promised and planned bills are locked. Changing a total first cancels any payment link the buyer has open. If the gateway does not confirm, nothing changes.
- **Notifications and calendar (M44).** Worked out from live records, so a paid bill leaves by itself. Each bill appears once. Dates are for India. Marking as read sends nothing.
- **Connections (M45).** **Settings → Connections** shows Simulated, Not verified, Working, Off or Needs attention. Working needs a recorded event from the provider. Keys, phone numbers and addresses are never sent to the dashboard.
- **Registration and recovery (M46).** **Register a business** creates an empty account with a 6 to 8 digit PIN and a recovery code shown once. The code allows one PIN reset within 15 minutes, which signs out every other device and the whole team ([M49](#m49-members-and-roles)). Existing businesses can make a code under **Settings → Recovery code**. Registration is off on hosted servers unless `ALLOW_REGISTRATION=on`. The Udyam number is not checked against the government register.
- **Languages (M47).** English, Hindi and Gujarati for sign-in, registration, navigation, Today, Bills and Buyers. Labels are in `apps/dashboard/lib/i18n.ts`, one row each. The other pages, score reasons and error messages followed in [M67](#m67-languages-and-accessibility). A fluent speaker should review the Hindi and Gujarati before release.

Run `npm test -- search buyersAndBills agenda accounts dashboardLabels` for these modules.

## M54 Prediction check

Open **Insights → Prediction check**. It scores every past bill again as if it were 7 days before the due date, using only what was known before that day, and compares the result with what happened. The same bills are also judged by a simple guess: this buyer pays as late as last time. No migration is needed.

**What we found.** The first version of the score lost to the simple guess. It warned about 35% of late bills and the guess caught 69%. The points measure how badly a buyer pays, so a buyer who is always ten days late was shown as **On track** beside an expected date ten days late. A bill whose own expected date is past the grace days is now at least **Watch**. The score itself is unchanged. More bills will be on **Watch**, so their reminders follow the Watch schedule.

| 4,654 generated bills, not used to choose the rule | Rinmukti | Same as last time |
|---|---:|---:|
| Late bills it warned about | 73% | 68% |
| Warnings that were wrong | 11% | 10% |
| Typical error in the payment date | 3 days | 3 days |

**The one-page report (M74)** is [prediction-report.md](prediction-report.md), with the counts behind each share. `npm run prediction:report` prints it again in a few seconds from a fixed set of made-up businesses. Every other method we try is judged on the same set. We tried a small trained model (M81). It was not better enough, so the rules stay: [decision and figures](model-decision.md).

**A correction.** We first published 72% against 68%, 10% against 9% wrong, and 2 days against 3 days, on 4,660 bills. The seeds of that set were not written down, so it cannot be repeated. The new set gives nearly the same warnings, but the date is no better than the simple guess: 3 days for both. The lead is in the warnings only.

**These are generated bills with built-in payment habits.** They show that the method works. They are not evidence of accuracy for a real business, and the lead over the simple guess is small. Bills from buyers with no paid bill yet cannot be predicted: about half of them were late. Do not quote these figures without saying the data is generated.

- A business needs at least 10 bills with a known outcome before any figure is shown. A share needs 10 bills behind it, otherwise only counts appear.
- Late means past the due date by more than the grace days in Settings, the same rule the score uses. Bills still inside that period are left out.
- To try real history, upload a sales register with paid dates to a private test business. Remove buyer names, phone numbers and GSTINs first, and keep the file out of Git.

Run `npm test -- predictionCheck predictionSet search` for the leak checks and a case worked by hand.

## M53 Reminder emails

Reminders can go out as real emails through [Resend](https://resend.com). The default is still simulated. Two switches must both be on: the server settings below, and **Settings → Connections → Email reminders** for each business, where the owner also gives the address for replies.

**Set up**

1. Create a Resend account and an API key. To email anyone but yourself, verify a domain you own. The test sender `onboarding@resend.dev` only reaches the address of your own Resend account.
2. In the API environment set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` and `EMAIL_ALLOWED_RECIPIENTS`. Start with the addresses of people who agreed to test. `*` allows every buyer. It needs an HTTPS `PUBLIC_BASE_URL` and is refused while anyone can register a business. `EMAIL_DAILY_LIMIT` caps each business at 50 a day by default.
3. Run `npm run providers:check`. Hosted databases need `npm run db:migrate` for the M53 migration first.
4. For delivery reports, add a webhook in Resend for `<PUBLIC_BASE_URL>/webhooks/resend` with the email events, and set `RESEND_WEBHOOK_SECRET`. This needs the deployed API. Without it an email stays at **Sent** and never shows **Delivered**.
5. Restart the API, turn email on under Connections, and add the test address on a buyer's page.

**How it behaves**

- One email per buyer covers all their due bills, in English, Hindi or Gujarati, under the same contact hours, limits, promises, disputes and opt-outs as before. Buyers without an approved address still get a simulated message.
- The email is saved before it is sent and keeps one key for every attempt, so a crash, a retry or two runs at once do not send it twice. An unclear answer is tried up to five times within 23 hours and contact hours. After that it shows **Not sure it was sent**.
- A waiting email is dropped if the bill is paid, disputed or promised, or the buyer stops reminders. Bills still due get a new one.
- An address that bounces for good, or whose owner pressed stop, is never emailed again by that business, even under another buyer. A spam report stops the address for every business. An owner cannot undo these.
- Correcting a buyer's address drops any waiting email to the old one. If the old address may have received an email, the buyer's payment link changes too, because the link shows their bills.
- Each email has its own link to stop reminders. It shows no bills and keeps working if the payment link changes. Opening it changes nothing. The buyer has to press the button, because mail scanners open links.
- **Activity** shows Simulated, Sending, Sent, Delivered, Not delivered, Not sent, or Not sure. Failed emails do not count as ignored reminders in the score.

**Known limits.** The address for replies is not verified, so only give accounts to businesses you know. Replies go to the owner's own inbox and are not read by Rinmukti, so a buyer who writes STOP by email has to be stopped by the owner under **Buyers**. A mail scanner that opens the payment link can make a reminder look opened. "Delivered" means the buyer's mail server took it, not that anyone read it. **Live check, 25 December 2026:** one reminder for a made-up bill was sent from a local database with the Resend test sender and arrived in a team inbox. Sending from an own domain, signed delivery reports and links opened on another device still need the deployed API.

Run `npm test -- email.test.ts`. It uses a fake provider and never touches the network.

## M55 The cash cycle story

Open **Insights → Cash cycle**. It answers one question: are you being paid sooner? No migration is needed.

- **Before and since reminders.** Average days from bill to payment, days after the due date and the share paid on time. An answer needs 30 days since the first reminder and at least 10 paid bills on each side. In the first weeks only the quickest buyers have paid, which looks like an improvement and is not one. Bills that are late and still unpaid are shown next to the averages, because the averages leave them out.
- **Only real reminders count.** Simulated and failed ones do not start the comparison. The demo business is the exception, and its page says the data is made up.
- **What came before each payment.** Each payment of the last 30 days is counted once, against the last thing on that bill before it: an opened link, a promise, your follow-up, a reminder, or nothing recorded. The total equals **Received** on the Today. Payments from the books have no time of day, so anything on the same day is not counted as coming first. Before does not mean because of.
- **New buyers.** A buyer with nothing paid yet now shows as **New buyer** instead of **On track**, because there is nothing to predict from. The On track filter still includes them.

Run `npm test -- cashStory` for the cases worked by hand.

## M51 Business setup

After registering, the owner answers a short set of questions at **Set up your business**. Every question can be skipped, and a skipped one keeps the usual setting. The owner then sees each proposed rule with the reason for it and approves them. **No reminder or scheduled call goes out before that**, by hand or on schedule. Businesses that existed before this version count as approved. Restart the API for the M51 migration. A hosted database needs `npm run db:migrate`.

| The owner tells us | It sets |
|---|---|
| Kind of business | Only the suggested credit days, shown as a starting point |
| Makes, resells or provides a service; size; Udyam number | Which legal notices buyers can get. A medium business gets none. A trader never mentions the buyer's tax deduction |
| Credit days | Due dates that a file leaves out, and the reminder schedule: closer for short credit, earlier for long credit |
| Whether the date is agreed in writing | The legal limit: the agreed date up to 45 days, or 15 days without one |
| A typical bill | The suggested credit for a buyer with fewer than three paid bills |
| Working hours and days, language | When buyers are contacted, and the language for new ones |
| Tally, Zoho, Excel or paper | Which import instructions come first under **Upload bills** |

- **Suggestions are ours.** They are starting points we chose, not industry data.
- **First buyer.** **Add bill** can create a buyer with the first bill. The same firm typed again is refused with a pointer to the saved one.
- **Changing it later.** Everything is under **Settings**, including the credit cut-offs that used to be fixed. The defaults give the same credit results as before. Answering the setup again replaces the reminder schedule when credit days are given.
- **Language.** New buyers now get English unless the business or the file says otherwise. Before, they got Gujarati. Saved buyers do not change.
- **Who calls buyers.** When someone in the team does, the Team page suggests inviting them as Collections. Nobody is invited automatically.
- **Languages.** The setup page is in English, Hindi and Gujarati ([M67](#m67-languages-and-accessibility)).

Run `npm test -- setup.test.ts`. It sets up a textile maker, a parts trader and a service firm and compares their rules.

## M49 Members and roles

Open **Team** as an owner to give each person their own sign-in. They use the business code, their mobile number and a starter PIN, and have to choose their own PIN before anything else. The owner who registered signs in as before, with no mobile number. Restart the API for the M49 migration. A hosted database needs `npm run db:migrate`.

| | Owner | Accountant | Collections | Viewer |
|---|---|---|---|---|
| Bills and imports | Full | Full | See | See |
| Buyer contacts | Full | Full | Full | See |
| Calls, reminders, tasks | Full | See | Full | See |
| Disputes | Resolve | Reply, add proof | Reply, add proof | See |
| Installment requests | Decide | See | See | See |
| Bank balance, cash forecast, daily briefing | Full | Full, except the briefing schedule | Hidden | See |
| Credit limits, rules, connections | Full | See | Hidden | See |
| Team | Full | None | None | None |

- **The API decides, not the menu.** `packages/api/src/permissions.ts` lists the permission for every signed-in route, and a route that is not listed is refused. The table itself is in `packages/core/src/roles.ts`. The dashboard uses it to hide or lock what a person cannot use.
- **Hidden means hidden.** Collections staff do not get cash or credit figures from Ask Rinmukti, buyer pages or search either.
- **Who did it.** The audit log names the person for every change. Older entries keep the business name only.
- **Changes count at once.** A new role, a reset PIN or a removal ends that person's sign-ins and nobody else's. The owner who registered cannot be removed, and nobody can change or remove themselves, so there is always an owner.
- **Notifications** are marked as read per person.
- **Buyer payment links** are shown only to owners and Collections. Whoever holds one can promise a date or raise a dispute as that buyer.
- **After a PIN recovery** everyone is signed out, open invites end and nobody else's PIN works until the owner who registered sets a new starter PIN for them. Someone who had the old PIN could have added people or set PINs they know.

**Known limits.** Mobile numbers are not verified. Wrong-PIN limits are kept in memory per server. Roles are fixed.

Run `npm test -- members.test.ts`. It checks every route for every role against a table written from the plan.

## M50 Invites

On **Team**, an owner picks a role and gets a link and a short code to send from their own WhatsApp or email. Rinmukti sends nothing. The person opens the link, or **Join with an invite** on the sign-in page, and gives their own name, mobile number and PIN. Restart the API for the M50 migration. A hosted database needs `npm run db:migrate`.

- **One use, three days.** An owner can cancel an open invite. A business can have 20 open at a time.
- **The role is fixed by the invite.** The person joining cannot change it.
- **The code is shown once.** The database keeps only a hash made with the server's `AUTH_SECRET`, so changing that secret ends open invites. In the link the code comes after the `#`, which browsers do not send to servers.
- **Guessing.** A wrong, used, expired or cancelled code gets the same answer, and ten wrong tries on a business pause joining it for 10 minutes. Sign-in is not affected.
- **An owner who is removed, loses the role or gets a new PIN** takes their open invites with them.

**Known limits.** Whoever has the link can use it, so send it to one person. Mobile numbers are not verified. Someone could pause joining for a business by guessing wrong on purpose.

Run `npm test -- invites.test.ts`.

## M52 Role home pages and tour

**Today** now opens on what each role works with. Restart the API for the M52 migration. A hosted database needs `npm run db:migrate`.

| Role | First on the page | Then |
|---|---|---|
| Owner | Whether cash will last, what is owed and overdue | Collection outlook, calls, bills likely to be late, reminders |
| Accountant | Upload and add bills, last import, money received | Collection outlook, latest payments, cash |
| Collections | Calls, overdue, promises kept and missed | Promises, installments, call-backs and disputes up to 7 days ahead |
| Viewer | Same as the owner | No buttons that change anything |

- **Tour.** Each person gets five short steps for their role the first time they open Today. It can be skipped with a button or Escape, moved through with the arrow keys, and shown again from the account menu. It is in English, Hindi and Gujarati.
- **Remembered per person**, on the server, so another browser or phone does not repeat it. A new role brings its own tour.
- **Empty business.** The owner's tour starts at the three setup steps instead of the figures.

The steps are in `apps/dashboard/lib/tour.ts`.

## M56 Account and devices

"I lost my phone. Can I sign it out without locking my accountant out?" Yes: open the account menu, then **Account and devices**. Restart the API for the M56 migration. A hosted database needs `npm run db:migrate`. **Everyone signs in once more after this update.**

- **Your devices.** Each sign-in shows its browser and type of device, when it was last used and when it signed in. The one you are using is marked. Each person sees only their own.
- **Sign out one device, or all others.** It loses access on its next request. Your other devices and the team stay signed in. Signing out from the menu now ends the sign-in on the server too.
- **Change your PIN.** This signs out your other devices and nobody else's. The owner who registered can now do this without the recovery code. Because someone who knew the old PIN could have made them, the recovery code and any open invites from that owner end too. The page then asks for a new code and a look at Team.
- **If you cannot sign in.** The page says whether the owner has a recovery code. Members are told to ask an owner for a starter PIN, and are never shown anything about the owner's code.
- **Mobile numbers** are labelled Not verified. They are a sign-in name only and cannot reset a PIN.
- Every sign-out from this page and every PIN change is in the audit log.

| | Your other devices | The rest of the team |
|---|---|---|
| Sign out one device | Stay signed in | Stay signed in |
| Change your own PIN | Signed out | Stay signed in |
| Use the recovery code | Signed out | Signed out, and need a new starter PIN |

**Known limits.** Two phones of the same kind have the same name, so compare the times. Last use can be up to five minutes old. Location is not recorded. Someone who knows the PIN can sign in again, so change it too. Recovery uses the paper code only, because no phone number or email is verified yet.

Run `npm test -- devices.test.ts`.

## M57 Reminder history

"Did Mehta receive my reminder? Should I call or wait?" Open **Payments & reminders**, then **See all**, or **Did they get my reminders?** on a buyer. Restart the API for the M57 migration. A hosted database needs `npm run db:migrate`.

Each reminder and call shows its outcome, the next safe step and everything that happened to it, with times and reasons.

| Outcome | Means |
|---|---|
| Scheduled | Planned, with the reason if it is waiting |
| Simulated | Recorded only. The buyer got nothing |
| On the way | The email service or Twilio has it. No result yet |
| Reached | The buyer's mail server confirmed the email, or the call was answered |
| Failed | Refused, bounced, busy or unanswered |
| Not sure | No clear answer. It may have arrived, so it is never sent again by itself |
| Not needed | Stopped before sending, for example because the bill was paid |

- **The next step looks at the bill too.** If it is paid, disputed or promised, or the buyer asked to stop, the page says so instead of suggesting another reminder.
- **Plan it again** appears only when an email certainly did not arrive, nothing newer went out, and it has failed fewer than three times. It puts the bills back in the plan. The next run checks payment, disputes, opt-outs, hours and limits before sending.
- **One send per reminder.** Each try is saved before the provider is called, so a manual and a scheduled run together send one email. Contact hours are checked before every try. If the email service says it is busy, the rest wait for the next run.
- **Missing results are looked up, not guessed.** If no report arrives, a reminder run asks Resend about the email, or Twilio about the call. It never sends or dials again to find out. A call with no result after a day is marked Not sure, which frees the bill. A late result still counts.
- **The history cannot be skipped.** Database triggers write it whenever a message or call changes.

**Known limits.** Checked with fake providers, not yet with live Twilio or Resend lookups. A Resend key that can only send may not be allowed to look up emails, and then only the signed reports count. SMS and WhatsApp are simulated. "Call answered" can be a machine. The page is in English only. Items from before this update show their last known state, not every step.

The wording is in `packages/core/src/delivery.ts`, and the history and retry rules in `packages/db/src/deliveries.ts`. Run `npm test -- deliveries twilioVoice email`.

## M58 Cash, bank transfers and bank statements

For money that did not come through a payment link. Owners and accountants can record it. Restart the API for the M58 migration. A hosted database needs `npm run db:migrate`.

**One payment.** Open a bill, then **Record a payment**. The form shows what is owed now, this payment and what is left. The person must confirm they have the cash, or see the money in the bank account. A bank payment needs its UTR or cheque number.

**A bank statement.** Payments & reminders, then **Match a bank statement**. It reads the Excel or CSV file from net banking and saves nothing until you confirm. [Example file](../apps/dashboard/public/samples/bank-statement.csv).

| Group | When |
|---|---|
| Ready to confirm | The description has one bill number, or one buyer who owes exactly this amount on one bill |
| Please check | Several bills, more than is owed, only the amount fits, a name and bill number that disagree, a payout from a payment company, or money that may already be counted |
| Already recorded | The same line from an earlier file, the same UTR and amount typed on a bill, or an online payment |

- **Never counted twice.** A statement line, a form and a gateway payment can each be recorded once. The amounts and dates are read from the file again when you confirm, not taken from the browser. A likely repeat asks first.
- **Open payment links.** A link still charging the old balance is stopped before the payment is saved. If it cannot be stopped, nothing is saved.
- **Everything agrees.** The bill, buyer, cash forecast, installments, promises, risk and reminders update together. A settled bill has its planned reminders and calls cancelled. A promise counts as kept when the bank date was in time, even if the statement came later.
- **Undo.** Needs a reason. The balance, promise and reminders go back, and the payment stays on the bill with who undid it, when and why. Both steps are in the audit log. Calls that were cancelled are not booked again.
- **Money left over** after its bills are paid stays on the payment as not used. To use it, undo the payment and match it again.

Not built: choosing columns by hand when a bank's headings are not recognised, PDF statements, and direct bank connections.

Rules are in `packages/core/src/bankStatement.ts`, and recording and undo in `packages/db/src/offlinePayments.ts`.

## M59 Buyer page and payment history

"What do I still owe, and where is the receipt for last week's transfer?" The buyer opens the link from any reminder on a phone. No app or account. Restart the API for the M59 migration. A hosted database needs `npm run db:migrate`.

**With the link alone** the buyer sees what is overdue, what is due next, how much of a part-paid bill is left, and receipts for online payments from the last 30 days. They can pay, promise a date, ask for installments or report a problem. A disputed bill is on hold and the others can still be paid. A payment they opened but that is not confirmed says so, with a way back to it, so nobody pays twice by mistake.

**Past bills and payments need a code too**, because a reminder can be forwarded.

- **From the seller.** Open the buyer, then **Let them open their account page**, then **Make a code**. Send the link, and tell them the code separately, for example on a call to the number you already have. It works once, within 3 days. A new code replaces an unused one.
- **By email.** When real email is set up, the buyer can ask for a code. It goes only to the address the seller already has on file, never one typed on the page. It lasts 10 minutes, with 3 a day for each buyer.
- **What opens.** That buyer's latest 100 bills and 100 payments from that one business, for 24 hours, on that device only. Five wrong tries end a code.
- **Ending it.** The buyer can close it on their device. An owner or a collections person can end it from the buyer's page. Changing the buyer's email or phone ends it too. So does removing the person who made the code, or changing their role or PIN. A PIN recovery ends every code the business made.
- **Never shown:** risk and credit scores, notes, names of staff, undone payments and bills the seller wrote off.
- **Payment record or receipt.** An online payment has a receipt, because the payment company confirmed it. Cash and bank payments have a payment record, which says the seller recorded it.

Codes are stored only as hashes made with `AUTH_SECRET`, so changing that secret ends all open access.

**Known limits.** The seller must check who they give the code to. Email codes are tested with a fake mail provider, not yet with a real one.

The rules are in `packages/db/src/buyerAccess.ts` and the pages in `packages/api/src/buyerHistory.ts`. Run `npm test -- buyerHistory invoicePayApi`.

## M60 Statements and accounting files

"Can I send my buyer a statement and give my accountant matching figures?" Open **Statements**, or **Statement** on a buyer. Pick a buyer or all buyers, and a period. There are shortcuts for this month, last month and the financial year (April to March). No migration is needed.

| | What it has | Who can get it |
|---|---|---|
| On screen | Opening balance, each bill and payment with a running balance, closing balance, then what is overdue, promised and estimated | One buyer: everyone. All buyers: not Collections |
| PDF for the buyer | The same bills, payments and balances, and the unpaid bills | Everyone |
| CSV for the accountant | The same rows for one buyer or all of them | Owner, Accountant, Viewer |

- **It always adds up.** Opening balance + billed − received = closing balance. The screen, the PDF and the CSV print one calculation, to the paisa, with dates in India time. With today as the last date, the amount owed and overdue is the same as on Today.
- **Money not used on a bill** lowers the closing balance and is shown separately.
- **Estimates and promises are never counted as money received.** The buyer's PDF has no estimates, scores, notes or undone payments.
- **Undone payments** are not counted. The screen and the CSV mention them with the reason, so that the accountant can find a difference.
- **Pointed out to the business, not hidden:** money your books marked as received without a date (counted on the bill's date), bills dated after the period, and written-off bills, which are left out as on Today.
- **Simulated payments and demo businesses are labelled** on the screen, in the PDF and in the CSV.
- **Safe to open.** A name that a spreadsheet would run as a formula is made plain text. Amounts are plain numbers.
- **Nothing is sent.** Downloading contacts nobody. You choose whether to send the file.

**Known limits.** The page is in English, Hindi and Gujarati. The PDF and CSV are in English only, though names in them can be in English, Hindi or Gujarati. Other scripts may not print in the PDF. A past statement uses the bills as they are now: if a bill was corrected later, the old period changes too. There are no tax columns. Rinmukti can read bills from Tally or Zoho Books ([M61](#m61-tally-and-zoho-books)), but never writes to them.

The calculation is `packages/core/src/statement.ts`, the reading `packages/db/src/statements.ts` and the files `packages/api/src/statementFiles.ts`. Run `npm test -- statements`.

## M61 Tally and Zoho Books

**Settings → Your books** reads the unpaid bills straight from the accounting software, so nobody has to upload a file. Rinmukti only reads. It never changes anything in Tally or Zoho Books.

1. **Connect.** For Zoho Books, sign in at Zoho and allow reading invoices. For Tally, download a small helper file to the computer where Tally runs and open it. The demo business can use practice books instead.
2. **Check the first import.** The page shows the number of bills, the total and a few examples. Nothing is saved until the owner says the total is right.
3. **Later reads.** Zoho is read every 6 hours by the scheduler, or with **Read my books now**. Tally is read when the helper file is opened. New bills are added on their own.
4. **Differences wait for a person.** If the books and Rinmukti disagree about an amount, a date or a payment, both values are shown and the owner chooses. Money already received in Rinmukti is never overwritten.

One source can be connected at a time. It can be paused or disconnected at any time, and the bills stay.

**How secrets are kept.** The Zoho access is encrypted in the database with a key made from `AUTH_SECRET`. The Tally helper has its own key, stored only as a hash. Downloading a new helper file stops the old one. When an owner's PIN or role changes, or the account is recovered, the helper file stops and Zoho reading is paused until an owner resumes it. Neither is in the owner's data download.

**Zoho setup (operator).** Create a server-based client in the Zoho API console, add `https://<dashboard>/settings/books/zoho` as the redirect address, and set `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REDIRECT_URI` and `ZOHO_REGION`. Without them the page says "Not available on this server yet."

**Tested with.** Practice books, a stand-in for Zoho's API and a stand-in for Tally's local server. A real Zoho Books account accepted our access and answered the invoice list in the expected form, but that account had no invoices, so **reading real bills from Zoho Books or TallyPrime has not been tried yet**. The helper file has not been opened on a Windows computer. The due date and the plus or minus sign in Tally's report follow public examples, not an official sample. That is why the first total must be checked by a person.

**Known limits.** Up to 10,000 bills in one read. Tally must be open when the helper runs, with its local server on at port 9000.

## M62 Service alerts

"Will I know if reminders stop or a payment is still waiting for confirmation?" Migration `20261231000020`.

**Owners** see a plain message on Today when automatic reminders stop, briefings are late or a payment cannot be confirmed, with when it last worked and what is safe to do. **Settings → Connections** adds "What you can do". Work that was switched off on purpose is shown as off, not as a fault.

**The operator** (`ALERT_EMAIL`) gets one email when a problem starts and one when it ends. Repeats belong to the same incident. A short blip sends nothing, and a problem must stay away for 5 minutes before it counts as over. Alerts and logs never contain a customer, amount, key or link.

**What is checked, every minute:** reminder and briefing runs, payments the gateway has not settled, the last three emails and calls, and 90% of a paid provider's limit. It runs apart from the jobs it watches. `npm run monitor` checks from another machine, because a server that is down cannot report itself. The [incident runbook](13-incident-runbook.md) has the setup, the exact limits, the steps for each problem and our drill.

**Known limits.** Alerts go to one email address, through the same email provider as reminders. If that provider is down, the alert is tried 10 times and stays in the log and in `npm run monitor`. No outside checker runs yet, as nothing is deployed.

The code is `packages/api/src/monitor.ts`. Run `npm test -- monitor scheduler paymentCheck`.

## M63 Backup, recovery and your records

"If I lose my records or leave the service, can I recover or take my data with me?" Migration `20261231000021`.

**Owners**, under **Settings → Your records**, see what is stored and when the last tested backup was made. The owner who registered can, after typing the PIN again:

- **Download everything** as one ZIP: a table per kind of record and the proof files, without PINs, codes or private links.
- **Ask for deletion.** Nothing goes for 14 days and any owner can cancel. The page says what is kept and why.

**The operator** has one tool, `npm run data`. A backup is encrypted and counts only after it was brought back into a separate database and every row matched. A restore fills an empty database, all or nothing, and **sends nothing to any buyer until a person releases it**. A business deleted after the backup is deleted again. The [records runbook](14-records-runbook.md) has our rules, the steps and the drills.

**Known limits.** A person or a scheduled task must run the backup each day. The change history is shared and sealed, so a deleted business's entries stay in it. The restore was drilled on Postgres 17, not yet on Supabase. The retention rules are our proposal and need a lawyer's approval before real use.

The code is `packages/db/src/backup.ts`, `businessData.ts` and `hold.ts`, and `packages/api/src/data.ts`. Run `npm test -- dataControls`.

## M64 Plan and usage

**Settings → Plan and usage** answers two questions: what will this cost me, and can I stop it?

- **Next charge.** Every real business is on the free pilot, so this says None. No payment company is connected for Rinmukti's own fees, and no code path can take money from an owner.
- **This month.** Real phone calls and real emails, counted from the calls and messages themselves. A call on its way holds a place. A busy, unanswered or failed one gives it back. If the result never arrives it is counted, because the buyer may have been reached. Practice calls and messages do not count, and neither do the codes buyers ask for, which have their own daily limits.
- **Limits.** An owner can switch real calls off, or set a lower monthly limit for calls and emails. When a limit is reached, calls and emails stop. There is never a charge for going over. Two runs at the same moment cannot both take the last place.
- **Plans.** Three planned plans with prices, clearly marked as not on sale. **The prices and allowances are our proposal and have not been checked with pilot owners.** Only the demo business can practise choosing one, and it plays the payment company itself: the payment goes through, or it fails.

Rules a real payment company would have to follow are already in place and tested: a plan starts only when its payment is reported, a cheaper plan or an ending waits until the paid month is over, a failed upgrade changes nothing, a failed renewal gives 7 days, and each report counts once. Bills, receipts, statements and downloads work the same on every plan.

This is separate from the server's own spending limits in [M31](#m31-provider-configuration-and-spending-controls), which protect whoever runs Rinmukti, and from buyers' payments. Only an owner can change limits or a plan. An accountant or viewer can look.

**Known limits.** Counts follow the calendar month in India, not the day a plan started. When the month's emails are used up, further reminders are recorded as practice messages, as with the daily limit.

## M65 Introduction, sample business and help

"Can I see whether this helps my business before sharing my books?" Open the dashboard address without signing in. No account, upload or migration is needed.

| Page | What it is for |
|---|---|
| `/welcome` | One cash gap from start to finish: the short day, who will really pay, the buyer who can close it and how they pay. Then the reminder rules, and what is real, needs setup or is practice only |
| `/sample` | The Today screen of a made-up business that will be ₹1,80,350 short. Choose who to ask, read the message, pay as the buyer, confirm the payment and watch the gap close |
| `/help` | What to do about a rejected row in a file, a failed reminder, a missing payment or a sign-in problem |

- **The sample cannot reach anyone.** It runs only in the visitor's browser. It makes no request, saves nothing and has no link to a real business. **Start again** or a reload clears it.
- **The forecast and the message are not mock-ups.** They come from the same code that a real business uses, on made-up bills.
- **No results are claimed.** The pages have no success figures, because we have none measured with a real business yet.
- **Help is where the problem is.** Rejected rows, failed or uncertain reminders and Payments received link to the right answer. Help is also in the account menu.
- **Addresses.** `/` opens the introduction only for a visitor who is not signed in. `/login`, all other owner pages and the buyer links work as before.
- **English, Hindi and Gujarati** on all three pages.

**Known limits.** A first-time user has not tried these pages yet. A native speaker has not checked the Hindi and Gujarati.

The sample is `apps/dashboard/lib/sample.ts`, the text `lib/i18nPublic.ts` and the pages `app/(public)/`. Run `npm test -- publicPages dashboardLabels`.

## M66 On your phone

Rinmukti can sit on the home screen of a phone or computer and open like an app. There is nothing to download from an app store, and the browser version keeps working. Both are set up under **Account and devices**.

**Without a connection.** A page that is already open says how old it is, and nothing can be saved until the connection is back. Any other page shows a plain "No connection" screen in three languages. Nothing is kept to send later, so a payment, a reminder or a balance is saved now or not at all. After more than five minutes in the background, an open page gets fresh figures when it is looked at again. The only file kept on the device is that "No connection" screen: no bills, answers from the API or receipts.

**Alerts.** Each person can turn on alerts for their own browser and choose the hours, 9:00 to 19:00 in India at first. An alert comes when a bill falls due or turns late, a buyer reports a problem or someone asks for a call back.

- The alert is empty when it leaves our server. The phone adds one fixed sentence, "Something needs your attention", so a locked screen or the company that carries the alert never shows a name or an amount.
- Opening it checks the sign-in again. One new matter opens its own page, and several open the notifications list.
- Each matter alerts once. Several new matters give one alert. The scheduler looks every 5 minutes.
- Signing out, ending the device, a new PIN, a new role or being removed from the team stops alerts at once. Someone else signing in on the same browser ends them too. They go on when a day's sign-in simply runs out, and stop by themselves 30 days after that.

**Operator.** Nothing to set up. The keys come from `AUTH_SECRET`, so a new `AUTH_SECRET` means people turn alerts on again. Only Google, Apple, Mozilla and Microsoft alert addresses are ever contacted.

**Tested with.** Chrome on a Mac: install check, a real alert through Google's service, lost connection, reconnection and a new sign-in. **Not yet tried on a real Android phone or iPhone.** On an iPhone, alerts work only after Rinmukti is added to the home screen.

## M67 Languages and accessibility

"Can I use Rinmukti in my language, with larger text or without a mouse?" English, Hindi and Gujarati. No migration.

**Buyers** see their pages in the language they get reminders in: what they owe, paying, promising a date, installments, reporting a problem, receipts, past bills and stopping reminders. They can change it at the top of the page, and that device remembers it. What they typed stays after a change of language or an error, except the one-time code.

**Owners** have every screen in the three languages, from setup and settings to cash, credit, disputes, team, Ask Rinmukti and the voice and WhatsApp practice screens. They can upload a file or a scan, add and correct a bill, record or undo a payment, read why a buyer may pay late, follow reminders and work through calls. Reasons and refusals such as "only ₹2,77,340 left to pay" are translated too. A reminder's text stays in the language the buyer received.

**How it works.** The English sentence is the key. `packages/core/src/words.ts` translates what the rules say, `apps/dashboard/lib/i18n.ts` the owner's screens, `packages/api/src/buyerWords.ts` the buyer's pages and `apps/dashboard/lib/i18nPublic.ts` the public ones. A sentence with no translation is shown in English, never hidden. Tests fail when a new refusal has no Hindi or Gujarati.

**Accessibility.** Errors on these pages are announced to screen readers. The focus ring is thicker and field borders are darker. The owner screens, Help and the buyer pages were checked in Chrome for contrast, labels, headings and sideways scrolling at 1280, 640 (like 200% zoom) and 360 pixels, not every size in every language and theme. The collections and cash balance charts have the same figures as a table. The only motion is a small button effect, off for people who ask for reduced motion.

**Words we use**

| English | Hindi | Gujarati |
| --- | --- | --- |
| Bill | बिल | બિલ |
| Buyer | खरीदार | ખરીદદાર |
| Due date | देय तिथि | ચુકવણી તારીખ |
| Still owed | अभी बकाया | હજી બાકી |
| Payment | भुगतान | ચુકવણી |
| Reminder | रिमाइंडर | રિમાઇન્ડર |
| Installment | किस्त | હપ્તો |
| Receipt | रसीद | રસીદ |
| Simulated | अभ्यास | અભ્યાસ |

**Still in English:** the statement PDF and CSV, the recovery report PDF, and anything people typed, such as names and notes. Messages and calls to a buyer stay in that buyer's language, whichever language the owner reads.

**Known limits.** No native speaker has checked the Hindi and Gujarati, and nobody who uses a screen reader has tried the app. Both are needed before claiming full support.

Run `npm test -- words dashboardLabels publicPages buyerLanguages`.

## M68 Many bills at a time

Importing a register, scoring open bills and planning reminders used to ask the database once or more for every bill. They now send bills in groups of 250. The results are the same.

| Work | Database calls before | Now |
|---|---:|---:|
| Import 296 bills, 65 of them open | 1,711 | 35 |
| Score 65 open bills again and plan their reminders | 584 | 19 |

The [prediction check](#m54-prediction-check) now sorts each buyer's bills once. For 3,000 bills from 10 buyers it took 2.8 seconds and takes about 0.1.

- **One transaction, as before.** If the connection is lost halfway, nothing of that import or scoring is kept.
- **Same rules for buyers.** In one file, the last name wins and a blank never erases a saved phone or email.
- **A fix found on the way.** When an ordinary reminder and the legal notice for a bill fell on the same day, only one goes out, and which one was left to chance. It is now always the legal notice.

**How it was compared.** The old and the new code ran side by side on the same made-up records: a month of daily use for three businesses, 140 random import files with 16,097 rows, and 480 random payment histories. Everything they stored matched, apart from that fix and internal buyer numbers.

**Tests:** `packages/db/test/batching.test.ts` checks 0, 1, 249, 250, 251 and 501 bills, a connection lost halfway, corrected due dates, and that another business is not touched.

## M69 How many bills can it hold?

`npm run scale` fills an empty database with one large made-up business, times what an owner does, and checks that every amount is still right. With 50,000 bills, **Today** opens in about a third of a second on our computer. The [report](scale-report.md) has all the times, what was slow, what was fixed and what has not been measured.

**Known limits.** Measured on one computer with the built-in database, not on the live site.

**Tests:** `packages/api/test/scale.test.ts` runs the same check on 600 bills, for many small buyers and for a few large ones.

## M73 Can I wait for this money?

"Can I give my buyer more time and still pay my staff on Friday?" When a buyer asks to pay a bill in two parts, **Collections, Installments** shows an owner what those dates do to their cash, before they approve. No migration.

**Example.** You have ₹70,000, pay ₹1,20,000 in salaries on Friday and want to keep ₹10,000. A buyer who owes ₹2,00,000 offers ₹20,000 on Thursday and the rest on Monday. The page says you would be ₹30,000 short of paying everything, and ₹40,000 short of also keeping your ₹10,000. It suggests asking for ₹60,000 on Thursday. It also shows what happens if Thursday's money comes only on Monday.

1. Enter your bank balance, and salaries, rent and other payments, under **Cash ahead**.
2. Open **Installments**. The first two-payment request is compared. **See what this does to your cash** opens another one.
3. **Try another split** compares your own amount and dates.
4. **Decline and ask for this** sends the buyer a message in their language. You can change it first. The buyer sends a new plan from their payment page, and you approve that one.

**How the suggestion is worked out.** This bill is taken out of the normal cash forecast. The largest amount missing between the two payments is the first payment to ask for. If you run short before the buyer's first date, the day before the shortage is suggested. The suggestion is shown only if it keeps your reserve on every day compared. If no split of this bill can do that, the page says why.

- **Nothing changes by looking.** Your forecast, reminders and the request stay as they were. Approval still checks the balance, buyer and dates again.
- **Your cash stays private.** The comparison is only for someone who may approve plans and see cash, which today is the owner. The buyer's message has only the bill, amounts and dates.

**Known limits.** Two payments only, with the second within 90 days. Three or four payments are checked by hand. It relies on the balance and payments you entered, and says so when the balance is old or no payments are recorded. Other buyers are counted on the dates we expect them to pay, and the page says how much of that is from buyers likely to pay late. Balances are at the end of the day, so it warns when money and a payment fall on the same day. No business owner has tried it yet, and a native speaker has not checked the Hindi and Gujarati.

The calculation is `packages/core/src/planPreview.ts`. Run `npm test -- planPreview installments`.

## M78 Can I take this order?

A buyer who already owes you money wants another delivery. **Insights, Buyer credit, Check a new order** answers two questions that are easy to mix up: does the order fit the credit limit, and can you pay for the goods before the buyer pays you? No migration.

**Example.** A buyer owes ₹1,80,000 and their limit is ₹2,00,000. They order goods for ₹1,00,000, which cost you ₹60,000 on Friday. You have ₹30,000 and want to keep ₹10,000. The limit needs an advance of ₹80,000. Your cash needs only ₹40,000, but by Thursday. The page says to ask for ₹80,000 by Thursday, and that the other ₹20,000 can wait.

1. Choose the buyer and type the order's value. The advance for the credit limit appears at once, as before.
2. Fill in what the order costs you, when you pay for it, and when the buyer pays the rest. You can add an advance you have in mind.
3. **Check my cash too** compares no order, all of it on credit, your terms, a suggestion that works, and the rest arriving late.

**How the suggestion is worked out.** The order's cost is added to the normal cash forecast. The largest amount missing before the rest is due is the advance your cash needs. The larger of that and the limit's advance is suggested, on the day before you would run short if that is sooner than your date. It is shown only if it keeps your reserve on every day compared. If no advance can do that, the page says why.

- **Late means late for this buyer.** The late case uses the slowest of their last six paid bills. Without a late one it uses 15 days, and says that this is only an example.
- **Unknown is not zero.** Without a limit only the cash is checked. The cost is never guessed from the order's value. A buyer already over the limit stays over it even with full payment first, and the page says so.
- **Nothing is saved or sent.** No order, payment or limit changes. It needs the right to see both credit and cash, so the Collections role does not see it.

**Known limits.** One cost, one advance and one later payment, all within 90 days. It relies on the balance and payments you entered. No business owner has tried it yet, and a native speaker has not checked the Hindi and Gujarati.

The calculation is `packages/core/src/orderCash.ts`. Run `npm test -- orderCash credit`.

## M80 Which call helps most?

When the forecast runs short, **Insights, Cash forecast** ranks the buyers you can ask. Each line shows what changes if only that buyer pays the day before the shortage: no shortage left, a later one, or still short and by how much. No migration.

**Example.** You have ₹70,000, pay ₹1,20,000 in salaries on Friday and want to keep ₹10,000. A buyer owes ₹2,00,000 and is late. If they pay ₹20,000 on Thursday you are still ₹40,000 short. If they pay ₹60,000 there is no shortage, although the total for the month is the same.

1. Tick the buyers you plan to ask. Change the amount or the day if they agreed to something else.
2. Compare the next 30 days: as forecast now, with these payments, and without the largest of them.
3. **Reset** goes back to the forecast. **Open buyer** leads to their phone number and history.

**Who is listed.** Only buyers with a phone number who allow calls. Count only bills due by the first short day that are still eligible for a call and have not already been counted by then. A dispute, active promise or payment proof awaiting review holds that bill. An amount smaller than the total goes to the oldest bill first. Every rupee is counted once: a payment you assume replaces the forecast for that money only.

- **Assumptions, not results.** The page never says that a reminder worked or that money will come. Nothing is saved or sent.
- **What is left out is shown.** Money that is late, disputed or from new buyers is not in the forecast, and the page says how much that is.

**Known limits.** It looks 30 days ahead and ranks one buyer at a time. A split of one bill over two dates is compared under **Installments** (M73). It relies on the balance and payments you entered. No business owner has tried it yet, and a native speaker has not checked the Hindi and Gujarati.

The calculation is `rankCalls` and `decideCash` in `packages/core/src/cashScenario.ts`. Run `npm test -- cashScenario`.

## M77 Does this buyer keep their dates?

The buyer's page shows how many promised dates they kept in the last 90 days, for example **3 of 8**. A waiting request under **Installments** shows the same line, next to what the plan does to your cash. No migration.

- **What counts.** A date counts once, however many bills it covers, and only when all of them are settled. It is kept when the bills were paid in full by that day. Part of the money is still a miss.
- **Installment plans** count once each, not once per payment. A plan with a missed payment is one missed date.
- **Left out.** Dates still running, dates the buyer replaced, and dates a dispute cancelled.
- **After a miss.** The line says how many missed dates were paid later and how late that typically was, and how many are still unpaid. For a plan, late is measured to the day the missed payment was covered, not the whole bill.
- **Few dates.** Below three settled dates it says there are too few to judge by. It shows counts, never a percentage.

The missed dates are the same ones the risk score and the credit warnings already use. This line adds no points, changes no limit and refuses no plan. The buyer never sees it.

**Known limits.** Dates agreed on the phone count only if they were recorded. If a books import later shows that a bill was paid in time, its date still counts as missed; a bank statement or a payment recorded by hand corrects it. A native speaker has not checked the Hindi and Gujarati.

The query is `packages/db/src/promiseHistory.ts`. Run `npm test -- promises installments`.

## M79 Should I remind them again?

One reminder too many can cost a good customer. **Calls** and the planned reminders under **Reminder history, Scheduled** now say how to approach each buyer, and which records say so. No migration.

| Advice | When |
|---|---|
| Send nothing | They asked to stop reminders. |
| Wait | Every bill in it is disputed, promised or in an installment plan. It names the bill and the day to look again. |
| Check the last message first | The newest message or call in 7 days has an unclear result, so it may have arrived. |
| Answer them first | In the last 14 days they said they paid, reported a problem, asked for a call or a person, or asked for installments, and nobody answered. |
| Talk to them yourself | They missed two or more promised dates in 90 days ([M77](#m77-does-this-buyer-keep-their-dates)). |
| Not enough history to advise | Fewer than three paid bills in a year. It gives no opinion of the buyer. |
| Go gently | Five or more paid bills in a year, none more than 3 days late, and a first delay of up to 30 days. |
| Follow up as usual | Nothing above applies. |

The first line that fits is shown, with its dates, how often they were contacted in 7 days, and when your own rules allow the next one.

- **It advises, your rules decide.** Opt-outs, disputes, promises, hours, working days and limits work as before, for the schedule and for **Send due reminders now**. The advice counts contacts with the same query as sending.
- **The limit covers your own WhatsApp too.** When a buyer has had all the reminders your rules allow, on any channel, the ready-made WhatsApp message is not offered either. The same goes while the last message is unclear. Calls follow the same limit since [M109](#m109-protect-the-buyer-relationship).
- **A gentle delay gets gentle words.** For a loyal buyer's first delay the WhatsApp message on **Calls** uses the friendly text. You read it before you send it. No automatic message changes.
- **Checked again when sending.** A buyer who pays, disputes or stops while a run is under way is skipped. This now includes a buyer who gives a date during the run.
- **Private.** No buyer sees this advice, and none of it is written into a message.

**Known limits.** The numbers above are first guesses, not findings. No business owner has checked them yet; measure how often owners agree, repeat contacts, opt-outs and missed follow-ups before any of this changes automatic reminders. Messages you send from your own WhatsApp are not recorded, so they are not counted. A native speaker has not checked the Hindi and Gujarati.

The rules are `packages/core/src/contactAdvice.ts`, the facts `packages/db/src/contactAdvice.ts`. Run `npm test -- contactAdvice reminders deliveries`.

## M76 What would being paid sooner be worth?

At the end of **Insights, Cash cycle**, below everything that was measured, you can try out what faster payment would mean. Move the slider and read the amount. Nothing is saved.

**Example.** ₹1 crore of credit sales in a year, paid 10 days sooner: about **₹2,73,973** is in your bank instead of with your buyers. That is sales × days ÷ 365.

- **Your numbers.** Sales and days start from your own books: the bills of the period used for days to collect (90 days unless you changed it), stretched to a year. You can change both.
- **It is not profit.** It is your own money, earlier, once.
- **Interest** is counted only if you enter the rate of a loan this money would replace.
- **Cost** is shown for a year and taken off the interest, never off the released money. Without a rate the two are not compared.
- **Hours** stay hours. They are not turned into rupees.

### M110 Show the impact honestly

- **See an example** fills in made-up numbers, always labelled as an example. ₹3.65 crore of credit sales in a year, paid 10 days sooner, puts **₹10 lakh** in the bank earlier, once. If all of it replaces a loan at 14%, that is about **₹1.4 lakh** less interest a year, before the cost of the product. Your own numbers are kept while you look.
- **Share a summary** makes a short text to copy. It has two parts that are never mixed: **Measured** (both periods, how many paid bills were counted, what was left out) and **Estimate, not a result** (with every assumption). With too little history it says so and gives no averages. It leaves out the business name, buyers and bills, and says when the data is made up. The example is shared without your measured figures.
- **Days to collect by month** uses what was owed on the last day of the month, not the average over the period, and the page says so. The before and since averages are days from bill to payment for paid bills. They are not DSO.
- **Not included:** kept promises, trends in late bills and staff time as results, because the two periods cannot be compared fairly for them yet.

The wording and the rule for enough history are `apps/dashboard/lib/impact.ts`. Run `npm test -- impact paidSooner cashStory`.

**Known limits.** A quiet or busy season makes the stretched year wrong, so check it. This is a sum, not a promise: nothing here says Rinmukti will bring payments forward. A native speaker has not checked the Hindi and Gujarati.

The calculation is `packages/core/src/paidSooner.ts`. Run `npm test -- paidSooner`.

## M75 Three-minute demo

`npm run demo` makes one small business in memory and serves it with simulated payments. Staff pay is four days away, the bank is short, and one late buyer has offered two dates. The [demo script](demo-script.md) says what to show, what to say and what to do when something fails.

- Every figure is in the [demo script](demo-script.md#check-these-figures). The dates are counted from today, so the story is the same on any day.
- The data is made through the real functions: imports, reminders, promised dates, a dispute and a plan request. Nothing is written straight into a result.
- It reads no `.env` file. It cannot reach a hosted database, a payment account, email or a phone service.
- Stopping it deletes everything. Starting it again puts the story back at the beginning.

**Known limits.** A person has not timed the script yet, and the backup recording is still to be made. The buyer types the new amounts by hand, because the owner's message is plain text.

**Tests:** `packages/api/test/demoStory.test.ts` walks through the story from the shortage to one receipt, repeats the payment three ways without any figure changing, and checks the same figures on six other days and hours.

## M82 Sign-up, change history and faster pages

**Sign up.** Anyone can open **Register a business** from the sign-in page. A new business starts empty: no sample buyers, bills or amounts. The owner gets a recovery code once, then approves the rules. A hosted server needs `ALLOW_REGISTRATION=on`.

**Change history** is under **Insights**, for owners only. It lists who did what and when: imports, corrected bills with the old and new values, payments, promised dates, reminders, calls, installments, disputes, rules and team changes.

- Search by buyer, bill number or person. Filter by kind of change and by dates in India.
- **Download CSV** gives the newest 10,000 entries that match.
- It reads the same log that the full data download contains. Entries about another business never appear.
- Web addresses inside a typed note are left out, because a link can open a payment page.

**Faster pages.** Every page shows its outline while it reads its records. The numbers in the menu have their own small request instead of the whole Today summary. One hosted server stays on, so the first visitor does not wait for a start.

**Known limits.** Entries made before a feature kept its log are not there. A native speaker has not checked the Hindi and Gujarati.

The sentences are `packages/core/src/history.ts`, the query `packages/db/src/history.ts`. Run `npm test -- history members`.

## M83 Installments from both sides, with a timeline

**Add a plan.** Under **Collections, Installments**, press **Add installments**, choose an unpaid bill, then the number of payments (2 to 12), the first date and how often. Dates and amounts are filled in and can be changed. They must add up to the unpaid balance.

- **The buyer accepts first.** The plan waits on the buyer's payment page with **Accept these dates** and **Decline**. Nothing is sent, and nothing changes on the bill before the answer.
- **Already agreed?** Tick the box and the plan starts at once.
- **Cancel** your own waiting offer or a running plan. The bill is open again. Payments already made still count.

**One card for each plan**, two in a row: how much came in, what happened after the last answer, and what comes next. The timeline runs from the first date to the last payment. Green is paid or still on time, red is a date that passed with money missing. Each point also says so in words.

**Find a plan** by buyer or bill, or by status: needs your answer, payment due, waiting for the buyer, on time, completed, declined or cancelled.

**Calendar.** Every installment is on **Payment calendar**: paid, due, coming, or dashed when it is not agreed yet. A bill shows its newest plan only. The total at the top counts agreed money only.

**Known limits.** A plan covers one bill. To change the dates of a running plan, cancel it and add a new one. Cash is compared before an answer for a buyer's request of two payments only (M73). A native speaker has not checked the Hindi and Gujarati.

The rules are `packages/db/src/installments.ts`, migration `20261231000025_m83_installments.sql`. Run `npm test -- ownerPlans installments`.

## M84 One place for a buyer's details, and changes you approve

**Edit a buyer.** Open the buyer and press **Edit details**: name, contact person, phone, email, GSTIN, city and the language for reminders. Every page, statement and the next reminder read the same record. Owners, accountants and collections staff can edit. Change history says which details changed and who did it, never the values.

**Nothing is replaced silently.** When a file or your accounting software brings a different detail, what you saved stays. The new one waits under **Changes to review** on the Buyers page and on the buyer, with where it came from. The owner presses **Use new** or **Keep saved**. The menu shows how many wait.

- A detail that was empty is filled in at once.
- The same name written differently, such as "M/s. OM TEXTILES", is not a change.
- A value you already answered, or had before, is not asked about again.
- After a rename, files and books that still use the old name find the same buyer.
- A buyer renamed in Zoho Books keeps one entry here, and the new name waits for you.

**Known limits.** Zoho Books and Tally give bills with the buyer's name only, so phone, email and GSTIN changes come from files. Tally has no fixed number for a bill, so a buyer renamed there is treated as a new one. Each change is answered one at a time. A native speaker has not checked the Hindi and Gujarati.

The rules are `packages/db/src/buyerDetails.ts`, migration `20261231000026_m84_buyer_changes.sql`. Run `npm test -- buyerDetails books`.

## M85 Find anything, and know where to start

**Likely to be paid soonest.** The recovery assistant starts with up to seven unpaid bills, nearest expected payment first, each with its reason: when this buyer usually pays, and how many of their last six bills were on time.

- For a bill that is already late, only the times this buyer took at least that long count. A bill later than the buyer has ever been is left out.
- A date the buyer promised is used as it is. Disputed bills, bills with a missed promise and bills in installments are left out.
- A buyer needs three paid bills first. The list can be shorter than five.

**Search while you type** on Bills, Buyers, Calls, Payments, Reminder history, Installments, Disputes, Statements, Voice agent, Prediction check and Change history. Several words narrow it down.

**One way to pick.** Recovery, Buyer credit, Statements and the WhatsApp agent share one layout: search and list on the left, details on the right. Forms that need a buyer or a bill use the same list.

**Shorter PDFs.** The recovery file and the statement start with what is owed, then what to do or pay, then the records behind it. Dates and amounts are written the way people read them, and each page says which page of how many it is.

**Shown once.** Reminder results are under Payments & reminders, risky bills under Bills, and the daily briefing inside Today. Today only links to them.

**Known limits.** The order comes from past payments, so it is an estimate. It has not been measured against real payments. Search on Buyers, Calls, Payments and similar lists covers what is on the page. The PDFs are in English. A native speaker has not checked the Hindi and Gujarati.

The ranking is `packages/core/src/soonest.ts`. Run `npm test -- soonest disputes statements`.

## M86 The buyer's account and proof of payment

A buyer who paid by bank transfer or cash used to have no way to show it. Ticking "I have paid" would let anyone clear a bill, so there is no such button. They send proof, and the seller checks it.

**The buyer, with the link alone**

- **Already paid by bank or cash?** asks which bills, how much, which day, the bank reference, and a photo, screenshot or PDF (up to 5 MB). The balance does not change. Reminders and calls about those bills wait until the seller answers.
- The page then says whether the proof is waiting, signed, not accepted (with the seller's reason) or taken back.

**The buyer, with a code as well** (M59: from the seller or by email, for 24 hours on one device)

- What they still owe, what they have paid, how many bills they paid on time and how many days they usually take. No score.
- Past bills and payments, and records of them.
- Their details. A change waits for the owner under **Changes to review**, like one from a file.
- Their language. This is their own choice, so it is saved at once and used for reminders and for these pages.

**The seller, on Payments & reminders**

- Each proof shows the file beside what the buyer typed. The menu and the notifications show that one is waiting.
- **Verify and sign** needs a tick that the money is really there. It records the payment on the chosen bills, oldest first. If the same amount came from this buyer within 10 days, or the reference is already recorded, it asks first. If the bank statement already recorded this transfer, signing uses that payment and does not count it twice.
- **Money not found** sends the buyer a reason.
- Owners and accountants can answer. Everyone on the team can look.

**What signing means.** The amount, date, method, reference, bills, both businesses (by their number here, so a later change of name is not a forgery), the file's fingerprint and the time are signed with the server's secret (HMAC-SHA256). The signed record has its own address, which the buyer can give to an accountant. Each time it opens, the page works the signature out again and says so if a detail was changed or the payment was undone. It is the business's own confirmation inside Rinmukti. It is not a digital signature under the IT Act, and no payment company confirms it. Changing `AUTH_SECRET` makes older records fail this check.

**Limits.** One waiting proof for a bill, 10 proofs a day for a buyer, and the same file only once. Files are recognised by their contents, not their name, and are not scanned for viruses.

The rules are in `packages/db/src/paymentProofs.ts`. A hosted database needs `npm run db:migrate`. Run `npm test -- paymentProofs buyerHistory`.

## M87 Ask Rinmukti: chats, voice and languages

**Chats.** Questions and answers are kept as chats on the Ask page. Start a new one, open an old one, or delete one for good. A chat belongs to the person who asked: nobody else on the team can open it, and removing someone from the team deletes theirs. An old answer keeps the figures and the date it was given with. If a person's role no longer includes cash or credit, those old answers are hidden too. A chat holds 100 questions and the page lists the latest 50 chats. Chats are not in the download of your records, and are deleted with the business.

**Voice.** Press **Speak**, ask in the language chosen for the screen, then press **Stop and ask** (it stops by itself after 25 seconds). [Sarvam](https://docs.sarvam.ai) turns the recording into text, which is asked like a typed question. Rinmukti does not keep the recording.

**Hindi and Gujarati.** The questions on the page, and several other ways to ask them, are matched here without any service. For other wording Sarvam puts the question into English and the same rules try again. The answer then says how the question was read. An unclear question gets no figure.

**What leaves Rinmukti.** Only the recording or the typed question. Never bills, buyers or answers. Sarvam keeps what it receives until its workspace owner sets **No retention** under Settings, Workspace, Data policy.

**Setup.** `SARVAM_API_KEY` and `ALLOW_PAID_PROVIDERS=on`. Without them the page works with typed questions and has no microphone button. `SARVAM_DAILY_USD` and `SARVAM_TOTAL_USD` limit spending for all businesses together, and one business can use at most half of each. A hosted database needs `npm run db:migrate`.

**Limits.** Nine questions and one buyer's balance, not open conversation. Recognition was tried with a computer voice in Hindi, not with many speakers or in a noisy shop. A buyer is still asked for by code.

The code is in `packages/api/src/sarvam.ts` and `packages/db/src/askChats.ts`. Run `npm test -- askChats ask`.

## M88 Add a buyer

**Buyers, Add buyer** saves a buyer before their first bill. Only the name is needed. The name is checked first, also against names a buyer had before, so the same firm is not added twice. A bill or a file with that name then finds the buyer, even if the file has its own code. Owners, accountants and collections staff can do it, and Change history shows it. Run `npm test -- buyerDetails`.

## M89 Cash call suggestions and advance dates

- **Who to call.** Today and Cash forecast use the same bill eligibility checks as voice reminders. If a buyer opts out or stops calls, their unpaid bills still count toward outstanding balances and expected receipts. A hold on one bill leaves other eligible bills available. A suggestion never places a call.
- **Check a new order.** If you enter an advance amount and leave the date blank, the comparison shows the date used in the calculation. Automatic suggestions start tomorrow. A partial advance must come before the balance. If the dates are too close, enter an earlier valid advance date explicitly or move the balance later. A full prepayment has no second payment.

Run `npm test -- demoStory cashScenario orderCash credit` for the regression cases.

## M90 Optional buyer business details

1. In Buyers → Add buyer, a name is enough. Owners can expand **Business details (optional)** to record the legal name, business type, registered address, Udyam reference and payment days. Reopen them under **Edit details**. Keep using **Review credit** to change the credit limit.
2. On a new manual bill, an explicit due date wins. If empty, use the buyer’s payment days (0–180, including same-day payment), then the business default. Without either default, enter a date. Changing terms leaves saved bills, corrections and file imports alone.
3. If you have a separate PAN to compare, save the GSTIN and open **Compare PAN with saved GSTIN** on the buyer page. Only the owner can submit it. The server compares it locally and discards the submitted value. A match says only that the characters agree. It does not establish registration, payment reliability or identity.

**Team notes.** Apply migration `20261231000029_m90_buyer_business.sql` before starting the updated API. No provider credentials are required. The existing create and details endpoints accept optional strings `legalName`, `businessType`, `registeredAddress`, `udyamReference` and `preferredDays` from owners. Omit to preserve, send an empty string to clear. Only owners get the new business section on a profile. Bill creators can see payment days in the list. The four new identity fields are excluded from CSV exports. Existing GSTIN visibility is unchanged, so treat records and exports containing GSTIN as sensitive.

Use the dedicated owner POST route `/api/owner/buyers/:code/check-pan` for comparison. Keep request bodies out of diagnostics. Test with synthetic records using `npm test -- buyerDetails buyerHistory members dataControls`. To roll back, restore the earlier dashboard and API and leave the nullable columns in place.

## M91 Buyer identity checks

Open **Buyers → a buyer → Identity checks** as an owner. The panel shows the trading name and legal name separately. A different trading name is common and does not trigger a warning on its own.

- **GSTIN format** uses the same local rule as imports. A missing GSTIN does not block a bill. Correct an invalid entry under Edit details.
- **Compare PAN** uses a separately supplied PAN only for this comparison. The saved history contains the result, source, reviewer, time and version, with no copy of the submitted PAN. A match only shows the entries agree.
- **Record a manual check** after consulting the official portal. Use the [GST guide](https://tutorial.gst.gov.in/userguide/taxpayersdashboard/Search_Taxpayer.htm) or [PAN guide](https://www.incometax.gov.in/iec/foportal/help/how-to-verify-pan). Keep passwords and one-time codes on the portal. An unavailable check says nothing about the buyer’s honesty. There is no automated provider connection.
- **Possible duplicate** appears for identical valid GSTINs within your business. Review the other record, fix a typo or mark the pair as separate buyers. Neither action merges accounts. Different registrations sharing a PAN alone do not trigger this warning.
- **Latest checks** shows the last 50 events. Changes to a name, registration, business type or registered address mark earlier checks outdated, even after changing back. Refresh before recording another review if someone edited either record.

For local testing, apply `20261231000030_m91_identity_checks.sql` after M90. Deploy the API before the dashboard. Run `npm test -- buyerDetails members dataControls`. The owner-only GET and POST endpoint is `/api/owner/buyers/:code/identity`. Submit the version returned by GET and both versions when reviewing a pair. A stale submission returns HTTP 409. The original M90 comparison endpoint stays stateless for older clients. Review history is excluded from business CSV downloads and removed with the business. No new keys are required.

## M94 Model trial: rules retained

There is no model in the live app. [The decision](model-decision.md#m94-a-trial-in-the-live-app) says why and what would change it. A bill is overdue when its date has passed and money is still owed. No model decides that.

## M95 How a buyer has paid

Open a buyer. **How have they paid us?** under **Before you sell on credit** shows how many settled bills were on time, how late the others usually were, the latest three bills against the three before, what is owed, overdue and in dispute, and the promised dates kept.

- Bills settled in the last 180 days count, as for the credit score. A bill is late from the day after its due date. Reminders wait a few days longer, which is a separate setting.
- A bill that was in dispute is left out, and the page says how many. A payment that is taken back makes the bill unpaid again.
- Promised dates cover 90 days. One date counts once, even for several bills.
- With fewer than six settled bills there is no trend. A new buyer has "No payment history yet", not a zero.

## M96 What needs checking about a buyer

Rinmukti looks for eight things in the business's own records. Each one says what was seen and what to check next.

| What was seen | Rule |
|---|---|
| Tax details differ | The latest check of the current GSTIN did not match |
| Details changed since the last check | A checked name, GSTIN or registered detail was edited |
| Large bill after a new phone or email | At least 2.5 times the usual bill, within 30 days of the change, with 3 earlier bills |
| They owe much more than a month ago | At least twice as much as 30 days ago, with 6 earlier bills |
| They are paying later than before | The last three bills were 7 or more days later on average than the three before |
| They missed several promised dates | 2 or more in 90 days |
| A payment reference was used before | The reference on a waiting proof is already on another payment or proof |
| A payment proof is not matched yet | It has waited 3 days |

The owner answers **It is fine** or **I sorted it out**, with a reason. The same evidence is not raised again. It closes by itself when the records are corrected. The answer is in the change history without the reason text.

It never says "fraud", and it changes no bill, limit, reminder or payment. The thresholds are our assumptions, in `REVIEW_RULES` of `packages/db/src/buyerReviews.ts`.

**Measured on made-up records.** The rules ran at the end of each month for six months on the small M92 set: 5 businesses with 10 buyers each. They raised 26 things, less than one per business per month. The set has 5 buyers of each kind. At least one thing was raised for this many of them:

| Broken promises | Deteriorating | Stressed | High exposure | Late | Seasonal | Part payers | Disputes | Reliable | New |
|---|---|---|---|---|---|---|---|---|---|
| 4 | 2 | 2 | 2 | 1 | 1 | 1 | 1 | 1 | 0 |

So one reliable buyer was raised without need, and three of the five deteriorating buyers were missed. All 50 buyers also got a new phone number, and none was raised for that alone. These numbers test the rules. They say nothing about real buyers.

## M97 Buyer Trust Passport

The section **Before you sell on credit** on a buyer's page has four questions: who they are, how they paid, what needs checking and what terms could work. Each has its source, its date and one next step. There is no score over all four, because matching papers do not mean timely payment.

Only owners get it. The server refuses other roles, and it is not in the general buyer data, Ask Rinmukti, the buyer's page or the download. The route is `GET /api/owner/buyers/:code/passport`.

## M98 Check an order before selling on credit

The passport links to the [order check](#m78-can-i-take-this-order). The answer now says whether the limit or the cash needs the larger advance, and that it must arrive before the goods are paid for. It warns when no cost was entered. An owner also sees how many things about the buyer still need checking. "No limit known", "no credit left" and "already over the limit" are three different answers. A check saves nothing.

## M99 Notices about buyers

New things to check appear in **Notifications** for owners only. The role is read from the database each time, for the list, the count and phone alerts. A phone alert still carries no names. Each matter is one notice, and an answered one leaves the list. A timer looks once an hour, separately from reminders and briefings. If one business fails, the others go on.

## M100 The trade credit story

[The walkthrough](trade-credit-walkthrough.md) runs on a made-up business with `npm run demo -- trade`. `npm test -- tradeCredit buyerReviews` checks it. For an existing database apply `20261231000031_m96_buyer_reviews.sql` after M91, and deploy the API before the dashboard.

## M106 Compare cash scenarios

Open **Cash ahead → Compare cash scenarios** after entering a bank balance. Read the current forecast dates, first day below your reserve, lowest end-of-day balance and largest reserve gap. The lowest day can come later than the first shortage. A gap of zero means the reserve is covered by the forecast.

| Question | Where to look | What changes |
|---|---|---|
| What if a buyer pays late? | Delayed receipts | Move expected receipts for everyone, high-risk bills or a single buyer by 0–30 days. A payment that moves beyond the forecast drops out of that period. |
| What if I collect part of the balance first? | Partial collection | Available for a projected shortage with eligible calls. Choose a buyer, amount and date from tomorrow through the last forecast day. Only the chosen portion moves. |
| Can I accept an offer? | Installments | Owners can compare a pending two-part offer against the current forecast and a revised split where available. Approval is a separate action. |
| Can I take a new order? | Check a new order | Pick a buyer in Buyer credit. Enter the order, cost and payment dates. Review the larger of the cash and credit requirements and any timing warning. |

Each preview stands alone. Check the dates on each screen because plans and orders may need a longer window. Switching between collection and delay clears the previous inputs. Reset clears the collection selection or restores the default seven-day delay. A preview leaves the bank balance, buyer limits, reminders and approvals unchanged.

**Payroll check.** With ₹70,000 available, ₹1,20,000 payroll and a ₹10,000 reserve, receiving ₹20,000 beforehand leaves ₹40,000 missing. Receiving ₹60,000 instead preserves the reserve. In the separate trade example, credit requires ₹80,000 and cash requires ₹40,000. The suggested advance is ₹80,000.

Run `npm test -- cashForecast cashScenario planPreview orderCash credit tradeCredit members dashboardLabels cashApi demoStory installments` and the [finale browser check](18-product-audit.md#repeat-from-the-repository-root). Combined scenarios and new hypothetical expenses are outside this version.

## M109 Protect the buyer relationship

The advice under **Calls**, on **Today** and on each buyer's page now also covers calls, and Rinmukti checks again when you press the button.

| Before contact it checks | Call | WhatsApp |
|---|---|---|
| They asked you to stop everything | Blocked | Blocked |
| They asked you to stop calls | Blocked | Allowed |
| They have not agreed to WhatsApp | Allowed | Blocked |
| Outside your contact hours or working days | Wait | Wait |
| Your limit per buyer is used up | Wait, unless they asked for a call | Wait |
| A bill is disputed, promised, in a plan, or has a payment proof you have not checked | Not for that bill | That bill is left out |
| The last message may or may not have arrived | Allowed | Check first |
| Setup is not approved, or records are being restored | Paused | Paused |

- **Checked twice.** The page shows what is allowed when it opens. Pressing the button asks the server again, so a stop or a payment in between counts. If anything changed, nothing opens and the page says to refresh.
- **Buyers who ask for a call get one.** Calling back is an answer, not another reminder. Contact hours and stops still apply.
- **The advice says more:** WhatsApp consent, stopped calls, which tone to use, and payment proofs waiting for you.
- **Held bills are still owed.** They stay in the totals and the cash forecast.
- **The number stays readable.** When a call is not offered you still see the number and can decide for yourself. Rinmukti does not record calls made on your own phone.
- **Less on the page.** The WhatsApp text and payment link are made only when you press the button.

**Not checked yet:** the limits in [M79](#m79-should-i-remind-them-again) are our first guesses. No business owner has reviewed them (M102).

Run `npm test -- contactAdvice invoiceReminders reminders demoStory twilioVoice whatsapp members dashboardLabels`.
