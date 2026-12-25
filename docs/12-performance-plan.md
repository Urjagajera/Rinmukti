# M68–M71 · Keeping collections fast as a business grows

[Claim work](../MODULES.md#product-roadmap) · [Owner tasks](10-product-direction.md#the-shared-test) · [Local setup](06-team-plan.md#run-the-baseline) · [PR checks](11-product-milestones.md#pr-evidence)

> I have five years of bills. Can I open today’s list, see who needs a call and trust that yesterday’s payment stopped the reminder?

Time the owner’s journey from opening the dashboard to seeing an accurate, actionable list. Repeat while an import or scheduled run is in progress. Verify the balance, reason and next action against the ledger. A faster result with an incorrect amount or duplicate contact fails the test.

All four milestones are proposed. Claim a row with your handle and branch in MODULES.md. M68 and M69 can start together. Agree on fixture IDs and expected results first. M70 and M71 are conditional. Record a decision to stop in the tracker if the evidence supports keeping TypeScript. Owners should never have to choose a runtime or configure performance settings.

## Evidence so far

An isolated local prototype on the M54 development snapshot used synthetic data. These figures describe two TypeScript versions. The prototype is outside this planning change. Repeat the baseline on the commit you intend to change.

| Task | Original | Prototype | What was timed |
|---|---:|---:|---|
| Score 65 open bills and replan reminders | 583 queries | 146 queries | Wrapped DB calls per run |
| Same operation on in-memory PGlite | 86.1–91.0 ms | 38.3–38.6 ms | Range of two five-run medians each |
| Replay 3,000 bills for 100 buyers | 116.82 ms | 66.81 ms | Median of seven runs per version |
| Replay 3,000 bills for 10 buyers | 785.65 ms | 86.12 ms | Same test with longer buyer histories |

All 374 reminder records matched on invoice, tone, offset, date and status. Replay matched on 24 small cases and the timed fixtures. These tests did not measure Rust, hosted PostgreSQL, simultaneous users or browser load time. The targets below are proposed review criteria. Agree on them before testing and document any revisions.

## M68

**Reduce the wait after importing bills** · Start with M9. Replay work depends on M54 landing.

**First PR** — Add a repeatable comparison around `scoreOpenInvoices` in [invoices.ts](../packages/db/src/invoices.ts) and `planInvoiceReminders` in [reminders.ts](../packages/db/src/reminders.ts). Use [the seed generator](../packages/seed/src/invoices.ts) with 40 buyers, seed 42 and 2026-12-24. Import once into a fresh migrated PGlite database. Record bill counts, then time repeated scoring separately from import. Count queries inside transactions. Compare normalized reminder rows and return counts against the original on identical starting data.

**Implementation** — Keep the existing seller scope and transaction. Try batches of 250 invoices. Cancel obsolete planned rows in one statement and upsert desired steps in another per batch. Include invoices with zero steps. Keep sent history intact. In a separate PR after M54, group and sort bills once per buyer in `packages/core/src/predictionCheck.ts`. Reuse payment lookups and date boundaries. Apply the configured history window only to scoring. Preserve the full eligible history for the last-payment comparison.

**Acceptance checks**

- [ ] Reproduce at least 70% fewer scoring and planning queries on the small fixture. Report time and peak memory separately. Check 0, 1, 249, 250, 251 and 501 open bills.
- [ ] Extend [reminder tests](../packages/db/test/reminders.test.ts) and [invoice tests](../packages/db/test/invoices.test.ts) for due-date edits, removed steps, statutory reminders, paid and disputed bills, retries, two sellers and a failure midway through a batch. Verify rollback and no duplicate sends.
- [ ] Compare every replay result, including reasons and exclusions, across shuffled input, same-day ties, partial payments, changed history windows and missing history. Later payments must never influence an earlier prediction.

**Handoff** — Give M69 the baseline and candidate commits, runnable fixture command and results. Keep the two changes independently revertible.

## M69

**Find the first point where the owner has to wait** · Build fixtures now. Compare against M68 when available.

**First PR** — Add a deterministic runner under `scripts/` and a documented command for a small smoke test and a separate full run. Generate 10,000, 50,000 and 100,000 bills per business. Test both many small buyers and a few repeat buyers. Include a second seller, paid history, open balances, promises, disputes and partial payments. Save expected totals and an ordered list of expected follow-ups. Use disposable databases, fake delivery and mock payments. Disable background timers and invoke scheduled work explicitly.

**Acceptance checks**

- [ ] Run import, scoring, scheduler, dashboard, buyer lookup and M54 replay separately. Then open the dashboard during import and race a scheduled run against a manual run and a payment. Confirm isolation, accurate balances, opt-outs and zero duplicate contacts.
- [ ] Compare the same workloads on local PGlite and isolated staging PostgreSQL when available. Label pending environments. Record commit, seed, CPU, memory limit, runtime versions, region, concurrency, warm-up and sample count. Capture DB calls, DB time, CPU profile, peak memory, errors and elapsed time. Separate cold starts from warm requests.
- [ ] For interactive tasks, collect at least 100 warm observations per scenario. Report median and p95, the time within which 95% finish. Proposed target at 50,000 bills is a usable action list within 2 seconds at p95 on the recorded test device and network. For long jobs report individual durations, throughput and whether the next scheduled run overlaps.
- [ ] Publish a sanitized comparison in the PR. Identify the slowest step with a trace. If database waits dominate, investigate query plans and indexes. If rendering dominates, measure payload size and list rendering. Repeat after fixing the cause.

**Handoff** — Share timings and alert candidates with M62. Proceed to M70 only if an owner task or job misses its target and a repeatable CPU-heavy calculation accounts for at least 30% of elapsed time. Otherwise record the finding and defer Rust.

## M70

**Test whether Rust earns its added complexity** · Requires M69 evidence.

**First PR** — Select one measured pure function, such as prediction replay. Freeze its TypeScript inputs and expected outputs as synthetic fixtures. Define integer paise, date cutoffs, stable ordering, rounding, optional fields and error handling. Build a benchmark-only Rust implementation under `experiments/` with a pinned toolchain and lockfile. Keep the usual Node build and deployment working without Rust.

**Acceptance checks**

- [ ] Compare exact outputs with optimized TypeScript on M68 edge cases, randomized seeded cases and all M69 sizes. Include invalid inputs, large amounts and dense buyer histories. Record mismatches and stop promotion if any remain.
- [ ] Alternate runs on identical hardware and limits. Time the calculation alone and the complete affected workflow including serialization, copying, startup and the proposed Node boundary. Compare p95 for interactive work or median job duration for batch work. Include memory, build time, binary size and operating cost.
- [ ] Proposed promotion threshold is at least 20% lower end-to-end time at both 50,000 and 100,000 bills in two independent runs, with identical results, no new errors and memory within the hosting limit. Check the small fixture for regressions too.

**Handoff** — Write a decision record with commands, results, maintenance owner, supported platforms and fallback design. If the threshold is missed or maintenance is impractical, retain TypeScript and mark M71 deferred. No production rollout belongs in this experiment.

## M71

**Release one calculation safely** · Requires a positive M70 decision and monitoring.

**First PR** — Keep a single TypeScript interface and the existing implementation. Put the chosen Rust path behind a server-only switch that defaults off. Build and test the deployment artifact against the target runtime in [the hosting guide](../deploy/README.md). Keep database writes, authorization, payments and message delivery in the existing application. Pass only the minimum calculation inputs across the boundary.

**Acceptance checks**

- [ ] Exercise disabled mode, missing binary, incompatible version, malformed output, timeout and process failure. Isolate crashes and bound execution time. Fall back once to TypeScript before any write. If both fail, preserve the prior state and show a clear retry action.
- [ ] In staging, compare both outputs without applying the second result. Log aggregate timings, mismatches and fallbacks without invoice or buyer data. Repeat M69 and the shared owner journey. Require zero mismatches and retained M70 gains before enabling a small pilot.
- [ ] With M62, define who watches the pilot and where alerts go. Disable immediately on a mismatch, duplicate action or crash. Rehearse switching back and restoring the prior deployment. Verify balances, pending reminders and receipts after rollback.

**Handoff** — Publish the rollout decision, tested rollback steps and operational owner. Expand only after pilot review. Record the actual change in time to reach the action list or finish the affected job, along with any remaining delays.
