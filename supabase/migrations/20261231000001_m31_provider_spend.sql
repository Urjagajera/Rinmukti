-- One account-wide ledger per provider. Request IDs are opaque, never buyer details.
create table provider_budget_locks (
  provider text primary key
);
insert into provider_budget_locks values ('twilio'), ('openrouter');
create table provider_spend (
  provider text not null references provider_budget_locks(provider),
  request_id text not null,
  business_day date not null,
  reserved_micros bigint not null check (reserved_micros > 0),
  charged_micros bigint check (charged_micros >= 0),
  primary key (provider, request_id)
);
alter table provider_budget_locks enable row level security;
alter table provider_spend enable row level security;
