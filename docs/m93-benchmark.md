# M93 · Late-payment benchmark

**Status — prepared, awaiting hosted Colab results.** The existing rules remain active. No model has been selected or deployed.

## Run the experiment

1. From the repository root, run `npm run seed:benchmark` once. This deterministically regenerates the M92 full preset with seed 92001 in memory, computes rule inputs and writes `data/generated/Rinmukti_M93.jsonl.gz`. Keep the file outside Git. The command refuses to overwrite an existing file. A matching existing copy can be reused.
2. Open [Rinmukti_M93.ipynb](../notebooks/Rinmukti_M93.ipynb) in [Google Colab](https://colab.research.google.com/). Choose a fresh hosted Python CPU runtime. Use the hosted runtime for all fitting. No cloud credentials or real invoices are needed.
3. Set `ALLOW_HOSTED_TRAINING = True` in the notebook and run all cells. Upload the M93 gzip file when prompted. The notebook checks the uncompressed SHA-256 digest before fitting. The M92 archive belongs to the earlier exploratory notebook.
4. Save `M93-results.zip`. Review `environment.txt` for installed versions and `decision.json` for skipped libraries, timings, thresholds and the decision. Publish both holdouts and failures with the commit and seed. Keep fitted models out of production.

Local checks without fitting are `npm run typecheck` and `npm test -- packages/seed/test/trade.test.ts packages/seed/test/benchmark.test.ts`. The full suite, M81 model tests and prediction comparison script include fitting and are outside this local workflow.

## What is fixed

- [M92 partitions and exclusions](trade-dataset.md) apply unchanged. There are 41,160 training, 13,720 tuning, 13,531 later and 17,218 unseen-business examples. Only the 12 named M92 predictors enter the new models. The CLI checks the M54 checkpoint date and unpaid amount for every row. No reminders are simulated.
- The same bills receive a last-payment prediction, current rule output and shared M81 baseline. Rule alerts use the actual non-low band. The shared baseline uses the original TypeScript feature extractor and a vectorized Python translation of its 1,500 gradient updates, with rules fallback for missing history. Floating-point results may differ from the original implementation. The M81 tuning fallback is 0.5.
- Compare logistic regression, a decision tree, random forest and available pinned CPU versions of XGBoost and LightGBM. Require 30 examples of each class. For each candidate select the lowest threshold with at most 10% wrong warnings on tuning data. Choose the eligible candidate with highest tuning recall, breaking ties by declaration order. If none qualifies, keep the rules. Never choose based on test scores.
- The selected candidate must pass on **both** holdouts. Require at least five percentage points more late bills caught than rules, a positive lower endpoint for the paired 95% recall-gain interval (2,000 whole-seller bootstrap draws), and no increase in the proportion of warnings that are wrong. This retains the M81 decision criteria while using seller clusters. A synthetic pass alone never enables M94.

## Read the report

`metrics.csv` separates all bills, no previous payments and established buyers. For each group compare sample size, late count, fallback count, precision, false warnings, recall, F1, PR-AUC, average precision and late rupees flagged. Rupees represent open balance at the checkpoint, with no assumption about recovery. Hard decisions include fallbacks. Continuous metrics use finite scores only (see scored count). M81 has no continuous score for new buyers. When a candidate has no qualifying threshold, its hard decisions use rules and its score metrics still describe that candidate.

`calibration.csv` records mean scores and observed frequencies by quantile. Check these and the Brier score before interpreting any model probability. `delay.csv` reports mean and median absolute date error on settled examples only. Last-payment and rule date guesses default to the due day for buyers with no paid history. Unknown dates are counted separately.

[M74](prediction-report.md) measured 72.6% rules recall against 67.6% for the last-payment guess. [M81](model-decision.md) measured 95.5% for rules against 96.5% for its shared model, which had more wrong warnings. Those samples differ from M92. Only the matched M93 rules are the comparator for this decision.
