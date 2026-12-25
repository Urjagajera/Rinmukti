-- M56: one row per signed-in device, so a person can see where they are signed in and end one of them.
-- A sign-in works while it is not ended, not expired and carries the person's current session version.
create table sign_ins (
  id           uuid primary key,
  seller_id    bigint not null references sellers(id),
  member_id    bigint not null,          -- members.id, or 0 for the owner who registered
  version      integer not null,
  device       text not null,            -- such as "Chrome on Android". No address or location is kept.
  created_at   timestamptz not null,
  last_seen_at timestamptz not null,
  expires_at   timestamptz not null,
  ended_at     timestamptz
);
create index sign_ins_person on sign_ins (seller_id, member_id);
alter table sign_ins enable row level security;
