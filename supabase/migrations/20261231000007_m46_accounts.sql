-- M46: owners register themselves and can recover a lost PIN.
-- The recovery code is shown once and only its hash is kept. session_version goes up when the PIN changes,
-- which ends every earlier sign-in and makes a used recovery link worthless.
alter table sellers add column recovery_hash text;
alter table sellers add column session_version integer not null default 0;
