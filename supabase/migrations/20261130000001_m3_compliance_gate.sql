-- M3: Compliance Gate data and the tamper-evident audit log.

-- Recovery agencies (outsourced) and the people who contact borrowers.
create table if not exists recovery_agencies (
  id                      bigint generated always as identity primary key,
  name                    text not null,
  phone                   text not null,
  grievance_officer_name  text not null,
  grievance_officer_phone text not null,
  grievance_officer_email text not null,
  active                  boolean not null default true,
  created_at              timestamptz not null default now()
);

create table if not exists agents (
  id               bigint generated always as identity primary key,
  agency_id        bigint references recovery_agencies(id), -- null = lender's own employee
  branch_id        bigint references branches(id),
  employee_code    text not null unique,
  full_name        text not null,
  phone            text not null,
  iibf_cert_no     text,
  iibf_valid_until date,
  engaged_on       date not null,
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);

alter table cases add column assigned_agent_id bigint references agents(id);

-- What the borrower asked for. RBI: honour the borrower's choice of time and place.
create table if not exists borrower_contact_preferences (
  borrower_id         bigint primary key references borrowers(id),
  window_start        time,
  window_end          time,
  chosen_place        text,             -- e.g. "Shop, 12 Market Yard, Rajkot"
  source              text not null,    -- borrower_page | agent | branch
  updated_at          timestamptz not null default now(),
  check ((window_start is null) = (window_end is null)),
  check (window_start is null or window_start < window_end)
);

-- Borrower's express request to be contacted at a specific time, even outside normal hours.
create table if not exists borrower_contact_authorisations (
  id           bigint generated always as identity primary key,
  borrower_id  bigint not null references borrowers(id),
  valid_from   timestamptz not null,
  valid_to     timestamptz not null check (valid_to > valid_from),
  note         text not null,
  recorded_by  text not null,
  created_at   timestamptz not null default now()
);

-- Meetings at the borrower's chosen place; successive no-shows unlock a home/work visit.
create type meeting_outcome as enum ('SCHEDULED', 'ATTENDED', 'NO_SHOW', 'CANCELLED');
create table if not exists chosen_place_meetings (
  id            bigint generated always as identity primary key,
  case_id       bigint not null references cases(id),
  scheduled_at  timestamptz not null,
  outcome       meeting_outcome not null default 'SCHEDULED',
  recorded_at   timestamptz not null default now()
);
create index if not exists chosen_place_meetings_case_idx on chosen_place_meetings (case_id, scheduled_at desc);

-- Agency details sent to the borrower (RBI: at least one day before the first visit).
create table if not exists agency_intimations (
  id          bigint generated always as identity primary key,
  case_id     bigint not null references cases(id),
  agency_id   bigint not null references recovery_agencies(id),
  channel     text not null,      -- SMS | EMAIL | WHATSAPP
  sent_at     timestamptz not null,
  created_at  timestamptz not null default now()
);
create index if not exists agency_intimations_case_idx on agency_intimations (case_id, agency_id, sent_at);

create type pause_reason as enum ('BEREAVEMENT', 'MEDICAL_EMERGENCY', 'MARRIAGE', 'CALAMITY', 'OTHER');
create table if not exists contact_pauses (
  id           bigint generated always as identity primary key,
  case_id      bigint not null references cases(id),
  reason       pause_reason not null,
  from_date    date not null,
  until_date   date not null check (until_date >= from_date),
  note         text,
  recorded_by  text not null,
  created_at   timestamptz not null default now()
);

-- Every contact request that went through the gate, allowed or not.
create type contact_channel as enum ('CALL', 'VISIT', 'SMS', 'WHATSAPP', 'EMAIL');
create table if not exists contact_attempts (
  id               bigint generated always as identity primary key,
  case_id          bigint not null references cases(id),
  channel          contact_channel not null,
  target           text not null,
  place            text,
  agent_id         bigint references agents(id),
  requested_at     timestamptz not null,
  allowed          boolean not null,
  blocked_by       text[] not null,
  checks           jsonb not null,
  next_allowed_at  timestamptz,
  audit_seq        bigint not null,
  created_at       timestamptz not null default now()
);
create index if not exists contact_attempts_case_idx on contact_attempts (case_id, requested_at desc);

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
create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_is_append_only();

alter table recovery_agencies               enable row level security;
alter table agents                          enable row level security;
alter table borrower_contact_preferences    enable row level security;
alter table borrower_contact_authorisations enable row level security;
alter table chosen_place_meetings           enable row level security;
alter table agency_intimations              enable row level security;
alter table contact_pauses                  enable row level security;
alter table contact_attempts                enable row level security;
alter table audit_log                       enable row level security;
alter table audit_head                      enable row level security;

insert into app_settings (key, value)
values ('compliance_policy', '{
  "contactHours": {"start": "08:00", "end": "19:00"},
  "frequencyCaps": {
    "CALL": {"perDay": 2, "perWeek": 7}, "VISIT": {"perDay": 1, "perWeek": 3},
    "SMS": {"perDay": 1, "perWeek": 3}, "WHATSAPP": {"perDay": 1, "perWeek": 3},
    "EMAIL": {"perDay": 1, "perWeek": 3}
  },
  "intimationLeadHours": 24,
  "iibf": {"effectiveFrom": "2027-01-01", "existingAgentDeadline": "2027-12-31"},
  "noShowsBeforeHomeVisit": 2,
  "blockWhenDisputed": true,
  "statePacks": {
    "Karnataka": {"law": "Karnataka Micro Loan and Small Loan (Prevention of Coercive Actions) Act, 2025",
                  "visitsRequireManagerApproval": true},
    "Tamil Nadu": {"law": "Tamil Nadu Money Lending Entities (Prevention of Coercive Actions) Act, 2025",
                   "visitsRequireManagerApproval": true}
  }
}')
on conflict (key) do nothing;
