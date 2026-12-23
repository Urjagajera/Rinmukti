-- Owner and buyer access goes through the server. No direct Supabase Data API grants.
alter table sellers enable row level security;
alter table buyers enable row level security;
alter table invoices enable row level security;
alter table invoice_payments enable row level security;
alter table invoice_scores enable row level security;
alter table invoice_intake_batches enable row level security;
alter table invoice_intake_rejections enable row level security;
alter table invoice_reminders enable row level security;
alter table reminder_messages enable row level security;
alter table voice_calls enable row level security;
alter table if exists schema_migrations enable row level security;
