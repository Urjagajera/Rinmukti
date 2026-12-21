# Build to Lead Challenge 2026-27: fit check and submission checklist

Problem: **Fintech & Digital Payments → Smart collections for small businesses**
(BIMTECH, powered by Reskilll). Checked against the app on 2026-12-17, after M12.

## 1. Problem statement vs the app

The brief asks for four things. Status of each in this repo:

| Brief asks | Status | Where / what is missing |
|---|---|---|
| **Predict which customers are likely to pay late** | Done | `scoreLatePayment`: score with reasons, expected pay date; an invoice already late is never shown as on track (M12). Owner dashboard: Who owes what. |
| **Automate follow-ups** | Done (M9, M12; mock outbox) | Plan per invoice, contact rules per buyer, one message per buyer in en/hi/gu, owner tasks, ignored reminders raise the score. Runs on a schedule in the API server (every 15 minutes by default) and from the dashboard button; each business sets its own contact rules and schedule (M14). A buyer who cannot pay today promises a date; reminders wait and a missed date becomes a call task (M16). The owner can also send from their own WhatsApp with one tap (M15). Automatic WhatsApp/SMS sending needs Meta / DLT accounts. |
| **Convenient digital payment options** | Done (M10) | Buyer page from the reminder link: pay all or selected invoices by UPI through the gateway; paid only on confirmation; receipts; excess kept as credit. Needs a public URL for real buyers. |
| **Shorten the cash cycle** (measure it) | Done (M12) | Cash cycle page: DSO month by month, days paid after due date and on-time share before vs since reminders started, money paid through reminder links. Says "too early" below 10 paid invoices. |

Statutory leverage (MSMED Act, s.43B(h)) and the audit log are extras the brief does not ask for. They help
the pitch but do not replace any of the four above.

## 2. What a judge would see today

| Thing | Framing today | Problem |
|---|---|---|
| README, package description, M8 docs | Build to Lead | OK |
| **Dashboard (Next.js)** | MSME owner dashboard only (M11) | OK |
| Lender app (agent app, manager pages, loan engine) | Moved out of the repo in M13; kept at git tag `lender-version` | OK |
| Payment receipt pages | Invoice receipts (`/ir/`) name the seller | OK |
| Deck and video script | QUASAR-era versions moved out with the lender app (tag `lender-version`) | New ones still to be written by the team |

## 3. Submission format (from the event page)

| Step | Due | Required | Status |
|---|---|---|---|
| Registration + team | **20 Dec 2026, 11:59 pm IST** | College year; **college ID cards of all 3 members in one PDF**; idea title; "What exactly did you build?"; idea documentation and presentation | Not done |
| Round 1: idea | **20 Dec 2026** on Internshala and Reskilll (our earlier note said 21 Dec; confirm on the event page) | Project title; "What did you build?"; **project document (PDF)**; Internshala also lists a short presentation deck | Submitted; **selected for Round 2** (21 Dec 2026) |
| Round 2: build sprint | **submit by 30 Dec 2026** (team's update of 21 Dec; the event page earlier said 4 Jan 2027) | Project title; what you built; **prototype link**; **demo video link** | Needs the gaps in section 1 and a public URL |
| Grand finale | submit by **7 Jan 2027**; pitch **9 Jan 2027**, in person, BIMTECH Greater Noida | Same as Round 2 | Plan travel from Gujarat |

Eligibility: B.Tech/B.E. students, any year, teams of 2-3, leader submits and can edit until the deadline. Team Naan Stop (3) fits.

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
   tasks, buyer contact rules, payments and messages, upload of any Excel or Tally export with a check before saving (M17),
   and a warning before cash runs short with the buyers to call (M18),
   shown in our own Today line design (M19).
   DSO before vs after and "send due reminders now" followed in M12.
4. ~~**M12 finish:**~~ done. late invoices never "On track", cash-cycle page, reminders on a 15-minute schedule and on
   demand, `owner:demo -- --simulate-payments N` for the demo video.
5. **Deploy** (steps in `docs/06-go-online.md`) for the prototype link (Vercel for the dashboard, Supabase for the database, a free host for the API)
   and record the demo video on the deployed app.
6. ~~Fix lender wording on the receipt page.~~ Invoice receipts use the seller's name; the loan receipt left with the lender app (M13).
7. ~~**M14 Settings:**~~ done. Every business rule (contact hours and limits, reminder schedule, late-payment bands,
   payment link validity, cash views) is set per business on the Settings page, audited, and applied at once. Server
   values come from environment variables. Only the MSMED Act and s.43B(h) terms stay fixed, because they are the law.
