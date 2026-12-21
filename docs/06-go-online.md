# Going online for Round 2 (free plans only)

Three parts: **Supabase** (database), **Render** (API server, buyer payment pages), **Vercel** (owner dashboard).
Team members create the accounts and type in the secrets themselves. Never commit `.env`.

Checked on 19 Dec 2026 on a copy of the repo without the lender files: typecheck, 78 tests, dashboard production
build, and all migrations on a fresh PostgreSQL 18. Not yet tried on Supabase, Render or Vercel.

## Before you start
1. Remove the lender files (`git rm` command given in the M13 work). Until then the dashboard build and a fresh
   database setup both fail.
2. Commit and push. Render and Vercel build from GitHub.

## 1. Database: Supabase
1. Create a project in the region closest to you and keep the database password safe.
2. Copy the **Session pooler** connection string and add `?uselibpqcompat=true&sslmode=require` at the end.
   (Plain `sslmode=require` makes the Node driver also check the certificate chain, which may be refused.)
3. Put it in your own `.env` as `DATABASE_URL`. Also set `PUBLIC_BASE_URL` to the Render address once you have it.

## 2. API: Render web service
| Setting | Value |
|---|---|
| Root directory | leave empty (repo root) |
| Build command | `npm install` |
| Start command | `npm run api` |
| Health check path | `/health` |

| Environment variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22` |
| `DATABASE_URL` | the Supabase string |
| `AUTH_SECRET` | at least 32 random characters |
| `PUBLIC_BASE_URL` | the service's own https address |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay **test** keys; leave out to use the simulated gateway |

The server applies the migrations when it starts. Open `<address>/health`: it should answer `{"ok":true,...}`.

For Razorpay test mode, register `<address>/webhooks/razorpay` as a webhook in the Razorpay test dashboard.

## 3. Demo data (from your computer)
With `DATABASE_URL` and `PUBLIC_BASE_URL` set in `.env`, choose your own PIN (2468 is public in this repo):
```bash
npm run owner:demo -- --pin <your PIN> --simulate-payments 3
```

## 4. Dashboard: Vercel
Import the repo, set the root directory to `apps/dashboard`, and add `RINMUKTI_API_URL` = the Render address.

## 5. Check it on a phone, not on the same Wi-Fi
- [ ] Sign in, open every page.
- [ ] Open a buyer link from Payments & reminders, pay with the test gateway, see the receipt.
- [ ] The invoice shows as paid on the dashboard.
- [ ] Upload a small CSV.

## Limits of the free plans
- Render stops a free service after 15 minutes without visits, and the next visit takes about a minute
  (https://render.com/docs/free). Open the API address a few minutes before judging. Scheduled reminders also stop
  while it sleeps; "Send due reminders now" still works.
- Supabase pauses a free project after about a week without use
  (https://supabase.com/docs/guides/platform/free-project-pausing). Open the app every few days until 9 January.
- Wrong PINs: after 10 wrong tries for a business code, sign-in waits up to 10 minutes.
