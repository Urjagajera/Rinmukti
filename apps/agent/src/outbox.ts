import AsyncStorage from "@react-native-async-storage/async-storage";
import { api, ApiError, OfflineError } from "./api";

/**
 * Actions taken without signal wait here, on the phone, until the server can be reached.
 * Every action carries its clientActionId, so sending it twice (e.g. the app is killed after the
 * server saved it but before we removed it here) is harmless: the server returns the saved result.
 */
export interface QueuedAction {
  clientActionId: string;
  path: "/api/agent/check-ins" | "/api/agent/notes" | "/api/agent/promises" | "/api/agent/disputes";
  body: Record<string, unknown>;
  label: string;
  queuedAt: string;
  error?: string; // the server rejected it; kept so the agent can see it
}

const KEY = "rinmukti.outbox";
let flushing: Promise<FlushResult> | null = null;

export async function readOutbox(): Promise<QueuedAction[]> {
  const raw = await AsyncStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as QueuedAction[]) : [];
}

async function write(items: QueuedAction[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(items));
}

export async function enqueue(action: Omit<QueuedAction, "queuedAt">) {
  const items = await readOutbox();
  if (!items.some((i) => i.clientActionId === action.clientActionId)) {
    items.push({ ...action, queuedAt: new Date().toISOString() });
    await write(items);
  }
}

export interface FlushResult {
  sent: number;
  failed: number;
  remaining: number;
  offline: boolean;
}

/** Sends queued actions in order. Stops at the first network failure; keeps server rejections. */
export function flushOutbox(): Promise<FlushResult> {
  if (!flushing) {
    flushing = (async () => {
      let sent = 0;
      let failed = 0;
      let offline = false;
      const items = await readOutbox();
      const keep: QueuedAction[] = [];
      for (const [i, item] of items.entries()) {
        if (item.error) {
          keep.push(item);
          continue;
        }
        try {
          await api(item.path, item.body);
          sent++;
        } catch (e) {
          if (e instanceof OfflineError) {
            offline = true;
            keep.push(...items.slice(i));
            break;
          }
          failed++;
          const msg = e instanceof ApiError ? `Server refused (${e.status})` : String(e);
          keep.push({ ...item, error: msg });
        }
      }
      // Keep anything queued while we were sending.
      const seen = new Set(items.map((i) => i.clientActionId));
      const addedMeanwhile = (await readOutbox()).filter((i) => !seen.has(i.clientActionId));
      const final = [...keep, ...addedMeanwhile];
      await write(final);
      return { sent, failed, remaining: final.length, offline };
    })().finally(() => {
      flushing = null;
    });
  }
  return flushing;
}

export async function discardFailed() {
  await write((await readOutbox()).filter((i) => !i.error));
}
