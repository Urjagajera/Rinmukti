import { JoinForm } from "@/components/AccountForms";
import { SignInShell } from "@/components/SignInShell";
import { getLabels } from "@/lib/lang";

export default async function JoinPage() {
  return <SignInShell><JoinForm lang={(await getLabels()).lang}/></SignInShell>;
}
