-- Simulation only. Bind permission to the phone on file at the time of scheduling.
create table voice_calls (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references invoices(id),
  consent_phone text not null,
  language text not null check (language in ('en','hi','gu')),
  scheduled_at timestamptz not null,
  attempted_at timestamptz,
  state text not null default 'scheduled' check (state in ('scheduled','simulated','closed','skipped','cancelled')),
  reason text,
  outcome text,
  callback_at timestamptz,
  created_at timestamptz not null
);
create unique index voice_one_pending on voice_calls(invoice_id) where state in ('scheduled','simulated');
create index voice_due on voice_calls(scheduled_at) where state = 'scheduled';
alter table buyers add column voice_stopped boolean not null default false;
