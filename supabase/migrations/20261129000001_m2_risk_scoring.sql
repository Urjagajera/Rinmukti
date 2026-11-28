-- M2: risk score, channel decision and work-queue priority, with full score history.

create type risk_band as enum ('LOW', 'MEDIUM', 'HIGH');
create type work_channel as enum ('FIELD', 'DIGITAL');

alter table cases
  add column risk_score      numeric(5,1),
  add column risk_band       risk_band,
  add column risk_reasons    jsonb,          -- [{factor, points, text}], largest first
  add column priority_score  numeric(6,1),
  add column priority_boosts jsonb,          -- [{factor, points, text}]
  add column channel         work_channel,
  add column channel_reason  text,
  add column scored_at       timestamptz,
  add column score_version   text;

-- Ranked work queue: open cases by priority.
create index if not exists cases_queue_idx on cases (channel, priority_score desc)
  where status not in ('paid', 'closed');

-- Every scoring run appends a row, so a manager can see how and why a case's score changed,
-- and the learning loop can later compare scores against outcomes.
create table if not exists case_scores (
  id              bigint generated always as identity primary key,
  case_id         bigint not null references cases(id),
  scored_at       timestamptz not null default now(),
  score_version   text not null,
  inputs          jsonb not null,
  risk_score      numeric(5,1) not null,
  risk_band       risk_band not null,
  reasons         jsonb not null,
  priority_score  numeric(6,1) not null,
  boosts          jsonb not null,
  channel         work_channel not null,
  channel_reason  text not null
);
create index if not exists case_scores_case_idx on case_scores (case_id, scored_at desc);
alter table case_scores enable row level security;

insert into app_settings (key, value)
values ('risk_config', '{
  "weights": {"dpd": 35, "missedEmis": 15, "paymentRecency": 20, "earlyDelinquency": 10,
              "brokenPromise": 8, "brokenPromiseMax": 16, "negativeSentiment": 10},
  "missedEmisCap": 6, "recencyCapDays": 180,
  "bands": {"high": 60, "medium": 35},
  "mediumFieldOverdueAmount": 25000,
  "fieldFromBucket": "SMA_2"
}')
on conflict (key) do nothing;
