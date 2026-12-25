import { getLabels } from "@/lib/lang";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ist } from "@/lib/format";
import { getMe } from "@/lib/me";
import { ownerGet, ownerPost } from "@/lib/ownerApi";
import type { SetupAnswers } from "../../../../../packages/core/src/setup";
import { InviteForm, type Invited } from "./InviteForm";
import { ROLES, type Role } from "../../../../../packages/core/src/roles";

interface Team { owner: { name: string | null }; me: number; team: Array<{ id: number; name: string; phone: string; role: Role; mustChangePin: boolean; needsPin: boolean; lastSignInAt: string | null }>; invites: Array<{ id: number; role: Role; by: string | null; expiresAt: string }> }

async function finish(r: { ok: boolean; message?: string }, done: string) {
  revalidatePath("/team");
  redirect(r.ok ? `/team?done=${done}` : `/team?error=${encodeURIComponent(r.message ?? "Check the details and try again.")}`);
}
const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
async function add(fd: FormData) {
  "use server";
  await finish(await ownerPost("/api/owner/team", { name: text(fd, "name"), phone: text(fd, "phone"), role: text(fd, "role"), pin: text(fd, "pin") }), "added");
}
async function invite(role: string): Promise<{ invited?: Invited; error?: string }> {
  "use server";
  const r = await ownerPost<Invited>("/api/owner/team/invites", { role });
  if (!r.ok || !r.data) return { error: r.message ?? "Choose a role and try again." };
  revalidatePath("/team");
  return { invited: r.data };
}
async function cancelInvite(fd: FormData) {
  "use server";
  await finish(await ownerPost(`/api/owner/team/invites/${Number(fd.get("id"))}/cancel`, {}), "cancelled");
}
async function changeRole(fd: FormData) {
  "use server";
  await finish(await ownerPost(`/api/owner/team/${Number(fd.get("id"))}`, { role: text(fd, "role") }), "role");
}
async function resetPin(fd: FormData) {
  "use server";
  await finish(await ownerPost(`/api/owner/team/${Number(fd.get("id"))}/pin`, { pin: text(fd, "pin") }), "pin");
}
async function remove(fd: FormData) {
  "use server";
  await finish(await ownerPost(`/api/owner/team/${Number(fd.get("id"))}/remove`, {}), "removed");
}

const starterPin = { name: "pin", inputMode: "numeric", required: true, maxLength: 8, pattern: "[0-9]{6,8}", autoComplete: "off" } as const;
const roles = (say: (text: string) => string, value?: Role) => <select name="role" required defaultValue={value ?? ""}>
  {!value && <option value="" disabled>{say("Choose a role")}</option>}
  {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{say(r.label)}</option>)}
