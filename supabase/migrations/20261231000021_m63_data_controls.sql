-- M63: copies of the records, bringing them back, and closing one business.

-- One row per copy that was brought back into a separate empty database and matched. A copy that did not match is not recorded.
create table backups (
  id         bigint generated always as identity primary key,
  taken_at   timestamptz not null,
  checked_at timestamptz not null default now(),
  seconds    numeric(10,1) not null check (seconds >= 0),   -- taking it and bringing it back
  rows       bigint not null check (rows >= 0),
  bytes      bigint not null check (bytes > 0)
);
alter table backups enable row level security;

-- This database was filled from a copy. Until released_at is set, nothing is sent to a buyer.
create table restores (
  id          bigint generated always as identity primary key,
  taken_at    timestamptz not null,
  restored_at timestamptz not null default now(),
  seconds     numeric(10,1) not null,
  released_at timestamptz,
  released_by text check (char_length(released_by) <= 60),
  check ((released_at is null) = (released_by is null))
);
create unique index restores_one_held on restores ((true)) where released_at is null;
alter table restores enable row level security;

-- An owner's request to delete the business's records. Kept after it is carried out, as the proof that it was.
create table deletion_requests (
  id            bigint generated always as identity primary key,
  seller_id     bigint not null references sellers(id),
  requested_at  timestamptz not null,
  execute_after timestamptz not null,
  cancelled_at  timestamptz,
  done_at       timestamptz,
  removed       jsonb,   -- rows removed per table, no contents
  check (execute_after > requested_at),
  check (cancelled_at is null or done_at is null),
  check ((done_at is null) = (removed is null))
);
create unique index deletion_requests_one_open on deletion_requests (seller_id) where cancelled_at is null and done_at is null;
alter table deletion_requests enable row level security;

-- Watched once the first copy has been taken: the daily copy must not quietly stop.
alter table service_incidents drop constraint service_incidents_component_check;
alter table service_incidents add constraint service_incidents_component_check
  check (component in ('reminders', 'briefings', 'payments', 'email', 'voice', 'budget', 'backups'));
