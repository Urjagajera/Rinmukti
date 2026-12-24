-- Null preserves keypad delivery for existing reminders. Never store transcripts.
alter table voice_calls add column speech_step text
  check (speech_step is null or (speech_step in ('menu','listen','confirm','fallback','done') and delivery='twilio')),
  add column speech_intent text check (speech_intent in ('callback','promise','paid_claim','dispute','human')),
  add constraint voice_intent_step check (speech_intent is null or speech_step is not distinct from 'confirm');
