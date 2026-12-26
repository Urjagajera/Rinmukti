-- M64: what a business may use each month, and which plan it agreed to. No payment company is connected.
create table seller_plans (
  seller_id     bigint primary key references sellers(id),
  calls_on      boolean not null default true,       -- the owner's switch for real phone calls. Emails have their own in sellers
  calls_limit   integer check (calls_limit between 0 and 100000),   -- the owner's own limits, never above the plan's
  emails_limit  integer check (emails_limit between 0 and 100000),
  plan          text not null default 'PILOT' check (plan in ('PILOT', 'STARTER', 'GROWTH')),
  paid_from     date,
  paid_until    date,
  next_plan     text check (next_plan in ('PILOT', 'STARTER', 'GROWTH')),
  pending_plan  text check (pending_plan in ('STARTER', 'GROWTH')),
  failed        boolean not null default false,
  check ((plan = 'PILOT') = (paid_until is null))
);
alter table seller_plans enable row level security;

-- Every report about a charge, once each. A repeat finds its row and stops.
create table plan_events (
  event_id   text primary key check (char_length(event_id) <= 100),
  seller_id  bigint not null references sellers(id),
  kind       text not null check (kind in ('paid', 'failed')),
  plan       text not null check (plan in ('STARTER', 'GROWTH')),
  amount     numeric(14,2) not null,
  period     daterange not null,
  used       boolean not null,        -- false: about a plan or month that was no longer the question
  practice   boolean not null,
  created_at timestamptz not null
);
create index plan_events_seller on plan_events (seller_id, created_at desc);
alter table plan_events enable row level security;
