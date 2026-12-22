create table invoice_disputes (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references invoices(id),
  buyer_id bigint not null references buyers(id),
  reason text not null,
  details text not null,
  opened_at timestamptz not null,
  response text,
  reviewed_at timestamptz,
  resolved_at timestamptz
);
create unique index one_open_dispute on invoice_disputes(invoice_id) where resolved_at is null;
create index dispute_history on invoice_disputes(buyer_id,id desc);

-- Files belong to the invoice, so proof can be filed before a dispute exists.
create table delivery_evidence (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references invoices(id),
  kind text not null,
  filename text not null,
  mime text not null check (mime in ('application/pdf','image/jpeg','image/png')),
  digest text not null,
  content bytea not null,
  added_at timestamptz not null,
  unique(invoice_id,digest)
);
alter table invoice_disputes enable row level security;
alter table delivery_evidence enable row level security;
