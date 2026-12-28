import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { addDays, dayText, isLang, LANGS, localize, type Lang } from "@rinmukti/core";
import { buyerTranslator, type BuyerKey } from "./buyerWords";
import { disputeReasons } from "@rinmukti/db";
import type { BuyerHistory, BuyerPageView, BuyerPaymentView, BuyerProofView, InvoiceReceiptView, SignedRecord } from "@rinmukti/db";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN-u-nu-latn", gu: "gu-IN-u-nu-latn" };

/** Who is reading: the language, and the address of this page for the language links. */
export interface Reader { lang: Lang; path: string }

const LANG_COOKIE = "rmk_buyer_lang";
/** The language chosen on the page, else the one this buyer gets reminders in. A choice is remembered on this device. */
export function readerOf(c: Context, preferred?: string, path = c.req.path): Reader {
  const asked = c.req.query("lang");
  if (isLang(asked)) setCookie(c, LANG_COOKIE, asked, { path: "/", maxAge: 31_536_000, sameSite: "Lax", httpOnly: true });
  const lang = [asked, getCookie(c, LANG_COOKIE), preferred].find(isLang) ?? "en";
  return { lang, path };
}

/** Everything filled in is escaped here, so a label can go straight into the page. */
function wordsFor({ lang }: Reader) {
  const t = buyerTranslator(lang);
  return {
    t: (key: BuyerKey, vars: Record<string, string | number> = {}) => t(key, Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, esc(String(v))]))),
    /** A sentence from the rules, such as why a date was refused. */
    say: (text: string) => esc(localize(text, lang)),
    day: (iso: string) => dayText(iso, lang),
    ist: (iso: string) => new Date(iso).toLocaleString(LOCALE[lang], { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST",
  };
}

/** Puts back what was typed after a change of language or an error. Kept in this tab only, and dropped at the next page. The code is never kept. */
const KEEP = `<script>(()=>{const s=sessionStorage,k="rmk:"+location.pathname.replace(/\\/(pay|dispute|installments(\\/\\d+)?|promise|proof|details)$/,""),f=()=>[...document.querySelectorAll("input:not([type=hidden]):not([type=file]):not([name=code]),select,textarea")],d=()=>[...document.querySelectorAll("details")];
const save=()=>{try{s.setItem(k,JSON.stringify([f().map(e=>e.type=="checkbox"?e.checked:e.value),d().map(e=>e.open)]))}catch{}};
try{const v=JSON.parse(s.getItem(k)||"null");s.removeItem(k);const e=f(),o=d();if(v&&v[0].length==e.length&&v[1].length==o.length&&(/[?&]lang=/.test(location.search)||document.querySelector("[role=alert]"))){e.forEach((x,i)=>x.type=="checkbox"?x.checked=v[0][i]:x.value=v[0][i]);o.forEach((x,i)=>x.open=v[1][i])}}catch{}
document.querySelectorAll("form").forEach(x=>x.addEventListener("submit",save));document.querySelectorAll(".langs a").forEach(x=>x.addEventListener("click",save))})()</script>`;

/** The bridge: with its gap while money is due, whole once it is paid. Decoration; the words say the same. */
const bridge = (name: "gap" | "whole") => `<img class="bridge" src="/art/${name}.webp" width="880" height="300" alt="">`;

