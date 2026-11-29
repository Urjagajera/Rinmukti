-- M7: promises to pay, escalations and disputes.

-- A channel decided by events (e.g. a missed promise on the digital track), kept across rescoring.
alter table cases add column channel_override work_channel;
alter table cases add column channel_override_reason text;

create type promise_status as enum ('OPEN', 'KEPT', 'PARTLY_KEPT', 'BROKEN', 'CANCELLED');

create table if not exists promises (
  id             bigint generated always as identity primary key,
  case_id        bigint not null references cases(id),
  amount_paise   bigint not null check (amount_paise >= 100),
  promised_date  date not null,
  source         text not null,                 -- field_visit | call | borrower_page
  taken_by       text not null,                 -- agent:12, manager:3, borrower
  note           text,
  status         promise_status not null default 'OPEN',
  paid_paise     bigint not null default 0,     -- gateway-confirmed money counted against it
  made_at        timestamptz not null default now(),
  resolved_at    timestamptz
);
-- At most one open promise per case; a new one supersedes the old.
create unique index if not exists promises_one_open_per_case on promises (case_id) where status = 'OPEN';
create index if not exists promises_due_idx on promises (status, promised_date);

create type dispute_reason as enum ('ALREADY_PAID', 'AMOUNT_WRONG', 'NOT_MY_LOAN', 'HARASSMENT', 'OTHER');

create table if not exists disputes (
  id             bigint generated always as identity primary key,
  case_id        bigint not null references cases(id),
  reason         dispute_reason not null,
  note           text not null,
  raised_by      text not null,
  status         text not null default 'OPEN' check (status in ('OPEN', 'RESOLVED')),
  outcome        text,                          -- UPHELD | REJECTED
  status_before  text not null,                 -- case status to restore when resolved
  raised_at      timestamptz not null default now(),
  resolved_at    timestamptz,
  resolved_by    text
);
create unique index if not exists disputes_one_open_per_case on disputes (case_id) where status = 'OPEN';

create type escalation_owner as enum ('AGENT', 'L2_MANAGER', 'L1_MANAGER');

create table if not exists escalations (
  id               bigint generated always as identity primary key,
  case_id          bigint not null references cases(id),
  kind             text not null check (kind in ('BROKEN_PROMISE', 'DISPUTE')),
  promise_id       bigint references promises(id),
  dispute_id       bigint references disputes(id),
  owner            escalation_owner not null,
  next_action      text not null,
  status           text not null default 'OPEN' check (status in ('OPEN', 'RESOLVED')),
  created_at       timestamptz not null default now(),
  resolved_at      timestamptz,
  resolved_by      text,
  resolution_note  text
);
create index if not exists escalations_open_idx on escalations (status, owner);
create unique index if not exists escalations_one_per_promise on escalations (promise_id) where promise_id is not null;

alter table promises    enable row level security;
alter table disputes    enable row level security;
alter table escalations enable row level security;
