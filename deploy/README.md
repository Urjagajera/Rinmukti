# Rinmukti hosting guide

M32 prepares a **demo deployment with synthetic records**. The dashboard runs on Vercel and the API on Cloud Run (the dashboard can also run on Cloud Run or Amplify Gen 3) and only the API connects to Supabase Postgres. **Keep everything in Mumbai:** Supabase `ap-south-1`, Cloud Run `asia-south1`, Vercel `bom1` and, if used, Amplify `ap-south-1`. A page makes up to 34 database calls one after another, so with the database in Tokyo and the API in Mumbai the overview was measured at 3.2 seconds instead of 0.07 (simulated, 130 ms per call). Mock checkout can mark a test invoice paid. Do not connect this demo to real customer records.

## Reproduce the local checks

Run from the repository root with Node 22+, npm, Docker Desktop or Docker Engine, Bash and OpenSSL. Builds download dependencies, fonts and Docker images. Neither smoke test needs cloud credentials.

```sh
npm ci
npm run release:verify
npm run test:hosting
npm run test:amplify
```

- Hosting builds the Dockerfile, starts PostgreSQL 17 on an isolated Docker network, applies migrations twice, checks schema visibility and tests the non-root API on a custom port. It checks English OCR data and Poppler, verifies 200 responses from health and readiness and expects 401 from the owner overview. The temporary containers, volumes and network are removed on exit.
- Amplify runs the install and build commands from `apps/dashboard/amplify.jsonc` in a temporary workspace with a placeholder API origin. It boots the isolated compute artifact and checks the login page. It does not authenticate against the cloud.
- To preview the release command locally without invoking Google Cloud, run `GCP_PROJECT=example GCP_PROJECT_NUMBER=123456789 bash deploy/cloud-run.sh`.

## Prepare a separate Supabase demo project

