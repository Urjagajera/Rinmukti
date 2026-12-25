"use server";
import { API_URL } from "./api";
import { getLabels } from "./lang";
import { redirect } from "next/navigation";
import { browser, startSession } from "./session";

export interface AccountState { error?: string; values?: Record<string, string>; recoveryCode?: string; reset?: string; reviewTeam?: boolean }
const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

async function send<T>(path: string, body: unknown): Promise<{ data?: T; error?: string }> {
  const { t } = await getLabels();
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: "POST", headers: { ...(await browser()), "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store",
    });
    const data = (await res.json()) as T & { message?: string };
    return res.ok ? { data } : { error: data.message ?? t("Rinmukti is not reachable right now. Try again in a minute.") };
  } catch {
    return { error: t("Rinmukti is not reachable right now. Try again in a minute.") };
  }
}

/** PINs are never put back into the page. */
export async function register(_: AccountState, fd: FormData): Promise<AccountState> {
  const { t } = await getLabels();
  const values = Object.fromEntries(["code", "legalName", "ownerName", "city", "state", "enterpriseSize", "isTrader", "udyamNumber"].map((k) => [k, text(fd, k)]));
  if (text(fd, "pin") !== text(fd, "pin2")) return { error: t("The two PINs are different."), values };
  const r = await send<{ token: string; recoveryCode: string }>("/api/owner/register", {
    ...values, isTrader: values.isTrader === "on", udyamNumber: values.udyamNumber || undefined, pin: text(fd, "pin"),
  });
  if (!r.data) return { error: r.error, values };
  await startSession(r.data.token);
  return { recoveryCode: r.data.recoveryCode };
}

export async function recover(state: AccountState, fd: FormData): Promise<AccountState> {
  const { t } = await getLabels();
  if (!state.reset || fd.has("recoveryCode")) {
    const r = await send<{ reset: string }>("/api/owner/recover", { code: text(fd, "code"), recoveryCode: text(fd, "recoveryCode") });
    return r.data ? { reset: r.data.reset } : { error: r.error, values: { code: text(fd, "code") } };
  }
  if (text(fd, "pin") !== text(fd, "pin2")) return { error: t("The two PINs are different."), reset: state.reset };
  const r = await send<{ token: string; recoveryCode: string; reviewTeam: boolean }>("/api/owner/recover/pin", { reset: state.reset, pin: text(fd, "pin") });
  if (!r.data) return { error: r.error, reset: state.reset };
  await startSession(r.data.token);
  return { recoveryCode: r.data.recoveryCode, reviewTeam: r.data.reviewTeam };
}

export async function join(_: AccountState, fd: FormData): Promise<AccountState> {
  const { t } = await getLabels();
  const values = Object.fromEntries(["code", "invite", "name", "phone"].map((k) => [k, text(fd, k)]));
  if (text(fd, "pin") !== text(fd, "pin2")) return { error: t("The two PINs are different."), values };
  const r = await send<{ token: string }>("/api/owner/join", { ...values, pin: text(fd, "pin") });
  if (!r.data) return { error: r.error, values };
  await startSession(r.data.token);
  redirect("/");
}
