# Review of your deck → `Nirman_PS01_Rinmukti_v2.pptx`

Your original `Nirman_PS01_Rinmukti.pptx` is unchanged. Everything below is in the new `_v2` file.
No new slide content was written for you: gaps are marked with amber **[To add: …]** lines. Replace each one
in your own words, then delete the marker. **No amber text may remain when you submit.**

---

## What I changed

### Layout and fonts (all slides)
- Headings moved to the same place on every slide (they were pushed to the top edge; on slide 05 the heading
  ran into the QUASAR logo).
- Body text set to **Montserrat** (the template's font) at 11–12 pt; slide 04's table was in Arial, now Montserrat.
- Text no longer runs under the pictures (slides 01 and 03) or into the footer (slide 01 caption).
- Long paragraphs split into separate bullets **at your own sentence and comma breaks**; wording kept.
- Slide 02 diagrams made as large as the slide allows, with captions.
- Slide 04: the two half-tables merged into one clean two-column table with the same content.
- Captions and markers upright, not italic (Montserrat italic isn't installed, so PowerPoint faked a squashed one).

### Leftover template prompts removed
- Slide 02: "Include relevant flowcharts, diagrams or technical illustrations."
- Slide 03: "Explain the technical,", "Highlight potential challenges, risks and limitations.",
  "Mention required resources and strategies to overcome challenges."
- Slide 05: the Market Analysis, Competitive Advantage and Pitch Video prompts (now amber markers instead).

### Spelling and grammar
bitween → between · cant → can't · filed → field (×2) · tyubased → rule-based · consider → considered ·
multilingul → multilingual · breach → bridge · agents's → agents' · transperacy → transparency ·
innecessary → unnecessary · perticular → particular · traceble → traceable · occuring → occurring ·
Micro Finance Instituitions → microfinance institutions · "&account" → "& account".

### Facts corrected (judges may check these)
| Slide | Before | After | Why |
|---|---|---|---|
| 01 | "outbound **contract**" | "outbound **contact**" | The Compliance Gate checks calls, visits and messages |
| 01 | "Nagpur incident: caused because of poor agent identification and payment receipt" | "Nagpur incident: bogus payment receipts given to 37 borrowers" | The news report is about bogus receipts; "poor agent identification" isn't in the source |
| 03 | "manager can **track all the field agents' location**" | "managers can see field agents' **visit locations** on the dashboard map" | The dashboard shows check-in locations, not live tracking. Live tracking also raises privacy questions |

### Removed, please decide
- Slide 04: "It gives measurable targets rather than claiming results that haven't been demonstrated anywhere."
  This was advice from the notes, not a benefit, and it reads oddly to a judge. If you want it, put real targets
  instead (see the slide 04 marker).

---

## Still to check yourselves
- **Slide 02, "Gemini API":** the prototype doesn't use Gemini yet (note extraction is planned). If you keep it,
  say it is planned. Same for speech-to-text.
- **Slide 02 user flow** is still small to read. Consider redrawing it horizontally (the short Mermaid version)
  or leaving only the architecture on this slide.
- **References:** the template requires them. Add a small sources line (e.g. RBI directions 6 Aug 2026,
  RBI Ombudsman report FY 2024-25, Nagpur news report); links are in `docs/03-reference-sheet.md`.

---

## What each amber marker needs (facts to use; your words)

**Slide 01:** payments confirmed only by the gateway (no duplicate posting, instant receipt) and promise-to-pay
with escalation (missed promise → agent, repeat miss → branch manager). Both are built.

**Slide 02:** how it works in 2-3 points: every call/visit/message passes the Compliance Gate first; the phone
keeps the worklist and rule data offline and syncs each action once; a case becomes paid only on gateway
confirmation; every action goes into a tamper-evident audit log.

**Slide 03:**
- Technical feasibility: widely used open-source stack; offline sync, duplicate-proof payments and the audit
  log are already working in the prototype; rules are settings, not code.
- Risks and handling: fake GPS → mock-location flag, distance and travel checks, manager review; cash misuse →
  gateway-only payments and instant receipts; rule changes / state laws → configurable rule packs; privacy
  (DPDP Act/Rules) → masked data, role-based access, logging.
- Resources and pilot-to-scale: team of 3, free tools; pilot = 1 branch, ~500 accounts, ~10 agents, 4-6 weeks;
  then one state, then multi-state with state rule packs.

**Slide 04:** expected outcomes as pilot **targets** (not claims), e.g. share of contacts within the rules,
share of visits verified, promises kept, time to recovery.

**Slide 05:**
- Cost structure: hosting, SMS (DLT) / WhatsApp / email, gateway fees, speech-to-text, support.
- Competitor table: Credgenics, Mobicule, Spocto X, DPDzero, M2P, LeadSquared. Tick only what their own sites
  show; write "not stated" otherwise (draft in `slide-notes.md` and the earlier chat).
- USPs: 2027 RBI rules enforced before contact; gateway-only paid status + tamper-evident audit; visit
  confidence; works offline with the same rules.
- Pitch video: 1-2 min link (anyone-with-link) + QR code.
