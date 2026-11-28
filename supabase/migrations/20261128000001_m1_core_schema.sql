-- M1: core collections schema (Supabase / Postgres compatible)
-- One shared case per loan account; intake batches are recorded for audit.

create table if not exists branches (
  id          bigint generated always as identity primary key,
  code        text not null unique,
  name        text not null,
  city        text not null,
  state       text not null,
  created_at  timestamptz not null default now()
);

create table if not exists portfolios (
  id            bigint generated always as identity primary key,
  code          text not null unique,          -- e.g. TWO_WHEELER, MSME
  name          text not null,
  created_at    timestamptz not null default now()
);

-- Borrower personal data. Never exposed directly to agents; masked views come in a later module.
create table if not exists borrowers (
  id                  bigint generated always as identity primary key,
  customer_id         text not null unique,      -- lender's customer reference
  full_name           text not null,
  phone               text not null,
  email               text,
  preferred_language  text not null default 'gu', -- ISO 639-1: gu, hi, mr, en
  address_line        text not null,
  pincode             char(6) not null check (pincode ~ '^[1-9][0-9]{5}$'),
  city                text not null,
  state               text not null,
  latitude            double precision,
  longitude           double precision,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists loan_accounts (
  id                     bigint generated always as identity primary key,
  account_number         text not null unique,   -- normalised (uppercase, no spaces/hyphens)
  borrower_id            bigint not null references borrowers(id),
  portfolio_id           bigint not null references portfolios(id),
  branch_id              bigint not null references branches(id),
  sanctioned_amount      numeric(14,2) not null check (sanctioned_amount > 0),
  emi_amount             numeric(14,2) not null check (emi_amount > 0),
  tenure_months          integer not null check (tenure_months > 0),
  disbursed_on           date not null,
  outstanding_principal  numeric(14,2) not null check (outstanding_principal >= 0),
  overdue_amount         numeric(14,2) not null check (overdue_amount > 0),
  missed_emis            integer not null check (missed_emis >= 0),
  dpd                    integer not null check (dpd > 0),
  last_payment_date      date,
  last_payment_amount    numeric(14,2),
  as_of_date             date not null,          -- snapshot date from the lender's system
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create type case_status as enum ('open', 'in_progress', 'promise_to_pay', 'disputed', 'paid', 'closed');
create type sma_bucket as enum ('SMA_0', 'SMA_1', 'SMA_2', 'NPA');

-- Exactly one case per loan account: enforced by the unique constraint on loan_account_id.
create table if not exists cases (
  id               bigint generated always as identity primary key,
  loan_account_id  bigint not null unique references loan_accounts(id),
  status           case_status not null default 'open',
  sma_bucket       sma_bucket not null,
  is_default       boolean not null,
  default_reason   text,
  opened_at        timestamptz not null default now(),
  closed_at        timestamptz,
  updated_at       timestamptz not null default now(),
  version          integer not null default 1  -- optimistic concurrency for later modules
);

create index if not exists cases_status_idx on cases(status);
create index if not exists cases_sma_idx on cases(sma_bucket);

-- Configurable rules (e.g. default classification). Value is JSON so rules can change without a migration.
create table if not exists app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

insert into app_settings (key, value)
values ('default_rule', '{"missedEmisThreshold": 3, "npaDpdThreshold": 90}')
on conflict (key) do nothing;

create table if not exists intake_batches (
  id              bigint generated always as identity primary key,
  file_name       text not null,
  file_sha256     text not null,
  as_of_date      date,
  rows_total      integer not null,
  cases_created   integer not null,
  cases_updated   integer not null,
  rows_skipped    integer not null,          -- older snapshot, or case already paid/closed
  rows_rejected   integer not null,
  duplicate_of_batch_id bigint references intake_batches(id), -- set when the exact same file was loaded before
  created_at      timestamptz not null default now()
);

create table if not exists intake_rejections (
  id          bigint generated always as identity primary key,
  batch_id    bigint not null references intake_batches(id),
  row_number  integer not null,
  reason      text not null,
  raw         jsonb not null
);

-- Row level security on: nothing is readable through the public API until policies are added
-- (role-based policies arrive with the dashboard module). Server code uses a privileged connection.
alter table branches          enable row level security;
alter table portfolios        enable row level security;
alter table borrowers         enable row level security;
alter table loan_accounts     enable row level security;
alter table cases             enable row level security;
alter table app_settings      enable row level security;
alter table intake_batches    enable row level security;
alter table intake_rejections enable row level security;
