# Slide notes: what each point needs, and what you can use

Raw notes for writing the deck **in your own words**. Nothing here is slide text to paste. Each point lists:
- **Cover:** what the judges expect on that point (from the template prompt, PS01 and the judging criteria)
- **Facts you can use:** numbers, rules and features you can rely on (sources in `docs/03-reference-sheet.md`)
- **Show:** the screenshot that proves it

Decks: `Nirman_PS01_Rinmukti_blank.pptx` (empty, to write in) and `Nirman_PS01_Rinmukti.pptx` (with screenshots placed).
Rules: 5 slides + Slide 0, short points, references, pitch video link on slide 05, no AI-written content.

---

## Be honest about what is built (judges will ask)

PS01 essential requirements vs the prototype today:

| Requirement | Status |
|---|---|
| Case intake, one case per account | Built |
| Risk score with reasons, ranked queue | Built |
| Channel decision (field / digital) | Built |
| Case allocation by pin code + DPD, reassignment, workload | Partly: manager reassignment built; automatic allocation planned for the 36 h build |
| Agent mobile app (worklist, history, call/visit log) | Built (Expo, tested on Android) |
| Visit + GPS location stamp | Built, plus visit confidence (fake-GPS flag, distance, impossible travel) |
| Digital nudges with caps + quiet hours | Rules + logging built; actually sending SMS/WhatsApp/email is planned |
| Payment link / on-spot capture + instant receipt | Built (QR + receipt) |
| Paid only after gateway confirms, no double posting | Built (tested) |
| Promise-to-pay + escalation | Planned |
| Manager & executive dashboards | Built (cost per recovery uses assumed unit costs) |
| Offline capability | Built (phone keeps worklist + rules, queues actions, syncs once) |
| Role-based views + masked data | Built (L2 / L1 / Executive; phone masked) |
| Audit + contact-time / fair-practice rules | Built (Compliance Gate + tamper-evident log) |
| Configurable default classification | Built |
| City & state sentiment view | Planned |
| Borrower note capture, voice in local languages | Partly: typed + recorded audio built; speech-to-text planned |
| Honest leaderboard | Built (confirmed payments only) |
| Learning loop with manager review | Planned (score history already stored for it) |

Use words like "built", "working prototype", "planned for the build day". Never say a planned item works.

---

## Slide 0: Team information (already filled)
Nirman · Rinmukti · PS01 · FinTech · India · Urja Gajera (Leader), Khushi Undhad, Yashvi Tanna.

---

## Slide 01: Proposed Solution

### Point 1: Problem analysis and understanding
- **Cover:** what goes wrong in field collections today; who is hurt; why it matters now.
- **Facts you can use:**
  - PS01 pain points: spreadsheet allocation, delayed updates, no visibility of field activity, compliance hard to prove, every overdue account treated alike
  - Real incidents: Nagpur, agent allegedly took ≈₹8.7 lakh cash from 37 borrowers with bogus receipts; Punjab, NBFC field officer arrested over ₹2.78 lakh (news, see reference sheet E)
  - RBI Ombudsman FY2024-25: 13.34 lakh complaints, +13.55%; loans & advances the largest category
  - New RBI recovery-conduct directions take effect **1 Jan 2027** (issued 6 Aug 2026), three weeks before the build days
  - Trust gap on three sides: lender ↔ agent (visits, cash), borrower ↔ agent (is this person genuine, is the receipt real), regulator ↔ lender (can you prove compliance)
- **Show:** nothing here; keep it text or a simple pain-point graphic you make.

### Point 2: Proposed idea and how it works
- **Cover:** one line on what Rinmukti is; the journey of one case from start to finish.
- **Facts you can use:**
  - Case flow: lender CSV → one case per account → risk score with reasons → field or digital → agent visit / nudge → payment link → gateway confirms → receipt → case paid; every step logged
  - Three users: field agent (Android app), branch / regional manager (dashboard), executive (aggregates)
  - Idea in your words around "nothing about a case counts until it is proven"
- **Show:** `02-dashboard-top` (placed); draw the flow yourselves (draw.io / PowerPoint shapes).

