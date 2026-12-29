# M92 · Synthetic trade credit dataset v2

Use this dataset to test whether an early warning can improve on existing rules. All records, identity checks and outcomes are fictional. The distribution deliberately includes many late payers. It cannot establish real-world accuracy, justify credit decisions or identify fraud.

## Generate a copy

From the repository root with dependencies installed, run either preset. No database, network or service keys are needed.

```sh
npm run seed:trade
npm run seed:trade -- --preset full --seed 92001
npm test -- packages/seed/test/trade.test.ts
```

The default seed is 92001. The smoke preset creates 5 sellers, 50 buyers and 1,000 invoices. Full creates 100 sellers, 5,000 buyers and 100,000 invoices. Files go under the ignored directory `data/generated/trade-v2-<preset>-<seed>/`. The generator refuses to overwrite an existing directory. For a second run, add `--out data/generated/repeat` after the npm argument separator. Use a new directory for each run. Never commit generated records.

Compare `manifest.json` across repeats. It includes the design, per-file SHA-256 digests and row counts, coverage, exclusions and accounting totals. For seed 92001 the SHA-256 of the full manifest is `f7dca12dfa9da76bd5247882313de35c86b8a73b925c939cac1937dd4e825a96`. The smoke manifest is `46e68c5b02b0258ebaaa2a5b23fde11e856a7fd191b61a888a4ccc38762d47c2`. Bump the version for changes to the data or split rules. The M69, M74 and M81 scripts and fixtures are independent.

## How to read the files

Each JSONL line is one record. All money is integer paise and dates are ISO calendar days. Always join on the full key (seller, buyer, invoice) and validate the split before matching labels. Keep keys out of model inputs.

| File | Fields and use |
| --- | --- |
| sellers | Fictional seller key, sector and unseen flag. The generator varies ticket sizes, terms and periods of stress. |
| buyers | Seller and buyer keys. New buyers have two bills each. Other buyers have 22. |
| invoices | Full key, issued, due and original amount. |
| events | Full key and zero-based sequence within the invoice, on, action, balance after the event and allocation. A paid event has a unique payment key and one allocation. Plans can be approved or cancelled. Disputes can be opened and resolved. Promises have a promisedFor date and may be broken. Only payments change money. |
| features | Full key, split, day and a nested features object. Only the nested object is a candidate model input. |
| labels | Full key, split, late and signed delay in days. Delay is null when unpaid at the split boundary. Use only observed delays for regression. |
| exclusions | Full key and first applicable reason for skipping an invoice. |
| review | Five fictional evidence cases per seller, with simulated outcomes for branches, corrected typos, shared contacts, repeated payment references and unmatched proof. These fixtures never move ledger money. |
| truth | Buyer habit or expected review scenario, for fixture tests only. Keep this and review out of training and scoring. There is no fraud label. |

The ten simulated patterns cover reliable, habitually late, seasonal, stressed, partial-payment, dispute-heavy, broken-promise, new, deteriorating and high-exposure buyers. Random shocks and seller-specific business mix create variation. A review flag has no effect on payment labels.

## Frozen evaluation protocol

The 30-month ledger runs from 1 January 2024 through 30 June 2026. Freeze the published seed and partitions before tuning. Reserve sellers 81–100 entirely for unseen-business testing (seller 5 in smoke). For remaining sellers, use checkpoints before July 2025 for training, July–December 2025 for tuning and January–June 2026 for later testing. Keep both test sets untouched until selection ends. Unseen businesses have their own earlier history available at each checkpoint.

Use the M54 defaults frozen for v2. Check at the start of the later of seven days before due or the day after issue. Only earlier events and previously issued bills for that buyer may contribute. The nested features are original amount, outstanding, termDays, partPayments, approvedPlan, prior paid count, exposure on other open invoices, other overdue count, broken promises on other bills, lastDelay, lateShare and relativeSize against the prior mean. The last three are null when no paid history exists. Keep missing values distinct from zero.

A bill is late if a balance remains after the due day plus three grace days. The live overdue rule stays unchanged. Exclude bills whose grace window has not closed, including quick payers. Exclude outcomes spanning a training or tuning cutoff. Also exclude bills settled before the check and disputes still open at the applicable cutoff. Full events contain later facts, so truncate them before any independent replay.

| Full split | Eligible | Late | Late share | No paid history | Delay unknown |
| --- | ---: | ---: | ---: | ---: | ---: |
| Train | 41,160 | 27,565 | 66.97% | 4,499 | 2,712 |
| Tune | 13,720 | 9,859 | 71.86% | 121 | 1,428 |
| Later test | 13,531 | 9,567 | 70.70% | 146 | 1,465 |
| Unseen test | 17,218 | 11,919 | 69.22% | 1,200 | 999 |

Of 100,000 invoices, 85,629 qualify. Exclusions comprise 2,923 undecided, 1,722 crossing a cutoff, 8,413 paid before the checkpoint and 1,313 disputed. The ledger has 175,454 events and 110,621 distinct payments. In paise, 747,576,221,200 billed equals 689,689,231,872 allocated plus 57,886,989,328 outstanding.

## Train in hosted Colab

Open [Rinmukti_Training.ipynb](../notebooks/Rinmukti_Training.ipynb) in [Google Colab](https://colab.research.google.com/). Choose a hosted Python runtime, set `ALLOW_HOSTED_TRAINING = True` in the first code cell, run all cells and upload `Rinmukti_M92.zip`. Never upload production data. This version accepts only the frozen full dataset with seed 92001.

To recreate the upload after generating the full preset, run these commands from the project root with a fresh archive filename.

```sh
cd data/generated/trade-v2-full-92001
zip ../Rinmukti_M92.zip manifest.json features.jsonl labels.jsonl
```

The notebook exports research models and holdout metrics for comparison with the last-payment baseline. It does not replace the M93 benchmark against the existing rules and M81 model. For local generator checks without fitting models, use `npm test -- packages/seed/test/trade.test.ts`. The wider seed suite includes M81 training tests.
