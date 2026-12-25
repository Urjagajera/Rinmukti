-- M58: money that reached the business outside a payment link: cash, or a transfer seen in the bank account.
-- One row per receipt. Its share of each bill is in invoice_payments. Undoing a receipt removes those shares, so
-- every total is right again, and keeps this row with who undid it and why.
alter type invoice_payment_source add value if not exists 'cash';
alter type invoice_payment_source add value if not exists 'bank';

create table offline_payments (
  id                bigint generated always as identity primary key,
  seller_id         bigint not null references sellers(id),
  buyer_id          bigint not null references buyers(id),
  method            text not null check (method in ('cash', 'bank')),
  amount_paise      bigint not null check (amount_paise > 0),
  -- More than the chosen bills owed. Kept in sight, never dropped.
  unallocated_paise bigint not null default 0 check (unallocated_paise between 0 and amount_paise),
  allocations       jsonb not null,         -- [{invoiceId, number, paise}], kept after an undo
  paid_on           date not null,
  reference         text,                   -- letters and digits only
  details           text,                   -- the bank's description, or a note
  once_key          text not null,          -- the opened form, or the statement line, this came from
  recorded_by       text not null,
  recorded_at       timestamptz not null,
  undone_by         text,
  undone_at         timestamptz,
  undo_reason       text,
  check ((undone_at is null) = (undone_by is null) and (undone_at is null) = (undo_reason is null))
);
-- The same statement line, or the same form, is recorded once. A line that was undone may be matched again.
create unique index offline_payments_once on offline_payments (seller_id, once_key) where undone_at is null;
create index offline_payments_reference on offline_payments (seller_id, reference) where reference is not null;
alter table offline_payments enable row level security;

alter table invoice_payments add column offline_payment_id bigint references offline_payments(id);
create index invoice_payments_offline on invoice_payments (offline_payment_id) where offline_payment_id is not null;
create index if not exists invoice_payments_invoice on invoice_payments (invoice_id);
