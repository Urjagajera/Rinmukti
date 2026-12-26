"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { keepAlerts, saveAlerts, stopAlerts } from "@/lib/alertActions";
import { useLabels } from "./LabelsProvider";

const STALE_MS = 5 * 60_000;
const online = (cb: () => void) => { addEventListener("online", cb); addEventListener("offline", cb); return () => { removeEventListener("online", cb); removeEventListener("offline", cb); }; };
const pushReady = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** On every signed-in page: the offline notice, fresh figures after a long pause, and alerts that follow a new sign-in. */
export function Phone({ now }: { now: string }) {
  const { lang, t } = useLabels();
  const router = useRouter();
  const on = useSyncExternalStore(online, () => navigator.onLine, () => true);
  const notice = useRef<HTMLDivElement>(null);
  const loaded = useRef(0);
  useEffect(() => { loaded.current = Date.now(); }, [now]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register(`/sw.js?lang=${lang}`, { scope: "/", updateViaCache: "none" }).then(async (r) => {
      const sub = await r.pushManager?.getSubscription();
      if (!sub || sessionStorage.getItem("rmk_alerts")) return;
      const kept = await keepAlerts(sub.endpoint);
      if (kept === false) await sub.unsubscribe();
      if (kept !== null) { sessionStorage.setItem("rmk_alerts", "1"); router.refresh(); }
    }).catch(() => undefined);
  }, [lang, router]);

  useEffect(() => {
    const fresh = () => { if (document.visibilityState === "visible" && navigator.onLine && Date.now() - loaded.current > STALE_MS) { loaded.current = Date.now(); router.refresh(); } };
    // Nothing is kept to send later: a payment, a reminder or a balance is saved now or not at all.
    // On window, so it runs before the page's own handlers.
    const hold = (e: Event) => { if (!navigator.onLine) { e.preventDefault(); e.stopImmediatePropagation(); notice.current?.focus(); } };
    document.addEventListener("visibilitychange", fresh); addEventListener("online", fresh); addEventListener("submit", hold, true);
    return () => { document.removeEventListener("visibilitychange", fresh); removeEventListener("online", fresh); removeEventListener("submit", hold, true); };
  }, [router]);

  return <div role="status" ref={notice} tabIndex={-1} className={on ? undefined : "banner warning offline"}>
    {!on && <><strong>{t("No connection.")}</strong> {t("This page is from {time} and may be out of date. Nothing can be saved until you are back online.", { time: now })}</>}</div>;
}

interface Install extends Event { prompt(): Promise<unknown> }
type State = "loading" | "unsupported" | "blocked" | "off" | "on";
const HOURS = Array.from({ length: 25 }, (_, h) => h);

/** On the account page: put Rinmukti on the home screen, and alerts for this browser. */
export function PhoneSettings({ serverKey, on }: { serverKey: string | null; on: { from: number; to: number } | null }) {
  const { lang, t } = useLabels();
  const [state, setState] = useState<State>("loading");
  const [install, setInstall] = useState<Install | null>(null);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const ask = (e: Event) => { e.preventDefault(); setInstall(e as Install); };
    const done = () => { setInstalled(true); setInstall(null); };
    addEventListener("beforeinstallprompt", ask); addEventListener("appinstalled", done);
    void (async () => {
      setInstalled(matchMedia("(display-mode: standalone)").matches);
      if (!pushReady() || !serverKey) return setState("unsupported");
      const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      setState(Notification.permission === "denied" ? "blocked" : sub && on ? "on" : "off");
    })();
    return () => { removeEventListener("beforeinstallprompt", ask); removeEventListener("appinstalled", done); };
  }, [serverKey, on]);

  const act = async (work: () => Promise<string | null>) => {
    setBusy(true); setMessage(null);
    try { setMessage(await work()); } catch { setMessage(t("That did not work. Check your connection and try again.")); } finally { setBusy(false); }
  };
  const save = (fd: FormData) => act(async () => {
    const from = Number(fd.get("from")), to = Number(fd.get("to"));
    if (from >= to) return t("Choose an end time after the start time.");
    if ((await Notification.requestPermission()) !== "granted") { setState(Notification.permission === "denied" ? "blocked" : "off"); return null; }
    const r = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(serverKey!.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const old = await r.pushManager.getSubscription();
    // A subscription made for another server key can never be used.
    if (old && String(new Uint8Array(old.options.applicationServerKey ?? new ArrayBuffer(0))) !== String(key)) await old.unsubscribe();
    const sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const error = await saveAlerts({ endpoint: sub.endpoint, from, to });
    if (error) return error;
    sessionStorage.setItem("rmk_alerts", "1");
    if (state !== "on") await r.showNotification("Rinmukti", { body: t("Alerts are on. This is how one looks."), lang, icon: "/icons/192.png", tag: "rinmukti", data: "/notifications" });
    setState("on");
    return t("Saved.");
  });
  const off = () => act(async () => {
    await stopAlerts();
    await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
    setState("off");
    return t("Alerts are off on this device.");
  });

  const hour = (name: string, label: string, value: number, from: number, to: number) => <label>{label}
    <select name={name} defaultValue={value}>{HOURS.slice(from, to + 1).map((h) => <option key={h} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>)}</select></label>;

  return <>
    <h2 className="account-head">{t("On your phone")}</h2>
    {installed ? <p>{t("Rinmukti is on this device's home screen.")}</p> : install
      ? <><p>{t("Open Rinmukti from your home screen, like an app. It takes almost no space, and it still works in the browser.")}</p>
        <button type="button" className="ghost" onClick={() => void install.prompt().then(() => setInstall(null))}>{t("Add to home screen")}</button></>
      : <p>{t("To open Rinmukti like an app, use your browser's menu: Add to Home Screen or Install. On an iPhone it is under Share.")}</p>}

    <h2 className="account-head">{t("Alerts on this device")}</h2>
    <p>{t("Get an alert when a bill falls due or turns late, a buyer reports a problem or someone asks for a call back. The alert never shows a name or an amount. It only says that something needs you.")}</p>
    {state === "unsupported" && <p className="hint">{serverKey ? t("This browser cannot show alerts. On an iPhone, add Rinmukti to the home screen first, then open it from there.") : t("Not available on this server yet.")}</p>}
    {state === "blocked" && <p className="banner warning">{t("Alerts are blocked for this site. Allow notifications in your browser's settings, then open this page again.")}</p>}
    {(state === "off" || state === "on") && <form action={save} className="book-choice alert-form">
      {hour("from", t("From"), on?.from ?? 9, 0, 23)}{hour("to", t("Until"), on?.to ?? 19, 1, 24)}
      <button type="submit" disabled={busy}>{state === "on" ? t("Save hours") : t("Turn on alerts")}</button>
      {state === "on" && <button type="button" className="ghost" disabled={busy} onClick={() => void off()}>{t("Turn off")}</button>}</form>}
    {(state === "off" || state === "on") && <p className="hint">{t("Times are in India. Signing out stops alerts here, and so does a new PIN or role.")}</p>}
    <p role="status">{message}</p>
  </>;
}
