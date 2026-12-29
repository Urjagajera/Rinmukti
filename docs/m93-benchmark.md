# M93 · Late-payment benchmark

**Result, 29 December 2026: no model passed, so the rules stay.** The chosen model gave fewer wrong warnings but missed more late bills than the rules, on both held-out sets. No model is deployed. All records are made up.

## Result

The random forest was chosen on the tuning data, before the held-out sets were scored.

| Held-out set | Method | Late bills caught | Warnings that were wrong |
|---|---|---:|---:|
| Later bills (13,531) | Rules | 83.4% | 17.2% |
| | Random forest | 75.0% | 10.8% |
| Businesses never seen (17,218) | Rules | 73.0% | 18.4% |
| | Random forest | 66.1% | 12.6% |

| Condition, needed on both sets | Later bills | Unseen businesses |
|---|---|---|
| At least 5 points more late bills caught | No: 8.5 points fewer | No: 6.9 points fewer |
| 95% interval of the difference above zero | No: -9.7 to -7.3 | No: -8.5 to -5.3 |
| No more wrong warnings than the rules | Yes | Yes |

None of the other models (logistic regression, decision tree, XGBoost, LightGBM and the shared M81 model) caught more late bills than the rules on either set. [All figures](m93-results/metrics.csv) and the [recorded decision](m93-results/decision.json) are in the repository.

**An earlier exploratory run points the same way.** The M92 notebook set a lower threshold for its random forest. It caught 93.1% and 91.1% of late bills, more than the rules, but 22.5% and 23.6% of its warnings were wrong, against 17.2% and 18.4% for the rules. So one threshold misses more late bills and the other gives more wrong warnings. We did not search for a threshold in between, because choosing one from the held-out results would make them worthless.

**Where a model may help: new buyers.** The rules warned about none of the 775 late bills from buyers with no paid history at unseen businesses. The forest caught 52.1% of them, and 24.9% of those warnings were wrong. On the later set there were only 55 such bills: it caught 34.5%, and 48.6% of those warnings were wrong. This was not a question we set beforehand, so it is an idea to test on new data, not a finding.

**Two things about this run.** It used Python 3.13, and the package list shows the normal Colab environment, not the separate one the notebook builds. The pinned versions of NumPy and scikit-learn were in use. Two XGBoost packages were installed (3.4.1 and 3.0.2), so we cannot say which one ran. XGBoost was not the chosen model. The input file had the expected digest.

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
