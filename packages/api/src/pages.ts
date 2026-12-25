import { addDays } from "@rinmukti/core";
import { disputeReasons } from "@rinmukti/db";
import type { BuyerHistory, BuyerPageView, BuyerPaymentView, InvoiceReceiptView } from "@rinmukti/db";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ist = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
  /* Light theme for buyer-facing pages (payment page, receipts, checkout), whatever the phone's dark-mode setting. */
  :root{color-scheme:light;--bg:#f3f4f6;--card:#fff;--text:#15171c;--muted:#5a5f6b;--line:#dfe2e7;--brand:#15171c;--late:#ff6b57;--come:#1a9fdb;--ok:#17703a;--warn:#8a5a00}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
  main{max-width:440px;margin:0 auto;padding:24px 16px}
  .card{background:var(--card);border-radius:14px;padding:20px;margin-bottom:16px}
  h1{font-size:20px;margin:0 0 4px;letter-spacing:-.01em}.muted{color:var(--muted);font-size:14px}
  .amount{font-size:38px;font-weight:700;letter-spacing:-.03em;line-height:1.15;margin:14px 0 6px}
  table{width:100%;border-collapse:collapse;font-size:14px}td{padding:10px 4px;border-top:1px solid var(--line);vertical-align:top}tr:first-child td{border-top:0}
  td.num{text-align:right;white-space:nowrap}label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
  .err{color:#b03a2e}
  textarea,input[type=number],select,input[type=date]{width:100%;padding:12px;border:1px solid var(--line);border-radius:8px;font:inherit;background:#fff;color:var(--text);margin-top:4px}
  .field{display:block;margin-top:12px}
  dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:12px 0 0}dt{color:var(--muted)}dd{margin:0;text-align:right;word-break:break-all}
  button{width:100%;padding:14px;border:0;border-radius:8px;background:var(--brand);color:#fff;font-family:inherit;font-size:16px;font-weight:600;cursor:pointer;margin-top:8px}
  button.secondary{background:transparent;color:var(--brand);border:1px solid var(--brand)}
  .badge{display:inline-block;padding:2px 10px;border-radius:12px;font-size:13px;font-weight:700;border:1px solid}
  .late{background:#ffe1dc;color:#7a1d10;border-radius:5px;padding:1px 7px;white-space:nowrap}
  a{color:inherit}:focus-visible{outline:2px solid var(--come);outline-offset:2px}input[type=checkbox]{width:18px;height:18px;margin:3px 0 0;accent-color:var(--brand);flex:none}
  .by{display:flex;align-items:center;gap:7px;justify-content:center;color:var(--muted);font-size:13px;margin-top:20px}
  .mark{display:inline-flex;gap:2px;align-items:flex-end}.mark i{width:5px;height:8px;border-radius:1.5px;background:var(--late)}.mark i:nth-child(2){width:1.5px;height:16px;border-radius:0;background:var(--text)}.mark i:nth-child(3){height:13px;background:var(--come)}
  h2{font-size:17px;margin:24px 4px 10px}summary{cursor:pointer;padding:4px 0}.go{display:block;text-align:center;padding:13px;border:1px solid var(--brand);border-radius:8px;font-weight:600;text-decoration:none;margin-top:10px}
  input[type=text]{width:100%;padding:12px;border:1px solid var(--line);border-radius:8px;font:inherit;font-size:18px;letter-spacing:.08em;text-transform:uppercase;margin-top:4px}
  .ok{color:var(--ok)}.warn{color:var(--warn)}
  pre{white-space:pre-wrap;font-size:13px;background:var(--bg);padding:10px;border-radius:8px}
</style></head><body><main>${body}<div class="by"><span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>Powered by Rinmukti</div></main></body></html>`;
}

export function mockCheckoutPage(p: { linkId: string; amountPaise: number; status: string; message?: string }) {
  const paid = p.status === "paid";
  return page(
    "Test checkout",
    `<div class="card">
      <span class="badge warn">TEST MODE · no real money</span>
      <h1 style="margin-top:12px">Invoice payment</h1>
      <div class="amount">${rupees(p.amountPaise)}</div>
      <div class="muted">Payment link ${esc(p.linkId)} · status <b>${esc(p.status)}</b></div>
      ${paid || p.status === "cancelled" ? "" : `<form method="post" action="/pay/mock/${esc(p.linkId)}/pay"><button>Pay ${rupees(p.amountPaise)} (simulated UPI)</button></form>`}
    </div>
    ${p.message ? `<div class="card"><pre>${esc(p.message)}</pre></div>` : ""}
    ${paid ? `<div class="card"><h1>Duplicate-delivery test</h1>
      <p class="muted">Gateways deliver webhooks at least once. These buttons send the last payment event again.</p>
      <form method="post" action="/pay/mock/${esc(p.linkId)}/replay?mode=same"><button class="secondary">Resend the same event</button></form>
      <form method="post" action="/pay/mock/${esc(p.linkId)}/replay?mode=new-event-id"><button class="secondary">Same payment, new event id</button></form>
    </div>` : ""}`,
  );
}

export function stopPage(token: string, seller: string, done: boolean) {
  return page("Stop reminders", `<div class="card">
    <h1>${done ? "Reminders stopped" : `Stop reminders from ${esc(seller)}?`}</h1>
    <p>${done ? `${esc(seller)} will not send more reminders to this email address. Any bills are still due.` : "They will send no more payment reminders to this email address. Any bills are still due."}</p>
    ${done ? "" : `<form method="post" action="/stop/${esc(token)}"><button>Stop reminders</button></form>`}
  </div>`);
}

export function notFoundPage(what: string) {
  return page("Not found", `<div class="card"><h1>${esc(what)} not found</h1></div>`);
}

const istDay = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m) - 1]} ${y}`;
};

/** The page behind the link in every reminder: what the buyer owes this seller, and how to pay it. */
export function buyerPage(token: string, v: BuyerPageView, today: string, error?: string) {
  const state = (due: string) => {
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000);
    return days > 0 ? `<span class="late">${days} day${days === 1 ? "" : "s"} overdue</span>` : days === 0 ? "due today" : `due in ${-days} day${days === -1 ? "" : "s"}`;
  };
  const approved = (id: number) => v.plans.some(p => p.invoice === id && p.status === "active");
  const rows = v.invoices.map((i) => `<tr><td>
      <label>${i.payable ? `<input type="checkbox" name="invoice" value="${i.id}">` : `<input type="checkbox" disabled>`}
      <span><b>${esc(i.number)}</b><br><span class="muted">due ${esc(istDay(i.dueDate))} · ${state(i.dueDate)}${
        i.status === "disputed" ? ` · <b class="warn">On hold</b>, under review, not payable here` : ""}${i.paidPaise > 0 ? ` · ${rupees(i.paidPaise)} of ${rupees(i.amountPaise)} already paid` : ""}${i.promisedOn && !approved(i.id) ? ` · you said you will pay by ${esc(istDay(i.promisedOn))}` : ""}</span></span></label>
    </td><td class="num">${rupees(i.outstandingPaise)}</td></tr>`).join("");
  const promised = v.invoices.filter((i) => i.promisedOn && !approved(i.id));
  const promisable = v.invoices.filter((i) => i.promisable);
  const lastDate = promised.map((i) => i.promisedOn!).sort().at(-1);
  const payable = v.invoices.filter((i) => i.payable);
  const late = payable.filter((i) => i.dueDate < today);
  const next = payable.find((i) => i.dueDate >= today); // soonest first
  const held = v.invoices.filter((i) => i.status === "disputed");
  const sum = (list: typeof v.invoices) => rupees(list.reduce((s, i) => s + i.outstandingPaise, 0));
  const dispute = disputeCards(token, v);
  const plan = installmentCards(token, v, today);
  const promise = promisable.length ? `<details class="card"${promised.length ? "" : " open"}><summary><b>${promised.length ? "Change the date" : "Can't pay today?"}</b></summary>
    <form method="post" action="/b/${esc(token)}/promise">
      <div class="muted">Choose the day you will pay. Reminders stop until then.</div>
      ${promisable.length === 1
        ? `<input type="hidden" name="invoice" value="${promisable[0]!.id}"><div style="margin-top:12px"><b>${esc(promisable[0]!.number)}</b> · ${rupees(promisable[0]!.outstandingPaise)}</div>`
        : `<div style="margin-top:12px">${promisable.map((i) =>
            `<label style="padding:6px 0"><input type="checkbox" name="invoice" value="${i.id}" checked><span><b>${esc(i.number)}</b> · ${rupees(i.outstandingPaise)}</span></label>`).join("")}</div>`}
      <label class="field" for="promise-date">I will pay by</label>
      <input id="promise-date" type="date" name="date" required min="${v.promise.from}" max="${v.promise.until}">
      <button class="secondary">Tell ${esc(v.sellerName)}</button>
      <p class="muted">Latest date: ${esc(istDay(v.promise.until))}. This does not change the invoice's due date or terms.</p>
    </form></details>` : "";
  const options = promise + plan.form + dispute.form;
  return page(
    `Pay ${v.sellerName}`,
    `<div class="card">
      <div class="muted">Payment request from</div>
      <h1>${esc(v.sellerName)}</h1>
      <div class="muted">for ${esc(v.contactName ? `${v.contactName}, ${v.buyerName}` : v.buyerName)}</div>
      ${v.invoices.length === 0 ? `<p class="ok"><b>Nothing is due. Thank you!</b></p>` : `
      <div class="amount">${rupees(v.totalPayablePaise)}</div>
      <div class="muted">to pay on ${payable.length} ${payable.length === 1 ? "bill" : "bills"}</div>
      <dl>
        ${late.length ? `<dt>Overdue now</dt><dd><b>${sum(late)}</b></dd>` : ""}
        ${next ? `<dt>Next due</dt><dd>${esc(istDay(next.dueDate))} · <span style="white-space:nowrap">${rupees(next.outstandingPaise)}</span></dd>` : ""}
        ${held.length ? `<dt>On hold, under review</dt><dd>${sum(held)}</dd>` : ""}
      </dl>`}
    </div>
    ${error ? `<div class="card err" role="alert">${esc(error)}</div>` : ""}
    ${v.started ? `<div class="card" role="status"><b class="warn">Payment not confirmed yet</b>
      <div class="muted">You opened a payment of ${rupees(v.started.amountPaise)} on ${esc(ist(v.started.at))}. It does not count as paid until the payment company confirms it. If money has left your account, wait for that before paying again.</div>
      <a class="go" href="${esc(v.started.url)}">Go back to this payment</a></div>` : ""}
    ${promised.length ? `<div class="card"><b class="ok">${esc(v.sellerName)} knows when to expect your payment</b>
      <div class="muted">${rupees(promised.reduce((s, i) => s + i.outstandingPaise, 0))} by ${esc(istDay(lastDate!))}. Reminders for ${
        promised.length === 1 ? "this invoice" : "these invoices"} wait until then. You can pay earlier at any time.</div></div>` : ""}
    ${v.invoices.length ? `<form method="post" action="/b/${esc(token)}/pay" class="card">
      <table>${rows}</table>
      ${v.totalPayablePaise >= 100 ? `<button name="all" value="1">Pay all ${rupees(v.totalPayablePaise)} by UPI</button>
      <button class="secondary">Pay selected invoices</button>` : ""}
      <p class="muted">You pay on the payment gateway's page. An invoice counts as paid only when the gateway confirms the payment; you get a receipt straight away.</p>
    </form>` : ""}
    ${dispute.cards}
    ${plan.cards}
    ${options ? `<h2>Other options</h2>${options}` : ""}
    ${v.receipts.length ? `<div class="card"><h1>Receipts from the last 30 days</h1><table>${v.receipts.map((r) =>
      `<tr><td><a href="/ir/${esc(r.token)}">${esc(r.receiptNo)}</a><br><span class="muted">${esc(ist(r.paidAt))}</span></td><td class="num">${rupees(r.amountPaise)}</td></tr>`).join("")}</table></div>` : ""}
    <div class="card"><b>Older bills and payments</b><div class="muted">See every bill and payment, including cash and bank transfers. You need a code, because this link may have been forwarded.</div>
      <a class="go" href="/b/${esc(token)}/history">See my history</a></div>
    <p class="muted">Questions about an invoice? Contact ${esc(v.sellerName)} directly. Reply STOP to their message to stop reminders.</p>`,
  );
}

export function invoiceReceiptPage(r: InvoiceReceiptView) {
  return page(
    `Receipt ${r.receiptNo}`,
    `<div class="card">
      <span class="badge ok">PAYMENT CONFIRMED</span>
      <h1 style="margin-top:12px">Payment receipt</h1>
      <div class="muted">Confirmed by the payment gateway</div>
      <div class="amount">${rupees(r.amountPaise)}</div>
      <dl>
        <dt>Receipt no.</dt><dd>${esc(r.receiptNo)}</dd>
        <dt>Paid to</dt><dd>${esc(r.sellerName)}</dd>
        <dt>Paid by</dt><dd>${esc(r.buyerName)}</dd>
        <dt>Paid at</dt><dd>${esc(ist(r.paidAt))}</dd>
        <dt>Method</dt><dd>${esc(r.method ?? "—")}</dd>
        <dt>Gateway ref.</dt><dd>${esc(r.providerPaymentId)}</dd>
      </dl>
    </div>
    <div class="card"><h1>Invoices</h1><table>${r.allocations.map((a) =>
      `<tr><td>${esc(a.invoiceNumber)}<br><span class="muted">${a.invoiceSettled ? "fully paid" : "part paid"}</span></td><td class="num">${rupees(a.amountPaise)}</td></tr>`).join("")}
      ${r.unallocatedPaise > 0 ? `<tr><td>Not applied to an invoice<br><span class="muted">${esc(r.sellerName)} will adjust or refund this</span></td><td class="num">${rupees(r.unallocatedPaise)}</td></tr>` : ""}
    </table></div>
    <p class="muted">To see what is still due, open the link in your latest reminder.</p>`, // never the link itself: a receipt may be in other hands
  );
}

function installmentCards(token: string, v: BuyerPageView, today: string) {
  const choices = v.invoices.filter(i => i.payable && !i.promisedOn && i.outstandingPaise >= 200 &&
    !v.plans.some(p => p.invoice === i.id && ["pending","active"].includes(p.status)));
  const cards = v.plans.map(p => {
    const index = p.schedule.findIndex(s => s.remaining > 0);
    const next = p.schedule[index];
    const active = p.status === "active";
    const bill = v.invoices.find(i => i.id === p.invoice);
    return `<section class="card"><div class="muted">${esc(p.bill)} · Request #${p.id}</div>
      <h1>Installments · ${esc(p.status)}</h1>
      ${p.status==="pending" ? '<p class="muted">Waiting for the seller. Reminders continue until approval.</p>' : ""}
      ${p.note ? `<p>Seller response · ${esc(p.note)}</p>` : ""}
      ${p.missed ? `<p class="err">The ${esc(istDay(p.missed))} payment was missed. Contact the seller to arrange new terms.</p>` : ""}
      <table>${p.schedule.map(s => `<tr><td>${esc(istDay(s.date))}</td><td class="num">${rupees(s.paise)}
        ${active ? `<br><span class="muted">${s.remaining ? rupees(s.remaining)+" left" : "Paid"}</span>` : ""}</td></tr>`).join("")}</table>
      ${active && next && bill?.payable ? `<form method="post" action="/b/${esc(token)}/pay">
        <input type="hidden" name="invoice" value="${p.invoice}"><input type="hidden" name="plan" value="${p.id}">
        <input type="hidden" name="step" value="${index}"><input type="hidden" name="remaining" value="${next.remaining}">
        <button>Pay installment ${index+1} · ${rupees(Math.max(100,next.remaining))}</button></form>
        <p class="muted">Reminders pause while you stay on schedule. You can also pay the full balance above.</p>` : ""}
    </section>`;
  }).join("");
  if (!choices.length) return { cards, form: "" };
  return { cards, form: `<details class="card"><summary><b>Request an installment plan</b></summary>
    <form method="post" action="/b/${esc(token)}/installments">
    <label class="field">Invoice<select name="invoice" required>${choices.map(i => `<option value="${i.id}">${esc(i.number)} · ${rupees(i.outstandingPaise)}</option>`).join("")}</select></label>
    <p class="muted">Pick two to four dates within a year. Leave amounts blank for an equal split, or enter the exact amounts in rupees. The last payment includes rounding.</p>
    ${[1,2,3,4].map(k=>`<div style="display:grid;grid-template-columns:1.4fr 1fr;gap:8px">
      <label class="field">Date ${k}${k>2?" (optional)":""}<input type="date" name="date${k}" min="${addDays(today,1)}" max="${addDays(today,365)}" ${k<3?"required":""}></label>
      <label class="field">Amount ${k}<input type="number" name="amount${k}" step="0.01" min="1" placeholder="Auto"></label>
    </div>`).join("")}
    <p class="muted">The seller must approve your request. The original invoice due date stays the same.</p>
    <button>Send for approval</button></form></details>` };
}

function disputeCards(token: string, v: BuyerPageView) {
  const eligible = v.invoices.filter(i => i.status !== "disputed");
  const cards = `<section id="disputes">
    ${v.disputes.map(d => `<div class="card" style="overflow-wrap:anywhere">
      <div class="muted">${esc(d.bill)} · Dispute #${d.id}</div>
      <h1>${d.closed ? "Resolved" : "Under review"}</h1>
      <strong>${esc(d.reason)}</strong><p>${esc(d.details)}</p>
      ${d.response ? `<b>Seller response</b><p>${esc(d.response)}</p>` : ""}
      ${d.closed ? "" : '<p class="muted">Reminders for this invoice are paused. Return here for updates.</p>'}
    </div>`).join("")}
  </section>`;
  const form = eligible.length ? `<details class="card"><summary><b>Report a problem</b></summary>
      <form method="post" action="/b/${esc(token)}/dispute">
        <label class="field">Invoice<select name="invoice" required><option value="">Choose a bill</option>
          ${eligible.map(i => `<option value="${i.id}">${esc(i.number)} · ${rupees(i.outstandingPaise)}</option>`).join("")}
        </select></label>
        <label class="field">Reason<select name="reason" required><option value="">Choose a reason</option>
          ${disputeReasons.map(reason => `<option>${esc(reason)}</option>`).join("")}
        </select></label>
        <label class="field">What happened?<textarea name="details" rows="3" minlength="3" maxlength="1000" required></textarea></label>
        <p class="muted">Only this bill will be paused. Existing payment promises, installment plans and scheduled calls for it will be cancelled. The balance stays unchanged.</p>
        <button>Submit dispute</button>
      </form></details>` : "";
  return { cards, form };
}

/** Asks for the code. The link alone never shows past bills or payments. */
export function historyGatePage(token: string, seller: string, canEmail: boolean, say: { error?: string; note?: string }) {
  const at = `/b/${esc(token)}/history`;
  return page("Your history", `<div class="card">
      <div class="muted">${esc(seller)}</div>
      <h1>See your bills and payments</h1>
      <p class="muted">This link may have been forwarded, so your history needs a code. It opens for 24 hours, on this device only.</p>
      ${say.error ? `<p class="err" role="alert">${esc(say.error)}</p>` : ""}${say.note ? `<p class="ok" role="status">${esc(say.note)}</p>` : ""}
      <form method="post" action="${at}/open">
        <label class="field" for="code">Code</label>
        <input id="code" type="text" name="code" required maxlength="20" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false">
        <button>Show my history</button>
      </form>
    </div>
    <div class="card"><b>No code?</b>
      ${canEmail ? `<form method="post" action="${at}/email"><p class="muted">We can send one to the email address ${esc(seller)} has for you.</p><button class="secondary">Email me a code</button></form>
      <p class="muted">Or ask ${esc(seller)} for one.</p>` : `<p class="muted">Ask ${esc(seller)} for one. Call the number you normally use.</p>`}
    </div>
    <a class="go" href="/b/${esc(token)}">Back to what is due</a>`);
}

const HOW = { online: "Paid online", cash: "Cash", bank: "Bank transfer", books: "In the seller's books" } as const;

export function historyPage(token: string, h: BuyerHistory, today: string) {
  const at = `/b/${esc(token)}/history`;
  const billState = (b: BuyerHistory["bills"][number]) =>
    b.status === "paid" ? `<span class="ok">Paid${b.paidOn ? ` on ${esc(istDay(b.paidOn))}` : ""}</span>`
      : `${b.status === "disputed" ? `<b class="warn">On hold, under review</b>` : b.dueDate < today ? `<span class="late">Overdue</span>` : "Not due yet"} · ${rupees(b.paise - b.paidPaise)} left${b.paidPaise ? `, ${rupees(b.paidPaise)} paid` : ""}`;
  return page("Your history", `<div class="card">
      <div class="muted">${esc(h.sellerName)}</div>
      <h1>Bills and payments</h1>
      <div class="muted">for ${esc(h.buyerName)}</div>
      <a class="go" href="/b/${esc(token)}">What is due now</a>
    </div>
    <div class="card"><h1>Payments</h1>${h.payments.length ? `<table>${h.payments.map((p) => `<tr><td><b>${esc(istDay(p.paidOn))}</b> · ${HOW[p.how]}
      <br><span class="muted">${p.bills.length ? `for ${p.bills.map((b) => esc(b.number)).join(", ")}` : ""}${p.unusedPaise ? `${p.bills.length ? " · " : ""}${rupees(p.unusedPaise)} not used on a bill yet` : ""}</span>
      ${p.receiptToken ? `<br><a href="/ir/${esc(p.receiptToken)}">Receipt ${esc(p.reference ?? "")}</a>` : p.offlineId !== null ? `<br><a href="${at}/payment/${p.offlineId}">Payment record</a>` : ""}</td><td class="num">${rupees(p.paise)}</td></tr>`).join("")}</table>` : `<p class="muted">No payments yet.</p>`}</div>
    <div class="card"><h1>Bills</h1>${h.bills.length ? `<table>${h.bills.map((b) => `<tr><td><b>${esc(b.number)}</b><br><span class="muted">${esc(istDay(b.invoiceDate))} · due ${esc(istDay(b.dueDate))}<br>${billState(b)}</span></td><td class="num">${rupees(b.paise)}</td></tr>`).join("")}</table>` : `<p class="muted">No bills yet.</p>`}</div>
    ${h.more ? `<p class="muted">Showing the latest 100. Ask ${esc(h.sellerName)} for older ones.</p>` : ""}
    <p class="muted">Something missing or wrong? Tell ${esc(h.sellerName)}.</p>
    <form method="post" action="${at}/close"><button class="secondary">Close history on this device</button></form>`);
}

/** Cash or a bank transfer the business recorded. Not confirmed by a payment company, and it says so. */
export function offlineReceiptPage(token: string, h: BuyerHistory, p: BuyerPaymentView) {
  return page("Payment record", `<div class="card">
      <span class="badge">RECORDED BY THE SELLER</span>
      <h1 style="margin-top:12px">Payment record</h1>
      <div class="amount">${rupees(p.paise)}</div>
      <dl>
        <dt>Record no.</dt><dd>${p.offlineId}</dd>
        <dt>Paid to</dt><dd>${esc(h.sellerName)}</dd>
        <dt>Paid by</dt><dd>${esc(h.buyerName)}</dd>
        <dt>Paid on</dt><dd>${esc(istDay(p.paidOn))}</dd>
        <dt>How</dt><dd>${HOW[p.how]}</dd>
        ${p.reference ? `<dt>Bank reference</dt><dd>${esc(p.reference)}</dd>` : ""}
      </dl>
    </div>
    <div class="card"><h1>Bills</h1><table>${p.bills.map((b) => `<tr><td>${esc(b.number)}</td><td class="num">${rupees(b.paise)}</td></tr>`).join("")}
      ${p.unusedPaise ? `<tr><td>Not used on a bill yet</td><td class="num">${rupees(p.unusedPaise)}</td></tr>` : ""}</table></div>
    <p class="muted">${esc(h.sellerName)} recorded this payment. No payment company confirmed it.</p>
    <a class="go" href="/b/${esc(token)}/history">Back to history</a>`);
}
