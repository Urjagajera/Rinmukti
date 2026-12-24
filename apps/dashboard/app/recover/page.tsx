import { RecoverForm } from "@/components/AccountForms";
import { SignInShell } from "@/components/SignInShell";
import { getLabels } from "@/lib/lang";

export default async function RecoverPage() {
  return <SignInShell><RecoverForm lang={(await getLabels()).lang}/></SignInShell>;
}
