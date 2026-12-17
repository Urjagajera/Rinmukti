-- M9: automated follow-ups for MSME invoices.

alter table buyers add column if not exists whatsapp_opt_in boolean not null default false;
alter table buyers add column if not exists opted_out_at timestamptz;          -- buyer replied STOP
-- One unguessable link per buyer to see and pay all open invoices (payment page arrives in M10).
alter table buyers add column if not exists pay_token text unique;

create type reminder_status as enum (
  'planned',      -- waiting for its date
  'sent',         -- included in a message to the buyer
  'blocked',      -- a non-timing rule stopped it (opt-out, dispute, no consent channel)
  'superseded',   -- a later step for the same invoice was due at the same time
  'owner_action', -- escalation: a task for the seller, never sent to the buyer
  'cancelled'     -- replanned (score changed) or invoice settled before its date
);

-- The plan: one row per step per invoice; replanning never duplicates a step.
create table if not exists invoice_reminders (
  id              bigint generated always as identity primary key,
  invoice_id      bigint not null references invoices(id),
  offset_days     integer not null,                -- relative to the due date
  tone            text not null check (tone in ('FRIENDLY', 'FIRM', 'STATUTORY', 'ESCALATE')),
  planned_for     date not null,
  status          reminder_status not null default 'planned',
  message_id      bigint,
  last_checks     jsonb,                           -- latest gate decision for this step
  decided_at      timestamptz,
  created_at      timestamptz not null default now(),
  unique (invoice_id, tone, offset_days)
);

create index if not exists invoice_reminders_due_idx on invoice_reminders(planned_for) where status = 'planned';

-- What actually went to a buyer: one message may cover several invoices.
create table if not exists reminder_messages (
  id              bigint generated always as identity primary key,
  seller_id       bigint not null references sellers(id),
  buyer_id        bigint not null references buyers(id),
  channel         text not null check (channel in ('WHATSAPP', 'SMS', 'EMAIL')),
  tone            text not null,
  language        text not null,
  body            text not null,
  invoice_ids     bigint[] not null,
  provider        text not null,                   -- mock | whatsapp_cloud | ...
  provider_ref    text,
  sent_at         timestamptz not null,
  sent_on         date not null,                   -- IST date of sent_at
  link_opened_at  timestamptz,                     -- set when the buyer opens the payment link
  checks          jsonb not null
);

create index if not exists reminder_messages_buyer_idx on reminder_messages(buyer_id, sent_at desc);

alter table invoice_reminders
  add constraint invoice_reminders_message_fk foreign key (message_id) references reminder_messages(id);

insert into app_settings (key, value)
values ('invoice_contact_policy', '{}'::jsonb)
on conflict (key) do nothing;
