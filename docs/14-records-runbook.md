# Records runbook: backup, recovery and deletion

For whoever runs the server. Owners see their part under **Settings → Your records**.

## Our rules

These are proposals the code follows today. The team should confirm them before the pilot, with a lawyer for the last two.

| Rule | Value | Where |
|---|---|---|
| Most work we may lose | 24 hours: one backup a day | Alert after 26 hours without one |
| Time to be running again | 1 hour | The drill below took minutes; most of the hour is for a person to notice and check |
| Backups are kept | 30 days, then removed after the next good one | `BACKUPS_KEPT_DAYS` |
| Wait before a deletion | 14 days, any owner can cancel | `DELETION_WAIT_DAYS` |
| Kept after a deletion | The change history, the business code and the proof of deletion | See [Deletion](#deletion) |

## What is stored

`packages/db/src/businessData.ts` lists every table that belongs to one business. The download, the count before a deletion and the deletion read that one list, and a test fails if a new table is missing from it.

| Kind | Tables | Downloaded | Deleted |
|---|---|---|---|
| Bills and buyers | invoices, buyers, scores, imports and rejected rows | Yes | Yes |
| Payments | cash and bank, online payments with receipts, payment links, allocations | Yes | Yes |
| Proof files | delivery_evidence, with the files | Yes, in `proof/` | Yes |
| Collection work | reminders, messages, delivery events, calls, promises, installments, disputes, practice WhatsApp | Yes | Yes |
| Business settings | rules, cash entries, briefings, team, stopped addresses | Yes | Yes |
| Access | sign-ins, invites, buyer codes, file layouts, read notices | No: they open something or mean nothing outside | Yes |
| Payment company messages | gateway_events | No: the payments are there | Yes |
| Change history | audit_log | Yes, this business's entries | **No** |
| Service | scheduler, incidents, provider spending, backups | No | No: no business in it |

PINs, codes and private links are never in a download. A backup has everything, so it is encrypted.

## Backups

Set `BACKUP_PASSPHRASE` once (16 characters or more). **Keep a copy in a password manager.** Without it no backup opens, and nobody can reset it.

```bash
npm run data -- backup
```

This reads every table at one moment, encrypts it, brings it back into a throwaway database, and compares every row, the totals and the change history. Only a backup that matched is saved and recorded, and its time is what owners see. Run it daily, and copy `.backups/` somewhere that would survive losing this machine **together with** `deleted-businesses.json`.

Nothing runs it for you yet. Once the first backup is recorded, the [monitor](13-incident-runbook.md) alerts when 26 hours pass without another.

To test an old file without touching any database:

```bash
npm run data -- check .backups/<file>
```

## Bring records back

1. Stop the API and the scheduler, so nothing is written to the old database.
2. Make a **new, empty** database. The tool refuses one that has records.
3. Set `RESTORE_DATABASE_URL` to it and run:

   ```bash
   npm run data -- restore .backups/<file>
   ```

   It is all or nothing. A cut-off or changed file, a wrong passphrase or a lost connection leaves the database without records, and you can try again.
4. Compare the bills, outstanding amount and receipts it prints with what you expect.
5. Point `DATABASE_URL` at the new database and start the API. **Reminders, emails and calls stay paused**, and owners see why on Overview. Everyone signs in again, and open invites and buyer codes have ended.
6. Find what happened after the backup. In the payment company's dashboard, look for payments since the recovery point: links made before it are asked about automatically, later ones are unknown to us and must be entered by hand. Ask owners to add what they recorded since.
7. A PIN, a removed team member or a changed buyer address since the backup is back to the old value. Tell the owners to check Team, and to change the PIN if they had changed it because someone knew it.
8. When the records are right:

   ```bash
   npm run data -- release --by "<your name>"
   ```

   Everything that was due by today is closed without sending, because it may have gone out before the failure. Later steps go out as planned.

The database user must be allowed to set `session_replication_role`. If not, the restore stops with "permission denied" and keeps nothing. We have not tried this on Supabase yet: do it in an empty Supabase project before the pilot.

## Deletion

The owner who registered asks under **Settings → Your records**, with the PIN and business code, after downloading the records. Any owner can cancel during the 14 days. Then an operator carries it out:

```bash
npm run data -- deletions
```

```bash
npm run data -- delete <request> --code <business code>
```

The first only counts what would go. The second refuses while the owner can still cancel, without a backup from the last 24 hours, during a call, or while a payment is unconfirmed. It stops open payment links at the payment company first. **Never rehearse on production**: restore a backup somewhere else and use that.

What stays, and why:

- **The change history.** Each entry seals the one before it, for all businesses together, so removing some would break the proof for everyone. It has bill numbers, amounts, notes and team names. If this is not acceptable for personal data, the log must first be split per business.
- **An empty entry with the business code**, so nobody else can take the code and old history cannot be read as theirs.
- **Backups made before**, for up to 30 days. `deleted-businesses.json` beside them makes a restore delete the business again.
- **What providers hold.** The owner asks them directly.

## Drills

Repeat before the pilot, on the hosted project, by a person.

| Date | From, to | Rows | Restore took | Result |
|---|---|---|---|---|
| 26 Dec 2026 | Local demo copy to a local folder | 2,075 | 1.7 s | Every table matched: 308 bills, ₹99,04,960 outstanding, 7 receipts, history intact |
| 26 Dec 2026 | Same file to Postgres 17 | 2,075 | 2.2 s | Matched. Paused until released: 20 due reminders, 1 waiting email and 1 call closed, not sent |
| 26 Dec 2026 | Postgres 17 to a second Postgres 17, after one of 11 businesses was deleted | 2,080 | 1.8 s | Matched, then the deletion was repeated. The other 10 stayed |
| 26 Dec 2026 | Postgres user without the right to pause triggers | 2,075 | - | Refused, nothing kept. Worked after the right was given |

The demo copy has no proof files. The tests compare those byte by byte.
