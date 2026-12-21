# Sketch: Rinmukti for MSME invoice collections

Target: Build to Lead Challenge 2026-27 (BIMTECH), Fintech track, problem "Smart collections for small businesses".
Status: M8 built the data model, intake, scoring and receivables queue
(`supabase/migrations/20261217000001_m8_invoices.sql`, `packages/core/src/invoices.ts`, `packages/db/src/invoices.ts`).
The schema below was the first draft; the migration is the source of truth (reminders table not built yet).

## 1. Reframe

| | Current Rinmukti | This framing |
|---|---|---|
| Who collects | Bank / NBFC branch | MSME owner or their accountant |
| From whom | Borrower (loan EMI) | Business customer ("buyer") paying an invoice |
| When we act | After default (DPD, SMA buckets) | **Before** the due date, from the buyer's payment habits |
| Leverage | RBI recovery-conduct rules (limits on us) | MSMED Act + s.43B(h) (pressure on the buyer) |
| Outcome metric | Recovery rate, NPA avoided | DSO / cash cycle shortened, ₹ collected early |

Reused as is: CSV intake with no duplicates (M1), reasons-first scoring style (M2), frequency caps + quiet hours
(M3 Compliance Gate, with policy rules instead of RBI rules), gateway-confirmed payments + UPI QR (M5),
promise-to-pay + disputes (M7), hash-chained audit log.
Dropped or parked: field agent app, GPS visits, IIBF/agency checks, SMA buckets.

## 2. Data model (draft)

```
seller (the MSME, one per tenant)
  └─ buyer (their customer)          ← risk is about the buyer
       └─ invoice                     ← one collection case per invoice
            ├─ invoice_payment        ← gateway/bank confirmed, partial allowed
            ├─ reminder               ← every send passes the gate, logged
            ├─ promise_to_pay         ← reuse M7
            └─ dispute                ← reuse M7
```

```sql
create type enterprise_size as enum ('MICRO', 'SMALL', 'MEDIUM');
create type invoice_status as enum ('open', 'part_paid', 'promise_to_pay', 'disputed', 'paid', 'written_off');

create table sellers (
  id                 bigint generated always as identity primary key,
  legal_name         text not null,
  gstin              char(15) unique,
  udyam_number       text unique,                 -- MSMED protections need Udyam registration
  enterprise_size    enterprise_size not null,
  is_trader          boolean not null default false, -- traders are outside s.43B(h)
  default_terms_days integer not null default 30 check (default_terms_days between 0 and 45),
  created_at         timestamptz not null default now()
);

create table buyers (
  id                 bigint generated always as identity primary key,
  seller_id          bigint not null references sellers(id),
  name               text not null,
  gstin              char(15),
  contact_name       text,
  phone              text not null,
  email              text,
  preferred_language text not null default 'gu',
  credit_limit       numeric(14,2),
  created_at         timestamptz not null default now(),
  unique (seller_id, gstin)
);

-- One case per invoice: unique (seller_id, invoice_number) - same guarantee as M1's one case per loan.
create table invoices (
  id                 bigint generated always as identity primary key,
  seller_id          bigint not null references sellers(id),
  buyer_id           bigint not null references buyers(id),
  invoice_number     text not null,               -- normalised like M1 account numbers
  irn                text unique,                 -- GST e-invoice reference, when available
  invoice_date       date not null,
  acceptance_date    date not null,               -- MSMED clock starts here
  agreed_due_date    date,                        -- null = no written agreement (15-day rule)
  due_date           date not null,               -- what the seller expects; may be earlier than statutory
  amount             numeric(14,2) not null check (amount > 0),
  amount_paid        numeric(14,2) not null default 0 check (amount_paid >= 0),
  status             invoice_status not null default 'open',
  source             text not null default 'csv', -- csv | tally | e-invoice
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (seller_id, invoice_number),
  check (amount_paid <= amount)
);

-- Only the payment webhook writes here (M5 rule: paid only after gateway confirmation, idempotent).
create table invoice_payments (
  id                 bigint generated always as identity primary key,
  invoice_id         bigint not null references invoices(id),
  amount             numeric(14,2) not null check (amount > 0),
  paid_on            date not null,
  gateway_payment_id text not null unique,        -- duplicate webhook = no double posting
  method             text not null                -- upi | neft | cheque_cleared | tReDS
);

-- Every score is stored with inputs and reasons (as case_scores in M2), so the learning loop can compare
-- predicted against actual pay dates.
create table invoice_scores (
  id                 bigint generated always as identity primary key,
  invoice_id         bigint not null references invoices(id),
  rule_version       text not null,
  score              numeric(5,1) not null,
  band               text not null,
  reasons            jsonb not null,
  expected_pay_date  date,
  inputs             jsonb not null,
  scored_at          timestamptz not null default now()
);

create table reminders (
  id                 bigint generated always as identity primary key,
  invoice_id         bigint not null references invoices(id),
  planned_for        date not null,
  tone               text not null,               -- FRIENDLY | FIRM | STATUTORY | ESCALATE
  channel            text not null,               -- whatsapp | sms | email | call (owner)
  gate_decision_id   bigint,                      -- link to the Compliance Gate decision
  sent_at            timestamptz,
  opened_at          timestamptz,
  link_clicked_at    timestamptz                  -- "ignored reminder" = sent, not clicked, no payment
);
```

