-- M17: upload any Excel or Tally file. Many exports have no phone or city: the buyer is saved without
-- them, and reminders wait until the owner adds a phone number.
alter table buyers alter column phone drop not null;
alter table buyers alter column city drop not null;

-- The columns an owner chose for a file layout, reused when a file with the same column names comes again.
create table if not exists import_layouts (
  seller_id   bigint not null references sellers(id),
  signature   char(64) not null,            -- sha-256 of the file's column names
  mapping     jsonb not null,               -- field -> column position
  options     jsonb not null,               -- days of credit, language for new buyers
  updated_at  timestamptz not null default now(),
  primary key (seller_id, signature)
);
alter table import_layouts enable row level security;
