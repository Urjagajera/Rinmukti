-- M49: a login for each person in a business. The owner who registered keeps signing in with the business PIN and is
-- not in this table, so a business can never be left without an owner.
create table members (
  id              bigint generated always as identity primary key,
  seller_id       bigint not null references sellers(id),
  name            text not null,
  phone           text not null,                     -- +91..., the sign-in name; not verified yet
  role            text not null check (role in ('OWNER', 'ACCOUNTANT', 'COLLECTIONS', 'VIEWER')),
  pin_hash        text not null,
  must_change_pin boolean not null default true,     -- set while the PIN is one the owner chose
  session_version integer not null default 0,        -- goes up to end this person's sign-ins only
  created_at      timestamptz not null default now(),
  last_sign_in_at timestamptz,
  removed_at      timestamptz                        -- kept, because the audit log refers to people who left
);
create unique index members_phone on members (seller_id, phone) where removed_at is null;
alter table members enable row level security;

-- Notifications are read by a person, not by a business. 0 is the owner who registered.
alter table notice_reads add column member_id bigint not null default 0;
alter table notice_reads drop constraint notice_reads_pkey;
alter table notice_reads add primary key (seller_id, member_id, item_key);
