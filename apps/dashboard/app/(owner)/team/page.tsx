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

const starterPin = { name: "pin", inputMode: "numeric", required: true, maxLength: 8, pattern: "[0-9]{6,8}", title: "6 to 8 digits", autoComplete: "off" } as const;
const roles = (value?: Role) => <select name="role" required defaultValue={value ?? ""}>
  {!value && <option value="" disabled>Choose a role</option>}
  {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
</select>;

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const [t, me, setup, sp] = await Promise.all([ownerGet<Team>("/api/owner/team"), getMe(), ownerGet<{ answers: SetupAnswers }>("/api/owner/setup"), searchParams]);
  const needsCaller = setup.answers.followUp === "TEAM" && ![...t.team, ...t.invites].some((x) => x.role === "COLLECTIONS");
  const done: Record<string, string> = {
    added: `Added. Tell them the business code ${me.code}, that they sign in with their mobile number, and the starter PIN. They choose their own PIN first.`,
    role: "Role changed. They have been signed out and get the new role when they sign in again.",
    pin: "Starter PIN set. Their old PIN no longer works.", removed: "Removed. They can no longer sign in.",
    cancelled: "Invite cancelled. Its link and code no longer work.",
    recovered: "Your PIN is reset. Everyone else is signed out and their PINs no longer work. Remove anyone you do not know, then set a new starter PIN for each person who stays.",
  };
  return <>
    <div className="topbar"><div><h1>Team</h1><p className="sub">Everyone has their own sign-in. The audit log shows who made each change.</p></div></div>
    {sp.error && <div role="alert" className="banner critical">{sp.error}</div>}
    {sp.done && done[sp.done] && <div role="status" className="banner good">{done[sp.done]}</div>}

    {needsCaller && <p className="banner">You said someone in your team calls buyers. Invite them as Collections. They will not see your cash or credit limits.</p>}

    <InviteForm invite={invite} suggested={needsCaller ? "COLLECTIONS" : undefined}/>
    {t.invites.length > 0 && <div className="sheet records" style={{ marginBottom: 20 }}>
      <table>
        <thead><tr><th>Open invite</th><th>Invited by</th><th>Works until</th><th>Change</th></tr></thead>
        <tbody>{t.invites.map((v) => <tr key={v.id}>
          <td data-label="Open invite">{ROLES[v.role].label}</td><td data-label="Invited by">{v.by ?? "Owner"}</td><td data-label="Works until">{ist(v.expiresAt)} IST</td>
          <td data-label="Change"><form action={cancelInvite}><input type="hidden" name="id" value={v.id}/><button className="ghost" type="submit" aria-label={`Cancel the ${ROLES[v.role].label} invite that works until ${ist(v.expiresAt)}`}>Cancel</button></form></td>
        </tr>)}</tbody>
      </table>
    </div>}

    <div className="sheet records">
      <table>
        <thead><tr><th>Name</th><th>Role</th><th>Last sign-in</th><th>Change</th></tr></thead>
        <tbody>
          <tr><td data-label="Name"><strong>{t.owner.name ?? "Owner"}</strong><div className="hint">Registered the business</div></td><td data-label="Role">Owner</td><td data-label="Last sign-in">—</td><td data-label="Change" className="hint">Always stays an owner</td></tr>
          {t.team.map((m) => <tr key={m.id}>
            <td data-label="Name"><strong>{m.name}</strong><div className="hint">{m.phone}</div></td>
            <td data-label="Role">{ROLES[m.role].label}</td>
            <td data-label="Last sign-in">{m.lastSignInAt ? `${ist(m.lastSignInAt)} IST` : "Not yet"}{m.needsPin ? <div className="late-tag">Cannot sign in. Set a starter PIN</div> : m.mustChangePin && <div className="hint">Still has a starter PIN</div>}</td>
            <td data-label="Change">{m.id === t.me ? <span className="hint">This is you</span> : <details><summary>Change</summary>
              <form action={changeRole} className="team-form"><input type="hidden" name="id" value={m.id}/><label>Role{roles(m.role)}</label><button className="ghost" type="submit">Save role</button></form>
              <form action={resetPin} className="team-form"><input type="hidden" name="id" value={m.id}/><label>New starter PIN<input {...starterPin}/></label><button className="ghost" type="submit">Set PIN</button></form>
              <form action={remove} className="team-form"><input type="hidden" name="id" value={m.id}/><label className="tick"><input type="checkbox" required/> {m.name} should no longer have access</label><button className="ghost" type="submit">Remove</button></form>
            </details>}</td>
          </tr>)}
        </tbody>
      </table>
    </div>

    <details className="card" style={{ marginTop: 20 }}><summary>Add someone without an invite</summary>
    <form action={add} className="bill-form">
      <label>Name<input name="name" required minLength={2} maxLength={80} autoComplete="off"/></label>
      <label>Mobile number<input name="phone" type="tel" required maxLength={20} autoComplete="off" placeholder="10-digit number"/></label>
      <label>Role{roles()}</label>
      <label>Starter PIN, 6 to 8 digits<input {...starterPin}/></label>
      <button type="submit">Add to team</button>
    </form></details>
    <dl className="rules">{Object.entries(ROLES).map(([k, r]) => <div key={k}><dt>{r.label}</dt><dd>{r.about}</dd></div>)}</dl>
  </>;
}
