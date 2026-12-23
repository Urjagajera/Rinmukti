-- Owner-only mock outbox. Buyer reminder preferences and delivery queues are separate.
alter table sellers add column briefing_enabled boolean not null default false;
alter table sellers add column briefing_time text not null default '09:00'
  check (briefing_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

create table owner_briefings (
  seller_id bigint not null references sellers(id) on delete cascade,
  business_day date not null,
  generated_at timestamptz not null,
  origin text not null check(origin in ('manual','scheduled')),
  summary jsonb not null,
  primary key (seller_id,business_day)
);
alter table owner_briefings enable row level security;