/** `title` and `body` are HTML: text in them is already escaped. */
function page(w: Reader, title: string, body: string) {
  const { t } = wordsFor(w);
  const langs = `<nav class="langs" aria-label="${t("Language")}">${(Object.keys(LANGS) as Lang[]).map((l) =>
    `<a href="${esc(w.path)}?lang=${l}" lang="${l}"${l === w.lang ? ' aria-current="true"' : ""}>${LANGS[l]}</a>`).join("")}</nav>`;
  return `<!doctype html><html lang="${w.lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>
  /* Light theme for buyer-facing pages (payment page, receipts, checkout), whatever the phone's dark-mode setting.
     The same ink, cream and one red as the seller's app: red is only for what is late, missing or wrong. */
  :root{color-scheme:light;--bg:#fcecd0;--card:#fff7e6;--text:#0b2583;--muted:#3d4f8c;--line:#123cc826;--edge:#123cc880;--brand:#123cc8;--soft:#f6dfb4;--red:#bf300c}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
  main{max-width:440px;margin:0 auto;padding:16px 16px 24px}
  .card{background:var(--card);border-radius:16px;padding:20px;margin-bottom:16px;overflow-wrap:anywhere}
  .bridge{display:block;width:calc(100% + 40px);height:auto;margin:-20px -20px 16px;border-radius:16px 16px 0 0}
  h1,.card h2{font-size:20px;line-height:28px;margin:0 0 4px}.muted{color:var(--muted);font-size:14px}
  .amount{font:400 40px/48px Georgia,"Noto Serif",serif;letter-spacing:-.02em;margin:12px 0 4px}
  table{width:100%;border-collapse:collapse;font-size:14px}td{padding:12px 4px;border-top:1px solid var(--line);vertical-align:top}tr:first-child td{border-top:0}
  td.num{text-align:right;white-space:nowrap}label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
  .err,.warn{color:var(--red)}.ok{color:var(--brand)}
  textarea,input:not([type=checkbox]),select{width:100%;min-height:48px;padding:12px;border:1px solid var(--edge);border-radius:12px;font:inherit;background:#fffdf7;color:var(--text);margin-top:4px}
  input[name=code]{font-size:18px;letter-spacing:.08em;text-transform:uppercase}
  .field{display:block;margin-top:12px}
  dl{display:grid;grid-template-columns:auto 1fr;gap:8px 12px;margin:12px 0 0}dt{color:var(--muted)}dd{margin:0;text-align:right}
  button,.go{display:block;width:100%;min-height:48px;padding:12px;border:1px solid var(--brand);border-radius:12px;font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer;margin-top:12px}
  button{background:var(--brand);color:#fff7e6}button.secondary,.go{background:transparent;color:var(--brand)}
  .badge{display:inline-block;padding:4px 12px;border-radius:12px;font-size:14px;font-weight:700;border:1px solid}
  .late{background:#ffe6d3;color:var(--red);border-radius:4px;padding:0 8px;white-space:nowrap}
  a{color:inherit}:focus-visible{outline:3px solid var(--text);outline-offset:2px}input[type=checkbox]{width:20px;height:20px;margin:2px 0 0;accent-color:var(--brand);flex:none}
  .by{display:flex;align-items:center;gap:8px;justify-content:center;color:var(--muted);font-size:14px;margin-top:20px}
  main>h2{font-size:20px;line-height:28px;margin:24px 4px 12px}summary{cursor:pointer;padding:12px 0;margin:-12px 0}
  .langs{display:flex;gap:4px;margin-bottom:12px}.langs a{flex:1;min-height:44px;display:grid;place-items:center;border-radius:12px;color:var(--muted);text-decoration:none;font-size:14px;font-weight:600}.langs a[aria-current]{background:var(--soft);color:var(--text)}
  pre{white-space:pre-wrap;font-size:14px;background:var(--bg);padding:12px;border-radius:8px}
  /* The same weight as in the seller's app: cards land, buttons lift and press down. */
  @keyframes land{from{opacity:0;translate:0 16px}}@keyframes shake{20%,60%{translate:-6px}40%,80%{translate:6px}}
  @media(prefers-reduced-motion:no-preference){
    :root{--spring:cubic-bezier(.3,1.5,.5,1)}
    .card{animation:land .5s var(--spring) backwards}.card:nth-of-type(n+2){animation-delay:.08s}.err{animation:shake .45s}
    button,.go{transition:translate .3s var(--spring),scale .3s var(--spring),box-shadow .3s var(--spring)}
    @media(hover:hover){button:hover,.go:hover{translate:0 -3px;box-shadow:0 4px 0 var(--text)}.secondary:hover,.go:hover{box-shadow:0 4px 0 var(--edge)}}
    button:active,.go:active{translate:0 1px;scale:.97;box-shadow:none}
  }
</style></head><body><main>${langs}${body}<div class="by"><svg width="24" height="18" viewBox="0 0 32 24" aria-hidden="true"><path fill="#123cc8" d="M0 2h32v22h-6v-4a10 10 0 0 0-20 0v4H0z"/><path fill="#bf300c" d="M13 2h6l-1.5 8.2a10 10 0 0 0-3 0z"/></svg>${t("Powered by Rinmukti")}</div></main>${KEEP}</body></html>`;
}

export function mockCheckoutPage(w: Reader, p: { linkId: string; amountPaise: number; status: string; message?: string }) {
  const { t } = wordsFor(w);
  const paid = p.status === "paid";
  return page(w,
    t("Invoice payment"),
    `<div class="card">
      <span class="badge warn">${t("TEST MODE · no real money")}</span>
      <h1 style="margin-top:12px">${t("Invoice payment")}</h1>
      <div class="amount">${rupees(p.amountPaise)}</div>
      <div class="muted">${t("Payment link {id} · status {status}", { id: p.linkId, status: t(p.status as BuyerKey) })}</div>
      ${paid || p.status === "cancelled" ? "" : `<form method="post" action="/pay/mock/${esc(p.linkId)}/pay"><button>${t("Pay {amount} (simulated UPI)", { amount: rupees(p.amountPaise) })}</button></form>`}
    </div>
    ${p.message ? `<div class="card" lang="en"><pre>${esc(p.message)}</pre></div>` : ""}
    ${paid ? `<div class="card" lang="en"><h2>Duplicate-delivery test</h2>
      <p class="muted">Gateways deliver webhooks at least once. These buttons send the last payment event again.</p>
      <form method="post" action="/pay/mock/${esc(p.linkId)}/replay?mode=same"><button class="secondary">Resend the same event</button></form>
      <form method="post" action="/pay/mock/${esc(p.linkId)}/replay?mode=new-event-id"><button class="secondary">Same payment, new event id</button></form>
    </div>` : ""}`,
  );
}

export function stopPage(w: Reader, token: string, seller: string, done: boolean) {
  const { t } = wordsFor(w);
  return page(w, t("Stop reminders"), `<div class="card">
    <h1>${done ? t("Reminders stopped") : t("Stop reminders from {seller}?", { seller })}</h1>
    <p>${done ? t("{seller} will not send more reminders to this email address. Any bills are still due.", { seller }) : t("They will send no more payment reminders to this email address. Any bills are still due.")}</p>
    ${done ? "" : `<form method="post" action="/stop/${esc(token)}"><button>${t("Stop reminders")}</button></form>`}
  </div>`);
}

