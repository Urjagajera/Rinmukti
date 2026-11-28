-- M5: payments. A case becomes paid only from a gateway-confirmed payment, never from the app.

create type payment_link_status as enum ('created', 'partially_paid', 'paid', 'expired', 'cancelled');

create table if not exists payment_links (
  id                bigint generated always as identity primary key,
  case_id           bigint not null references cases(id),
  provider          text not null check (provider in ('razorpay', 'mock')),
  provider_link_id  text unique,                       -- plink_...
  reference_id      text not null unique,              -- our id sent to the gateway (max 40 chars)
  amount_paise      bigint not null check (amount_paise >= 100),
  amount_paid_paise bigint not null default 0,
  short_url         text,
  status            payment_link_status not null default 'created',
  created_by        text not null,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  updated_at        timestamptz not null default now()
);
create index if not exists payment_links_case_idx on payment_links (case_id, created_at desc);

-- Every webhook delivery, valid or not. The gateway delivers at least once, so the event id is unique:
-- a repeated delivery is acknowledged but not processed again.
create table if not exists gateway_events (
  id               bigint generated always as identity primary key,
  provider         text not null,
  event_id         text not null,
  event_type       text,
  signature_valid  boolean not null,
  outcome          text not null,       -- processed | duplicate_event | duplicate_payment | ignored | rejected
  payload          jsonb,
  received_at      timestamptz not null default now(),
  unique (provider, event_id)
);

-- Confirmed payments. The gateway's payment id is unique, so the same payment can never be posted twice,
-- even if it arrives through two different events.
create table if not exists payments (
  id                   bigint generated always as identity primary key,
  case_id              bigint not null references cases(id),
  payment_link_id      bigint references payment_links(id),
  provider             text not null,
  provider_payment_id  text not null,
  amount_paise         bigint not null check (amount_paise > 0),
  method               text,
  paid_at              timestamptz not null,
  confirmed_at         timestamptz not null default now(),
  gateway_event_id     bigint references gateway_events(id),
  unique (provider, provider_payment_id)
);
create index if not exists payments_case_idx on payments (case_id, paid_at);

-- Instant digital receipt for every confirmed payment; the public link uses an unguessable token.
create table if not exists receipts (
  id          bigint generated always as identity primary key,
  payment_id  bigint not null unique references payments(id),
  receipt_no  text not null unique,
  token       text not null unique,
  issued_at   timestamptz not null default now()
);

alter table payment_links  enable row level security;
alter table gateway_events enable row level security;
alter table payments       enable row level security;
alter table receipts       enable row level security;
