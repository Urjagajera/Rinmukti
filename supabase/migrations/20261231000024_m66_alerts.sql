-- M66: phone alerts. One browser of one signed-in person each; the row works only while that sign-in was not ended.
create table alert_devices (
  id         bigint generated always as identity primary key,
  sign_in_id uuid not null unique references sign_ins(id) on delete cascade,
  endpoint   text not null unique check (char_length(endpoint) <= 1000),  -- the browser company's address for this browser
  from_hour  smallint not null check (from_hour between 0 and 23),        -- India time. Nothing is sent outside these hours
  to_hour    smallint not null check (to_hour between 1 and 24),
  failures   smallint not null default 0,
  created_at timestamptz not null,
  check (from_hour < to_hour)
);
alter table alert_devices enable row level security;

-- What this browser was already alerted about, so nothing is repeated.
create table alert_sent (
  device_id bigint not null references alert_devices(id) on delete cascade,
  item_key  text not null,
  sent_at   timestamptz not null,
  primary key (device_id, item_key)
);
alter table alert_sent enable row level security;

alter table scheduler_jobs drop constraint scheduler_jobs_job_check;
alter table scheduler_jobs add constraint scheduler_jobs_job_check check (job in ('briefings', 'reminders', 'books', 'alerts'));
insert into scheduler_jobs (job) values ('alerts');
