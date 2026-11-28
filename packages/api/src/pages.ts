import type { ReceiptView } from "@rinmukti/db";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ist = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
  :root{--bg:#f5f6f8;--card:#fff;--text:#17202a;--muted:#5d6d7e;--line:#d5dbe1;--brand:#0b5d57;--ok:#1e8449;--warn:#b9770e}
  @media (prefers-color-scheme:dark){:root{--bg:#111417;--card:#1b2024;--text:#e8ecef;--muted:#9aa7b2;--line:#2c343b;--brand:#3fb5a9;--ok:#58d68d;--warn:#f5b041}}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
  main{max-width:440px;margin:0 auto;padding:24px 16px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;margin-bottom:16px}
  h1{font-size:20px;margin:0 0 4px}.muted{color:var(--muted);font-size:14px}
  .amount{font-size:32px;font-weight:700;margin:12px 0}
  dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:12px 0 0}dt{color:var(--muted)}dd{margin:0;text-align:right;word-break:break-all}
  button{width:100%;padding:14px;border:0;border-radius:8px;background:var(--brand);color:#fff;font-size:16px;font-weight:600;cursor:pointer;margin-top:8px}
  button.secondary{background:transparent;color:var(--brand);border:1px solid var(--brand)}
  .badge{display:inline-block;padding:2px 10px;border-radius:12px;font-size:13px;font-weight:700;border:1px solid}
  .ok{color:var(--ok)}.warn{color:var(--warn)}
  pre{white-space:pre-wrap;font-size:13px;background:var(--bg);padding:10px;border-radius:8px}
</style></head><body><main>${body}</main></body></html>`;
}

export function mockCheckoutPage(p: { linkId: string; amountPaise: number; status: string; message?: string }) {
  const paid = p.status === "paid";
  return page(
    "Test checkout",
    `<div class="card">
      <span class="badge warn">TEST MODE · no real money</span>
      <h1 style="margin-top:12px">Rinmukti loan repayment</h1>
      <div class="amount">${rupees(p.amountPaise)}</div>
      <div class="muted">Payment link ${esc(p.linkId)} · status <b>${esc(p.status)}</b></div>
      ${paid ? "" : `<form method="post" action="/pay/mock/${esc(p.linkId)}/pay"><button>Pay ${rupees(p.amountPaise)} (simulated UPI)</button></form>`}
    </div>
    ${p.message ? `<div class="card"><pre>${esc(p.message)}</pre></div>` : ""}
    ${paid ? `<div class="card"><h1>Duplicate-delivery test</h1>
      <p class="muted">Gateways deliver webhooks at least once. These buttons send the last payment event again.</p>
      <form method="post" action="/pay/mock/${esc(p.linkId)}/replay?mode=same"><button class="secondary">Resend the same event</button></form>
      <form method="post" action="/pay/mock/${esc(p.linkId)}/replay?mode=new-event-id"><button class="secondary">Same payment, new event id</button></form>
    </div>` : ""}`,
  );
}

export function receiptPage(r: ReceiptView) {
  return page(
    `Receipt ${r.receiptNo}`,
    `<div class="card">
      <span class="badge ok">PAYMENT CONFIRMED</span>
      <h1 style="margin-top:12px">Payment receipt</h1>
      <div class="muted">Confirmed by the payment gateway</div>
      <div class="amount">${rupees(r.amountPaise)}</div>
      <dl>
        <dt>Receipt no.</dt><dd>${esc(r.receiptNo)}</dd>
        <dt>Borrower</dt><dd>${esc(r.borrowerName)}</dd>
        <dt>Loan account</dt><dd>${esc(r.loanAccountMasked)}</dd>
        <dt>Paid at</dt><dd>${esc(ist(r.paidAt))}</dd>
        <dt>Method</dt><dd>${esc(r.method ?? "—")}</dd>
        <dt>Gateway ref.</dt><dd>${esc(r.providerPaymentId)}</dd>
      </dl>
    </div>
    <p class="muted">Keep this receipt. For any question about this payment, contact your lender's grievance officer.</p>`,
  );
}

export function notFoundPage(what: string) {
  return page("Not found", `<div class="card"><h1>${esc(what)} not found</h1></div>`);
}