</select>;

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const { t, say } = await getLabels();
  const [team, me, setup, sp] = await Promise.all([ownerGet<Team>("/api/owner/team"), getMe(), ownerGet<{ answers: SetupAnswers }>("/api/owner/setup"), searchParams]);
  const needsCaller = setup.answers.followUp === "TEAM" && ![...team.team, ...team.invites].some((x) => x.role === "COLLECTIONS");
  const done: Record<string, string> = {
    added: t("Added. Tell them the business code {code}, that they sign in with their mobile number, and the starter PIN. They choose their own PIN first.", { code: me.code }),
    role: "Role changed. They have been signed out and get the new role when they sign in again.",
    pin: "Starter PIN set. Their old PIN no longer works.", removed: "Removed. They can no longer sign in.",
    cancelled: "Invite cancelled. Its link and code no longer work.",
    recovered: "Your PIN is reset. Everyone else is signed out and their PINs no longer work. Remove anyone you do not know, then set a new starter PIN for each person who stays.",
  };
  return <>
    <div className="topbar"><div><h1>{t("Team")}</h1><p className="sub">{t("Everyone has their own sign-in. The audit log shows who made each change.")}</p></div></div>
    {sp.error && <div role="alert" className="banner critical">{say(sp.error)}</div>}
    {sp.done && done[sp.done] && <div role="status" className="banner good">{say(done[sp.done]!)}</div>}

    {needsCaller && <p className="banner">{t("You said someone in your team calls buyers. Invite them as Collections. They will not see your cash or credit limits.")}</p>}

    <InviteForm invite={invite} suggested={needsCaller ? "COLLECTIONS" : undefined}/>
    {team.invites.length > 0 && <div className="sheet records" style={{ marginBottom: 20 }}>
      <table>
        <thead><tr><th>{t("Open invite")}</th><th>{t("Invited by")}</th><th>{t("Works until")}</th><th>{t("Change")}</th></tr></thead>
        <tbody>{team.invites.map((v) => <tr key={v.id}>
          <td data-label={t("Open invite")}>{say(ROLES[v.role].label)}</td><td data-label={t("Invited by")}>{v.by ?? t("Owner")}</td><td data-label={t("Works until")}>{say(ist(v.expiresAt))} IST</td>
          <td data-label={t("Change")}><form action={cancelInvite}><input type="hidden" name="id" value={v.id}/><button className="ghost" type="submit" aria-label={t("Cancel the {label} invite that works until {expiresAt}", { label: say(ROLES[v.role].label), expiresAt: ist(v.expiresAt) })}>{t("Cancel")}</button></form></td>
        </tr>)}</tbody>
      </table>
    </div>}

    <div className="sheet records">
      <table>
        <thead><tr><th>{t("Name")}</th><th>{t("Role")}</th><th>{t("Last sign-in")}</th><th>{t("Change")}</th></tr></thead>
        <tbody>
          <tr><td data-label={t("Name")}><strong>{team.owner.name ?? t("Owner")}</strong><div className="hint">{t("Registered the business")}</div></td><td data-label={t("Role")}>{t("Owner")}</td><td data-label={t("Last sign-in")}>—</td><td data-label={t("Change")} className="hint">{t("Always stays an owner")}</td></tr>
          {team.team.map((m) => <tr key={m.id}>
            <td data-label={t("Name")}><strong>{m.name}</strong><div className="hint">{m.phone}</div></td>
            <td data-label={t("Role")}>{say(ROLES[m.role].label)}</td>
            <td data-label={t("Last sign-in")}>{m.lastSignInAt ? say(`${ist(m.lastSignInAt)} IST`) : t("Not yet")}{m.needsPin ? <div className="late-tag">{t("Cannot sign in. Set a starter PIN")}</div> : m.mustChangePin && <div className="hint">{t("Still has a starter PIN")}</div>}</td>
            <td data-label={t("Change")}>{m.id === team.me ? <span className="hint">{t("This is you")}</span> : <details><summary>{t("Change")}</summary>
              <form action={changeRole} className="team-form"><input type="hidden" name="id" value={m.id}/><label>{t("Role")}{roles(say, m.role)}</label><button className="ghost" type="submit">{t("Save role")}</button></form>
              <form action={resetPin} className="team-form"><input type="hidden" name="id" value={m.id}/><label>{t("New starter PIN")}<input {...starterPin} title={t("6 to 8 digits")}/></label><button className="ghost" type="submit">{t("Set PIN")}</button></form>
              <form action={remove} className="team-form"><input type="hidden" name="id" value={m.id}/><label className="tick"><input type="checkbox" required/>{" "}{t("{name} should no longer have access", { name: m.name })}</label><button className="ghost" type="submit">{t("Remove")}</button></form>
            </details>}</td>
          </tr>)}
        </tbody>
      </table>
    </div>

    <details className="card" style={{ marginTop: 20 }}><summary>{t("Add someone without an invite")}</summary>
    <form action={add} className="bill-form">
      <label>{t("Name")}<input name="name" required minLength={2} maxLength={80} autoComplete="off"/></label>
      <label>{t("Mobile number")}<input name="phone" type="tel" required maxLength={20} autoComplete="off" placeholder={t("10-digit number")}/></label>
      <label>{t("Role")}{roles(say)}</label>
      <label>{t("Starter PIN, 6 to 8 digits")}<input {...starterPin} title={t("6 to 8 digits")}/></label>
      <button type="submit">{t("Add to team")}</button>
    </form></details>
    <dl className="rules">{Object.entries(ROLES).map(([k, r]) => <div key={k}><dt>{say(r.label)}</dt><dd>{say(r.about)}</dd></div>)}</dl>
  </>;
}
