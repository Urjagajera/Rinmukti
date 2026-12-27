# Owner interviews

For the teammate who sits with a business owner. **Status: not done yet.** The results at the end are empty until someone has done them. Do not fill them with guesses.

The question: can an owner judge a buyer's offer without help?

**Whom to ask:** 3 to 5 people who sell on credit and chase payments themselves, or their accountants. Not friends who already know Rinmukti. Plan 30 minutes each.

## Before you start

```bash
npm run demo                             # restart it before every person
npm run start -w @rinmukti/dashboard     # after npm run build -w @rinmukti/dashboard, once
```

- Sign in with code `SAMPLE` and PIN `2468`, then close the laptop until task 1. Everything in it is made up.
- Save the *Tally example* from **Upload bills** on the desktop.
- Write this on paper, with the days that `npm run demo` prints. You need it for task 3:

> You have ₹70,000 in the bank. On **Friday** you pay staff ₹1,20,000. You never want to go below ₹10,000. Mehta Garments owes you ₹2,00,000. They offer ₹20,000 on **Thursday** and ₹1,80,000 next **Monday**.

- One person asks. A second one, if there is one, writes and watches the clock.

## Ask permission

Read this out. Each answer stands alone, and "no" to any of them is fine.

> We are a team building a tool for small businesses. We want to see where our screens are unclear. We are testing the tool, not you. All names and money on the screen are made up. Please do not show us your own customers' records. You can stop at any time.
>
> 1. May I write notes, without your name or your business's name?
> 2. May I record the sound? Only our team hears it, and we delete it after writing the notes.
> 3. May we quote a sentence of yours, without your name? I will read it back to you first.

Without a yes to question 1, talk, but write nothing down.

## First, their own story (5 minutes)

Ask before they see any screen. Let them talk.

1. Think of the last customer who paid late. What did you do, from the first day?
2. How did you decide how long to wait?
3. Did that late payment make you delay a payment of your own? Which one?
4. If a customer offers to pay in parts, how do you decide?

## Five tasks (15 minutes)

Read the task as it is written, then stay quiet. If they ask you something, say: "What would you do if I were not here?" After two minutes without progress, help, and write down that you helped.

| # | Say | They did it when |
|---|---|---|
| 1 | "This file has the bills people owe you. Put it into the tool." | Two bills are saved |
| 2 | "Which customer needs your attention first? Why?" | They say Mehta Garments, with a reason from the screen |
| 3 | **On paper, with the laptop closed:** "Here is Mehta's offer. Would you accept it?" Then open **Installments**: "Now look at this. What do you think now?" | They say the offer is not enough for Friday, and can say why |
| 4 | "What would you ask Mehta for? Do it here." | They ask for at least ₹60,000 before Friday and send it |
| 5 | You play Mehta: send the new plan from the buyer's link, and let them approve it. Then: "Mehta just gave you ₹60,000 in cash. Tell the tool." | The bill shows ₹1,40,000 left |

Write down their answer to the paper **before** you open the screen. That is the only way to see whether the screen helped.

## Check what they understood (5 minutes, between the tasks)

The table on the Installments screen is gone after task 4, so ask the first three right after task 3.

| When | Ask | Right answer |
|---|---|---|
| After task 3 | "With their offer, how much is missing to pay the staff?" | ₹30,000 |
| After task 3 | "And to keep your ₹10,000 as well?" | ₹40,000 |
| After task 3 | "What if Thursday's money never comes?" | Staff pay is short by ₹50,000. Listen for what they would do |
| In task 5, after they approve | "How much money do you have from Mehta now?" | None yet. It is a promise |

## Last questions (5 minutes)

1. Which word or number was unclear?
2. Would you use this for your next late bill? What would stop you?
3. A customer who still owes you wants a new order. Do you ask for money first? How much?
4. Has a customer ever been annoyed by reminders? What happened?

Thank them. Write the notes the same day, delete the recording, and give the person the next number: P1, P2 and so on.

**Never put into Git:** names, phone numbers, business names, places, recordings, photos, or a detail that lets someone guess who it was. The list of who is P1 stays with one person, on paper.

## What the results mean

- **Fewer than 3 of the first 5 explain the decision without help:** change the screen and ask new people.
- **Fewer than 5 people:** write what happened. Do not write shares or "most owners".
- Always give the count with the total: "2 of 4", not "50%".
- "I like it" is not a result. What they did is.
- The most common problem goes to the payment preview (M73) and the [demo script](demo-script.md). Question 3 of the last ones goes to the order check (M78), question 4 to the reminder advice (M79).

## Results

**0 people so far.** One row for each person. Time is in minutes and seconds. For each task: *alone*, *with help* or *not done*.

| Person | Sells what, in general words | Task 1 | Task 2 | Task 3 on paper | Task 3 on screen | Task 4 | Task 5 |
|---|---|---|---|---|---|---|---|
| P1 | | | | | | | |
| P2 | | | | | | | |
| P3 | | | | | | | |
| P4 | | | | | | | |
| P5 | | | | | | | |

| Person | ₹30,000 right | ₹40,000 right | Promise is not money | Late case understood | Unclear words | Would use it |
|---|---|---|---|---|---|---|
| P1 | | | | | | |
| P2 | | | | | | |
| P3 | | | | | | |
| P4 | | | | | | |
| P5 | | | | | | |

| What we saw | How many people, of how many | What we change |
|---|---|---|
| | | |

**Quotes we may use** (permission 3 given, read back, no name):
