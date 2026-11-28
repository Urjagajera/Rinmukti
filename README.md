# Rinmukti

Collections platform for banks and NBFCs — Team Nirman, QUASAR 5.0 (PS01 FinTech).
Build plan: [MODULES.md](MODULES.md) · Planning docs: [docs/](docs)

## Requirements
- Node.js 22+
- No paid services. Without `DATABASE_URL` everything runs on a local Postgres (PGlite) stored in `.local-db/`.

## Quick start
```bash
npm install
npm test                                   # unit + database tests
npm run seed:generate                      # writes synthetic CSVs to data/generated/
npm run intake -- data/generated/portfolio_2026-11-28.csv
npm run queue                              # ranked work queue with reasons
npm run queue -- --channel field --branch AHM01 --limit 20
npm run queue -- --rescore                 # rescore all open cases (e.g. after a config change)
```

To use Supabase instead of the local database, set `DATABASE_URL` to the project's Postgres connection string
(in `.env`, never committed) and run `npm run db:migrate`.

## Layout
| Path | What |
|---|---|
| `supabase/migrations/` | Postgres schema (Supabase-compatible) |
| `packages/core` | Domain rules: SMA buckets, default rule, CSV validation |
| `packages/db` | Database access, migrations, case intake |
| `packages/seed` | Synthetic Gujarat loan portfolio generator (all people and numbers fictional) |

## M1 guarantees (case intake)
- Exactly one case per loan account — enforced in code and by a unique constraint.
- Account numbers normalised (`ln-0010 0001` = `LN00100001`), so format variants never create duplicates.
- Invalid rows and repeats inside a file are rejected with a reason and stored for review.
- Re-uploading a file creates nothing new and is flagged as a repeat.
- Older snapshots never overwrite newer data.
- Intake never marks a case paid or closed, and never changes one that is — only a confirmed payment may.
- Whole file applies in one transaction.

## M2 risk score, channel and work queue
- **Risk score (0-100)**, rule-based and fully explained: every point comes from a named reason
  (days past due by RBI bucket, missed EMIs, time since last payment, early delinquency; broken promises and
  borrower sentiment are wired in for later modules). Bands: HIGH >= 60, MEDIUM >= 35.
- **Channel:** HIGH risk goes to field agents. SMA-2 and NPA accounts always go to the field (policy, configurable).
  LOW goes to digital self-cure. MEDIUM goes to the field when overdue is at least Rs 25,000, otherwise digital first.
- **Priority** = risk + urgency (about to roll into SMA-1/SMA-2, or within 5 days of NPA) + exposure (overdue amount,
  log scale, max 15). The queue is sorted by priority.
- Weights, bands and thresholds live in `app_settings.risk_config`, so they change without a code change.
- Every scoring run is stored in `case_scores` with inputs and reasons (audit trail and data for the learning loop).
- Intake scores every new or updated case in the same transaction; paid and closed cases are never rescored.
