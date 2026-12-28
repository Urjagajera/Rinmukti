import { getLabels } from "@/lib/lang";
import { rich } from "@/lib/rich";
import { Only } from "@/components/Only";
import Link from "next/link";
import { ist } from "@/lib/format";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { Integration, IntegrationState } from "../../../../../../packages/api/src/integrations";

const AREA: Record<Integration["area"], string> = {
  payments: "Online payments", email: "Email reminders", whatsapp: "WhatsApp and SMS reminders", voice: "Voice calls", schedule: "Automatic reminders and briefings", ai: "AI question matching", speech: "Questions by voice",
};
const STATE: Record<IntegrationState, { label: string; level: string }> = {
  configured: { label: "Working", level: "good" }, simulated: { label: "Simulated", level: "off" }, unverified: { label: "Not verified", level: "warning" },
  disabled: { label: "Off", level: "off" }, failing: { label: "Needs attention", level: "critical" },
};

async function saveEmail(fd: FormData) {
  "use server";
  const enabled = fd.get("enabled") === "true";
  const r = await ownerPost("/api/owner/email", { enabled, replyTo: String(fd.get("replyTo") ?? "") });
  revalidatePath("/", "layout");
  redirect(`/settings/integrations?${r.ok ? `email=${enabled ? "on" : "off"}` : `error=${encodeURIComponent(r.message ?? "Email could not be changed.")}`}`);
}

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ email?: string; error?: string }> }) {
  const { t, say } = await getLabels();
  const sp = await searchParams;
  const { integrations, email } = await ownerGet<{ integrations: Integration[]; email: { available: boolean; enabled: boolean; replyTo: string | null } }>("/api/owner/integrations");
  return (
    <>
      <p className="crumb">{rich(t("{link} / Connections"), { link: <Link href="/settings">{t("Settings")}</Link> })}</p>
      <div className="topbar"><div><h1>{t("Connections")}</h1>
        <p className="sub">{t("What is live and what is simulated. Keys stay on the server and are changed there.")}</p></div></div>
      {sp.error && <div role="alert" className="banner critical">{say(sp.error)}</div>}
      {sp.email && <div role="status" className="banner good">{sp.email === "on" ? t("Reminder emails are on. The next due reminders go out by email to buyers who have an address.") : t("Reminder emails are off. Reminders are only recorded.")}</div>}
      <ul className="connections">
        {integrations.map((i) => <li key={i.area} className="card">
          <div className="section-title"><h2>{say(AREA[i.area])}</h2>
            <span className={`status ${STATE[i.state].level}`}><span className="dot" aria-hidden/>{say(STATE[i.state].label)}</span></div>
          <p>{say(i.detail)}</p>
          {i.next && <p><strong>{t("What you can do:")}</strong> {say(i.next)}</p>}
          {i.lastSeen && <p className="hint">{t("Last recorded {lastSeen} IST", { lastSeen: ist(i.lastSeen) })}</p>}
          {i.area === "email" && email.available && <Only may="rulesWrite"><form action={saveEmail} className="email-switch">
            <input type="hidden" name="enabled" value={String(!email.enabled)} />
            {email.enabled ? <><input type="hidden" name="replyTo" value={email.replyTo ?? ""} /><p className="hint">{t("Replies go to {replyTo}.", { replyTo: email.replyTo ?? "" })}</p><button className="ghost" type="submit">{t("Turn off")}</button></> : <><label>{t("Send buyers’ replies to")}<input type="email" name="replyTo" required maxLength={200} autoComplete="email" defaultValue={email.replyTo ?? ""} /></label>
                <p className="hint">{t("Buyers will get real emails, within your contact hours and limits. Each one has a link to stop them.")}</p>
                <button type="submit">{t("Turn on real emails")}</button></>}
          </form></Only>}
        </li>)}
      </ul>
      <p className="hint">{t("“Working” means a real event from that service has been recorded. Having keys set up is not enough.")}</p>
    </>
  );
}