export function notFoundPage(w: Reader, what: BuyerKey) {
  const text = wordsFor(w).t(what);
  return page(w, text, `<div class="card"><h1>${text}</h1></div>`);
}

/** Back from the payment site, but it has not confirmed the money. Reloading asks it again. */
export function unconfirmedPage(w: Reader) {
  const { t } = wordsFor(w);
  return page(w, t("Payment not confirmed yet"), `<div class="card" role="status"><h1>${t("Payment not confirmed yet")}</h1>
    <p>${t("If money has left your account, do not pay again. Reload this page in a minute, or open the link in your reminder later.")}</p></div>`);
}

/** The page behind the link in every reminder: what the buyer owes this seller, and how to pay it. */
export function buyerPage(w: Reader, token: string, v: BuyerPageView, today: string, error?: string) {
  const { t, say, day, ist } = wordsFor(w);
  const seller = v.sellerName;
  const state = (due: string) => {
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000);
    return days > 0 ? `<span class="late">${t(days === 1 ? "{n} day overdue" : "{n} days overdue", { n: days })}</span>`
      : days === 0 ? t("due today") : t(days === -1 ? "due in {n} day" : "due in {n} days", { n: -days });
  };
  const approved = (id: number) => v.plans.some(p => p.invoice === id && p.status === "active");
  const rows = v.invoices.map((i) => `<tr><td>
      <label>${i.payable ? `<input type="checkbox" name="invoice" value="${i.id}">` : `<input type="checkbox" disabled>`}
      <span><b>${esc(i.number)}</b><br><span class="muted">${t("due {date}", { date: day(i.dueDate) })} · ${state(i.dueDate)}${
        i.status === "disputed" ? ` · <b class="warn">${t("On hold")}</b>, ${t("under review, not payable here")}` : ""}${i.paidPaise > 0 ? ` · ${t("{paid} of {total} already paid", { paid: rupees(i.paidPaise), total: rupees(i.amountPaise) })}` : ""}${i.promisedOn && !approved(i.id) ? ` · ${t("you said you will pay by {date}", { date: day(i.promisedOn) })}` : ""}</span></span></label>
    </td><td class="num">${rupees(i.outstandingPaise)}</td></tr>`).join("");
  const promised = v.invoices.filter((i) => i.promisedOn && !approved(i.id));
  const promisable = v.invoices.filter((i) => i.promisable);
  const lastDate = promised.map((i) => i.promisedOn!).sort().at(-1);
  const payable = v.invoices.filter((i) => i.payable);
  const late = payable.filter((i) => i.dueDate < today);
  const next = payable.find((i) => i.dueDate >= today); // soonest first
  const held = v.invoices.filter((i) => i.status === "disputed");
  const sum = (list: typeof v.invoices) => rupees(list.reduce((s, i) => s + i.outstandingPaise, 0));
  // Paying comes first. But after an unconfirmed payment, the warning about it does.
  const payAll = v.totalPayablePaise >= 100 && `<button name="all" value="1">${t("Pay all {amount} by UPI", { amount: rupees(v.totalPayablePaise) })}</button>`;
  const dispute = disputeCards(w, token, v);
  const plan = installmentCards(w, token, v, today);
  const promise = promisable.length ? `<details class="card"${promised.length ? "" : " open"}><summary><b>${promised.length ? t("Change the date") : t("Can't pay today?")}</b></summary>
    <form method="post" action="/b/${esc(token)}/promise">
      <div class="muted">${t("Choose the day you will pay. Reminders stop until then.")}</div>
      ${promisable.length === 1
        ? `<input type="hidden" name="invoice" value="${promisable[0]!.id}"><div style="margin-top:12px"><b>${esc(promisable[0]!.number)}</b> · ${rupees(promisable[0]!.outstandingPaise)}</div>`
        : `<div style="margin-top:12px">${promisable.map((i) =>
            `<label style="padding:6px 0"><input type="checkbox" name="invoice" value="${i.id}" checked><span><b>${esc(i.number)}</b> · ${rupees(i.outstandingPaise)}</span></label>`).join("")}</div>`}
      <label class="field" for="promise-date">${t("I will pay by")}</label>
      <input id="promise-date" type="date" name="date" required min="${v.promise.from}" max="${v.promise.until}">
      <button class="secondary">${t("Tell {seller}", { seller })}</button>
      <p class="muted">${t("Latest date: {date}. This does not change the invoice's due date or terms.", { date: day(v.promise.until) })}</p>
    </form></details>` : "";
  const options = proofForm(w, token, v, today) + promise + plan.form + dispute.form;
  return page(w,
    t("Pay {seller}", { seller }),
    `<div class="card">
      ${bridge(v.invoices.length ? "gap" : "whole")}
      <div class="muted">${t("Payment request from")}</div>
      <h1>${esc(seller)}</h1>
      <div class="muted">${t("for {name}", { name: v.contactName ? `${v.contactName}, ${v.buyerName}` : v.buyerName })}</div>
      ${v.invoices.length === 0 ? `<p class="ok"><b>${t("Nothing is due. Thank you!")}</b></p>` : `
      <div class="amount">${rupees(v.totalPayablePaise)}</div>
      <div class="muted">${t(payable.length === 1 ? "to pay on {n} bill" : "to pay on {n} bills", { n: payable.length })}</div>
      ${payAll && !v.started ? `<form method="post" action="/b/${esc(token)}/pay">${payAll}</form>` : ""}
      <dl>
        ${late.length ? `<dt>${t("Overdue now")}</dt><dd><b>${sum(late)}</b></dd>` : ""}
        ${next ? `<dt>${t("Next due")}</dt><dd>${esc(day(next.dueDate))} · <span style="white-space:nowrap">${rupees(next.outstandingPaise)}</span></dd>` : ""}
        ${held.length ? `<dt>${t("On hold, under review")}</dt><dd>${sum(held)}</dd>` : ""}
      </dl>`}
    </div>
    ${error ? `<div class="card err" role="alert">${say(error)}</div>` : ""}
    ${v.started ? `<div class="card" role="status"><b class="warn">${t("Payment not confirmed yet")}</b>
      <div class="muted">${t("You opened a payment of {amount} on {time}. It does not count as paid until the payment company confirms it. If money has left your account, wait for that before paying again.", { amount: rupees(v.started.amountPaise), time: ist(v.started.at) })}</div>
      <a class="go" href="${esc(v.started.url)}">${t("Go back to this payment")}</a></div>` : ""}
    ${promised.length ? `<div class="card"><b class="ok">${t("{seller} knows when to expect your payment", { seller })}</b>
      <div class="muted">${t(promised.length === 1 ? "{amount} by {date}. Reminders for this invoice wait until then. You can pay earlier at any time." : "{amount} by {date}. Reminders for these invoices wait until then. You can pay earlier at any time.",
        { amount: rupees(promised.reduce((s, i) => s + i.outstandingPaise, 0)), date: day(lastDate!) })}</div></div>` : ""}
    ${v.invoices.length ? `<form method="post" action="/b/${esc(token)}/pay" class="card">
      <table>${rows}</table>
      ${payAll ? `${v.started ? payAll : ""}<button class="secondary">${t("Pay selected invoices")}</button>` : ""}
      <p class="muted">${t("You pay on the payment gateway's page. An invoice counts as paid only when the gateway confirms the payment; you get a receipt straight away.")}</p>
    </form>` : ""}
    ${proofCard(w, v.proofs, seller)}
    ${dispute.cards}
    ${plan.cards}
    ${options ? `<h2>${t("Other options")}</h2>${options}` : ""}
    ${v.receipts.length ? `<div class="card"><h2>${t("Receipts from the last 30 days")}</h2><table>${v.receipts.map((r) =>
      `<tr><td><a href="/ir/${esc(r.token)}">${esc(r.receiptNo)}</a><br><span class="muted">${esc(ist(r.paidAt))}</span></td><td class="num">${rupees(r.amountPaise)}</td></tr>`).join("")}</table></div>` : ""}
    <div class="card"><b>${t("Your account with {seller}", { seller })}</b><div class="muted">${t("Your payment record, past bills and payments, your details and your language. You need a code, because this link may have been forwarded.")}</div>
      <a class="go" href="/b/${esc(token)}/history">${t("Open my account")}</a></div>
    <p class="muted">${t("Questions about an invoice? Contact {seller} directly. Reply STOP to their message to stop reminders.", { seller })}</p>`,
  );
}

