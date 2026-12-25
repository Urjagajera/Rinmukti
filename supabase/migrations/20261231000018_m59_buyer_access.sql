-- M59: seeing paid bills and every payment needs more than the reminder link, which may have been forwarded.
-- One row per code. A code works once and opens the history on one device for a day.
create table buyer_access (
  id              bigint generated always as identity primary key,
  seller_id       bigint not null references sellers(id),
  buyer_id        bigint not null references buyers(id) on delete cascade,
  code_digest     text not null,            -- never the code itself
  sent_by         text not null check (sent_by in ('business', 'email')),
  created_at      timestamptz not null,
  code_expires_at timestamptz not null,
  tries           integer not null default 0,
  opened_at       timestamptz,
  session_digest  text unique,
  session_expires_at timestamptz,
  ended_at        timestamptz,
  check ((opened_at is null) = (session_digest is null) and (opened_at is null) = (session_expires_at is null))
);
create index buyer_access_buyer on buyer_access (buyer_id, created_at desc);
alter table buyer_access enable row level security;

-- A new phone number or email may mean a different person. A trigger, so that imports and every form are covered.
create function end_buyer_access() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  update buyer_access set ended_at = now() where buyer_id = new.id and ended_at is null;
  return null;
end $$;
create trigger buyers_end_access after update of email, phone on buyers for each row
  when (lower(new.email) is distinct from lower(old.email) or new.phone is distinct from old.phone) execute function end_buyer_access();