1. Create the project in **Mumbai (ap-south-1)**. A project cannot change region later. Copy the **Session pooler** URI (port 5432) from Connect. Percent-encode special characters in the password. Store it only in the root ignored `.env` as `SUPABASE_POOLER_URL`. It takes priority over `DATABASE_URL` for **all** database commands including local demo tools. Verify the target before migrating. A reachable direct Postgres URI also works via `DATABASE_URL`. [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Use the server-side database owner for this demo. The pool uses four connections per process and enforces TLS certificate verification for Supabase. Supabase's public root certificate is bundled at `packages/db/src/supabase-ca.crt` (expires April 2031). If Supabase changes it, download the new one from **Database settings → SSL Configuration** and replace that file. Do not disable certificate verification. The M32 migration enables row-level security on older tables. Existing integrations using non-owner roles need suitable policies before migrating. No Supabase browser keys are required.
3. Back up existing data. Run `npm run db:migrate` once from a trusted machine, then `npm run db:check`. The check only reads the project's migration ledger. Use the repository migrator consistently. A separately managed Supabase CLI history cannot replace this ledger. Production startup verifies migrations without applying them. Local development still migrates automatically.
4. Use a test business with a private PIN. Never expose the fixed PIN from local demo fixtures. Do not point preview deployments at production data.

## Hosted configuration rehearsal

Before deployment, run `npm run release:check -- --hosted` from a trusted workstation with the proposed API settings and public dashboard origins. See [M37 demo checks](../docs/features.md#m37-demo-release-checks). This reads local settings only. Keep secrets out of the dashboard. Confirm the actual environment in each hosting console separately.

## Cloud Run release

These steps create billable resources and publish an internet-accessible API. Review pricing and project permissions before deploying. Use a dedicated project and service. Set billing alerts. The instance limit does not cap all costs.

1. Authenticate the Google Cloud CLI. Enable Cloud Run, Cloud Build, Artifact Registry and Secret Manager. Set `GCP_PROJECT` and `GCP_PROJECT_NUMBER` to the project ID and number. The script uses Mumbai (`asia-south1`) and refuses a database that is not in Mumbai. Set `GCP_REGION` only if the database is somewhere else.
2. Create the runtime service account `rinmukti-api@PROJECT_ID.iam.gserviceaccount.com`. Then run `bash deploy/cloud-run.sh` to check the settings in the root `.env` and see the command. Settings that are empty are named and left out. Real calls stay off unless `.env` has `LIVE_CALLS=on`. They then go only to `TWILIO_ALLOWED_NUMBERS`, within the `TWILIO_*_USD` limits.
3. Run `bash deploy/cloud-run.sh --secrets`. It copies each secret setting into Secret Manager in Mumbai as `rinmukti-<name>`, for example `rinmukti-auth-secret`, and lets only the runtime service account read it. Run it again after changing a secret, then deploy again. Keep secrets out of shell history, build arguments, images, Git and the dashboard.
4. Review `gcloud meta list-files-for-upload` from the repository root. Confirm the Dockerfile, all workspace manifests, API/core/db sources and migrations are present and no local environment files or user data appear. Only `bash deploy/cloud-run.sh --deploy` publishes the service. Each deployment replaces all settings on the service with the ones in `.env`, so do not edit them in the console. [Cloud Run source deployment](https://cloud.google.com/run/docs/deploying-source-code) · [Service URLs](https://cloud.google.com/run/docs/triggering/https-request)
5. Check `/health` for liveness and `/ready` for database access. An unauthenticated request to `/api/owner/overview` should return 401. A failed readiness check after deployment does not roll back traffic automatically. Use the Cloud Run Revisions tab to route traffic to the previous compatible revision.

Cloud Run disables the in-process reminder and briefing timers because CPU can be suspended between requests. Manual runs are available. For automatic runs use the optional M36 setup below. Keep live calling disabled for a demo.

**Registration.** A hosted API refuses new businesses unless `ALLOW_REGISTRATION=on` is set on the service. Registration limits are kept in memory per instance. It is on for the public demo, so anyone can start with an empty business. At most 20 businesses can register in 10 minutes on one instance.

**One server stays on.** `deploy/cloud-run.sh` sets `--min-instances=1`, so the first visitor does not wait for a start. Google's idle price in Mumbai is $0.0000025 per vCPU-second and per GiB-second, about $13 a month for 1 vCPU and 1 GiB. Set it to 0 to save that money.

**After the first deployment.** These need the live addresses:

- Razorpay: add a webhook to `<API address>/webhooks/razorpay` with the same `RAZORPAY_WEBHOOK_SECRET`.
- Resend: add a webhook to `<API address>/webhooks/resend`, put its secret in `RESEND_WEBHOOK_SECRET`, then run `--secrets` and `--deploy` again.
- Zoho Books: add `<dashboard address>/settings/books/zoho` as a redirect address at Zoho, then run `--secrets` and `--deploy` again with `DASHBOARD_ORIGIN=<dashboard address>` in `.env`. Without it, Zoho Books is off.

## Vercel dashboard

Deploy the API first. Vercel's free plan is for personal or non-commercial use only. A business needs a paid plan or one of the alternatives below.

1. Install the tool with `npm i -g vercel` and sign in with `vercel login`.
2. Commit your changes. Only committed files are sent, so no settings file can leave this computer.
3. Run `RINMUKTI_API_URL=<API address> bash deploy/vercel.sh` to list the files. Add `--deploy` to publish. The first run creates the project `rinmukti`. Set `VERCEL_PROJECT` for another name.

`apps/dashboard/vercel.json` keeps the pages in Mumbai. Never add database, signing, payment or provider keys to Vercel. Pushing to GitHub does not publish: run the script again after changing pages. For rollback, use `vercel rollback`.

## Cloud Run dashboard (alternative)

Deploy the API first. Use the same `GCP_PROJECT` and `GCP_PROJECT_NUMBER`.

1. Commit your changes. Only committed files are sent, so no settings file can leave this computer.
2. Run `bash deploy/dashboard.sh` to see the command. `--build` builds the image on this computer with Docker.
3. Run `bash deploy/dashboard.sh --deploy` to publish. The address is `https://rinmukti-PROJECT_NUMBER.asia-south1.run.app`.

The dashboard only knows the API's address. It runs as its own service account without any role, so it cannot read the API's keys. After changing pages, commit and deploy again. For rollback, use the Revisions tab of the `rinmukti` service.

## AWS Amplify dashboard (alternative)

Connect this repository to an **Amplify Gen 3** app in **Mumbai (ap-south-1)**. Select the branch containing M32 and the app root `apps/dashboard`. Keep the full repository checkout available. The build installs from the root lockfile and uses modules in `packages/core`. The Gen 3 Next.js adapter and output directory are configured in `apps/dashboard/amplify.jsonc`. Use Node 22+ during the build. [Next.js adapter](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html)

Set `RINMUKTI_API_URL` to the HTTPS origin printed by the deployment script. Optionally set `RINMUKTI_PUBLIC_URL` to a separate public API origin for receipts. These values are included in the build. Redeploy after changing them. Never set database, PIN, signing or payment secrets in Amplify.

After publishing, sign in, import a synthetic bill, open its buyer link, confirm a simulated payment and verify the balance. Check that links use the public API origin. For rollback, redeploy the last compatible Amplify build. Keep the database migration history intact.

## M36 Supabase Cron

Use a dedicated demo project with synthetic buyers. The first authenticated tick can immediately dispatch due live Twilio jobs if you already enabled live calling. Check pending jobs and provider settings first. Set `REMINDERS_SCHEDULE=off` in the API to run only opted-in owner briefings. Manual actions remain available.

1. Apply migrations through M36 using the migration instructions above. Review the API origin and Cloud Run costs. One tick per minute means 1,440 requests per day even without buyers.
2. Generate a separate random value with `openssl rand -hex 32` and set it as `SCHEDULER_SECRET` in the root `.env`. `--secrets` stores it as `rinmukti-scheduler-secret`. Use the identical value in Supabase Vault as `rinmukti_scheduler_secret`. Store the exact HTTPS API origin without a trailing slash, path or port as `rinmukti_api_url` in Vault. Restrict access to Vault, Cron and the net schema to trusted operators. Do not expose these schemas via the Data API.
3. Deploy with `SCHEDULER_SECRET` set. This switches on the endpoint and disables local timers. Verify readiness. A POST to `/internal/scheduler/tick` without credentials returns 401 when configured and 404 when disabled.
4. Enable Supabase Cron (pg_cron) and pg_net, then run [install.sql](../supabase/cron/install.sql) in SQL Editor as an administrator. Reinstall with the same role and job name to replace the schedule. It reads both Vault values at execution time and sends a bearer token in the Authorization header. Keep the scheduler token out of SQL, URLs, browser code and logs.

### Check execution

After two minutes inspect the database. Cron success only confirms that the HTTP request was queued. The response list may include other jobs. Check the scheduler rows for actual completion.

```sql
select job, last_started, last_finished, last_success, failures, next_due, lease_until
from public.scheduler_jobs;
select start_time, status from cron.job_run_details
where jobid=(select jobid from cron.job where jobname='rinmukti-minute')
order by start_time desc limit 5;
select id, created, status_code, timed_out from net._http_response
order by created desc limit 10;
```

- Expect HTTP 200 for completed, busy, waiting or disabled work. Check both secret versions on 401. On 503 inspect failures and database availability. A failed seller leaves other sellers eligible. Failed jobs retry on the next minute. Track repeated failures, expired leases and overdue jobs. Review Cron history retention periodically.
- Each job uses the database clock and a ten-minute lease renewed before each seller. A crashed worker becomes eligible again after expiry. A stale worker cannot finalize a newer run. Keep each seller below the lease duration and the batch under the 55-second HTTP timeout. A timeout may occur after work started. Check job state before intervening. External delivery is not guaranteed exactly once.
- Briefings check each minute for today's IST briefing. Reminder and voice checks default to every 15 minutes, with one-minute resolution. Missed intervals collapse into one current check. The existing consent, contact windows and provider limits still apply. Local development waits one reminder interval after startup. Configuring the external token disables local timers even outside Cloud Run.

### Pause or remove

Run `select cron.unschedule('rinmukti-minute');` in SQL Editor. Already queued work may finish. Empty `SCHEDULER_SECRET` in `.env`, deploy again and verify the endpoint returns 404. For rotation update Secret Manager, deploy a fresh revision and update Vault before reinstalling the job.

See the Supabase guides to [Cron jobs](https://supabase.com/docs/guides/cron/quickstart), [scheduled HTTP requests with Vault](https://supabase.com/docs/guides/functions/schedule-functions) and [pg_net responses](https://supabase.com/docs/guides/database/extensions/pg_net).

## M38 deployment checks

Run the [deployment probe](../docs/features.md#m38-read-only-deployment-verification) against a deployment you control. Use the final HTTPS origins without paths. Each request has a 15-second timeout. A cold start may require a second run. These requests can start a Cloud Run instance.

| Failed check | What to inspect |
|---|---|
| API | Check the service URL and revision startup logs. The health endpoint must return HTTP 200 with JSON `ok` set to true. |
| Database | Check the session pooler, TLS and migration ledger. Readiness only checks that the API can query the ledger. |
| Owner access | Expect HTTP 401 with the API's unauthorized response. If anonymous access succeeds, stop sharing the demo and review access controls. |
| Dashboard | Confirm the login page is accessible. Rebuild Amplify with the M38 login form and the expected public `RINMUKTI_API_URL`. |
| Scheduler | A 404 indicates an unavailable route or disabled external scheduling. On 503 check [scheduler completion](#check-execution), database access and recent errors. |

The external scheduler adds a public, uncached `GET /health/scheduler` returning only an aggregate `ok` boolean. Briefings and enabled reminders must each have a successful run, zero outstanding failures, no expired lease and a next due time at most two minutes overdue. A fresh installation returns 503 until those jobs complete. This measures shared job state. It cannot establish which worker triggered the run or confirm provider delivery. Keep the scheduler bearer token private.

## M62 alerts

Set `ALERT_EMAIL` and `MONITOR_SECRET` on the API, and run `npm run monitor` from another service every 10 minutes. Setup, meanings and recovery steps are in the [incident runbook](../docs/13-incident-runbook.md). The external tick also runs these checks, so a second checker is what notices when ticks stop.

## M63 backups

Set `BACKUP_PASSPHRASE` where the daily backup runs, not on the API service, and keep a copy in a password manager. Before the pilot, restore one backup into an empty Supabase project. Steps and rules: [records runbook](../docs/14-records-runbook.md).
