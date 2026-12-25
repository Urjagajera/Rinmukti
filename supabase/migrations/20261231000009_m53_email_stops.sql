-- M53: addresses that must not be emailed, kept by address so a new or edited buyer record cannot get around it.
-- seller_id null means every business on this server (spam reports). Rows are never removed by an owner.
create table email_stops (
  id         bigint generated always as identity primary key,
  seller_id  bigint references sellers(id),
  address    text not null check (address = lower(address)),
  reason     text not null check (reason in ('stop_link', 'bounced', 'spam_report')),
  created_at timestamptz not null
);
create unique index email_stops_once on email_stops (coalesce(seller_id, 0), address);
alter table email_stops enable row level security;
