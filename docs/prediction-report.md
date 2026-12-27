# Does the warning beat a simple guess?

Every bill is judged 7 days before it was due, with only what was known by then, and compared with what happened. The simple guess is: this buyer pays as late as last time. Both judge the same bills.

**These bills are generated, with built-in payment habits.** The figures show that the method works. They say nothing about how accurate it is for a real business.

| 4,654 generated bills, 2,227 of them late | Rinmukti | Same as last time |
|---|---:|---:|
| Late bills it warned about (recall) | 72.6% (1,616 of 2,227) | 67.6% (1,505 of 2,227) |
| Late bills it missed | 611 | 722 |
| Warnings that were right (precision) | 89.2% (1,616 of 1,811) | 90.3% (1,505 of 1,666) |
| Warnings that were wrong | 10.8% (195 of 1,811) | 9.7% (161 of 1,666) |
| Typical error in the payment date, 3,534 bills | 3 days | 3 days |

Leaving out buyers with nothing paid yet, about whom neither method knows anything, Rinmukti caught 90.5% (1,616 of 1,786) of the late bills and the guess 84.3% (1,505 of 1,786). Of the 903 bills from such new buyers, 441 were late.

## How it was made

| | |
|---|---|
| Command | `npm run prediction:report` |
| Rules last changed | ebbf55d, 2026-12-25 (`packages/core/src/invoices.ts`) |
| Bills | 20 made-up businesses with 40 buyers each, seeds 1001 to 1020, as of 2026-12-25 |
| Of 5,841 bills | 4,654 judged; 0 already paid on the day of the check; 0 disputed or written off; 1,187 not yet decided on the last day |
| Late | Paid more than 3 days after the due date, or still unpaid after that |
| Warning | Watch (score 30 or more, or expected more than 3 days late) or Likely late (score 55 or more) |
| Typical error | The middle one of all errors, on bills that were paid and had an earlier paid bill |

The seeds were fixed before the first run and are the same for every method we compare. The score is points, not a percentage: 60 does not mean 60% likely to be late.
