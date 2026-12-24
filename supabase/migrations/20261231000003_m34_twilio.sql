-- Never upgrade an existing consent for a simulation to a PSTN call.
alter table voice_calls add column delivery text not null default 'simulated'
  check (delivery in ('simulated','twilio'));
alter table voice_calls add column twilio_sid text unique;
alter table voice_calls drop constraint voice_calls_state_check;
alter table voice_calls add constraint voice_calls_state_check
  check (state in ('scheduled','simulated','closed','skipped','cancelled','dialing'));
drop index voice_one_pending;
create unique index voice_one_pending on voice_calls(invoice_id)
  where state in ('scheduled','simulated','dialing');
