import Link from "next/link";
import { getMe } from "@/lib/me";
import { ROLES } from "../../../../../packages/core/src/roles";

export default async function NoAccessPage() {
  const me = await getMe();
  return <>
    <h1>Not part of your role</h1>
    <p>You are signed in as {ROLES[me.role].label}. Ask an owner of {me.legalName} if you need this page.</p>
    <p><Link className="button" href="/">Go to Overview</Link></p>
  </>;
}
