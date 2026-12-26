import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { PhoneSettings } from "@/components/Phone";
import { getLabels } from "@/lib/lang";
import { ist } from "@/lib/format";
import { getMe } from "@/lib/me";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import { startSession } from "@/lib/session";

interface Devices { phone: string | null; recoveryCode: boolean | null; devices: Array<{ id: string; device: string; since: string; lastSeen: string; here: boolean }> }

const back = (q: string) => { revalidatePath("/account"); redirect(`/account?${q}`); };
const failed = (message?: string) => back(`error=${encodeURIComponent(message ?? "Try again.")}`);

async function end(fd: FormData) {
  "use server";
  const r = await ownerPost(`/api/owner/me/devices/${encodeURIComponent(String(fd.get("id")))}/end`, {});
  // Gone already is what they wanted.
  if (r.ok || r.status === 404) back("done=device"); else failed(r.message);
}
async function endOthers() {
  "use server";
  const r = await ownerPost("/api/owner/me/devices/end-others", {});
  if (r.ok) back("done=others"); else failed(r.message);
}
async function changePin(fd: FormData) {
  "use server";
  const text = (k: string) => String(fd.get(k) ?? "");
  if (text("pin") !== text("pin2")) return failed("different");
  const r = await ownerPost<{ token: string }>("/api/owner/me/pin", { current: text("current"), next: text("pin") });
  if (!r.ok || !r.data) return failed(r.message);
  await startSession(r.data.token);
  back("done=pin");
}

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const [a, me, { t, say }, sp, alerts] = await Promise.all([ownerGet<Devices>("/api/owner/me/devices"), getMe(), getLabels(), searchParams, ownerGet<{ key: string | null; on: { from: number; to: number } | null }>("/api/owner/me/alerts")]);
  const now = Date.now();
  const ago = (iso: string) => {
    const min = Math.floor((now - Date.parse(iso)) / 60_000);
    return min < 6 ? t("just now") : min < 60 ? t("{n} minutes ago", { n: min }) : say(`${ist(iso)} IST`);
  };
  const name = (device: string) => (device === "Unknown device" ? t("Unknown device") : device);
  const devices = [...a.devices].sort((x, y) => Number(y.here) - Number(x.here));
  const done = { device: t("Device signed out."), others: t("All your other devices are signed out."), pin: a.recoveryCode === null ? t("PIN changed. Your other devices are signed out.") : t("PIN changed. Your other devices are signed out, and your old recovery code and open invites have ended. Make a new code below, and check Team for anyone you do not know. If your books are connected, resume them in Settings, Your books.") }[sp.done ?? ""];
  const pin = { type: "password", inputMode: "numeric", required: true, minLength: 6, maxLength: 8, pattern: "[0-9]{6,8}", autoComplete: "new-password" } as const;
  return <>
    <div className="topbar"><div><h1>{t("Account and devices")}</h1><p className="sub">{t("Where you are signed in, and how to get back in if you cannot.")}</p></div></div>
    {sp.error && <div role="alert" className="banner critical">{sp.error === "different" ? t("The two PINs are different.") : sp.error}</div>}
    {done && <div role="status" className="banner good">{done}</div>}
    <p><strong>{t("Lost a phone?")}</strong> {t("Sign it out here. If someone may know your PIN, change the PIN too. Your team stays signed in.")}</p>

    <h2 className="account-head">{t("Your devices")}</h2>
    <ul className="devices">{devices.map((d) => <li key={d.id}>
      <div><strong>{name(d.device)}</strong>{d.here && <span className="here">{t("This device")}</span>}
        <p className="hint">{t("Last used {time}", { time: d.here ? t("just now") : ago(d.lastSeen) })} · {t("Signed in {time}", { time: `${ist(d.since)} IST` })}</p></div>
      {!d.here && <form action={end}><input type="hidden" name="id" value={d.id}/>
        <button className="ghost" type="submit" aria-label={t("Sign out {device}, last used {time}", { device: name(d.device), time: ago(d.lastSeen) })}>{t("Sign out this device")}</button></form>}
    </li>)}</ul>
    <p className="hint">{devices.length > 1 && <>{t("The device stops working the next time it opens a page. Anyone who knows your PIN can sign in on it again.")} </>}{t("We do not record where a device is.")}</p>
    {devices.length > 2 && <form action={endOthers}><button className="ghost" type="submit">{t("Sign out all other devices")}</button></form>}

    <PhoneSettings serverKey={alerts.key} on={alerts.on}/>

    <h2 className="account-head">{t("Change your PIN")}</h2>
    <p className="hint">{t("This signs out all your other devices. It does not affect anyone else in your team.")}{a.recoveryCode !== null && <> {t("Your recovery code and the invites you made stop working too.")}</>}</p>
    <form action={changePin} className="card account-form" style={{ maxWidth: 460, marginTop: 12 }}>
      <label>{t("Your current PIN")}<input name="current" type="password" inputMode="numeric" required maxLength={8} autoComplete="current-password"/></label>
      <label>{t("New PIN, 6 to 8 digits")}<input name="pin" {...pin}/></label>
      <label>{t("Repeat the PIN")}<input name="pin2" {...pin}/></label>
      <button type="submit">{t("Save new PIN")}</button>
    </form>

    <h2 className="account-head">{t("How you sign in")}</h2>
    <dl className="rules">
      <div><dt>{t("Business code")}</dt><dd>{me.code}</dd></div>
      {a.phone && <div><dt>{t("Your mobile number")}</dt><dd>{a.phone} · <strong>{t("Not verified")}</strong><p className="hint">{t("Nobody has checked that this number is yours. It is only your sign-in name, and it cannot be used to reset your PIN.")}</p></dd></div>}
    </dl>

    <h2 className="account-head">{t("If you cannot sign in")}</h2>
    {a.recoveryCode === null ? <p>{t("Ask an owner of the business. They open Team and set a starter PIN for you.")}</p> : <>
      <p className={a.recoveryCode ? undefined : "banner warning"}>{a.recoveryCode
        ? t("You have a recovery code. On the sign-in page choose Forgot your PIN and enter it. Everyone in your team then needs a new PIN from you.")
        : t("You have no recovery code. Without one, a forgotten PIN cannot be reset. Make one now and keep it on paper.")}</p>
      {a.recoveryCode && <p className="hint">{t("Lost the paper? Make a new code while you are still signed in. The old one stops working.")}</p>}
      <Link className="button ghost" href="/settings/recovery">{a.recoveryCode ? t("Make a new recovery code") : t("Make a recovery code")}</Link>
    </>}
  </>;
}
