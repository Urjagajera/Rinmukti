-- M8: MSME invoice collections (Build to Lead framing).
-- The seller is the MSME using Rinmukti; buyers are its business customers. One case per invoice.
-- Separate from the lender tables (loan_accounts, cases); shared: audit_log, app_settings.

create type enterprise_size as enum ('MICRO', 'SMALL', 'MEDIUM');
create type invoice_status as enum ('open', 'part_paid', 'promise_to_pay', 'disputed', 'paid', 'written_off');
create type invoice_payment_source as enum ('books_import', 'gateway');

create table if not exists sellers (
  id                  bigint generated always as identity primary key,
  code                text not null unique,           -- short tenant code, e.g. SURTEX
  legal_name          text not null,
  gstin               char(15) unique,
  udyam_number        text unique,                    -- MSMED protections need Udyam registration
  enterprise_size     enterprise_size not null,
  is_trader           boolean not null default false, -- traders are outside Income Tax s.43B(h)
  city                text not null,
  state               text not null,
  created_at          timestamptz not null default now()
);

create table if not exists buyers (
  id                  bigint generated always as identity primary key,
  seller_id           bigint not null references sellers(id),
  buyer_code          text not null,                  -- the seller's own customer code (Tally ledger etc.)
  name                text not null,
  gstin               char(15),
  contact_name        text,
  phone               text not null,
  email               text,
  preferred_language  text not null default 'gu',
  city                text not null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (seller_id, buyer_code)
);

-- One case per invoice: unique (seller_id, invoice_number), numbers normalised like M1 account numbers.
create table if not exists invoices (
  id                  bigint generated always as identity primary key,
  seller_id           bigint not null references sellers(id),
  buyer_id            bigint not null references buyers(id),
  invoice_number      text not null,
  invoice_date        date not null,
  acceptance_date     date not null,                  -- MSMED clock starts here
  agreed_due_date     date,                           -- null = no written agreement (15-day rule)
  due_date            date not null,
  amount              numeric(14,2) not null check (amount > 0),
  amount_paid         numeric(14,2) not null default 0 check (amount_paid >= 0),
  paid_on             date,
  disputed_in_past    boolean not null default false, -- a dispute was raised before it was settled
  status              invoice_status not null default 'open',
  -- latest score, denormalised for the queue; full history in invoice_scores
  late_score          numeric(5,1),
  late_band           text check (late_band in ('LOW', 'MEDIUM', 'HIGH')),
  expected_pay_date   date,
  statutory_due_date  date,
  msmed_applies       boolean,
  s43bh_applies       boolean,
  scored_at           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (seller_id, invoice_number),
  check (amount_paid <= amount),
  check (acceptance_date >= invoice_date),
  check (due_date >= invoice_date),
  check ((status = 'paid') = (paid_on is not null))
);

create index if not exists invoices_buyer_idx on invoices(buyer_id);
create index if not exists invoices_open_idx on invoices(seller_id, status) where status not in ('paid', 'written_off');

-- Money received. books_import = settled history loaded from the seller's books (it happened before
-- Rinmukti); gateway = confirmed by the payment gateway webhook (the M5 rule for anything new).
create table if not exists invoice_payments (
  id                  bigint generated always as identity primary key,
  invoice_id          bigint not null references invoices(id),
  source              invoice_payment_source not null,
  external_ref        text not null,                  -- gateway payment id, or "books:<invoice>"
  amount              numeric(14,2) not null check (amount > 0),
  paid_on             date not null,
  created_at          timestamptz not null default now(),
  unique (source, external_ref)                       -- no double posting
);

-- Every scoring run with inputs and reasons, so predictions can be checked against actual pay dates.
create table if not exists invoice_scores (
  id                  bigint generated always as identity primary key,
  invoice_id          bigint not null references invoices(id),
  rule_version        text not null,
  as_of               date not null,
  score               numeric(5,1) not null,
  band                text not null,
  reasons             jsonb not null,
  expected_pay_date   date,
  statutory_due_date  date,
  inputs              jsonb not null,
  scored_at           timestamptz not null default now()
);

create index if not exists invoice_scores_invoice_idx on invoice_scores(invoice_id, id desc);

create table if not exists invoice_intake_batches (
  id                    bigint generated always as identity primary key,
  seller_id             bigint not null references sellers(id),
  file_name             text not null,
  file_sha256           char(64) not null,
  rows_total            integer not null,
  invoices_created      integer not null,
  invoices_updated      integer not null,
  rows_skipped          integer not null,
  rows_rejected         integer not null,
  duplicate_of_batch_id bigint references invoice_intake_batches(id),
  loaded_at             timestamptz not null default now()
);

create table if not exists invoice_intake_rejections (
  id          bigint generated always as identity primary key,
  batch_id    bigint not null references invoice_intake_batches(id),
  row_number  integer not null,
  reason      text not null,
  raw         jsonb not null
);

-- Scoring weights and bands, editable without a code change (same idea as risk_config in M2).
insert into app_settings (key, value)
values ('late_pay_config', '{}'::jsonb)
on conflict (key) do nothing;
