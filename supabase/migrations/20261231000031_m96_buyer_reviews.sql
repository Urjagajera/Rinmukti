-- M96: something about a buyer the owner should look at. Never a verdict, and nothing reads it to refuse, charge or message a buyer.
create table buyer_reviews (
  id          bigint generated always as identity primary key,
  seller_id   bigint not null references sellers(id),
  buyer_id    bigint not null references buyers(id),
  reason      text not null check (reason in ('identity_mismatch', 'recheck', 'contact_then_order', 'exposure_jump', 'paying_slower', 'missed_dates', 'reused_reference', 'unmatched_proof')),
  -- The record this came from, such as bill:12. The same evidence never makes a second row.
  source      text not null check (char_length(source) <= 60),
  -- Amounts, days and record ids. Never a PAN, GSTIN, phone number or bank reference.
  facts       jsonb not null,
  seen_on     date not null,
  state       text not null default 'open' check (state in ('open', 'reviewing', 'resolved', 'dismissed')),
  note        text check (char_length(note) <= 300),
  reviewer    text,                     -- null while nobody answered, 'rinmukti' when the evidence itself went away
  reviewed_at timestamptz,
  created_at  timestamptz not null,
  unique (buyer_id, reason, source),
  check ((reviewer is null) = (reviewed_at is null)),
  check (state = 'open' or reviewer is not null)
);
create index buyer_reviews_open on buyer_reviews (seller_id, buyer_id) where state in ('open', 'reviewing');
alter table buyer_reviews enable row level security;

-- M99: looks for them on a timer, apart from reminders and briefings.
alter table scheduler_jobs drop constraint scheduler_jobs_job_check;
alter table scheduler_jobs add constraint scheduler_jobs_job_check check (job in ('briefings', 'reminders', 'books', 'alerts', 'reviews'));
insert into scheduler_jobs (job) values ('reviews');
