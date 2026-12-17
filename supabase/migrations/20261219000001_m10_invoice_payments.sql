-- M10: buyers pay invoices online. Same rule as M5: an invoice is paid only from a gateway-confirmed payment.
-- Reuses gateway_events (one row per webhook delivery) from M5.

create table if not exists invoice_payment_links (
  id                bigint generated always as identity primary key,
  seller_id         bigint not null references sellers(id),
  buyer_id          bigint not null references buyers(id),
  invoice_ids       bigint[] not null check (cardinality(invoice_ids) > 0), -- sorted ascending
  provider          text not null check (provider in ('razorpay', 'mock')),
  provider_link_id  text unique,
  reference_id      text not null unique,
  amount_paise      bigint not null check (amount_paise >= 100),
  amount_paid_paise bigint not null default 0,
  short_url         text,
  status            payment_link_status not null default 'created',
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  updated_at        timestamptz not null default now()
);
create index if not exists invoice_payment_links_buyer_idx on invoice_payment_links (buyer_id, created_at desc);

-- One row per confirmed gateway payment: the unique key means a payment is never posted twice,
-- even when it arrives in two different events. It is then allocated to invoices (invoice_payments).
create table if not exists invoice_gateway_payments (
  id                   bigint generated always as identity primary key,
  link_id              bigint not null references invoice_payment_links(id),
  buyer_id             bigint not null references buyers(id),
  provider             text not null,
  provider_payment_id  text not null,
  amount_paise         bigint not null check (amount_paise > 0),
  unallocated_paise    bigint not null default 0 check (unallocated_paise >= 0), -- more than was still due
  method               text,
  paid_at              timestamptz not null,
  gateway_event_id     bigint references gateway_events(id),
  receipt_no           text not null unique,
  receipt_token        text not null unique,
  confirmed_at         timestamptz not null default now(),
  unique (provider, provider_payment_id)
);

alter table invoice_payments add column if not exists gateway_payment_id bigint references invoice_gateway_payments(id);

alter table invoice_payment_links    enable row level security;
alter table invoice_gateway_payments enable row level security;