Buyer history is derived, not stored: paid invoices for (seller, buyer) give days-late per invoice.

## 3. Late-payment signals (`scoreLatePayment`)

Score 0-100 per open invoice. Bands: HIGH >= 55, MEDIUM >= 30. Weights are config, like M2.

| Signal | Max pts | Why it predicts lateness |
|---|---|---|
| Average days late (last 12 paid invoices, cap 30 days) | 30 | Best single predictor: past habit with *this* seller |
| This invoice already past due (cap 30 days) | 15 | It is late now; ranks overdue money first |
| Share of invoices paid late (> 3 days grace) | 15 | Separates "always a bit late" from "one bad month" |
| Worsening trend (last 3 vs earlier, cap 15 days) | 10 | Early sign of the buyer's own cash stress |
| Other invoices already overdue from this buyer | 15 | Live stress signal |
| Invoice unusually large (>= 1.5x the buyer's median, full at 3x) | 10 | Large bills get held for approval or cash |
| Past disputes | 8 | Disputes delay payment and recur |
| Ignored reminders / broken promises (4 each, cap 12) | 12 | Responsiveness |
| Thin history (< 3 paid invoices) | 10 | Uncertainty, stated honestly rather than guessed |

Also returned: **expected pay date** = due date + recency-weighted average days late of the last 6 invoices
(never before the due date, and never before today for an unpaid invoice). This drives the cash-flow forecast: "₹X expected this week, ₹Y at risk".

Later (needs data, not for Round 1): learn the weights from predicted vs actual pay dates with manager review
(same learning-loop idea as M2); add GST filing regularity of the buyer as an outside signal.

## 4. Statutory leverage (`statutoryTerms`, `msmedInterest`)

Applies only when the seller is a **micro or small** enterprise registered on Udyam.

- **MSMED Act 2006, s.15:** pay by the agreed date, capped at 45 days from acceptance; 15 days if there is no
  written agreement. The code computes this statutory due date.
- **s.16:** after that, compound interest with monthly rests at 3x the RBI bank rate. The code estimates it;
  the bank rate is passed in, never hard-coded.
- **s.18 / MSME Samadhaan portal:** delayed-payment reference to the MSE Facilitation Council. Escalation step
  prepares the invoice, dates and interest figure for the owner to file (never filed automatically).
- **Income Tax s.43B(h)** (from AY 2024-25): if the buyer pays after the s.15 limit, it can deduct the purchase
  only in the year it actually pays, not the year of purchase. Near 31 March this can cost the buyer tax. Traders are excluded. Strong, polite reminder line for the buyer's accountant.

Verify each against the official text (indiacode.nic.in, incometaxindia.gov.in, samadhaan.msme.gov.in) before
citing in the PDF.

## 5. Reminder plan (`planReminders`)

Riskier buyers are contacted earlier and more often; every message has the invoice copy and a UPI link.

| Band | Steps (days relative to due date) |
|---|---|
| LOW | -3 friendly, 0 friendly, +5 firm, +15 escalate |
| MEDIUM | -5, 0 friendly; +3, +10 firm; +20 escalate |
| HIGH | -7, -2 friendly; 0, +3, +7 firm; +14 escalate |
| Any, if MSMED applies | statutory due date + 1: MSMED notice with interest figure |

Each step still passes the Compliance Gate (quiet hours, caps per buyer per week, hold on disputes).
"Escalate" = suggestion to the owner: call the buyer, offer **TReDS** discounting (RXIL, M1xchange, Invoicemart)
for cash now, or prepare the Samadhaan reference.

## 6. Owner metrics

- **DSO** = receivables / credit sales x days (`dso()`); show before vs after.
- ₹ collected before due date; ₹ at risk this month (HIGH band, by expected pay date).
- Prediction accuracy: expected vs actual pay date (median error in days).

## 7. Demo story (for the Round 2 prototype)

One fictional textile MSME in Surat, 40 buyers, 6 months of invoices (synthetic, like `packages/seed`).
1. Upload invoice CSV -> duplicates rejected (M1 guarantee).
2. Dashboard: 3 invoices flagged HIGH a week before due, each with reasons and expected pay date.
3. Reminder goes out with UPI link -> test payment -> marked paid only on webhook (M5).
4. A buyer past the statutory date -> MSMED notice with interest figure; TReDS suggestion.
5. DSO card: before vs after.

## Open decisions for the team

- ~~Same repo on a branch, or a separate package beside the lender build?~~ Decided: the repo is MSME-only; the lender build is at git tag `lender-version` (M13).
- Owner UI: extend the Next.js dashboard, or WhatsApp-first?
- Does entering the same project in HackIndia FIN//NEXT later clash with either event's rules?
