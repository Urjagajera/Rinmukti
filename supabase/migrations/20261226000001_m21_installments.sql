-- Immutable proposal terms, with one M16 promise covering an approved agreement.
create table installment_plans (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references invoices(id),
  buyer_id bigint not null references buyers(id),
  promise_id bigint unique references invoice_promises(id),
  base_paid bigint not null check (base_paid >= 0),
  total_paise bigint not null check (total_paise > 0),
  schedule jsonb not null check (jsonb_array_length(schedule) between 2 and 4),
  status text not null default 'pending' check(status in ('pending','active','declined','completed','missed','cancelled')),
  note text,
  requested_at timestamptz not null,
  reviewed_at timestamptz,
  missed_on date
);
create unique index one_current_plan on installment_plans(invoice_id) where status in ('pending','active');
create index installment_history on installment_plans(buyer_id, id desc);
alter table installment_plans enable row level security;
