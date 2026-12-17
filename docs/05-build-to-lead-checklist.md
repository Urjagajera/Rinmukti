# Build to Lead Challenge 2026-27: fit check and submission checklist

Problem: **Fintech & Digital Payments → Smart collections for small businesses**
(BIMTECH, powered by Reskilll). Checked against the app on 2026-12-17, after M8.

## 1. Problem statement vs the app

The brief asks for four things. Status of each in this repo:

| Brief asks | Status | Where / what is missing |
|---|---|---|
| **Predict which customers are likely to pay late** | Done (CLI only) | `scoreLatePayment`, M8 receivables queue: score with reasons, expected pay date. No screen yet. |
| **Automate follow-ups** | Done (M9, mock outbox) | Plan per invoice, contact rules per buyer, one message per buyer in en/hi/gu, owner tasks, ignored reminders raise the score. Real WhatsApp/SMS sending needs Meta / DLT accounts. |
| **Convenient digital payment options** | Done (M10) | Buyer page from the reminder link: pay all or selected invoices by UPI through the gateway; paid only on confirmation; receipts; excess kept as credit. Needs a public URL for real buyers. |
| **Shorten the cash cycle** (measure it) | Partly | DSO over 90 days and "expected in 30 days" exist. No before/after DSO trend, no "₹ collected early" figure. |

Statutory leverage (MSMED Act, s.43B(h)) and the audit log are extras the brief does not ask for. They help
the pitch but do not replace any of the four above.

## 2. What a judge would see today

| Thing | Framing today | Problem |
|---|---|---|
| README, package description, M8 docs | Build to Lead | OK |
| **Dashboard (Next.js)** | MSME owner dashboard at `/` (M11); lender pages moved to `/lender`, not linked | OK |
| **Agent app (Expo)** | Field agents of a lender | Not part of this brief; leave it out of the demo |
| Payment receipt page | "contact your lender's grievance officer" | Lender wording |
| Deck `docs/ppt/*` | QUASAR PS01 template, 5 slides | Wrong event, wrong problem; cannot be reused as is |
| `pitch-video-script.md` | QUASAR, "debt collections for banks and NBFCs" | Must be rewritten for the new problem |

## 3. Submission format (from the event page)

| Step | Due | Required | Status |
|---|---|---|---|
| Registration + team | **20 Dec 2026, 11:59 pm IST** | College year; **college ID cards of all 3 members in one PDF**; idea title; "What exactly did you build?"; idea documentation and presentation | Not done |
| Round 1: idea | **21 Dec 2026, 11:59 pm IST** | Project title; "What did you build?"; **project document (PDF)** | Not done. Source material: `docs/04-msme-invoice-collections.md` |
| Round 2: build sprint | 22-30 Dec (submit by **4 Jan 2027**) | Project title; what you built; **prototype link**; **demo video link** | Needs the gaps in section 1 and a public URL |
| Grand finale | submit by **7 Jan 2027**; pitch **9 Jan 2027**, in person, BIMTECH Greater Noida | Same as Round 2 | Plan travel from Gujarat |

Eligibility: B.Tech/B.E. students, any year, teams of 2-3, leader submits and can edit until the deadline. Team Nirman (3) fits.

## 4. To do

### Before 20-21 Dec (no code needed)
- [ ] Register; one PDF with all three college ID cards.
- [ ] Write the Round 1 project document (PDF) **in your own words**: problem (MSME late payments, working
      capital), who uses it (MSME owner/accountant), how it predicts, follows up and collects, how you measure the
      cash cycle, what is already built (M1-M8) and what Round 2 adds. Cite sources for every number.
- [ ] Check every legal claim against the official text (indiacode.nic.in for MSMED Act s.15, 16, 18;
      incometaxindia.gov.in for s.43B(h); samadhaan.msme.gov.in).
- [ ] Check that entering this project here is allowed alongside the planned HackIndia FIN//NEXT entry.

### Round 2 build (22-30 Dec), in order of what the brief asks
1. ~~**M9 Follow-ups:**~~ done. reminders table, send queue through the Compliance Gate (quiet hours, caps per buyer,
   hold on disputes), message templates per tone and language, ignored reminders and broken promises fed back into
   the score.
2. ~~**M10 Invoice payments:**~~ done. UPI QR / payment link per invoice through the existing M5 gateway path; invoice
   paid only on gateway confirmation; part payments; receipt.
3. ~~**M11 Owner dashboard:**~~ done. receivables with reasons, expected cash per week and 30 days, DSO, owner
   tasks, buyer contact rules, payments and messages, invoice upload; lender pages moved to `/lender`.
   Not done: DSO before vs after (needs a baseline period) and a "send reminder now" button (reminders run on schedule).
4. **Deploy** for the prototype link (Vercel for the dashboard, Supabase for the database, a free host for the API)
   and record the demo video on the deployed app.
5. Fix lender wording on the receipt page.
