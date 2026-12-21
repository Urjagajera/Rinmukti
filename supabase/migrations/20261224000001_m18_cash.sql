-- M18: cash warning. What the owner has in the bank and what they have to pay; what buyers owe is already here.

-- The latest row counts. Older ones stay as history.
create table if not exists cash_balances (
  id          bigint generated always as identity primary key,
  seller_id   bigint not null references sellers(id),
  balance     numeric(14,2) not null,       -- may be below zero (overdraft)
  as_of       date not null,
  created_at  timestamptz not null default now()
);
create index if not exists cash_balances_seller_idx on cash_balances (seller_id, id desc);

create table if not exists cash_outgoings (
  id            bigint generated always as identity primary key,
  seller_id     bigint not null references sellers(id),
  name          text not null,
  amount        numeric(14,2) not null check (amount > 0),
  first_due     date not null,
  repeats       text not null check (repeats in ('once', 'weekly', 'monthly')),
  paid_through  date,                       -- payments up to this date are done
  removed_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists cash_outgoings_seller_idx on cash_outgoings (seller_id) where removed_at is null;

alter table cash_balances enable row level security;
alter table cash_outgoings enable row level security;
