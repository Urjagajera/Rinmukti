-- M4: agent app support - login, visits with integrity evidence, borrower notes, idempotent sync.

-- Agent sign-in for the prototype: employee code + PIN (scrypt hash, never stored in plain text).
alter table agents add column pin_hash text;

create type visit_confidence as enum ('HIGH', 'MEDIUM', 'LOW');

create table if not exists visits (
  id                  bigint generated always as identity primary key,
  case_id             bigint not null references cases(id),
  agent_id            bigint not null references agents(id),
  contact_attempt_id  bigint not null references contact_attempts(id),
  checked_in_at       timestamptz not null,           -- phone time of check-in
  received_at         timestamptz not null default now(),
  latitude            double precision not null,
  longitude           double precision not null,
  accuracy_m          double precision,
  mocked              boolean,
  place               text not null,
  distance_m          integer,
  confidence          visit_confidence not null,
  integrity_flags     jsonb not null,
  captured_offline    boolean not null,
  -- Queued offline and the server's gate disagreed with the phone: manager must review.
  needs_review        boolean not null default false
);
create index if not exists visits_case_idx on visits (case_id, checked_in_at desc);
create index if not exists visits_agent_idx on visits (agent_id, checked_in_at desc);

-- Borrower's own words (PS: typed or voice, local languages, time-stamped).
create table if not exists borrower_notes (
  id                bigint generated always as identity primary key,
  case_id           bigint not null references cases(id),
  agent_id          bigint not null references agents(id),
  visit_id          bigint references visits(id),
  recorded_at       timestamptz not null,          -- phone time
  received_at       timestamptz not null default now(),
  language          text not null,                 -- gu | hi | mr | en
  text              text,                          -- typed, or transcript when available
  transcript_status text not null,                 -- typed | pending | done | failed
  audio             bytea,
  audio_mime        text,
  audio_seconds     numeric(6,1),
  check (text is not null or audio is not null)
);
create index if not exists borrower_notes_case_idx on borrower_notes (case_id, recorded_at desc);

-- Every action from the app carries a client-generated id. Replaying it (retry, offline queue
-- flushed twice) returns the stored result instead of acting again.
create table if not exists client_actions (
  client_action_id  uuid primary key,
  agent_id          bigint not null references agents(id),
  kind              text not null,
  response          jsonb not null,
  created_at        timestamptz not null default now()
);

alter table visits         enable row level security;
alter table borrower_notes enable row level security;
alter table client_actions enable row level security;
