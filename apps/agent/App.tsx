import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, AppState, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api, ApiError, getToken, OfflineError, setToken } from "./src/api";
import { flushOutbox, readOutbox } from "./src/outbox";
import { CaseScreen } from "./src/screens/CaseScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import { WorklistScreen } from "./src/screens/WorklistScreen";
import type { Worklist } from "./src/types";
import { colors } from "./src/ui";

const CACHE_KEY = "rinmukti.worklist";

export default function App() {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [worklist, setWorklist] = useState<Worklist | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openCaseId, setOpenCaseId] = useState<number | null>(null);
  const [outbox, setOutbox] = useState({ pending: 0, failed: 0 });

  const countOutbox = useCallback(async () => {
    const items = await readOutbox();
    setOutbox({ pending: items.filter((i) => !i.error).length, failed: items.filter((i) => i.error).length });
  }, []);

  const signOut = useCallback(async () => {
    await setToken(null);
    await AsyncStorage.removeItem(CACHE_KEY);
    setWorklist(null);
    setOpenCaseId(null);
    setSignedIn(false);
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await flushOutbox(); // send queued actions first, so the new list reflects them
      const w = await api<Worklist>("/api/agent/worklist");
      setWorklist(w);
      setFromCache(false);
      await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(w));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await signOut();
        return;
      }
      if (e instanceof OfflineError) {
        const cached = await AsyncStorage.getItem(CACHE_KEY);
        if (cached) {
          setWorklist(JSON.parse(cached) as Worklist);
          setFromCache(true);
        }
      }
    } finally {
      await countOutbox();
      setRefreshing(false);
    }
  }, [countOutbox, signOut]);

  useEffect(() => {
    void (async () => {
      if (await getToken()) {
        setSignedIn(true);
        await refresh();
      }
      setReady(true);
    })();
  }, [refresh]);

  // Try to sync when the app comes back to the foreground and every 30 seconds.
  useEffect(() => {
    if (!signedIn) return;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void flushOutbox().then(countOutbox);
    });
    const timer = setInterval(() => void flushOutbox().then(countOutbox), 30_000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [signedIn, countOutbox]);

  /** Remember an offline contact locally so the phone's own rule checks count it (e.g. daily limits). */
  const onLocalContact = useCallback(
    (caseId: number, at: Date) => {
      setWorklist((w) => {
        if (!w) return w;
        const next: Worklist = {
          ...w,
          items: w.items.map((i) =>
            i.caseId === caseId
              ? { ...i, compliance: { ...i.compliance, recentContacts: [...i.compliance.recentContacts, { channel: "VISIT", at: at.toISOString() }] } }
              : i,
          ),
        };
        void AsyncStorage.setItem(CACHE_KEY, JSON.stringify(next));
        return next;
      });
    },
    [],
  );

  const openItem = worklist?.items.find((i) => i.caseId === openCaseId) ?? null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style="dark" />
      {!ready ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !signedIn ? (
        <LoginScreen
          onSignedIn={() => {
            setSignedIn(true);
            void refresh();
          }}
        />
      ) : openItem && worklist ? (
        <CaseScreen
          item={openItem}
          policy={worklist.policy}
          onBack={() => {
            setOpenCaseId(null);
            void refresh();
          }}
          onLocalContact={onLocalContact}
          onQueued={countOutbox}
        />
      ) : (
        <WorklistScreen
          worklist={worklist}
          fromCache={fromCache}
          refreshing={refreshing}
          pending={outbox.pending}
          failed={outbox.failed}
          onRefresh={refresh}
          onOpen={(i) => setOpenCaseId(i.caseId)}
          onSignOut={signOut}
        />
      )}
    </SafeAreaView>
  );
}
