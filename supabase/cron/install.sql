-- Explicit opt-in only. See deploy/README.md before enabling any calls.
-- Run as the same admin on each install. Job text never contains secret values.
select cron.schedule('rinmukti-minute', '* * * * *', $job$
do $tick$
declare
  origin text;
  token text;
begin
  select decrypted_secret into strict origin from vault.decrypted_secrets where name='rinmukti_api_url';
  select decrypted_secret into strict token from vault.decrypted_secrets where name='rinmukti_scheduler_secret';
  if origin is null or origin !~ '^https://[a-zA-Z0-9-]+([.][a-zA-Z0-9-]+)+$'
     or token is null or token !~ '^[A-Za-z0-9_-]{32,128}$' then
    raise exception 'Invalid Rinmukti scheduler settings in Vault';
  end if;
  perform net.http_post(
    url := origin || '/internal/scheduler/tick',
    headers := jsonb_build_object('Authorization', 'Bearer ' || token, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
end
$tick$;
$job$);
