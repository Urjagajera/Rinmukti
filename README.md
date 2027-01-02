# Rinmukti

**Know which customers will pay late, remind them automatically, and make it easy for them to pay.**

Small businesses lose working capital to invoices that are paid late. Rinmukti reads a business's own bills, warns the owner before a bill goes late, follows up with the buyer in their language and gives them a link to pay. The owner then sees whether money is really arriving sooner.

Built by Team Naan Stop for the Build to Lead Challenge 2026-27, Fintech track: *Smart collections for small businesses*.

![Today: how much cash will be short and on which day, what money is coming, and which buyers could cover the gap](docs/images/overview.png)

## What it does

| The problem asks for | What Rinmukti does |
|---|---|
| **Predict who will pay late** | Scores every open bill from that buyer's own history, gives the reasons in plain words and estimates the payment date. The owner can check how often past warnings would have been right. |
| **Automate follow-ups** | Plans reminders from the risk, sends one message per buyer in English, Hindi or Gujarati, and respects working hours, weekly limits, disputes, promises and opt-outs. Hard cases become calls for the owner. |
| **Offer convenient digital payment** | Every reminder has one link. The buyer opens it on a phone without an account, then pays all or some bills, promises a date, asks for installments or reports a problem. |
| **Shorten the cash cycle** | Shows days to get paid before and since reminders, what came before each payment, and whether cash will run short if buyers pay late. Before the owner accepts a payment plan or a new order on credit, it shows what that does to their cash, how that buyer has paid before and what to check first. |

It also has setup for a new business, imports from Excel, CSV, Tally and scanned bills, a read-only link to Tally or Zoho Books (not yet tried with real bills), team roles and invites, bank statement matching, statements for the accountant, a phone home-screen version with private alerts, and backup and download of all records. [How each part works](docs/features.md).

## Take a look

**Is the prediction any good?** Every past bill is scored again as if it were 7 days before its due date, then compared with what happened and with a simple guess.

![Prediction check: late bills it warned about, wrong warnings and typical error, next to a simple guess](docs/images/prediction.png)

**Will I run short, and whom should I call?** Each line shows what changes if only that buyer pays before the shortage. Further down, a slider shows what happens if buyers pay later.

![Cash forecast: the first day cash runs short, and the buyers ranked by how much each payment would help](docs/images/cash.png)

**Am I being paid sooner?** The page says so when it is too early to tell.

![Cash cycle: average days to payment before and since reminders](docs/images/cash-cycle.png)

**Should I sell to this buyer on credit?** The page keeps four questions apart, says what each answer is based on and suggests a next step. It does not call anyone a fraud, and it does not ask the GST or PAN office. [Try it in four minutes](docs/trade-credit-walkthrough.md).

![Before you sell on credit: who the buyer is, how they have paid, and what needs checking, each with a next step](docs/images/trade-credit.png)

**What the buyer sees**, from the link in the reminder:

<img src="docs/images/buyer.png" alt="Buyer payment page on a phone: total owed, each bill, and buttons to pay all or selected bills" width="320">

All businesses, buyers and amounts in these pictures are made up.

## What is real and what is simulated

A fresh copy runs entirely on your computer, with made-up data. It needs no accounts or keys and contacts nobody.

| Part | In a fresh copy | With your own keys |
|---|---|---|
| Score, reminder plan, contact rules, cash forecast, reports | Real | Real |
| Payments | Practice checkout that sends signed events through the real payment code | Razorpay test mode. We completed a test payment, and its receipt was issued after Razorpay confirmed it |
| Email reminders | Recorded and shown, not sent | Resend. We sent one reminder for a made-up bill and it arrived |
| Phone reminders | Simulated call | Twilio. We placed two real calls in English to people who had agreed, about made-up bills. Both were answered, and the key each person pressed was saved. Hindi, Gujarati and spoken replies are tested only with a fake dialer |
| WhatsApp and SMS | Recorded and shown, not sent. The owner can open WhatsApp with the message already written and send it themselves | Automatic sending is not built. It needs an approved WhatsApp Business account, or registered SMS templates in India |
| Ask Rinmukti | Fixed questions answered from the records | Groq, Gemini or OpenRouter can match a typed question to one of them. They never supply amounts. Sarvam turns speech into text and Hindi or Gujarati questions into English |

**How good is the prediction?** The picture above covers one demo business. This is a larger check, on 4,654 generated bills that were not used to choose the rule:

| | Rinmukti | Guess: same as last time |
|---|---:|---:|
| Late bills it warned about | 73% | 68% |
| Warnings that were wrong | 11% | 10% |
| Typical error in the payment date | 3 days | 3 days |

