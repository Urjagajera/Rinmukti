import { getLabels } from "@/lib/lang";
import { Find } from "@/components/Find";
import { PickOne } from "@/components/Picker";
import { Only } from "@/components/Only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { maxUploadMb } from "@/lib/limits";
import styles from "./disputes.module.css";

type Ticket = {
  id: number;
  invoice: number;
  name: string;
  bill: string;
  balance: number;
  reason: string;
  details: string;
  opened: string;
  reviewed: string | null;
  closed: string | null;
  response: string | null;
  status: string;
};
type Proof = { id: number; invoice: number; filename: string; kind: string; added: string; bytes: number };
type Desk = {
  cases: Ticket[];
  files: Proof[];
  bills: { id: number; bill: string; name: string }[];
  proofKinds: string[];
  maxProof: number;
};
const when = (at: string) =>
  new Date(at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) + " IST";
const money = (n: number) => (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });

function finish(error: string, success: string) {
  if (error) redirect("/disputes?error=" + encodeURIComponent(error));
  revalidatePath("/", "layout");
  redirect("/disputes?saved=" + success);
}

async function review(form: FormData) {
  "use server";
  const id = Number(form.get("id"));
  const resolve = form.get("action") === "resolve";
  const result = await ownerPost(`/api/owner/disputes/${id}/review`, { resolve, response: form.get("response") });
  finish(
    result.ok ? "" : (result.message ?? "Write a response of 3 to 1,000 characters."),
    resolve ? "resolved" : "updated",
  );
}
async function upload(form: FormData) {
  "use server";
  const file = form.get("proof");
  if (!(file instanceof File) || !file.size || file.size > maxUploadMb() * 1_000_000)
    redirect("/disputes?error=Choose+a+file+within+the+upload+limit.");
  const result = await ownerPost("/api/owner/proof", {
    invoice: Number(form.get("invoice")),
    kind: form.get("kind"),
    name: file.name,
    data: Buffer.from(await file.arrayBuffer()).toString("base64"),
  });
  finish(result.ok ? "" : (result.message ?? "Upload failed. Check the size and file type."), "attached");
}

async function Attach({ desk, ticket }: { desk: Desk; ticket?: Ticket }) {
  const { t, say } = await getLabels();
  return (
    <details className={styles.attach}>
      <summary>{t("Attach proof of delivery")}</summary>
      <form action={upload} className={styles.stack}>
        {ticket ? (<input type="hidden" name="invoice" value={ticket.invoice} />) : (<PickOne name="invoice" legend={t("Bill")} label={t("Search buyer or bill")} items={desk.bills.map((b) => ({ id: String(b.id), name: b.name, lines: [b.bill] }))} />)}
        <label>{t("Document type")}<select name="kind" required>
            {desk.proofKinds.map((kind) => (<option key={kind} value={kind}>{say(kind)}</option>))}
          </select>
        </label>
        <label>{t("File")}<input type="file" name="proof" accept="image/png,image/jpeg,application/pdf" required />
        </label>
        <span className="hint">{t("PDF, JPEG or PNG up to {maxUploadMb} MB. Only this business can download it.", { maxUploadMb: Math.min(desk.maxProof / 1_000_000, maxUploadMb()) })}</span>
        <button>{t("Save proof")}</button>
      </form>
    </details>
  );
}
async function FileLink({ file }: { file: Proof }) {
  const { t, say } = await getLabels();
  return (
    <div className={styles.file}>
      <a href={`/disputes/proof/${file.id}`} download>
        {file.filename}
      </a>
      <div className="hint">{t("{kind} · {bytes} KB · {added}", { kind: say(file.kind), bytes: Math.ceil(file.bytes / 1024), added: when(file.added) })}</div>
    </div>
  );
}

