-- Base schema shared by every Rinmukti feature: settings, the tamper-evident audit log and
-- payment-gateway events. Written to be safe on a database that already has these objects
-- (they used to be created by the earlier lender migrations, now at git tag lender-version).

-- Configurable rules. Value is JSON so rules can change without a migration.
create table if not exists app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

-- Append-only audit log with a hash chain. seq is assigned by the application under a lock
-- on audit_head, so the chain has no gaps.
create table if not exists audit_log (
  seq          bigint primary key,
  at           timestamptz not null,
  actor        text not null,
  action       text not null,
  entity_type  text not null,
  entity_id    text not null,
  payload      jsonb not null,
  prev_hash    char(64) not null,
  hash         char(64) not null unique
);
create index if not exists audit_log_entity_idx on audit_log (entity_type, entity_id, seq);

create table if not exists audit_head (
  id         smallint primary key check (id = 1),
  last_seq   bigint not null,
  last_hash  char(64) not null
);
insert into audit_head (id, last_seq, last_hash)
values (1, 0, '0000000000000000000000000000000000000000000000000000000000000000')
on conflict (id) do nothing;

-- The database itself refuses to change or delete audit entries.
create or replace function audit_log_is_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_log is append-only: % is not allowed', tg_op;
end;
$$;
drop trigger if exists audit_log_no_update on audit_log;
create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_is_append_only();

-- Payment links (used by invoice payment links).
do $$ begin
  create type payment_link_status as enum ('created', 'partially_paid', 'paid', 'expired', 'cancelled');
exception when duplicate_object then null;
end $$;

-- Every webhook delivery, valid or not. The gateway delivers at least once, so the event id is unique:
-- a repeated delivery is acknowledged but not processed again.
create table if not exists gateway_events (
  id               bigint generated always as identity primary key,
  provider         text not null,
  event_id         text not null,
  event_type       text,
  signature_valid  boolean not null,
  outcome          text not null,       -- processing | processed | duplicate_event | duplicate_payment | ignored | rejected
  payload          jsonb,
  received_at      timestamptz not null default now(),
  unique (provider, event_id)
);

alter table app_settings   enable row level security;
alter table audit_log      enable row level security;
alter table audit_head     enable row level security;
alter table gateway_events enable row level security;
