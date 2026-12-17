# Rinmukti: pitch video script (target 1:55, limit 2:00)

Built so a judge knows **who you are and what you are making within the first 25 seconds**, then sees it working.
Covers what the template asks for: **problem, proposed solution, key features, impact**.
About 285 spoken words (~145 words a minute). Say it naturally; change words freely, keep the order and timing.

Speakers: **U** = Urja · **K** = Khushi · **Y** = Yashvi (swap parts as you like).
Everything on screen is the **real prototype with demo data**: say "prototype" once, never claim live customers.

---

## 0:00 – 0:12 · Introduction  (all three on camera; U speaks)

> **U:** "Hello! We are **Team Nirman**: I'm Urja Gajera, with Khushi Undhad and Yashvi Tanna.
> For QUASAR 5.0 we chose **PS01, FinTech**: an AI-powered debt collections platform for banks and NBFCs."

**Screen:** the three of you; lower-third text "Team Nirman · PS01 FinTech · QUASAR 5.0".

## 0:12 – 0:27 · What we are making, in one breath  (U)

> "Our project is **Rinmukti**, which means *freedom from debt*.
> Rinmukti is a mobile-first collections platform that tells field agents **which overdue cases to work first**,
> **checks every call, visit and message against RBI rules before it happens**, and marks a loan paid
> **only when the payment gateway confirms the money**."

**Screen:** title card "Rinmukti: every contact checked before it happens, every rupee proven after".

## 0:27 – 0:45 · Why it is needed  (K)

> "Today, overdue accounts are handled on spreadsheets, managers can't see what agents actually do, and compliance
> is hard to prove. In Nagpur, one recovery agent collected cash from 37 borrowers and gave them fake receipts.
> And from **1 January 2027**, RBI's new recovery rules begin: contact only between 8 AM and 7 PM, meet the borrower
> where they choose, and use certified agents."

**Screen:** three short text cards: "Spreadsheets & no visibility" · "₹8.7 lakh, 37 fake receipts (news report)" ·
"RBI recovery rules from 1 Jan 2027".

## 0:45 – 1:30 · How it works: live prototype  (K, then Y, over screen recording)

**K: 0:45 – 0:57** (dashboard → work queue)
> "A lender uploads its overdue accounts. Each case gets a **risk score with reasons**, so the manager knows exactly
> why it is on top. High-risk cases go to field agents; low-risk ones to a digital reminder with a payment link."

**K: 0:57 – 1:07** (blocked contact: `npm run gate:demo`, or the phone's "Not allowed" card)
> "Our **Compliance Gate** checks every contact first. A reminder at 7:05 PM is blocked, with the reason and the next
> allowed time; a home visit is blocked if the borrower chose to meet at their shop."

**Y: 1:07 – 1:18** (phone: worklist → check-in result)
> "Field agents get their worklist on an Android app that **works even without signal**. Every visit is stamped with
> GPS, and fake-location apps are flagged, so the manager can trust the visit really happened."

**Y: 1:18 – 1:30** (QR → receipt → "Same payment, new event id" → "Payments posted: 1")
> "The borrower pays by scanning a QR code and gets an **instant receipt**. Even if the payment confirmation arrives
> twice, it is recorded once. If a borrower misses a promised date, the case escalates to the agent, then the manager."

## 1:30 – 1:48 · Impact and why we stand out  (U, over the dashboard)

> "For lenders: compliance they can prove at any audit, no cash leakage, and fewer wasted visits.
> For borrowers: respectful contact and receipts they can trust.
> What makes us different: the 2027 RBI rules are enforced **before** contact, every action is in a
> **tamper-evident audit log**, and money counts only when the gateway confirms it."

**Screen:** dashboard: collection rate, contacts blocked by rule, "hash chain verified".

## 1:48 – 1:58 · Close  (all three on camera)

> **U:** "We will pilot it with one branch and scale state by state."
> **All:** "Rinmukti: one case, one trail, full visibility. Thank you!"

**Screen:** "Team Nirman · Rinmukti · PS01 FinTech · QUASAR 5.0".

---

## Why this order helps you get shortlisted
- **0–27 s:** the judge already knows who you are, which problem statement, and what the product does: no guessing.
- **27–45 s:** a real incident and a real date make the need concrete.
- **45–90 s:** the longest part is a **working demo**, the thing most Round 1 teams can't show.
- **90–110 s:** impact plus three clear differentiators, matching the slide 05 USPs.

## Shot list: record these first
| # | Clip | How to get it |
|---|---|---|
| 1 | Team intro and close | Quiet room, light on faces, phone on a stand, landscape |
| 2 | Title card + 3 problem cards | Make in PowerPoint/Canva, export as images |
| 3 | Dashboard overview | `npm run api` + `npm run dashboard`, sign in as `MG-GUJ-01`, record Overview |
| 4 | Work queue with reasons | Dashboard → Work queue → Field |
| 5 | Blocked contact | `npm run gate:demo` (zoom the terminal text), or the phone "Not allowed" card |
| 6 | Agent worklist + check-in | Expo Go, signed in as `AG-AHM-01`: worklist → case → Check in here |
| 7 | Payment | Case → Create payment QR → scan with a 2nd phone → pay → receipt |
| 8 | Duplicate refused | Same checkout link → "Same payment, new event id" → `duplicate_payment`, "Payments posted: 1" |

## Recording tips
- Free tools: OBS Studio or Win + Shift + R (screen), phone recorder (app), Clipchamp (edit + auto captions).
- Record voice on a phone held close in a quiet room; browser zoom 125%; hide notifications and bookmarks.
- Check caption spellings: Rinmukti, Nirman, RBI, NBFC.
- Time a full read-through first; keep the final cut **under 2:00**.
- Upload as YouTube **Unlisted** or Google Drive "Anyone with the link"; test in an incognito window; put the link
  and a QR code on slide 05.

## Only claims the prototype supports
Shown and true: risk score with reasons, field/digital routing, 7:05 PM block, home-visit rule, offline worklist,
GPS + fake-location flag, QR payment, gateway-only paid status, duplicate refused, promise escalation, audit log.
Not built yet, so not claimed: automatic WhatsApp/SMS sending, voice-to-text, automatic allocation.
