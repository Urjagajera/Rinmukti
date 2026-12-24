import type { SymbolName } from "@/components/Icon";
import type { AgendaItem } from "../../../packages/db/src/agenda";

export const AGENDA: Record<AgendaItem["kind"], { label: string; icon: SymbolName; href: (i: AgendaItem) => string }> = {
  bill: { label: "Bill due", icon: "bill", href: (i) => `/receivables/${i.invoiceId}` },
  promise: { label: "Promised date", icon: "calendar", href: (i) => `/receivables/${i.invoiceId}` },
  installment: { label: "Installment due", icon: "calendar", href: () => "/installments" },
  call: { label: "Scheduled call", icon: "voice", href: () => "/voice" },
  callback: { label: "Callback requested", icon: "phone", href: () => "/voice" },
  dispute: { label: "Open dispute", icon: "flag", href: () => "/disputes" },
};

/** What the item means today: a due bill in the past is late, a promise in the past was missed. */
export function agendaLabel(i: AgendaItem, today: string) {
  if (i.date < today && i.kind === "bill") return "Bill overdue";
  if (i.date < today && i.kind === "promise") return "Promised date passed";
  if (i.date < today && i.kind === "installment") return "Installment overdue";
  return AGENDA[i.kind].label;
}
