-- M51: the owner's setup answers, and when they approved the rules made from them.
-- No reminder goes out for a business until then. Businesses that exist already were running, so they stay approved.
alter table sellers add column setup_answers jsonb;
alter table sellers add column rules_approved_at timestamptz default now();

-- Two more groups of settings: credit cut-offs, and what a bill gets when the file does not say.
alter table seller_settings drop constraint seller_settings_key_check;
alter table seller_settings add constraint seller_settings_key_check check (key in (
  'late_pay_config', 'invoice_contact_policy', 'reminder_schedule', 'collections_settings', 'credit_rules', 'billing_defaults'));

-- Rinmukti began with a business in Gujarat. A new buyer anywhere else should not get Gujarati by default.
alter table buyers alter column preferred_language set default 'en';