export function invoiceReceiptPage(w: Reader, r: InvoiceReceiptView) {
  const { t, ist } = wordsFor(w);
  return page(w,
    t("Receipt {no}", { no: r.receiptNo }),
    `<div class="card">
      ${bridge("whole")}
      <span class="badge ok">${t("PAYMENT CONFIRMED")}</span>
      <h1 style="margin-top:12px">${t("Payment receipt")}</h1>
      <div class="muted">${t("Confirmed by the payment gateway")}</div>
      <div class="amount">${rupees(r.amountPaise)}</div>
      <dl>
        <dt>${t("Receipt no.")}</dt><dd>${esc(r.receiptNo)}</dd>
        <dt>${t("Paid to")}</dt><dd>${esc(r.sellerName)}</dd>
        <dt>${t("Paid by")}</dt><dd>${esc(r.buyerName)}</dd>
        <dt>${t("Paid at")}</dt><dd>${esc(ist(r.paidAt))}</dd>
        <dt>${t("Method")}</dt><dd>${esc(r.method ?? "—")}</dd>
        <dt>${t("Gateway ref.")}</dt><dd>${esc(r.providerPaymentId)}</dd>
      </dl>
    </div>
    <div class="card"><h2>${t("Invoices")}</h2><table>${r.allocations.map((a) =>
      `<tr><td>${esc(a.invoiceNumber)}<br><span class="muted">${a.invoiceSettled ? t("fully paid") : t("part paid")}</span></td><td class="num">${rupees(a.amountPaise)}</td></tr>`).join("")}
      ${r.unallocatedPaise > 0 ? `<tr><td>${t("Not applied to an invoice")}<br><span class="muted">${t("{seller} will adjust or refund this", { seller: r.sellerName })}</span></td><td class="num">${rupees(r.unallocatedPaise)}</td></tr>` : ""}
    </table></div>
    <p class="muted">${t("To see what is still due, open the link in your latest reminder.")}</p>`, // never the link itself: a receipt may be in other hands
  );
}

