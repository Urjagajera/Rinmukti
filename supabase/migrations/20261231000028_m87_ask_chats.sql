-- M87: questions asked to Rinmukti and the answers as they were then. Private to the person who asked:
-- member_id is a member, or 0 for the owner who registered.
create table ask_chats (
  id         bigint generated always as identity primary key,
  seller_id  bigint not null references sellers(id),
  member_id  bigint not null default 0,
  title      text not null check (char_length(title) between 1 and 240),
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index ask_chats_person on ask_chats (seller_id, member_id, updated_at desc);
create table ask_messages (
  id       bigint generated always as identity primary key,
  chat_id  bigint not null references ask_chats(id) on delete cascade,
  question text not null check (char_length(question) between 1 and 240),
  answer   jsonb not null,
  asked_at timestamptz not null
);
create index ask_messages_chat on ask_messages (chat_id, id);
alter table ask_chats enable row level security;
alter table ask_messages enable row level security;

-- Speech and translation have their own spending limits.
insert into provider_budget_locks values ('sarvam');
