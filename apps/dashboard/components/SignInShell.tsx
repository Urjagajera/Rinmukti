import { LanguagePicker } from "@/components/LanguagePicker";
import { Logo } from "@/components/Logo";
import { getLabels } from "@/lib/lang";

/** The two-column frame around sign-in, registration and PIN recovery. */
export async function SignInShell({ children }: { children: React.ReactNode }) {
  const { t } = await getLabels();
  return <main className="login">
    <section className="welcome">
      <Logo/>
      <div><h1>{t("Stay ahead of every payment.")}</h1>
      <p>{t("See what’s overdue, plan your cash flow and know who to call today.")}</p></div>
      <div className="login-art" aria-hidden>{[16,25,21,34,28,40,53,41,54,70,57,77,95].map((n,i)=><i key={i} style={{height:n+"%"}}/>)}</div>
    </section>
    <div className="signin"><div className="signin-box"><LanguagePicker/>{children}</div></div>
  </main>;
}
