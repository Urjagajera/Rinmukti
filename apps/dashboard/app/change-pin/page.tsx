import { redirect } from "next/navigation";
import { SignInShell } from "@/components/SignInShell";
import { getLabels } from "@/lib/lang";
import { ownerPost } from "@/lib/ownerApi";
import { startSession } from "@/lib/session";

async function save(fd: FormData) {
  "use server";
  const text = (k: string) => String(fd.get(k) ?? "");
  if (text("pin") !== text("pin2")) redirect("/change-pin?error=different");
  const r = await ownerPost<{ token: string }>("/api/owner/me/pin", { current: text("current"), next: text("pin") });
  if (!r.ok || !r.data) redirect(`/change-pin?error=${encodeURIComponent(r.message ?? "Try again.")}`);
  await startSession(r.data.token);
  redirect("/");
}

export default async function ChangePinPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { t } = await getLabels();
  const pin = { type: "password", inputMode: "numeric", required: true, maxLength: 8, pattern: "[0-9]{6,8}", autoComplete: "new-password" } as const;
  return <SignInShell><form action={save} className="account-form">
    <div><h2>{t("Choose a new PIN")}</h2><p className="sub">{t("Your PIN was chosen by an owner. Pick one only you know.")}</p></div>
    {error && <div role="alert" className="banner critical">{error === "different" ? t("The two PINs are different.") : error}</div>}
    <label>{t("The PIN you were given")}<input name="current" type="password" inputMode="numeric" required maxLength={8} autoComplete="current-password"/></label>
    <label>{t("PIN, 6 to 8 digits")}<input name="pin" {...pin}/></label>
    <label>{t("Repeat the PIN")}<input name="pin2" {...pin}/></label>
    <button type="submit">{t("Save new PIN")}</button>
  </form></SignInShell>;
}