function installmentCards(w: Reader, token: string, v: BuyerPageView, today: string) {
  const { t, day } = wordsFor(w);
  const choices = v.invoices.filter(i => i.payable && !i.promisedOn && i.outstandingPaise >= 200 &&
    !v.plans.some(p => p.invoice === i.id && ["pending","active"].includes(p.status)));
  const list = v.plans.map(p => {
    const index = p.schedule.findIndex(s => s.remaining > 0);
    const next = p.schedule[index];
    const active = p.status === "active";
    const bill = v.invoices.find(i => i.id === p.invoice);
    return `<section class="card"><div class="muted">${esc(p.bill)} · ${t("Request #{n}", { n: p.id })}</div>
      <h2>${t("Installments · {status}", { status: t(p.status as BuyerKey) })}</h2>
      ${p.status!=="pending" ? "" : p.proposedBy==="buyer" ? `<p class="muted">${t("Waiting for the seller. Reminders continue until approval.")}</p>`
        : `<p><b>${t("{seller} offers you these installments. Do you accept?", { seller: v.sellerName })}</b></p>`}
      ${p.note ? `<p>${t("Seller response")} · ${esc(p.note)}</p>` : ""}
      ${p.missed ? `<p class="err">${t("The {date} payment was missed. Contact the seller to arrange new terms.", { date: day(p.missed) })}</p>` : ""}
      <table>${p.schedule.map(s => `<tr><td>${esc(day(s.date))}</td><td class="num">${rupees(s.paise)}
        ${active ? `<br><span class="muted">${s.remaining ? t("{amount} left", { amount: rupees(s.remaining) }) : t("Paid")}</span>` : ""}</td></tr>`).join("")}</table>
      ${p.status==="pending" && p.proposedBy==="owner" ? `<form method="post" action="/b/${esc(token)}/installments/${p.id}">
        <button name="answer" value="yes">${t("Accept these dates")}</button><button class="secondary" name="answer" value="no">${t("Decline")}</button></form>
        <p class="muted">${t("Accepting promises these payments. The original invoice due date stays the same. If you decline, you can ask for your own dates below.")}</p>` : ""}
      ${active && next && bill?.payable ? `<form method="post" action="/b/${esc(token)}/pay">
        <input type="hidden" name="invoice" value="${p.invoice}"><input type="hidden" name="plan" value="${p.id}">
        <input type="hidden" name="step" value="${index}"><input type="hidden" name="remaining" value="${next.remaining}">
        <button>${t("Pay installment {n} · {amount}", { n: index + 1, amount: rupees(Math.max(100,next.remaining)) })}</button></form>
        <p class="muted">${t("Reminders pause while you stay on schedule. You can also pay the full balance above.")}</p>` : ""}
    </section>`;
  }).join("");
  const cards = list && `<div id="plans">${list}</div>`;
  if (!choices.length) return { cards, form: "" };
  const field = (k: number) => `<div style="display:grid;grid-template-columns:1.4fr 1fr;gap:8px">
      <label class="field">${t(k > 2 ? "Date {n} (optional)" : "Date {n}", { n: k })}<input type="date" name="date${k}" min="${addDays(today,1)}" max="${addDays(today,365)}" ${k<3?"required":""}></label>
      <label class="field">${t("Amount {n}", { n: k })}<input type="number" name="amount${k}" step="0.01" min="1" placeholder="${t("Auto")}"></label>
    </div>`;
  return { cards, form: `<details class="card"><summary><b>${t("Request an installment plan")}</b></summary>
    <form method="post" action="/b/${esc(token)}/installments">
    <label class="field">${t("Invoice")}<select name="invoice" required>${choices.map(i => `<option value="${i.id}">${esc(i.number)} · ${rupees(i.outstandingPaise)}</option>`).join("")}</select></label>
    <p class="muted">${t("Pick 2 to 12 dates within a year. Leave amounts blank for an equal split, or enter the exact amounts in rupees. The last payment includes rounding.")}</p>
    ${[1,2,3,4].map(field).join("")}
    <details><summary>${t("More dates")}</summary>${[5,6,7,8,9,10,11,12].map(field).join("")}</details>
    <p class="muted">${t("The seller must approve your request. The original invoice due date stays the same.")}</p>
    <button>${t("Send for approval")}</button></form></details>` };
}

