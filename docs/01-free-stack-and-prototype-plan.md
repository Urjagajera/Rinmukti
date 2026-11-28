# Rinmukti — Free Stack & Pre-PPT Prototype Plan

Team Nirman · PS01 FinTech · Leader: Urja Gajera · Members: Khushi Undhad, Yashvi Tanna
Status: research notes for the team (not slide content). Checked 28 Nov 2026.

---

## 1. Rule: everything must cost ₹0

Each tool below was checked for a free option. "Verify" means confirm on the official page when you sign up — free tiers change.

| Need (from PS) | Tool | Free? | Limits / catch |
|---|---|---|---|
| Agent mobile app (offline, GPS, mic) | **Expo / React Native** | Yes, open source | Build the Android APK locally (Android Studio, free) instead of paid cloud builds. `expo-location` returns an Android-only `mocked` flag for fake-GPS detection. |
| Manager / Exec dashboard | **Next.js** on **Vercel Hobby** | Yes | Hobby plan is for non-commercial use — fine for a hackathon. |
| Database, auth, live updates, role-based access | **Supabase Free** | Yes | 2 active projects, 500 MB DB each, **project pauses after ~1 week of no activity** → open it a day before every demo/presentation. |
| Payment link + "paid only after gateway confirms" | **Razorpay Test Mode** | Yes (no KYC for test mode) | Test keys start `rzp_test_`. Test UPI `success@razorpay` / `failure@razorpay`. Webhooks configurable in test mode. No real money. |
| WhatsApp nudges | **Meta WhatsApp Cloud API test number** | Yes | Can only message numbers added to its recipient list (reported ~5) — enough for 3 team phones. Temporary token expires in 24 h. |
| SMS nudges | **Simulated** in-app "SMS outbox" | Yes | Real Indian SMS needs DLT registration + paid credits. Say so honestly in the deck: "SMS simulated; production via DLT-registered provider". |
| Email nudges + receipts | Gmail SMTP via Nodemailer | Yes | Low daily volume only; fine for demo. |
| Speech-to-text (Gujarati/Hindi/Marathi) | **Bhashini** (Govt of India, free API key via bhashini.gov.in) — fallback: Android on-device speech recognition | Yes | Confirm Gujarati/Marathi ASR availability after registering. Sarvam gives free signup credits only (then ₹1.5/min) → keep as last fallback. |
| Extract reason / promise date / sentiment from note | **Gemini API free tier** | Yes | Google no longer publishes exact free limits — check in AI Studio. Keep a rule-based fallback (date regex + keyword list) so the demo never depends on it. |
| Map (live field activity, city/state sentiment) | **Leaflet + OpenStreetMap** | Yes | Respect OSM tile usage policy (low traffic is fine). |
| Pin code → lat/long | **data.gov.in "All India Pincode Directory"** | Yes (Govt Open Data Licence) | Coordinates are post-office points, approximate. Site was briefly down in Oct 2026; a GitHub mirror exists — verify against official. |
| Loan portfolio data | **Synthetic dataset we generate** | Yes | State clearly in deck: synthetic, modelled on RBI SMA buckets. |
| Design / diagrams | Figma (free), draw.io / Excalidraw (free) | Yes | Draw diagrams yourselves. |
| Video recording | OBS Studio (free) | Yes | 1–2 min pitch video, upload to YouTube (unlisted) or Google Drive. |

**Nothing in the plan needs a paid account.** The only things that are *not* real are SMS delivery (simulated) and money (test mode) — both are normal and acceptable for a prototype if stated honestly.

---

## 2. What the PS and template actually ask for (checked)

- **Template (Round 1):** asks to "include relevant images, diagrams, flowcharts **or prototype screenshots** wherever necessary". A prototype is *not mandatory* for Round 1.
- **QUASAR site:** Round 1 = PPT evaluation; live demos only on Day 2 (24 Jan).
- **PS Expected Outcome:** "A working, demonstrable prototype of a mobile-first recovery application" — this is what the finals demand.
- **Judging criteria:** innovation, problem understanding, **technical feasibility, implementation**, impact, presentation.
- **Template rule 8:** the submitted PPT is reused for **Round 2 evaluation** and cannot be changed later.

### Decision: build a thin prototype **before** the PPT — yes

Why it adds impact:
1. Two of six judging criteria (feasibility, implementation) are proven best by real screenshots, not mock-ups.
2. Most teams submit idea-only decks → real screenshots are visible differentiation.
3. The same deck goes to Round 2 judges — screenshots there show we were already building.
4. The 1–2 min pitch video becomes far stronger with a live screen recording.
5. Everything built is reused in the 36-hour finals (not throwaway).

Risk: it eats PPT time. Mitigation: build **only a vertical slice**, hard stop on **14 Dec**.

---

## 3. Pre-PPT prototype scope (vertical slice only)

Goal: one overdue case travels end-to-end, and every screenshot in the deck is real.

| # | Module | Shows in deck as |
|---|---|---|
| M1 | Data model + synthetic portfolio (≈500 accounts, Gujarat pin codes, DPD/SMA buckets) + CSV intake with no duplicates | "Case intake" proof |
| M2 | Risk score (rule-based, with reasons) + ranked queue + field/digital routing | Manager queue screenshot |
| M3 | Compliance Gate (8:00–19:00, borrower-chosen time/place, prior intimation, frequency cap, sensitive-occasion pause, state pack) with allow/block + reason + audit entry | "Blocked at 19:05" screenshot |
| M4 | Agent app: worklist, case screen, GPS check-in with mocked-location flag, voice note → text | 2–3 phone screenshots |
| M5 | Razorpay test payment link + webhook → case marked paid only on confirmation; duplicate webhook ignored; digital receipt | Payment flow screenshot |
| M6 | Manager dashboard: collection rate, ageing, map, audit trail | Hero dashboard screenshot |

**Deferred to the 36 hours:** offline sync hardening, allocation by proximity + workload balancing, promise-to-pay escalation automation, learning loop, leaderboard, cost-per-recovery, exec view, sentiment map, borrower trust page polish, data-retention job.

Each module gets a **start commit** and an **end commit** (no AI attribution in messages).

---

## 4. Timeline (today = 28 Nov 2026)

| Dates | Work |
|---|---|
| 28 Nov – 1 Dec | Accounts created (by you): Supabase, Razorpay test, Meta developer, Bhashini, Google AI Studio. Message coordinator (Prashik Vyas). |
| 2 – 14 Dec | Build M1–M6 |
| 15 – 18 Dec | Team writes the PPT **in your own words** using the slide brief; screenshots + diagrams |
| 18 – 19 Dec | Record pitch video, rehearse online presentation twice |
| **20 Dec** | **Submit on Unstop** (before presentations start 21 Dec; hard deadline 25 Dec) |

Accounts must be created by you (I can't create accounts or enter credentials).
