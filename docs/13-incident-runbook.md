# Incident runbook

For the person who gets the alert emails. One problem is one incident with a number, however often it is seen. You get one email when it starts and one when it ends.

## Before the pilot

1. **Choose one responder and one backup.** Write their names in your team notes, not here.
2. Set `ALERT_EMAIL` on the API to the responder's address. It needs `EMAIL_PROVIDER`. Without it, problems are only written to the server log.
3. Set `MONITOR_SECRET` (`openssl rand -hex 32`), different from every other secret. It can check and acknowledge. It cannot start reminders or read records.
4. **Check from outside too.** A server that is down cannot report itself. Run the command below every 10 minutes from another service, such as a scheduled job that emails you when a command fails. Exit code 1 means someone should look.

```bash
MONITOR_SECRET=… npm run monitor -- --api https://api.example.org --dashboard https://app.example.org
```

## When an alert arrives

1. Say you are on it. The first name stays, so two people do not both start.

```bash
MONITOR_SECRET=… npm run monitor -- --api https://api.example.org --ack 3 --by "Your name"
```

2. Find the part below and follow its steps.
3. Wait for the recovery email. It comes after 5 healthy minutes and gives the length of the incident.
4. Note the cause and what you changed.

**Do not** edit bills, payments or reminders in the database to make an alert go away. Work that was missed runs by itself afterwards, and nothing is sent or recorded twice.

## What is watched

| Part | Alert when | Not a problem |
|---|---|---|
| Scheduled reminders | Over 2 minutes late, failed or stuck, for 5 minutes more. With the local timer, one reminder interval longer | `REMINDERS_SCHEDULE=off`, or no scheduler |
| Daily briefings | The same, for 5 minutes | No scheduler |
| Payment confirmations | For 15 minutes the gateway has not answered about a link, or holds money it has not taken | A buyer who opened the payment page and left |
| Reminder emails | The last 3 emails were all refused, or their result is unknown | One bad address. A bounce |
| Phone calls | The last 3 calls were all refused by the provider, or their result is unknown | Busy or unanswered |
| Provider budget | 90% of a daily or total limit is used | Paid providers switched off |
| Backups | The last checked backup is over 26 hours old | No backup was ever made |

### Scheduled reminders

1. Open `<API address>/ready`. If it is not `{"ok":true}`, fix the API or database first.
2. Look at the scheduler rows with the [query in the deployment guide](../deploy/README.md#check-execution). `next_due` in the past: ticks are not arriving. `failures` above 0: the job runs but fails. `lease_until` in the past: a worker stopped half way, and the next tick takes over.
3. Ticks not arriving: check Supabase Cron, both copies of the scheduler secret and the API address in Vault.
4. Running but failing: restart the API and watch one tick. If one business fails, the others still go out.
5. To stop contact with buyers while you look, set `REMINDERS_SCHEDULE=off`. The alert closes as "switched off".

### Daily briefings

The same steps. Owners can save a briefing themselves meanwhile.

### Payment confirmations

1. Check the payment company's status page, then its dashboard for the payment.
2. Test the keys: a changed or revoked key gives the same alert.
3. "Authorized" payments: capture or release them in the payment company's dashboard. The app records the payment once it is captured.
4. **Never mark the bill paid by hand, and never ask the buyer to pay again.** The app asks again before each reminder run and when the buyer opens their page.

### Reminder emails

1. In the email provider's dashboard, check for a revoked key, an unverified sender or a sending limit.
2. After the fix, the next accepted email closes the incident. Until one is due, it stays open.
3. Under Payments and reminders, use **Send again** only where it is offered. An email with an unknown result may have arrived.

### Phone calls

Check the provider's console for balance, a blocked number or a suspended account. Do not repeat a call whose result is unknown: the phone may have rung.

### Provider budget

Look for repeated or unexpected requests before raising a limit. A daily limit starts again at midnight India time.

### Backups

No checked backup for more than 26 hours. Run `npm run data -- backup` and read what it says. If the tables do not match, keep the older backups and find out why before anything else. See the [records runbook](14-records-runbook.md).

## Drills

Repeat before the pilot and after changing the scheduler: stop the scheduler, wait for the alert, acknowledge it, start it again and check that nothing went out twice.

| Date | What was stopped | Alert | Recovery notice | Sent twice | Responder |
|---|---|---|---|---|---|
| 26 Dec 2026, local copy of the demo data, one-minute reminders | The scheduler | 7 min 27 s after stopping | 5 min 3 s after restarting | No reminders or payments | Run by script. A person should repeat it before the pilot |

Alerts went to the server log in this drill, not to an email address.
