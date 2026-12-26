-- M61: bills read from the business's own accounting software. One way only: nothing is written back.
create table book_connections (
  id           bigint generated always as identity primary key,
  seller_id    bigint not null references sellers(id),
  source       text not null check (source in ('tally', 'zoho', 'practice')),
  account      text check (char_length(account) <= 200),   -- the company in Tally or the organization in Zoho
  account_id   text check (char_length(account_id) <= 60),
  choices      jsonb,                                       -- Zoho organizations to choose from, until one is chosen
  secret       text,                                        -- Zoho: encrypted refresh token. Tally: digest of the key in the helper file
  created_at   timestamptz not null,
  approved_at  timestamptz,                                 -- the owner checked the first import. Before that nothing is saved as a bill
  paused_at    timestamptz,
  tried_at     timestamptz,
  problem      text check (problem in ('access', 'busy', 'unreachable', 'unreadable', 'empty', 'too_many')),
  snapshot     jsonb,                                       -- the last complete read. A failed one never replaces it
  snapshot_at  timestamptz,
  reads        integer not null default 0,
  unique (seller_id, source)
);
create unique index book_connections_key on book_connections (secret) where source = 'tally';
alter table book_connections enable row level security;

-- Which bill in the books is which bill here, so a renumbered one is not added twice.
create table book_bills (
  connection_id  bigint not null references book_connections(id) on delete cascade,
  source_id      text not null check (char_length(source_id) <= 300),
  invoice_number text not null,
  kept           text,   -- the difference the owner looked at and left as it is
  primary key (connection_id, source_id)
);
create index book_bills_number on book_bills (connection_id, invoice_number);
alter table book_bills enable row level security;

alter table scheduler_jobs drop constraint scheduler_jobs_job_check;
alter table scheduler_jobs add constraint scheduler_jobs_job_check check (job in ('briefings', 'reminders', 'books'));
insert into scheduler_jobs (job) values ('books');
