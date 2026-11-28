# Rinmukti — Slide Brief (checklist to write from)

This is **not slide text**. It is a checklist of what each slide must cover, taken from the official template prompts, the PS01 document and the judging criteria. The wording on the slides must be yours — the template says AI-generated PPT content is strictly prohibited.

How to use: for each slide, answer the questions in your own words in a notebook first, then cut your answers down to short points.

---

## Template rules (official, do not break)

- [ ] Exactly **Slide 0 + 5 slides** (no extra slides, no appendix)
- [ ] Use the official Quasar 5.0 template; keep its basic layout (header, footer, slide number badge)
- [ ] Readable fonts, short points, **no long paragraphs**
- [ ] Images, diagrams, flowcharts or **prototype screenshots** where useful
- [ ] All information genuine, **references** given
- [ ] File name: `Nirman_PS01_Rinmukti.pptx`
- [ ] Pitch video link (1–2 min) on **Slide 5**, set to "anyone with link can view"
- [ ] Submitted before deadline; no changes after (same deck used in Round 2)

## Slide 0 — Team information

- Team Name: Nirman
- PS ID: PS01
- PS Domain: FinTech
- Country: India
- Project Title: Rinmukti
- Leader: Urja Gajera · Members: Khushi Undhad, Yashvi Tanna (template has a 3rd member line — remove it or leave it empty, ask coordinator if unsure)

---

## Slide 1 — Proposed Solution
Template asks: problem analysis & understanding · proposed idea & how it works · key features & unique aspects.
Judging criteria hit: **problem understanding, innovation**.

Answer in your own words:
- [ ] What goes wrong today in field collections? (Use PS points: spreadsheet allocation, delayed updates, no field visibility, compliance hard to prove, every case treated alike.) Add **one real example** from the reference sheet (e.g. bogus-receipt case).
- [ ] Who loses trust, and why? (lender ↔ agent, borrower ↔ agent, regulator ↔ lender)
- [ ] One line: what Rinmukti is.
- [ ] How one case flows: intake → score → field or digital → action → payment confirmed → closed. (Draw it as a simple flow, not text.)
- [ ] The 5 signature features, one short line each: Compliance Gate, Proof Ledger, Field Integrity, Borrower Trust Page, Borrower Voice.
- [ ] What makes it different from existing tools (save details for slide 5).

Visual: one flow diagram you draw + one prototype screenshot.

## Slide 2 — Technical Approach
Template asks: technologies, tools, frameworks, hardware · system architecture & methodology · flowcharts/diagrams.
Judging criteria hit: **technical feasibility**.

- [ ] Stack (from 01-free-stack doc) — show as logos or a short table, not sentences.
- [ ] Architecture diagram: Agent app (offline store) ↔ backend/database ↔ Manager dashboard; Razorpay webhook in; WhatsApp/email out; speech-to-text + extraction service; Compliance Gate sits **before** every outbound action.
- [ ] How risk score works: which inputs (DPD, broken promises, last payment, amount, sentiment), that it is rule-based with reasons, and how the learning loop only *suggests* changes that a manager approves.
- [ ] How "paid" is decided: only gateway webhook, duplicate ignored.
- [ ] How offline works: actions saved on phone with unique ID, synced once.
- [ ] Hardware: Android phone with GPS + mic; any laptop browser.

Visual: architecture diagram (drawn by you in draw.io/Excalidraw).

## Slide 3 — Feasibility & Viability
Template asks: technical, economic, operational feasibility · challenges, risks, limitations · resources & strategies.
Judging criteria hit: **technical feasibility, implementation**. PS asks: **credible path from small pilot to large rollout**.

- [ ] Technical: what is already built (prototype screenshots as proof).
- [ ] Economic: ₹0 to build (free tools); what would cost money in production (SMS via DLT provider, hosting, gateway fees).
- [ ] Operational: agents need only an Android phone; works on weak network.
- [ ] Risks + your answer to each: weak connectivity, fake GPS, agent cash misuse, wrong speech-to-text, regulation changes (state packs are configurable), data privacy (masking, role access, retention).
- [ ] Limitations stated honestly: synthetic data, SMS simulated, test-mode payments.
- [ ] Pilot → scale path: 1 branch → 1 state → multi-state with state rule packs.

## Slide 4 — Impact & Benefits
Template asks: impact on target audience · social, economic, environmental benefits · scalability & expected outcomes.
Judging criteria hit: **potential impact**. PS asks: **how it builds trust, accountability and compliance**.

- [ ] For each user (agent, L2 manager, L1 manager, executive, borrower): what changes for them.
- [ ] Social: borrower dignity, fewer harassment complaints, rights under the 2027 RBI rules made real.
- [ ] Economic: fewer wasted visits, cash leakage stopped, faster recovery (only use numbers you can source — avoid vendor marketing figures).
- [ ] Environmental: honest and small — fewer unnecessary trips, digital receipts instead of paper. Don't exaggerate.
- [ ] Scalability: multi-branch, multi-portfolio, multi-state.
- [ ] Expected outcomes for a pilot (state as targets, not claims).

## Slide 5 — Business Model & Market Analysis
Template asks: value proposition, target customers, revenue streams, cost structure · competitors compared · USPs · **pitch video link**.

- [ ] Target customers: NBFCs, small finance banks, MFIs, co-operative banks (mid-size lenders without big in-house tech).
- [ ] Revenue idea(s): e.g. per-active-agent per month, per-case pricing, compliance-pack add-on — pick what you can defend.
- [ ] Cost structure: cloud hosting, messaging, payment gateway fees, support.
- [ ] Competitor table (from reference sheet): Credgenics, Mobicule, Spocto, DPDzero, M2P, LeadSquared — compare only what you can verify from their public pages; write "not publicly stated" where unknown.
- [ ] USPs: built for the 1 Jan 2027 RBI recovery rules + state laws; field integrity (fake-GPS flag, cash custody); borrower-verifiable agent QR; multilingual voice notes.
- [ ] Pitch video link + QR code.

---

## Online Round 1 presentation — practical

- 16:9, minimum ~18 pt body text; screen share compresses small text.
- High contrast; avoid thin fonts and light grey text.
- Keep the template's slide number badge visible — judges refer to "slide 3".
- Split speaking: e.g. Urja (S1, S5), Khushi (S2, S3), Yashvi (S4) — decide together.
- Rehearse on Google Meet with screen share twice; time it.
- Have the pitch video and a screen recording of the prototype ready as backup if live demo/net fails.
- Keep PPT open locally (not only Google Slides) in case of internet trouble.
- Prepare answers for likely questions: "Why not just WhatsApp bots?", "How do you stop fake visits?", "What if payment webhook fails?", "Is this RBI compliant?", "How does it scale?".

## Pitch video (1–2 min) — structure only

| Time | Content |
|---|---|
| 0:00–0:15 | The problem, with one real incident |
| 0:15–0:30 | What Rinmukti is |
| 0:30–1:20 | Screen recording: one case end-to-end (score → blocked at 19:05 → agent check-in → payment confirmed) |
| 1:20–1:45 | Impact + why it's different |
| 1:45–2:00 | Team + close |

Speak it yourselves, in your own words; show your faces at start/end if possible.
