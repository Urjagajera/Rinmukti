# How many bills can Rinmukti hold?

M69. Measured on 28 December 2026 with `npm run scale`. All bills are made up.

**Short answer:** with 50,000 bills, Today opens in about a third of a second, and every amount is still exact. The slowest things were the import and the Buyers list. Both are fixed. A faster language (M70 and M71) is not needed.

## What was slow, and what changed

| | Bills | Before | After |
|---|---:|---:|---:|
| Import a register | 10,000 | 15 s, 42,462 database calls | 1.7 s, 189 calls |
| Open **Buyers** | 50,000 | 4.0 s | 0.07 s |

- **Import.** Each bill was saved with about four separate database calls. Bills are now saved in groups of 250 ([M68](features.md#m68-many-bills-at-a-time)). The number of calls matters most online, where every call travels to the database and back.
- **Buyers.** To show what each buyer paid in the last 90 days, the database read every payment again for every buyer. It now adds them up once.

## Times now

The middle time of repeated visits, in milliseconds. In brackets, the time 95 of 100 visits stay within.

| | 10,000 bills, 200 buyers | 50,000 bills, 1,000 buyers | 50,000 bills, 20 buyers | 100,000 bills, 2,000 buyers |
|---|---:|---:|---:|---:|
| Import, slowest file | 1,734 | 4,108 | 2,939 | 7,688 |
| Score every open bill and plan reminders | 147 | 823 | 741 | 1,851 |
| **Today** | 89 (104) | 311 (324) | 301 (309) | 607 (673) |
| **Bills to collect** | 24 (29) | 82 (84) | 82 (84) | 143 (146) |
| **Buyers** | 13 (14) | 67 (73) | 40 (42) | 126 (131) |
| Open the largest buyer | 29 (38) | 109 (115) | 123 (129) | 200 (209) |
| Find a buyer by name | 6 (8) | 23 (27) | 21 (25) | 40 (44) |
| Cash | 13 (14) | 59 (65) | 58 (63) | 119 (122) |
| Cash cycle | 395 (617) | 1,855 (1,973) | 1,969 (2,247) | 4,032 (4,351) |
| Prediction check | 452 | 2,446 | 2,239 | 5,095 |
| Send the daily reminders | 558 | 2,767 | 855 | 5,105 |

An owner can send at most 4 MB at a time, about 20,000 bills, so larger registers arrive as several files. The table shows the slowest file.

**Target:** the list of what to do today within 2 seconds at 50,000 bills. Today and Bills to collect are well inside it. **Cash cycle** and **Prediction check** take about 2 seconds at that size. They are read now and then, so they were left as they are.

## What was checked

Every run compares the app with the bills themselves, and ends with an error if one of these is wrong:

- The owner sees the exact number of open bills, the amount owed and the amount overdue.
- The daily reminders are started twice at the same moment. Each buyer still gets one message.
- A buyer who asked not to be contacted gets none, and a bill paid that morning is not chased.
- Only the recorded payment changes what is owed, and a second business in the same database is not touched.

At 10,000 bills, the scores, the expected dates and every planned reminder were the same with the old and the new code, in the same order.

## Limits

- **This was one computer with the built-in database** (Ryzen 5 5600X, Node 26), not the live site. Online, the trips to the database come on top. The runner also accepts an empty Postgres on the same computer; that has not been run yet.
- The built-in database does one thing at a time. Two runs at once wait for each other here, and opening Today during a long import was not measured.
- Visits were repeated 100 times at 10,000 bills, 20 times at 50,000 and 10 times at 100,000. Prediction check was opened three times.
- The time a browser needs to draw a long list was not measured.
- The bills cover about four and a half years, and three or four in a hundred are still open. A business with far more open bills will be slower.

## Is Rust needed? (M70, M71)

The plan was to try it only if a daily task missed its target and calculation took a large part of the time. No daily task does. The two slow parts were waiting for the database, and a faster language would not have helped either of them. M70 and M71 are closed unless a later run shows otherwise.

## Repeat it

```sh
npm run scale                                              # 10,000 bills, about a minute
npm run scale -- --bills 50000 --shape few --samples 20    # twenty buyers who order all the time
```

It reads no `.env` file and refuses a database on another computer, so it cannot fill the live one with made-up bills.
