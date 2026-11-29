-- M6: managers and executives, visit reviews, cost model for cost per recovery.

-- PS roles: Level-2 manager (one branch), Level-1 manager (all branches), Executive (aggregates only).
create type manager_role as enum ('L2_MANAGER', 'L1_MANAGER', 'EXECUTIVE');

create table if not exists managers (
  id             bigint generated always as identity primary key,
  employee_code  text not null unique,
  full_name      text not null,
  role           manager_role not null,
  branch_id      bigint references branches(id),
  pin_hash       text,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  check ((role = 'L2_MANAGER') = (branch_id is not null))
);

-- A manager's decision on a visit that was flagged (low confidence, or offline and disputed by the gate).
create table if not exists visit_reviews (
  visit_id     bigint primary key references visits(id),
  decision     text not null check (decision in ('ACCEPTED', 'REJECTED')),
  note         text not null,
  reviewed_by  bigint not null references managers(id),
  reviewed_at  timestamptz not null default now()
);

alter table managers      enable row level security;
alter table visit_reviews enable row level security;

-- Cost per recovery uses unit costs the lender sets; these defaults are placeholders, not benchmarks.
insert into app_settings (key, value)
values ('cost_model', '{"visit": 250, "call": 5, "sms": 0.25, "whatsapp": 0.8, "email": 0.05, "note": "Assumed unit costs in rupees; set from your own expenses"}')
on conflict (key) do nothing;
