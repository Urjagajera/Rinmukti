-- M16: a buyer who cannot pay today promises a date. One row per invoice and promise; the invoice's
-- due date and legal terms never change. invoices.status is 'promise_to_pay' while a promise is active.

create table if not exists invoice_promises (
  id           bigint generated always as identity primary key,
  seller_id    bigint not null references sellers(id),
  buyer_id     bigint not null references buyers(id),
  invoice_id   bigint not null references invoices(id),
  promised_on  date not null,
  status       text not null default 'active' check (status in (
                 'active',
                 'kept',       -- paid in full by the promised date
                 'broken',     -- not paid in full by then
                 'replaced',   -- the buyer chose another date
                 'cancelled'   -- invoice disputed or written off meanwhile
               )),
  made_at      timestamptz not null,
  decided_at   timestamptz,
  created_at   timestamptz not null default now()
);

create unique index if not exists invoice_promises_one_active on invoice_promises (invoice_id) where status = 'active';
create index if not exists invoice_promises_seller_idx on invoice_promises (seller_id, status, promised_on);
create index if not exists invoice_promises_invoice_idx on invoice_promises (invoice_id, id desc);

alter table invoice_promises enable row level security;
