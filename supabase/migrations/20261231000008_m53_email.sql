-- M53: real email reminders. Everything recorded so far was simulated and stays marked that way.
-- Off for every business until its owner turns it on and gives an address for replies.
alter table sellers add column email_reminders boolean not null default false;
alter table sellers add column reply_to_email text;
alter table sellers add constraint email_needs_reply_to check (not email_reminders or reply_to_email is not null);

alter table reminder_messages add column delivery text not null default 'simulated' check (delivery in (
  'simulated',  -- recorded only
  'sending',    -- saved; the provider has not confirmed taking it yet
  'submitted',  -- the provider took it
  'delivered',  -- the buyer's mail server took it
  'bounced',    -- the buyer's mail server refused it
  'complained', -- the buyer marked it as spam
  'failed',     -- the provider refused it; nothing was sent
  'cancelled',  -- not sent, because it was no longer needed
  'unknown'     -- no clear answer; it may or may not have been sent
));
alter table reminder_messages add column subject text;
alter table reminder_messages add column recipient text;            -- the address used, for real messages
alter table reminder_messages add column delivery_key uuid unique;  -- same key on every attempt, so a retry cannot send twice
alter table reminder_messages add column delivery_note text;        -- short code, never the provider's own text
alter table reminder_messages add column delivery_at timestamptz;   -- when the state last changed
alter table reminder_messages add column attempts integer not null default 0;
alter table reminder_messages add column maybe_sent boolean not null default false;
alter table reminder_messages add column next_attempt_at timestamptz;
alter table reminder_messages add constraint real_message_details
  check (delivery = 'simulated' or (recipient is not null and delivery_key is not null));
create index reminder_messages_waiting on reminder_messages (seller_id, next_attempt_at) where delivery = 'sending';