function disputeCards(w: Reader, token: string, v: BuyerPageView) {
  const { t, say } = wordsFor(w);
  const eligible = v.invoices.filter(i => i.status !== "disputed");
  const cards = `<section id="disputes">
    ${v.disputes.map(d => `<div class="card" style="overflow-wrap:anywhere">
      <div class="muted">${esc(d.bill)} · ${t("Dispute #{n}", { n: d.id })}</div>
      <h2>${d.closed ? t("Resolved") : t("Under review")}</h2>
      <strong>${say(d.reason)}</strong><p>${esc(d.details)}</p>
      ${d.response ? `<b>${t("Seller response")}</b><p>${esc(d.response)}</p>` : ""}
      ${d.closed ? "" : `<p class="muted">${t("Reminders for this invoice are paused. Return here for updates.")}</p>`}
    </div>`).join("")}
  </section>`;
  const form = eligible.length ? `<details class="card"><summary><b>${t("Report a problem")}</b></summary>
      <form method="post" action="/b/${esc(token)}/dispute">
        <label class="field">${t("Invoice")}<select name="invoice" required><option value="">${t("Choose a bill")}</option>
          ${eligible.map(i => `<option value="${i.id}">${esc(i.number)} · ${rupees(i.outstandingPaise)}</option>`).join("")}
        </select></label>
        <label class="field">${t("Reason")}<select name="reason" required><option value="">${t("Choose a reason")}</option>
          ${disputeReasons.map(reason => `<option value="${esc(reason)}">${say(reason)}</option>`).join("")}
        </select></label>
        <label class="field">${t("What happened?")}<textarea name="details" rows="3" minlength="3" maxlength="1000" required></textarea></label>
        <p class="muted">${t("Only this bill will be paused. Existing payment promises, installment plans and scheduled calls for it will be cancelled. The balance stays unchanged.")}</p>
        <button>${t("Submit dispute")}</button>
      </form></details>` : "";
  return { cards, form };
}

const PROOF_STATE = { waiting: "Waiting for {seller} to check", verified: "Checked and signed by {seller}", refused: "Not accepted by {seller}", undone: "Taken back by {seller}" } as const;

/** What the buyer sent and what the business said. */
function proofCard(w: Reader, proofs: BuyerProofView[], seller: string) {
  const { t, day } = wordsFor(w);
  return proofs.length ? `<div class="card" id="proofs"><h2>${t("Payments you told {seller} about", { seller })}</h2><table>${proofs.map((p) => `<tr><td>
      <b class="${p.state === "refused" || p.state === "undone" ? "warn" : "ok"}">${t(PROOF_STATE[p.state], { seller })}</b>
      <br><span class="muted">${t("Paid on {date}", { date: day(p.paidOn) })} · ${t("for {bills}", { bills: p.bills.join(", ") })}</span>
      ${p.state === "refused" ? `<br>${esc(p.answer ?? "")}` : ""}${p.signature ? `<br><a href="/v/${esc(p.signature)}">${t("Signed record")}</a>` : ""}</td><td class="num">${rupees(p.paise)}</td></tr>`).join("")}</table></div>` : "";
}

/** For money sent outside this page. It is a claim, so it says what happens next. */
function proofForm(w: Reader, token: string, v: BuyerPageView, today: string) {
  const { t } = wordsFor(w);
  const seller = v.sellerName;
  if (!v.invoices.length) return "";
  return `<details class="card"><summary><b>${t("Already paid by bank or cash?")}</b></summary>
    <form method="post" action="/b/${esc(token)}/proof" enctype="multipart/form-data">
      <p class="muted">${t("Send proof and {seller} checks it. Reminders for these bills wait until then. The balance changes only after {seller} has seen the money.", { seller })}</p>
      <fieldset style="border:0;padding:0;margin:0"><legend>${t("Which bills?")}</legend>${v.invoices.map((i) =>
        `<label style="padding:6px 0"><input type="checkbox" name="invoice" value="${i.id}"${v.invoices.length === 1 ? " checked" : ""}><span><b>${esc(i.number)}</b> · ${rupees(i.outstandingPaise)}</span></label>`).join("")}</fieldset>
      <label class="field">${t("Amount you paid (₹)")}<input type="text" name="amount" inputmode="decimal" maxlength="40" required autocomplete="off"></label>
      <label class="field">${t("Day you paid")}<input type="date" name="date" max="${today}" required></label>
      <label class="field">${t("How")}<select name="method"><option value="bank">${t("Bank transfer, UPI or cheque")}</option><option value="cash">${t("Cash")}</option></select></label>
      <label class="field">${t("Reference (UTR) or cheque number, not needed for cash")}<input type="text" name="reference" maxlength="60" autocomplete="off"></label>
      <label class="field">${t("Screenshot, photo or PDF, up to 5 MB")}<input type="file" name="file" accept="image/jpeg,image/png,application/pdf" required></label>
      <button>${t("Send proof")}</button>
    </form></details>`;
}

/** What the business signed. Open to whoever has the address, so it can be shown to an accountant. */
export function signedRecordPage(w: Reader, r: SignedRecord) {
  const { t, day, ist } = wordsFor(w);
  const seller = r.sellerName;
  const good = r.intact && !r.undone;
  return page(w, t("Signed record"), `<div class="card">
      ${good ? bridge("whole") : ""}
      <span class="badge ${good ? "ok" : "warn"}">${good ? t("CHECKED AND SIGNED") : r.undone ? t("TAKEN BACK") : t("CHANGED AFTER SIGNING")}</span>
      <h1 style="margin-top:12px">${t("Payment record")}</h1>
      ${good ? "" : `<p class="err" role="alert">${r.undone ? t("{seller} took this payment back after signing it. Ask them why.", { seller }) : t("The details below are not the ones that were signed. Do not rely on this record.")}</p>`}
      <div class="amount">${rupees(r.paise)}</div>
      <dl>
        <dt>${t("Record no.")}</dt><dd>${r.payment}</dd>
        <dt>${t("Paid to")}</dt><dd>${esc(seller)}</dd>
        <dt>${t("Paid by")}</dt><dd>${esc(r.buyerName)}</dd>
        <dt>${t("Paid on")}</dt><dd>${esc(day(r.paidOn))}</dd>
        <dt>${t("How")}</dt><dd>${t(HOW[r.method])}</dd>
        ${r.reference ? `<dt>${t("Bank reference")}</dt><dd>${esc(r.reference)}</dd>` : ""}
        <dt>${t("Signed on")}</dt><dd>${esc(ist(r.signedAt))}</dd>
      </dl>
    </div>
    ${r.bills.length ? `<div class="card"><h2>${t("Bills")}</h2><table>${r.bills.map((b) => `<tr><td>${esc(b.number)}</td><td class="num">${rupees(b.paise)}</td></tr>`).join("")}</table></div>` : ""}
    <p class="muted">${t("{seller} saw this money and signed this record in Rinmukti. No payment company confirmed it. The page checks the signature each time it opens, so a changed record shows here. Names are the current ones.", { seller })}</p>`);
}

