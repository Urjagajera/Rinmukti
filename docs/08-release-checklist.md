# M48 release checklist

A local pass is not a deployed release. Fill in the hosted column only from a run against the hosted demo.

## Local rehearsal · 24 December 2026

Branch `feat/m40-m48`, on the commit that adds this file. All providers simulated, disposable databases.

| Check | Command | Result |
|---|---|---|
| Unit, database and API tests | `npm test` | 279 passed |
| Typecheck, API and dashboard | `npm run typecheck`, `npm run typecheck -w @rinmukti/dashboard` | Passed |
| Collection journey in two browsers | `python scripts/collections_browser.py` | Passed |
| API image with PostgreSQL 17 | `npm run test:hosting` | Passed |
| Amplify build and packaged login | `npm run test:amplify` | Passed |
| Offline settings | `npm run release:check` | Passed with warnings |
| 12 pages in 3 languages at 360, 390 and 1280 px | By hand in the browser | No sideways scrolling |

Covered by the tests above: sign-in and its limits, duplicate import, payment replay, opt-out, settlement, business isolation, and a bill total corrected while a payment link is open.

## Before deploying

- [ ] Merge the release branch and note the commit.
- [ ] Back up the hosted database, then `npm run db:migrate` and `npm run db:check`. M44 and M46 add migrations `20261231000006` and `20261231000007`.
- [ ] Prepare one demo business with a private PIN. Never use the public demo PIN.
- [ ] Leave `ALLOW_REGISTRATION` unset unless judges should register businesses.
- [ ] A fluent Hindi and a fluent Gujarati speaker review `apps/dashboard/lib/i18n.ts`.

## Hosted demo

| Item | Value |
|---|---|
| Commit | Pending |
| API and dashboard addresses | Pending |
| `npm run release:probe` | Pending |
| Sign-in, duplicate import, payment replay, opt-out, settlement | Pending |
| Provider modes shown under Settings → Connections | Pending |
| Supabase Cron | Pending |

## Rollback

1. **API:** in Cloud Run, send traffic back to the previous revision.
2. **Dashboard:** in Amplify, redeploy the last good build.
3. **Database:** keep the migrations. M44 adds one table and M46 two columns, which the earlier code ignores.

After an API rollback to a version before M46, a PIN reset no longer signs out other devices.
