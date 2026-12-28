-- M86: a buyer's proof that they paid outside the payment link. A claim: it changes no bill.
-- Only the business's answer does, and then the money is an ordinary row of offline_payments.
create table payment_proofs (
  id           bigint generated always as identity primary key,
  seller_id    bigint not null references sellers(id),
  buyer_id     bigint not null references buyers(id),
  invoice_ids  bigint[] not null check (cardinality(invoice_ids) between 1 and 50),
  method       text not null check (method in ('cash', 'bank')),
  amount_paise bigint not null check (amount_paise > 0),
  paid_on      date not null,
  reference    text check (char_length(reference) <= 60),
  mime         text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png')),
  digest       text not null,
  content      bytea not null,
  sent_at      timestamptz not null,
  state        text not null default 'waiting' check (state in ('waiting', 'verified', 'refused')),
  answer       text check (char_length(answer) <= 300),
  answered_by  text,
  answered_at  timestamptz,
  offline_payment_id bigint references offline_payments(id),
  -- Made with AUTH_SECRET over the facts of a verified payment, so a later change to them shows.
  signature    text unique,
  check ((state = 'waiting') = (answered_at is null)),
  check ((state = 'verified') = (offline_payment_id is not null and signature is not null)),
  check (state <> 'refused' or answer is not null)
);
create index payment_proofs_buyer on payment_proofs (buyer_id, id desc);
create index payment_proofs_waiting on payment_proofs (seller_id) where state = 'waiting';
-- The same file is one payment. A refused one may be sent again with the mistake put right.
create unique index payment_proofs_file on payment_proofs (seller_id, digest) where state <> 'refused';
alter table payment_proofs enable row level security;
