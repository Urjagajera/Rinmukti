# Rinmukti hosting guide

M32 prepares a **demo deployment with synthetic records**. The dashboard runs on Amplify Gen 3, the API runs on Cloud Run and only the API connects to Supabase Postgres. Mock checkout can mark a test invoice paid. Do not connect this demo to real customer records.

## Reproduce the local checks

Run from the repository root with Node 22+, npm, Docker Desktop or Docker Engine, Bash and OpenSSL. Builds download dependencies, fonts and Docker images. Neither smoke test needs cloud credentials.

```sh
npm ci
npm run typecheck
npm run typecheck -w @rinmukti/dashboard
npm test
npm run test:hosting
npm run test:amplify
```

- Hosting builds the Dockerfile, starts PostgreSQL 17 on an isolated Docker network, applies migrations twice, checks schema visibility and tests the non-root API on a custom port. It checks English OCR data and Poppler, verifies 200 responses from health and readiness and expects 401 from the owner overview. The temporary containers, volumes and network are removed on exit.
- Amplify runs the install and build commands from `apps/dashboard/amplify.jsonc` in a temporary workspace with a placeholder API origin. It boots the isolated compute artifact and checks the login page. It does not authenticate against the cloud.
- To preview the release command locally without invoking Google Cloud, run `GCP_PROJECT=example GCP_PROJECT_NUMBER=123456789 bash deploy/cloud-run.sh`.

## Prepare a separate Supabase demo project

1. Copy the **Session pooler** URI (port 5432) from Connect. Percent-encode special characters in the password. Store it only in the root ignored `.env` as `SUPABASE_POOLER_URL`. It takes priority over `DATABASE_URL` for **all** database commands including local demo tools. Verify the target before migrating. A reachable direct Postgres URI also works via `DATABASE_URL`. [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Use the server-side database owner for this demo. The pool uses four connections per process and enforces TLS certificate verification for Supabase. If necessary, configure Node's trusted root certificates with `NODE_EXTRA_CA_CERTS`. Do not disable certificate verification. The M32 migration enables row-level security on older tables. Existing integrations using non-owner roles need suitable policies before migrating. No Supabase browser keys are required.
3. Back up existing data. Run `npm run db:migrate` once from a trusted machine, then `npm run db:check`. The check only reads the project's migration ledger. Use the repository migrator consistently. A separately managed Supabase CLI history cannot replace this ledger. Production startup verifies migrations without applying them. Local development still migrates automatically.
4. Use a test business with a private PIN. Never expose the fixed PIN from local demo fixtures. Do not point preview deployments at production data.

## Cloud Run release

These steps create billable resources and publish an internet-accessible API. Review pricing and project permissions before deploying. Use a dedicated project and service. Set billing alerts. The instance limit does not cap all costs.

1. Authenticate the Google Cloud CLI. Enable Cloud Run, Cloud Build, Artifact Registry and Secret Manager. Set `GCP_PROJECT` and `GCP_PROJECT_NUMBER` to the project ID and number. The script defaults to Mumbai (`asia-south1`). Override `GCP_REGION` to colocate with your database.
2. Create the runtime service account `rinmukti-api@PROJECT_ID.iam.gserviceaccount.com`. Grant it access to only the two required Secret Manager secrets. Store the session pooler URI in `rinmukti-pooler` and a stable random secret (e.g. generated with `openssl rand -hex 32`) in `rinmukti-auth`. Keep secrets out of shell history, build arguments, images, Git and the dashboard.
3. Review `gcloud meta list-files-for-upload` from the repository root. Confirm the Dockerfile, all workspace manifests, API/core/db sources and migrations are present and no local environment files or user data appear. Review `bash deploy/cloud-run.sh` first. Only the explicit `bash deploy/cloud-run.sh --deploy` command publishes the service. It uses Cloud Build for Linux, injects secret references and checks `/ready`. [Cloud Run source deployment](https://cloud.google.com/run/docs/deploying-source-code) · [Service URLs](https://cloud.google.com/run/docs/triggering/https-request)
4. Check `/health` for liveness and `/ready` for database access. An unauthenticated request to `/api/owner/overview` should return 401. A failed readiness check after deployment does not roll back traffic automatically. Use the Cloud Run Revisions tab to route traffic to the previous compatible revision.

Cloud Run disables the in-process reminder and briefing timers because CPU can be suspended between requests. Manual runs are available. Automated delivery requires a separate scheduler and authenticated trigger in the scheduling milestone. Paid AI and telephony remain disconnected.

## AWS Amplify dashboard

Connect this repository to an **Amplify Gen 3** app. Select the branch containing M32 and the app root `apps/dashboard`. Keep the full repository checkout available. The build installs from the root lockfile and uses modules in `packages/core`. The Gen 3 Next.js adapter and output directory are configured in `apps/dashboard/amplify.jsonc`. Use Node 22+ during the build. [Next.js adapter](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html)

Set `RINMUKTI_API_URL` to the HTTPS origin printed by the deployment script. Optionally set `RINMUKTI_PUBLIC_URL` to a separate public API origin for receipts. These values are included in the build. Redeploy after changing them. Never set database, PIN, signing or payment secrets in Amplify.

After publishing, sign in, import a synthetic bill, open its buyer link, confirm a simulated payment and verify the balance. Check that links use the public API origin. For rollback, redeploy the last compatible Amplify build. Keep the database migration history intact.
