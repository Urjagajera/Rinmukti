# The three-minute demo

For the two people who show Rinmukti to judges. One presents, one plays the buyer on a phone.

The story: a small shop cannot pay its staff on Friday. One buyer offers too little before that day. Rinmukti shows how much to ask for, and the shop is covered.

## Get ready

Do this once, with internet, on the computer you will present from:

```bash
npm install
npm run build -w @rinmukti/dashboard
```

Before every run, in two terminals:

```bash
npm run demo                             # the made-up business and the buyer's page
npm run start -w @rinmukti/dashboard     # the owner's screens
```

`npm run demo` prints the sign-in, the buyer's link and the days for today's story. **Restart it before each run.** It keeps everything in memory, so a restart puts the story back at the beginning. It reads no `.env` file, so it cannot send a real message or take real money.

1. Sign in at <http://localhost:3000/login> with code `SAMPLE` and PIN `2468`. After each restart you need to sign in again.
2. Open these in tabs, in this order: **Today**, **Payments & reminders → See all**, **Installments**.
3. Open the buyer's link on the phone, on the same Wi-Fi. No phone? Use a second browser window.
4. Set the browser to 110% or more, close other tabs and hide the bookmarks bar.

The days below are for a Monday. The command prints the right ones for the day you present.

## The script

The words come to about two and a half minutes at a normal pace. The rest is for clicks.

### 0–40 s. Friday is short

**Screen:** Today. Start on the headline, not on yourselves.

> On Friday this shop has to pay its staff ₹1,20,000. It has ₹70,000 in the bank. Rinmukti says it today: you will be ₹60,000 short, counting the ₹10,000 the owner always wants to keep.
>
> The money exists. Mehta Garments owes ₹2,00,000 and is already late.

**Click** *Try Mehta Garments* so the gap closes, then scroll to *Likely to be late*.

> Rinmukti marked this bill as likely late and says why: the last five bills were all paid late. The rules can be read, and the owner can change them. On 4,654 made-up bills they caught 73 of every 100 late ones. Guessing from the buyer's last payment caught 68.

### 40–80 s. The buyer makes an offer

**Screen:** Reminder history.

> Mehta got one polite reminder, and can reply STOP at any time. Kiran Tailors said the cloth arrived damaged, so that bill is on hold and nobody chases them.

**Screen:** Installments.

> Mehta answered from their phone: ₹20,000 on Thursday, the rest next Monday. It is only an offer. Until the owner approves it, no figure changes. And here is their record: one of three promised dates kept.

### 80–130 s. Should the owner say yes?

**Screen:** the same card, *Can you wait for this money?*

> Not on these terms. With ₹20,000 on Thursday, staff pay is ₹30,000 short, or ₹40,000 with the money the owner wants to keep. So ask for ₹60,000 on Thursday. The other ₹1,40,000 can wait until Monday.
>
> And if Thursday's money does not come? That is the third row: ₹60,000 missing. The owner knows on Monday what is at stake on Thursday.
>
> The message to Mehta is ready. It says nothing about staff pay or the bank balance.

**Click** *Decline and ask for this*. **Buyer:** refresh the phone and show the message. Then enter Thursday ₹60,000 and Monday ₹1,40,000 under *Request an installment plan*, and send. The presenter keeps talking.

### 130–180 s. Paid once, and covered

**Click** refresh, then *Approve plan*. **Buyer:** refresh, tap *Pay installment 1*, then *Pay ₹60,000.00 (simulated UPI)*.

> This payment is simulated, no real money moves. Mehta has a receipt for ₹60,000. If the payment company repeats its message, it is still one payment.

**Buyer:** go back and tap *Resend the same event*. **Screen:** refresh Installments, then Today.

> The first part is paid and ₹1,40,000 is left for Monday. And the first screen now says: you're covered.
>
> Rinmukti tells a small business what to ask for, before the day it needs the money.

## Check these figures

If one is different, restart `npm run demo`. A test walks through the whole story and checks them: `npx vitest run packages/api/test/demoStory.test.ts`.

| Step | You should see |
|---|---|
| Today, at the start | ₹60,000 short on the day of staff pay |
| Buyer's offer | Lowest balance −₹30,000, missing ₹40,000 |
| Suggested | ₹60,000 first, lowest balance ₹10,000, nothing missing |
| If the first payment comes late | Lowest balance −₹50,000, missing ₹60,000 |
| After the payment | ₹60,000 paid with one receipt, ₹1,40,000 left on SF118, received in 30 days ₹1,40,000 |
| Today, at the end | *You're covered* |

## Say it correctly

| Say | Do not say |
|---|---|
| A simulated payment | A bank transfer, or "we received the money" |
| 73 of 100 late bills on made-up data, against 68 for a simple guess | "73% accurate", or that it holds for real shops |
| It is about as good at the exact date as the guess: 3 days off for both | That it knows when a buyer will pay |
| A forecast from the figures the owner entered | A guarantee |
| SMS and WhatsApp are simulated here | That a message reached a phone |

More wrong warnings come with it too: 11 of every 100 warnings, against 10 for the guess. All the counts are in the [prediction report](prediction-report.md).

**If a judge asks what is missing:** no business owner has used it with real bills yet. The Hindi and Gujarati have not been checked by a native speaker. It learns only from the bills it is given.

## If something goes wrong

| Problem | Do this |
|---|---|
| The phone cannot open the link | Use the second browser window on the computer. Some Wi-Fi networks keep devices apart |
| No internet | Carry on. Nothing in the demo needs it once the dashboard is built. If Wi-Fi was off when you started, the buyer's link is for this computer only |
| A wrong click changed the story | Restart `npm run demo` and sign in again |
| The buyer is slow with the new plan | Show the *Suggested* row again and explain the late case while you wait |
| Nothing works | Play the recording and say that it is a recording |
| You are at 2:30 and not done | Skip the repeated payment message. Never skip the last screen |

The public sample at `/sample` is a second fallback. It needs no sign-in and shows the shortage, but not the plan, the approval or the payment.

## The backup recording

1. Restart the demo, then record one clean run of the script at 1920 × 1080, with the phone page in a window beside it.
2. Open on the headline *You'll be ₹60,000 short*. No title card before it.
3. Keep the address bar and the terminal out of the picture. They show the sign-in and the buyer's link.
4. Put "Made-up business, simulated payments" on screen for the whole recording.
5. Watch it once with the sound off. The story should still be clear.
6. Keep a copy on the presenting computer, not only online.

## Rehearsals

Fill this in. Until then nobody can say that the demo fits in three minutes.

| Check | Date | Who | Result |
|---|---|---|---|
| Timed run 1 | | | |
| Timed run 2 | | | |
| Buyer's page and Installments on a phone | | | |
| Full run with Wi-Fi off | | | |
| Recording watched to the end | | | |