export default async function Disputes({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { t, say } = await getLabels();
  const { saved, error } = await searchParams;
  const desk = await ownerGet<Desk>("/api/owner/disputes");
  const open = desk.cases.filter((item) => !item.closed),
    closed = desk.cases.filter((item) => item.closed);
  const bills = new Map(desk.bills.map((b) => [b.id, b]));
  const messages: Record<string, string> = {
    attached: "Proof saved to the invoice.",
    resolved: "Dispute resolved. The buyer can see your decision.",
    updated: "Response saved. Collections remain paused.",
  };
  function card(item: Ticket) {
    const files = desk.files.filter((f) => f.invoice === item.invoice);
    return (
      <article className={`card ${styles.stack}`} key={item.id} data-find={`${item.name} ${item.bill} ${item.reason} ${item.details}`}>
        <div className={styles.row}>
          <strong>
            #{item.id} · {item.bill}
          </strong>
          <span className="hint">{say(when(item.opened))}</span>
        </div>
        <div className={styles.row}>
          <h2>{item.name}</h2>
          <strong>{t("{balance} outstanding", { balance: money(item.balance) })}</strong>
        </div>
        <div className={styles.report}>
          <strong>{say(item.reason)}</strong>
          <p>{item.details}</p>
        </div>
        {item.response && (<div>
            <strong>{item.closed ? t("Resolution") : t("Latest response")}</strong>
            <p>{item.response}</p>
            <span className="hint">{say(when(item.reviewed!))}</span>
          </div>)}
        {files.map((f) => (<FileLink key={f.id} file={f} />))}
        {!item.closed && (<Only may="prepare">
            <Attach desk={desk} ticket={item} />
            <form action={review} className={styles.stack}>
              <input name="id" type="hidden" value={item.id} />
              <label>{t("Response visible to buyer")}<textarea
                  name="response"
                  rows={3}
                  required
                  minLength={3}
                  maxLength={1000}
                  placeholder={t("Explain what you found and the next step.")}
                />
              </label>
              <span className="hint">{t("Resolving releases the hold on an unpaid bill. It does not change the balance or restore cancelled plans.")}</span>
              <div className={styles.row}>
                <button className="ghost" name="action" value="hold">{t("Reply and keep paused")}</button>
                <Only may="approve"><button name="action" value="resolve">{t("Resolve dispute")}</button></Only>
              </div>
            </form>
          </Only>)}
      </article>
    );
  }
  return (
    <>
      <div className="topbar">
        <div>
          <h1>{t("Disputes & delivery")}</h1>
          <p className="sub">{t("{n} awaiting review · {balance} on hold", { n: open.length, balance: money(open.reduce((a, item) => a + item.balance, 0)) })}</p>
        </div>
      </div>
      {error && (<div role="alert" className="banner critical">
          {say(error)}
        </div>)}
      {saved && Object.hasOwn(messages, saved) && (<div role="status" className="banner good">
          {say(messages[saved]!)}
        </div>)}
      <Find label="Buyer, bill or problem"><div className={styles.grid}>
        <section className={styles.stack}>
          <h2>{t("Review queue")}</h2>
          {!open.length && (<div className="card">{t("No open disputes. Buyers can report a problem from their payment page.")}</div>)}
          {open.map(card)}
          <details>
            <summary>{t("Resolved disputes ({n})", { n: closed.length })}</summary>
            <div className={styles.stack}>{closed.map(card)}</div>
          </details>
        </section>
        <aside className={`card ${styles.stack}`}>
          <h2>{t("Delivery records")}</h2>
          <p className="sub">{t("Save evidence against any invoice, even before a dispute.")}</p>
          <Only may="prepare"><Attach desk={desk} /></Only>
          {desk.files.map((f) => (<div key={f.id} data-find={`${bills.get(f.invoice)?.name} ${bills.get(f.invoice)?.bill} ${f.filename} ${f.kind}`}>
              <strong>
                {bills.get(f.invoice)?.name} · {bills.get(f.invoice)?.bill}
              </strong>
              <FileLink file={f} />
            </div>))}
        </aside>
      </div></Find>
    </>
  );
}
