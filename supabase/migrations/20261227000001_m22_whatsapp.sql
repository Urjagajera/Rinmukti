-- A simulated exchange is stored atomically. Never store bearer payment URLs in chat text.
create table whatsapp_exchanges (
  id bigint generated always as identity primary key,
  seller_id bigint not null references sellers(id),
  buyer_id bigint not null references buyers(id),
  invoice_id bigint not null references invoices(id),
  event_id uuid not null,
  inbound text not null,
  intent text not null,
  reply text not null,
  has_link boolean not null default false,
  proposed_on date,
  balance_paise bigint not null,
  needs_owner boolean not null default false,
  owner_reply text,
  answered_at timestamptz,
  created_at timestamptz not null,
  unique(seller_id,event_id)
);
create index whatsapp_thread on whatsapp_exchanges(seller_id,invoice_id,id desc);
alter table whatsapp_exchanges enable row level security;
