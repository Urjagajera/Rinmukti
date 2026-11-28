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
