-- M84: buyer details that came from a file or the accounting software and differ from what is saved.
-- A waiting row is shown to the owner, one for each detail. A settled row is a value already dealt with (an earlier one,
-- or one the owner did not want), so the same file never asks twice and an old name still finds its buyer.
create table buyer_changes (
  id        bigint generated always as identity primary key,
  buyer_id  bigint not null references buyers(id),
  field     text not null check (field in ('name', 'contact', 'phone', 'email', 'gstin', 'city', 'language')),
  value     text not null check (char_length(value) between 1 and 500),
  waiting   boolean not null,
  source    text not null check (char_length(source) <= 200),
  seen_at   timestamptz not null default now(),
  unique (buyer_id, field, value)
);
create unique index buyer_changes_waiting on buyer_changes (buyer_id, field) where waiting;
alter table buyer_changes enable row level security;