These buyers were generated with built-in payment habits. The figures show that the method works, not how accurate it is for a real business. You can [repeat the check](docs/prediction-report.md) with one command. No real business has used Rinmukti yet, so we do not claim that it has shortened anyone's cash cycle.

## Run it

You need Node.js 22 or newer.

```bash
npm install
npm run owner:demo -- --simulate-payments 6   # one made-up business, 40 buyers, 6 payments
npm run api                                   # first terminal, http://localhost:8787
npm run dashboard                             # second terminal, http://localhost:3000
```

Open <http://localhost:3000/login> and sign in with code `TAPI` and PIN `2468`. These work only on the demo data you just made.

**For a short story instead,** run `npm run demo` in place of the second and third commands and sign in with code `SAMPLE`. A shop is ₹60,000 short on pay day, and one buyer has made an offer. The [demo script](docs/demo-script.md) shows it in three minutes. Nothing is saved.

1. **Bills** ranks what is unpaid by risk, with the reasons.
2. **Payments & reminders** shows the messages buyers received. Open a payment link to see the buyer's side.
3. Pay there with the practice checkout. The bill is marked paid only after the signed confirmation arrives.
4. **Prediction check** and **Cash cycle** show whether the warnings and reminders help.

Records are kept in `.local-db/`. To use Postgres or Supabase, or to turn on a provider, copy [.env.example](.env.example) to `.env` and follow the [hosting guide](deploy/README.md).

## How it is built

```mermaid
flowchart LR
  Owner --> Dashboard["Dashboard<br/>Next.js"]
  Dashboard --> API["API<br/>Hono"]
  Buyer --> Pages["Buyer payment pages"] --> API
  Timer["Schedule"] --> API
  API --> Core["Rules<br/>score, reminders, cash"]
  API --> DB[("Postgres")]
  API --> Out["Razorpay, Resend, Twilio<br/>or simulated"]
  Out -- "signed confirmation" --> API
```

| Folder | What is in it |
|---|---|
| `packages/core` | The rules, with no database: score, legal terms, reminder plan, cash forecast, translations |
| `packages/db` | Database access, imports, reminders, payments, backup |
| `packages/api` | Owner API, buyer pages, payment confirmations, scheduled work |
| `packages/seed` | Generator for the made-up business |
| `apps/dashboard` | The owner's dashboard |
| `supabase/migrations` | Database structure |

**Choices that matter**

- **Money is never guessed.** An online payment counts only after the payment gateway confirms it. A repeated confirmation is counted once. Cash and bank deposits are recorded by the business, from money it holds or its own bank statement.
- **Every warning has a reason.** The score is a set of clear rules, not a black box, and each business can change its limits in Settings.
- **Buyers are treated fairly.** Contact hours, limits, disputes and opt-outs are checked before every message.
- **Changes can be traced.** Important changes go to a history that cannot be edited, where each entry seals the one before it.

Rinmukti began as a loan-recovery platform for banks. That version is kept at the Git tag `lender-version`. The import checks, explainable scoring, contact rules, payment confirmation and change history were carried over.

## Tests

```bash
npm test                                    # all tests, on a throwaway local database
npm run typecheck
npm run typecheck -w @rinmukti/dashboard
npm run test:hosting                        # needs Docker: the API image against Postgres 17
npm run test:amplify                        # production build of the dashboard
```

## Read more

- [M101 product audit, safe demo scope and repeatable checks](docs/18-product-audit.md)
- [Grand finale roadmap and team tracker, M101–M115](docs/17-grand-finale-roadmap.md#team-tracker)
- [Trade credit walkthrough](docs/trade-credit-walkthrough.md): should I sell to this buyer on credit?
- [Trade credit roadmap and team tracker, M89–M100](docs/16-trade-credit-roadmap.md#team-tracker) for planned buyer checks, payment prediction and order decisions
- [How each part works](docs/features.md), with known limits
- [Design of the score, legal terms and reminder plan](docs/04-msme-invoice-collections.md)
- [Three-minute demo script](docs/demo-script.md) and [prediction report](docs/prediction-report.md)
- [Why the warnings use rules and not a trained model](docs/model-decision.md)
- [How many bills it can hold](docs/scale-report.md): tested up to 100,000
- [Hosting guide](deploy/README.md)
- [Incident runbook](docs/13-incident-runbook.md) and [records runbook](docs/14-records-runbook.md)
- Round 1: [deck](docs/submission/Rinmukti_Round1_Deck.pdf) and [project document](docs/submission/Rinmukti_Round1_Project_Document.pdf)