/** Asks for the code. The link alone never shows past bills or payments. */
export function historyGatePage(w: Reader, token: string, seller: string, canEmail: boolean, tell: { error?: string; note?: string }) {
  const { t, say } = wordsFor(w);
  const at = `/b/${esc(token)}/history`;
  return page(w, t("Your account"), `<div class="card">
      <div class="muted">${esc(seller)}</div>
      <h1>${t("Open your account")}</h1>
      <p class="muted">${t("This link may have been forwarded, so your account needs a code. It opens for 24 hours, on this device only.")}</p>
      ${tell.error ? `<p class="err" role="alert">${say(tell.error)}</p>` : ""}${tell.note ? `<p class="ok" role="status">${say(tell.note)}</p>` : ""}
      <form method="post" action="${at}/open">
        <label class="field" for="code">${t("Code")}</label>
        <input id="code" type="text" name="code" required maxlength="20" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false">
        <button>${t("Open my account")}</button>
      </form>
    </div>
    <div class="card"><b>${t("No code?")}</b>
      ${canEmail ? `<form method="post" action="${at}/email"><p class="muted">${t("We can send one to the email address {seller} has for you.", { seller })}</p><button class="secondary">${t("Email me a code")}</button></form>
      <p class="muted">${t("Or ask {seller} for one.", { seller })}</p>` : `<p class="muted">${t("Ask {seller} for one. Call the number you normally use.", { seller })}</p>`}
    </div>
    <a class="go" href="/b/${esc(token)}">${t("Back to what is due")}</a>`);
}

const HOW = { online: "Paid online", cash: "Cash", bank: "Bank transfer", books: "In the seller's books" } as const;

const LABELS = { name: "Business name", contact: "Contact person", phone: "Phone", email: "Email", gstin: "GSTIN", city: "City" } as const;
const FIELDS = [["contact", "text", 120], ["phone", "tel", 40], ["email", "email", 200], ["gstin", "text", 15], ["city", "text", 60]] as const;

