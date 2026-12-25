-- M57: what happened to each reminder and call, in order. Triggers write it, so no path that changes one can forget to.
create table delivery_events (
  id         bigint generated always as identity primary key,
  message_id bigint references reminder_messages(id) on delete cascade,
  call_id    bigint references voice_calls(id) on delete cascade,
  at         timestamptz not null default now(),
  state      text not null,
  note       text,
  next_at    timestamptz,
  check ((message_id is null) <> (call_id is null))
);
create index delivery_events_message on delivery_events (message_id) where message_id is not null;
create index delivery_events_call on delivery_events (call_id) where call_id is not null;
alter table delivery_events enable row level security;

-- When a person asked for a reminder that certainly failed to be planned again. Once per message.
alter table reminder_messages add column retried_at timestamptz;
-- When to ask the provider about an email it took but has not reported on.
alter table reminder_messages add column check_after timestamptz;
create index reminder_messages_check on reminder_messages (seller_id, check_after) where delivery = 'submitted';

insert into delivery_events (message_id, at, state, note)
  select id, coalesce(delivery_at, sent_at), delivery, delivery_note from reminder_messages order by id;
insert into delivery_events (call_id, at, state, note, next_at)
  select id, coalesce(attempted_at, created_at), case when reason like 'Twilio · %' then substr(reason, 10) else state end,
         coalesce(outcome, reason), case when state = 'scheduled' then scheduled_at end from voice_calls order by id;

create function log_message_event() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    insert into delivery_events (message_id, at, state, note) values (new.id, new.sent_at, new.delivery, new.delivery_note);
  elsif new.retried_at is distinct from old.retried_at then
    insert into delivery_events (message_id, at, state) values (new.id, new.retried_at, 'requested');
  elsif new.attempts > old.attempts then
    insert into delivery_events (message_id, state, note) values (new.id, 'attempt', new.attempts::text);
  elsif new.delivery is distinct from old.delivery then
    insert into delivery_events (message_id, at, state, note) values (new.id, coalesce(new.delivery_at, now()), new.delivery, new.delivery_note);
  elsif new.delivery = 'sending' then
    insert into delivery_events (message_id, state, note, next_at) values (new.id, 'retry', new.delivery_note, new.next_attempt_at);
  end if;
  return null;
end $$;
create trigger reminder_messages_log after insert or update of delivery, delivery_note, attempts, retried_at on reminder_messages
  for each row execute function log_message_event();

create function log_call_event() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    insert into delivery_events (call_id, at, state, next_at) values (new.id, new.created_at, 'scheduled', new.scheduled_at);
  elsif new.state is distinct from old.state or new.reason is distinct from old.reason then
    insert into delivery_events (call_id, state, note, next_at) values (new.id,
      case when new.reason like 'Twilio · %' then substr(new.reason, 10) else new.state end,
      case when new.reason like 'Twilio · %' then null when new.outcome is distinct from old.outcome then new.outcome else new.reason end,
      case when new.state = 'scheduled' then new.scheduled_at end);
  elsif new.outcome is distinct from old.outcome then
    insert into delivery_events (call_id, state, note) values (new.id, 'reply', new.outcome);
  end if;
  return null;
end $$;
create trigger voice_calls_log after insert or update of state, reason, outcome on voice_calls
  for each row execute function log_call_event();
