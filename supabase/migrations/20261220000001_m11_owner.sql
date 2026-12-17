-- M11: owner dashboard for the MSME seller.

-- The business owner signs in with the seller code and a PIN (scrypt hash, same scheme as staff PINs).
alter table sellers add column if not exists owner_name text;
alter table sellers add column if not exists owner_pin_hash text;

-- Owner tasks (escalation steps) stay 'owner_action'; the owner closes them with a note.
alter table invoice_reminders add column if not exists owner_done_at timestamptz;
alter table invoice_reminders add column if not exists owner_note text;
alter table invoice_reminders drop constraint if exists invoice_reminders_owner_done_check;
alter table invoice_reminders add constraint invoice_reminders_owner_done_check
  check (owner_done_at is null or (status = 'owner_action' and owner_note is not null));