/** The buyer's account: how they pay, every bill and payment, their details and language. Behind the code. */
export function historyPage(w: Reader, token: string, h: BuyerHistory, today: string, tell: { error?: string; saved?: string } = {}) {
  const { t, say, day } = wordsFor(w);
  const seller = h.sellerName;
  const at = `/b/${esc(token)}/history`;
  const billState = (b: BuyerHistory["bills"][number]) =>
    b.status === "paid" ? `<span class="ok">${b.paidOn ? t("Paid on {date}", { date: day(b.paidOn) }) : t("Paid")}</span>`
      : `${b.status === "disputed" ? `<b class="warn">${t("On hold, under review")}</b>` : b.dueDate < today ? `<span class="late">${t("Overdue")}</span>` : t("Not due yet")} · ${t("{amount} left", { amount: rupees(b.paise - b.paidPaise) })}${b.paidPaise ? `, ${t("{amount} paid", { amount: rupees(b.paidPaise) })}` : ""}`;
  const s = h.stats;
  const usual = s.avgDays === null ? "" : s.avgDays === 0 ? t("On the due date") : t(s.avgDays > 0 ? (s.avgDays === 1 ? "{n} day after the due date" : "{n} days after the due date") : s.avgDays === -1 ? "{n} day before the due date" : "{n} days before the due date", { n: Math.abs(s.avgDays) });
  return page(w, t("Your account"), `<div class="card">
      <div class="muted">${esc(seller)}</div>
      <h1>${t("Your account")}</h1>
      <div class="muted">${t("for {name}", { name: h.buyerName })}</div>
      <a class="go" href="/b/${esc(token)}">${t("What is due now")}</a>
    </div>
    ${tell.error ? `<div class="card err" role="alert">${say(tell.error)}</div>` : ""}
    ${tell.saved === "language" ? `<div class="card ok" role="status">${t("Saved. Your reminders will come in this language.")}</div>` : tell.saved === "details" ? `<div class="card ok" role="status">${t("Sent. {seller} checks your details before they change.", { seller })}</div>` : ""}
    <div class="card"><h2>${t("How you pay")}</h2><dl>
      <dt>${t("Still to pay")}</dt><dd><b>${rupees(s.owedPaise)}</b></dd>
      <dt>${t("Paid so far")}</dt><dd>${rupees(s.paidPaise)}</dd>
      ${s.billsPaid ? `<dt>${t("Paid on time")}</dt><dd>${t("{k} of {n} bills", { k: s.onTime, n: s.billsPaid })}</dd>
      <dt>${t("On average")}</dt><dd>${usual}</dd>` : ""}
    </dl></div>
    ${proofCard(w, h.proofs, seller)}
    <div class="card"><h2>${t("Payments")}</h2>${h.payments.length ? `<table>${h.payments.map((p) => `<tr><td><b>${esc(day(p.paidOn))}</b> · ${t(HOW[p.how])}
      <br><span class="muted">${p.bills.length ? t("for {bills}", { bills: p.bills.map((b) => b.number).join(", ") }) : ""}${p.unusedPaise ? `${p.bills.length ? " · " : ""}${t("{amount} not used on a bill yet", { amount: rupees(p.unusedPaise) })}` : ""}</span>
      ${p.receiptToken ? `<br><a href="/ir/${esc(p.receiptToken)}">${t("Receipt {no}", { no: p.reference ?? "" })}</a>` : p.offlineId !== null ? `<br><a href="${at}/payment/${p.offlineId}">${t("Payment record")}</a>` : ""}</td><td class="num">${rupees(p.paise)}</td></tr>`).join("")}</table>` : `<p class="muted">${t("No payments yet.")}</p>`}</div>
    <div class="card"><h2>${t("Bills")}</h2>${h.bills.length ? `<table>${h.bills.map((b) => `<tr><td><b>${esc(b.number)}</b><br><span class="muted">${esc(day(b.invoiceDate))} · ${t("due {date}", { date: day(b.dueDate) })}<br>${billState(b)}</span></td><td class="num">${rupees(b.paise)}</td></tr>`).join("")}</table>` : `<p class="muted">${t("No bills yet.")}</p>`}</div>
    <div class="card" id="details"><h2>${t("Your details")}</h2>
      ${h.asked.length ? `<p class="ok">${t("Waiting for {seller} to check: {details}.", { seller, details: h.asked.map((f) => t(LABELS[f as keyof typeof LABELS])).join(", ") })}</p>` : ""}
      <dl><dt>${t("Business name")}</dt><dd>${esc(h.details.name ?? "")}</dd></dl>
      <form method="post" action="${at}/details">
        ${FIELDS.map(([f, type, max]) => `<label class="field">${t(LABELS[f])}<input type="${type}" name="${f}" maxlength="${max}" value="${esc(h.details[f] ?? "")}"></label>`).join("")}
        <button class="secondary">${t("Ask {seller} to change these", { seller })}</button>
        <p class="muted">${t("The old details stay until {seller} agrees. A new phone or email closes this page, and you will need a new code.", { seller })}</p>
      </form></div>
    <div class="card"><h2>${t("Your language")}</h2><form method="post" action="${at}/language">
      <label class="field">${t("For reminders, answers and these pages")}<select name="language">${(Object.keys(LANGS) as Lang[]).map((l) => `<option value="${l}" lang="${l}"${l === h.language ? " selected" : ""}>${LANGS[l]}</option>`).join("")}</select></label>
      <button class="secondary">${t("Save language")}</button></form></div>
    ${h.more ? `<p class="muted">${t("Showing the latest 100. Ask {seller} for older ones.", { seller })}</p>` : ""}
    <p class="muted">${t("Something missing or wrong? Tell {seller}.", { seller })}</p>
    <form method="post" action="${at}/close"><button class="secondary">${t("Close my account on this device")}</button></form>`);
}

/** Cash or a bank transfer the business recorded. Not confirmed by a payment company, and it says so. */
export function offlineReceiptPage(w: Reader, token: string, h: BuyerHistory, p: BuyerPaymentView) {
  const { t, day } = wordsFor(w);
  return page(w, t("Payment record"), `<div class="card">
      <span class="badge">${t("RECORDED BY THE SELLER")}</span>
      <h1 style="margin-top:12px">${t("Payment record")}</h1>
      <div class="amount">${rupees(p.paise)}</div>
      <dl>
        <dt>${t("Record no.")}</dt><dd>${p.offlineId}</dd>
        <dt>${t("Paid to")}</dt><dd>${esc(h.sellerName)}</dd>
        <dt>${t("Paid by")}</dt><dd>${esc(h.buyerName)}</dd>
        <dt>${t("Paid on")}</dt><dd>${esc(day(p.paidOn))}</dd>
        <dt>${t("How")}</dt><dd>${t(HOW[p.how])}</dd>
        ${p.reference ? `<dt>${t("Bank reference")}</dt><dd>${esc(p.reference)}</dd>` : ""}
      </dl>
    </div>
    <div class="card"><h2>${t("Bills")}</h2><table>${p.bills.map((b) => `<tr><td>${esc(b.number)}</td><td class="num">${rupees(b.paise)}</td></tr>`).join("")}
      ${p.unusedPaise ? `<tr><td>${t("Not used on a bill yet")}</td><td class="num">${rupees(p.unusedPaise)}</td></tr>` : ""}</table></div>
    <p class="muted">${t("{seller} recorded this payment. No payment company confirmed it.", { seller: h.sellerName })}</p>
    <a class="go" href="/b/${esc(token)}/history">${t("Back to my account")}</a>`);
}
