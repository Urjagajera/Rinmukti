# Trade credit walkthrough

A buyer wants more goods on credit. Should the owner agree, and on what terms? This takes about four minutes. It is separate from the [three-minute demo](demo-script.md), which stays as it is.

**Everything here is made up:** the business, buyers, orders, payments and tax details. No GST or PAN office is asked, no message is sent and no money moves.

## Get ready

In two terminals:

```bash
npm run demo -- trade
```

```bash
npm run dashboard
```

The first command prints the days for today's story. It reads no `.env` file. Restart it to begin again. Sign in at <http://localhost:3000/login> with code `TRADE` and PIN `2468`.

## The steps

1. **A new buyer.** Open **Buyers → Add buyer**, type only a name and save. Under **Before you sell on credit** the page says "Not checked yet", "No payment history yet" and "No credit limit is known". Nothing is guessed. Bills already work for this buyer.
2. **An established buyer.** Open **Om Textiles**. They paid 0 of 8 bills on time, usually 8 days late, and kept 3 of 8 promised dates. Two things need checking. One is a ₹1,80,000 bill that came after their phone number changed, when their usual bill is ₹60,000. Open **Answer this**, write what you found and choose **It is fine**. It moves to **Answered before** with your reason.
3. **A small edit is not a problem.** Open **Neel Fashion**. Their email also changed, and nothing needs checking.
4. **The order.** On Om Textiles choose **Check a new order against this and your cash**. Enter an order of ₹1,00,000 and a cost of ₹60,000, with the dates the command printed. The answer is to ask for **₹80,000** first. The credit limit needs ₹80,000 and the cash needs only ₹40,000, so the larger one counts. It must be in the bank before the goods are paid for. The table also shows full credit and a late payment.
5. **Nothing was saved.** Go back to the buyer. The limit, the bills and the balance are the same.
6. **Who can see it.** Add a team member as Accountant and sign in as them. The section, the notices and the count are gone.

`npm test -- tradeCredit` checks the same story, and also the wrong and corrected tax details, a bill going overdue, opting out, a proof of payment sent twice with one reference, a payment taken back and an unrelated business.

## Not done yet

No owner or accountant has tried this. The roadmap asks for 3 to 5 people. Until then we do not claim that owners understand it or decide better with it.
