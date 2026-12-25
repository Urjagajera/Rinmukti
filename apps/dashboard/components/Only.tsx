import { getLabels } from "@/lib/lang";
import { mayI } from "@/lib/me";
import type { Permission } from "../../../packages/core/src/roles";

/** Shows its content to people who may use it. With `locked`, others can read it but every control is switched off. */
export async function Only({ may, locked, children }: { may: Permission; locked?: boolean; children: React.ReactNode }) {
  if (await mayI(may)) return children;
  if (!locked) return null;
  const { t } = await getLabels();
  return <fieldset disabled className="locked"><p className="banner">{t("You can look at this page. Your role does not allow changes.")}</p>{children}</fieldset>;
}
