-- M50: an owner invites someone to a role. The code is shown once; only a keyed hash of it is stored here.
create table invites (
  id           bigint generated always as identity primary key,
  seller_id    bigint not null references sellers(id),
  role         text not null check (role in ('OWNER', 'ACCOUNTANT', 'COLLECTIONS', 'VIEWER')),
  code_digest  text not null,
  created_by   bigint not null,          -- members.id, or 0 for the owner who registered
  created_at   timestamptz not null,
  expires_at   timestamptz not null,
  cancelled_at timestamptz,
  used_at      timestamptz,
  member_id    bigint references members(id),
  unique (seller_id, code_digest),
  check ((used_at is null) = (member_id is null)),
  check (used_at is null or cancelled_at is null)
);
alter table invites enable row level security;