### Point 3: Key features and unique aspects
- **Cover:** 4-5 features, the ones competitors don't stress.
- **Facts you can use:**
  - Compliance Gate: every call, visit, SMS, WhatsApp, email checked **before** it happens against the 2027 RBI rules (08:00-19:00, borrower's chosen time/place, agency details first, IIBF-certified agent, no contact during bereavement, borrower/guarantor only) + state packs (Karnataka, Tamil Nadu)
  - Proof ledger: case marked paid only on gateway confirmation; duplicate events ignored; tamper-evident (hash-chained) audit log
  - Field integrity: visit confidence score (fake-GPS flag, distance from address, impossible travel)
  - Works offline: same rules applied on the phone, synced exactly once
  - Explainable risk score: every point has a reason; SMA-2/NPA always routed to field
- **Show:** `05-compliance-gate-blocks` if you want a second image.

---

## Slide 02: Technical Approach

### Point 1: Technologies, tools, frameworks, hardware
- **Cover:** the stack, kept to names/logos; hardware needed.
- **Facts you can use:**
  - Agent app: React Native with Expo (SDK 58), Android; GPS + microphone
  - Dashboard: Next.js 16 (React)
  - API: Node.js, Hono, TypeScript
  - Database: PostgreSQL (Supabase in production; PGlite locally)
  - Payments: Razorpay Payment Links (test mode) + built-in test gateway
  - Maps: OpenStreetMap + Leaflet; pin-code data: data.gov.in directory (planned)
  - Speech-to-text (planned): Bhashini (Govt of India)
  - Hardware: any Android phone; any laptop/browser for managers
  - Cost to build: ₹0 (free tiers and open-source only)
- **Show:** a logo row you make.

### Point 2: System architecture and implementation methodology
- **Cover:** the main blocks and how data moves; how you built it.
- **Facts you can use:**
  - Blocks: agent app ↔ API ↔ PostgreSQL ↔ dashboard; payment gateway → webhook → API; Compliance Gate sits in front of every outbound contact
  - One shared case record per account; roles enforced in the API; database row-level security on
  - Built in modules M1-M6 (intake → scoring → gate → agent app → payments → dashboard), each tested; 145 automated tests
  - Offline: phone stores worklist + rule data, queues actions with a unique id
- **Show:** **your own architecture diagram** (template asks for flowcharts/diagrams; draw it yourselves).

### Point 3: How the risk score and the gate work (optional, judges like it)
- **Facts you can use:**
  - Score 0-100 from named factors: days past due by RBI bucket (SMA-0/1/2, NPA), missed EMIs, days since last payment, early default; broken promises and sentiment wired in
  - Bands: HIGH ≥ 60, MEDIUM ≥ 35; weights are settings, not code
  - Gate returns allowed/blocked + reason + rule source; for timing blocks it gives the next allowed time (19:05 → 08:00 next day)
- **Show:** `07-work-queue-with-reasons` (placed).

---

## Slide 03: Feasibility & Viability

### Point 1: Technical, economic and operational feasibility
- **Cover:** proof it works; what it costs; can real staff use it.
- **Facts you can use:**
  - Technical: working prototype, tested on an Android phone; 145 automated tests; duplicate payment refused in a live test
  - Economic: ₹0 to build; production costs = hosting, SMS via DLT-registered provider, gateway fees
  - Operational: agents only need an Android phone; works on weak network; Gujarati / Hindi / Marathi / English
- **Show:** `13-phone-receipt` + `14-phone-duplicate-payment-refused` (placed).

### Point 2: Challenges, risks and limitations
- **Cover:** be upfront; judges reward honesty.
- **Facts you can use (risk → answer):**
  - Weak connectivity → offline mode with exactly-once sync
  - Fake GPS apps → mock-location flag + distance + impossible-travel checks, manager review
  - Agent cash misuse → instant system receipt, payment only via gateway
  - Rules change / differ by state → rules are configurable; state packs
  - Privacy (DPDP Act/Rules 2025) → masked phone numbers, role-based access, logging
- **Limitations to state:** synthetic demo data; SMS simulated; test-mode payments; voice-to-text, promise-to-pay, sentiment and learning loop not built yet; RBI paragraph numbers to be checked against the NBFC text.

### Point 3: Resources and strategies; pilot to scale
- **Cover:** what you need; how a lender would roll it out (PS asks for "pilot → large-scale").
- **Facts you can use:**
  - Pilot: one branch, ~500 overdue accounts, ~10 agents (the demo is modelled on this)
  - Then one state, then multi-state with state rule packs; multi-portfolio (two-wheeler, MSME already in data)
  - Resources: team of 3, free tools; production would need a DLT SMS sender and a live gateway account
- **Show:** a simple 3-step pilot → state → multi-state graphic you make.

---

## Slide 04: Impact & Benefits

### Point 1: Impact on the target audience
- **Cover:** what changes for each user.
- **Facts you can use:**
  - Agent: one prioritised list, works offline, knows instantly if a contact is allowed
  - Branch manager: live field view, flagged visits to review, reassignment in one place
  - Executive: collection rate, ageing, cost per recovery, audit status at a glance
  - Borrower: contacted only within the rules, instant genuine receipt, no double charge
  - Lender / regulator: every action provable from a tamper-evident log
- **Show:** `03-field-activity-map` (placed) or `04-honest-leaderboard`.

### Point 2: Social, economic, environmental benefits
- **Facts you can use:**
  - Social: fewer harassment situations; borrower dignity; rights under the 2027 RBI rules enforced by software
  - Economic: fewer wasted visits (risk-based routing), cash leakage closed by gateway-only payments, faster recovery through prioritisation
  - Environmental (keep it modest): fewer unnecessary trips, digital receipts instead of paper
  - Avoid unsourced "cuts costs 70%" style figures (vendor marketing)

### Point 3: Scalability and expected outcomes
- **Facts you can use:**
  - Branch → region → multi-state; Supabase/PostgreSQL scales beyond the pilot
  - Expected outcomes as **targets**, not claims (e.g. share of contacts compliant, visits verified, receipts issued instantly)
  - Prototype demo figures, labelled as demo data only: 500 accounts, 4 branches, 18 Gujarat cities; 19 of 96 contact attempts blocked by the gate in the simulated week

---

## Slide 05: Business Model & Market Analysis

### Point 1: Business model
- **Cover:** value proposition, target customers, revenue streams, cost structure.
- **Facts you can use:**
  - Customers: NBFCs, small finance banks, microfinance institutions, co-operative banks without large in-house tech
  - Revenue options to pick from (choose what you can defend): per active agent per month; per case handled; compliance-pack add-on (state rules, audit exports)
  - Costs: cloud hosting, messaging (DLT SMS, WhatsApp), payment-gateway fees, support

### Point 2: Market analysis (competitors)
- **Cover:** a comparison table; only what you can verify on their own sites.
- **Names to research:** Credgenics (CG Collect field app), Mobicule (mCollect), Spocto X (Yubi), DPDzero (AI collections, Series A Feb 2026), M2P, LeadSquared
- Columns that favour an honest comparison: field app · offline · compliance rules enforced before contact · tamper-evident audit · fake-GPS detection · payment-confirmed status. Write "not stated" where a site doesn't say.

### Point 3: Competitive advantage (USPs)
- **Facts you can use:**
  - Built around the RBI recovery rules effective 1 Jan 2027 + state laws, enforced before contact
  - Proof-first: gateway-only paid status, duplicate protection, tamper-evident audit
  - Field integrity: visit confidence + reviews
  - Multilingual field notes (voice-to-text planned)
  - ₹0 to build: free and open tools

### Point 4: Solution pitch video (required)
- 1-2 min, link on this slide (set to "anyone with the link can view"); a QR code next to it helps online judges
- Structure: problem with one real incident (15 s) → what Rinmukti is (15 s) → screen recording of one case: score → blocked at 19:05 → check-in → payment confirmed → duplicate refused (50 s) → impact + why different (25 s) → team (15 s)
- Speak it yourselves; show your faces at the start or end.

---

## Before submitting
- [ ] Every prompt bullet replaced with your own points; no template prompt text left
- [ ] Each fact you use is in `docs/03-reference-sheet.md` with its link; add references on the slide or as a small footer
- [ ] Planned items described as planned
- [ ] Pitch video link works from an incognito window
- [ ] File name `Nirman_PS01_Rinmukti.pptx`
- [ ] Rehearsed online (screen share) twice, timed
