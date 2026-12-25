import Link from "next/link";
import { ownerPost } from "@/lib/ownerApi";
import { getLabels } from "@/lib/lang";
import { NewCodeForm, type CodeState } from "./NewCodeForm";

async function makeCode(_: CodeState, fd: FormData): Promise<CodeState> {
  "use server";
  const r = await ownerPost<{ recoveryCode: string }>("/api/owner/recovery-code", { pin: String(fd.get("pin") ?? "") });
  return r.ok && r.data ? { recoveryCode: r.data.recoveryCode } : { error: r.message ?? "Enter your PIN." };
}

export default async function RecoverySettingsPage() {
  return <>
    <p className="crumb"><Link href="/settings">Settings</Link> / Recovery code</p>
    <div className="topbar"><div><h1>Recovery code</h1>
      <p className="sub">Lets you set a new PIN if you forget it. Making a new code cancels the old one. Knowing your PIN? Change it under <Link href="/account">Account and devices</Link>.</p></div></div>
    <NewCodeForm action={makeCode} lang={(await getLabels()).lang}/>
  </>;
}
