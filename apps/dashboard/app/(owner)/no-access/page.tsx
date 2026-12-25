import { getLabels } from "@/lib/lang";
import Link from "next/link";
import { getMe } from "@/lib/me";
import { ROLES } from "../../../../../packages/core/src/roles";

export default async function NoAccessPage() {
  const { t, say } = await getLabels();
  const me = await getMe();
  return <>
    <h1>{t("Not part of your role")}</h1>
    <p>{t("You are signed in as {label}. Ask an owner of {legalName} if you need this page.", { label: say(ROLES[me.role].label), legalName: me.legalName })}</p>
    <p><Link className="button" href="/">{t("Go to Overview")}</Link></p>
  </>;
}
