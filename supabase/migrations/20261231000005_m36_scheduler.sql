-- Shared across API replicas. Installing schema alone never starts outbound work.
create table scheduler_jobs (
  job text primary key check (job in ('briefings','reminders')),
  next_due timestamptz not null default '-infinity',
  lease_id uuid,
  lease_until timestamptz,
  last_started timestamptz,
  last_finished timestamptz,
  last_success timestamptz,
  failures integer not null default 0,
  check ((lease_id is null) = (lease_until is null))
);
alter table scheduler_jobs enable row level security;
insert into scheduler_jobs(job) values ('briefings'), ('reminders');
