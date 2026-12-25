"use client";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { join, recover, register } from "@/lib/accountActions";
import { translator, type Lang } from "@/lib/i18n";

/** Shown once. Leaving needs a tick, so it is not clicked away by habit. */
export function RecoveryCode({ code, lang, next = "/" }: { code: string; lang: Lang; next?: string }) {
  const t = translator(lang);
  const [kept, setKept] = useState(false);
  return <div className="account-form" role="status">
    <h2>{t("Keep this recovery code")}</h2>
    <p>{t("It is the only way back in if you forget your PIN, and it is shown only now. Write it down and keep it away from your phone.")}</p>
    <output className="recovery-code">{code}</output>
    <label className="tick"><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)}/> {t("I have written it down")}</label>
    {/* A full load, so nothing keeps the code in memory. */}
    <button type="button" disabled={!kept} onClick={() => window.location.assign(next)}>{t("Continue")}</button>
  </div>;
}

function NewPin({ lang }: { lang: Lang }) {
  const t = translator(lang);
  const pin = { type: "password", inputMode: "numeric", required: true, minLength: 6, maxLength: 8, pattern: "[0-9]{6,8}", autoComplete: "new-password" } as const;
  return <>
    <label>{t("PIN, 6 to 8 digits")}<input name="pin" {...pin}/></label>
    <label>{t("Repeat the PIN")}<input name="pin2" {...pin}/></label>
  </>;
}

export function RegisterForm({ lang }: { lang: Lang }) {
  const t = translator(lang);
  const [state, submit, busy] = useActionState(register, {});
  const v = state.values ?? {};
  if (state.recoveryCode) return <RecoveryCode code={state.recoveryCode} lang={lang} next="/setup"/>;
  return <form action={submit} className="account-form" key={JSON.stringify(v)}>
    <div><h2>{t("Register a business")}</h2><p className="sub">{t("It starts empty. Only you can see what you add.")}</p></div>
    {state.error && <div role="alert" className="banner critical">{state.error}</div>}
    <label>{t("Business name")}<input name="legalName" required minLength={2} maxLength={120} autoComplete="organization" defaultValue={v.legalName}/></label>
    <label>{t("Your name")}<input name="ownerName" required minLength={2} maxLength={80} autoComplete="name" defaultValue={v.ownerName}/></label>
    <div className="pair">
      <label>{t("City")}<input name="city" required minLength={2} maxLength={60} autoComplete="address-level2" defaultValue={v.city}/></label>
      <label>{t("State")}<input name="state" required minLength={2} maxLength={60} autoComplete="address-level1" defaultValue={v.state}/></label>
    </div>
    <label>{t("Business size")}<select name="enterpriseSize" required defaultValue={v.enterpriseSize ?? "MICRO"}>
      <option value="MICRO">{t("Micro")}</option><option value="SMALL">{t("Small")}</option><option value="MEDIUM">{t("Medium")}</option>
    </select></label>
    <label>{t("Udyam number, optional")}<input name="udyamNumber" maxLength={19} placeholder="UDYAM-GJ-01-1234567" autoComplete="off" defaultValue={v.udyamNumber}/></label>
    <label className="tick"><input type="checkbox" name="isTrader" defaultChecked={v.isTrader === "on"}/> {t("We only trade goods; we do not make them or provide services")}</label>
    <label>{t("Business code")}<input name="code" required minLength={3} maxLength={20} pattern="[A-Za-z0-9]{3,20}" autoComplete="username" style={{ textTransform: "uppercase" }} defaultValue={v.code}/>
      <span className="hint">{t("3 to 20 letters or digits. You sign in with it.")}</span></label>
    <NewPin lang={lang}/>
    <button type="submit" disabled={busy}>{busy ? t("Working…") : t("Create business")}</button>
    <p className="signin-links"><Link href="/login">{t("Back to sign in")}</Link></p>
  </form>;
}

export function RecoverForm({ lang }: { lang: Lang }) {
  const t = translator(lang);
  const [state, submit, busy] = useActionState(recover, {});
  if (state.recoveryCode) return <RecoveryCode code={state.recoveryCode} lang={lang} next={state.reviewTeam ? "/team?done=recovered" : "/"}/>;
  return <form action={submit} className="account-form" key={state.reset ? "pin" : "code"}>
    <div><h2>{state.reset ? t("Choose a new PIN") : t("Reset your PIN")}</h2>
      <p className="sub">{state.reset ? t("This works once, for 15 minutes. Other devices are signed out.") : t("Use the recovery code you wrote down when you registered.")}</p></div>
    {state.error && <div role="alert" className="banner critical">{state.error}</div>}
    {state.reset ? <NewPin lang={lang}/> : <>
      <label>{t("Business code")}<input name="code" required maxLength={20} autoComplete="username" style={{ textTransform: "uppercase" }} defaultValue={state.values?.code}/></label>
      <label>{t("Recovery code")}<input name="recoveryCode" required maxLength={60} autoComplete="off" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" style={{ textTransform: "uppercase" }}/></label>
    </>}
    <button type="submit" disabled={busy}>{busy ? t("Working…") : state.reset ? t("Save new PIN") : t("Continue")}</button>
    <p className="signin-links">{state.reset ? <a href="/recover">{t("Reset your PIN")}</a> : <Link href="/login">{t("Back to sign in")}</Link>}</p>
  </form>;
}

/** The invite link carries both codes after the #, which browsers never send to a server, so they stay out of logs and link previews. */
export function JoinForm({ lang }: { lang: Lang }) {
  const t = translator(lang);
  const [state, submit, busy] = useActionState(join, {});
  const [link, setLink] = useState<{ code?: string; invite?: string }>({});
  useEffect(() => {
    const read = () => {
      const [code, invite] = window.location.hash.slice(1).split(".");
      if (code && invite) setLink({ code, invite });
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const v: Record<string, string | undefined> = state.values ?? link;
  return <form action={submit} className="account-form" key={JSON.stringify(v)}>
    <div><h2>{t("Join your team")}</h2><p className="sub">{t("Use the invite an owner sent you. You choose your own PIN.")}</p></div>
    {state.error && <div role="alert" className="banner critical">{state.error}</div>}
    <div className="pair">
      <label>{t("Business code")}<input name="code" required minLength={2} maxLength={20} autoComplete="off" style={{ textTransform: "uppercase" }} defaultValue={v.code}/></label>
      <label>{t("Invite code")}<input name="invite" required maxLength={40} autoComplete="off" spellCheck={false} placeholder="XXXXX-XXXXX" style={{ textTransform: "uppercase" }} defaultValue={v.invite}/></label>
    </div>
    <label>{t("Your name")}<input name="name" required minLength={2} maxLength={80} autoComplete="name" defaultValue={v.name}/></label>
    <label>{t("Your mobile number")}<input name="phone" type="tel" required maxLength={20} autoComplete="tel-national" placeholder={t("10-digit number")} defaultValue={v.phone}/>
      <span className="hint">{t("You sign in with it.")}</span></label>
    <NewPin lang={lang}/>
    <button type="submit" disabled={busy}>{busy ? t("Working…") : t("Join")}</button>
    <p className="signin-links"><Link href="/login">{t("Back to sign in")}</Link></p>
  </form>;
}
