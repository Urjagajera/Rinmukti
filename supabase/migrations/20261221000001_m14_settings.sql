-- M14: every business rule is a setting the owner can change.
-- Layers: defaults in code <- app_settings (all sellers) <- seller_settings (one seller).
-- Keys: late_pay_config, invoice_contact_policy, reminder_schedule, collections_settings.

create table if not exists seller_settings (
  seller_id   bigint not null references sellers(id) on delete cascade,
  key         text not null check (key in ('late_pay_config', 'invoice_contact_policy', 'reminder_schedule', 'collections_settings')),
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  text not null,
  primary key (seller_id, key)
);

alter table seller_settings enable row level security;

insert into app_settings (key, value)
values ('reminder_schedule', '{}'::jsonb), ('collections_settings', '{}'::jsonb)
on conflict (key) do nothing;
