-- Optional owner-entered details. No PAN or verification state.
alter table buyers
  add column legal_name text,
  add column business_type text,
  add column registered_address text,
  add column udyam_reference text,
  add column preferred_days smallint check (preferred_days between 0 and 180);
