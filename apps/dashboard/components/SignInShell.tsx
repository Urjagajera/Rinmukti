import { LanguagePicker } from "@/components/LanguagePicker";
import { Logo } from "@/components/Logo";
import { Scene } from "@/components/scene/Scene";
import { getLabels } from "@/lib/lang";
import { SAMPLE_NUMBERS } from "@/lib/sample";
import Link from "next/link";
import css from "./signin.module.css";

/** The frame around sign-in, registration and PIN recovery. `bare`: the page brings its own layout and bridge. */
export async function SignInShell({ children, bare }: { children: React.ReactNode; bare?: boolean }) {
  const { t } = await getLabels();
  return <div className={css.frame}>
    <header className="public-bar"><Link href="/welcome" className="home" aria-label={`Rinmukti, ${t("See how it works")}`}><Logo/></Link><LanguagePicker/></header>
    {bare ? children : <><main className={css.box}>{children}</main><Scene className={css.scene} gone={[6]} numbers={SAMPLE_NUMBERS}/></>}
  </div>;
}
