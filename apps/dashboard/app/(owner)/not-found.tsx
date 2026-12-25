import Link from "next/link";
import { getLabels } from "@/lib/lang";

export default async function NotFound() {
  const { t } = await getLabels();
  return (
    <>
      <h1>{t("Not found")}</h1>
      <p>{t("This record does not exist in your business.")} <Link href="/receivables">{t("Go to Bills")}</Link> · <Link href="/buyers">{t("Buyers")}</Link></p>
    </>
  );
}
