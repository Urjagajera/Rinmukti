-- M62: one row per problem with the service, however often it is seen. No customer details are stored here.
create table service_incidents (
  id              bigint generated always as identity primary key,
  component       text not null check (component in ('reminders', 'briefings', 'payments', 'email', 'voice', 'budget')),
  opened_at       timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  seen            integer not null default 1,
  confirmed_at    timestamptz,   -- it lasted long enough to be real
  healthy_since   timestamptz,   -- working again, but not for long enough yet
  alert_sent_at   timestamptz,
  alert_tries     integer not null default 0,
  acknowledged_at timestamptz,
  acknowledged_by text check (char_length(acknowledged_by) <= 60),
  resolved_at     timestamptz,
  outcome         text check (outcome in ('recovered', 'paused')),
  recovery_sent_at timestamptz,
  check ((resolved_at is null) = (outcome is null)),
  check ((acknowledged_at is null) = (acknowledged_by is null))
);
create unique index service_incidents_open on service_incidents (component) where resolved_at is null;
alter table service_incidents enable row level security;

-- Since when a payment may have been made that we could not confirm: the gateway did not answer, or it is still holding the money.
alter table invoice_payment_links add column unconfirmed_since timestamptz;
create index invoice_payment_links_unconfirmed on invoice_payment_links (unconfirmed_since) where unconfirmed_since is not null;
