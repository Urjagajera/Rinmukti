import { useCallback, useEffect, useState } from "react";
import { Alert, BackHandler, Linking, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import * as Crypto from "expo-crypto";
import * as Location from "expo-location";
import { evaluateContact, RULE_SOURCE, type CompliancePolicy, type VisitPlace } from "@rinmukti/core";
import { api, ApiError, OfflineError } from "../api";
import { enqueue } from "../outbox";
import { reviveCompliance, type CheckInResult, type Decision, type HistoryEntry, type WorkItem } from "../types";
import { bandColor, Button, Card, colors, formatTime, inr, Pill, styles } from "../ui";
import { VoiceRecorder, type Recording } from "../VoiceRecorder";
import { CollectPayment } from "../CollectPayment";
import { DisputeCard, PromiseCard } from "../PromiseAndDispute";

const LANGUAGES = [
  { code: "gu", label: "ગુજરાતી" },
  { code: "hi", label: "हिंदी" },
  { code: "mr", label: "मराठी" },
  { code: "en", label: "English" },
] as const;
const PLACES: Array<{ code: VisitPlace; label: string }> = [
  { code: "CHOSEN_PLACE", label: "Borrower's chosen place" },
  { code: "RESIDENCE", label: "Residence" },
  { code: "WORKPLACE", label: "Workplace" },
];

type Outcome =
  | { kind: "checkin"; result: CheckInResult }
  | { kind: "queued"; text: string }
  | { kind: "blocked"; decision: Decision; offline: boolean }
  | { kind: "info"; text: string };

export function CaseScreen(props: {
  item: WorkItem;
  policy: CompliancePolicy;
  onBack: () => void;
  onLocalContact: (caseId: number, at: Date) => void;
  onQueued: () => void;
}) {
  const { item } = props;
  const [place, setPlace] = useState<VisitPlace>("CHOSEN_PLACE");
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [language, setLanguage] = useState<string>(item.language);
  const [noteText, setNoteText] = useState("");
  const [recording, setRecording] = useState<Recording | null>(null);
  const [lastVisitId, setLastVisitId] = useState<number | null>(null);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      props.onBack();
      return true;
    });
    return () => sub.remove();
  }, [props]);

  const loadHistory = useCallback(async () => {
    try {
      setHistory((await api<{ history: HistoryEntry[] }>(`/api/agent/cases/${item.caseId}/history`)).history);
    } catch {
      setHistory(null);
    }
  }, [item.caseId]);
  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function checkIn() {
    setBusy("checkin");
    setOutcome(null);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        setOutcome({ kind: "info", text: "Location permission is needed to check in." });
        return;
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const at = new Date(loc.timestamp);
      const body = {
        clientActionId: Crypto.randomUUID(),
        caseId: item.caseId,
        at: at.toISOString(),
        lat: loc.coords.latitude,
        lng: loc.coords.longitude,
        accuracyMeters: loc.coords.accuracy ?? null,
        mocked: loc.mocked ?? null,
        place,
        capturedOffline: false,
      };
      try {
        const r = await api<CheckInResult>("/api/agent/check-ins", body);
        if (r.visitId) setLastVisitId(r.visitId);
        setOutcome(r.decision.allowed || r.visitId ? { kind: "checkin", result: r } : { kind: "blocked", decision: r.decision, offline: false });
        void loadHistory();
      } catch (e) {
        if (!(e instanceof OfflineError)) throw e;
        // No signal: apply the same rules on the phone, using the copy downloaded with the worklist.
        const d = evaluateContact(
          { channel: "VISIT", target: "BORROWER", at, agentId: item.compliance.agent?.id, place },
          reviveCompliance(item.compliance),
          props.policy,
        );
        if (!d.allowed) {
          setOutcome({
            kind: "blocked",
            offline: true,
            decision: { ...d, nextAllowedAt: d.nextAllowedAt?.toISOString() ?? null },
          });
          return;
        }
        await enqueue({ clientActionId: body.clientActionId, path: "/api/agent/check-ins", body: { ...body, capturedOffline: true }, label: `Visit: ${item.borrowerName}` });
        props.onLocalContact(item.caseId, at);
        props.onQueued();
        setOutcome({ kind: "queued", text: "No signal. Rules checked on the phone; the check-in is saved and will sync when you're back online." });
      }
    } catch (e) {
      setOutcome({ kind: "info", text: e instanceof ApiError ? `Server refused the check-in (${e.status}).` : "Couldn't get your location. Try again outdoors." });
    } finally {
      setBusy(null);
    }
  }

  async function requestCall() {
    setBusy("call");
    setOutcome(null);
    try {
      const r = await api<{ decision: Decision; dialNumber: string | null }>("/api/agent/contact-requests", {
        clientActionId: Crypto.randomUUID(),
        caseId: item.caseId,
        channel: "CALL",
        target: "BORROWER",
        at: new Date().toISOString(),
      });
      if (!r.decision.allowed || !r.dialNumber) {
        setOutcome({ kind: "blocked", decision: r.decision, offline: false });
      } else {
        const number = r.dialNumber;
        Alert.alert("Call allowed", `Calling ${item.borrowerName}. This call is logged.`, [
          { text: "Cancel", style: "cancel" },
          { text: "Call", onPress: () => void Linking.openURL(`tel:${number}`) },
        ]);
      }
      void loadHistory();
    } catch (e) {
      setOutcome({ kind: "info", text: e instanceof OfflineError ? "Calls need signal so the rules can be checked first." : "Request failed." });
    } finally {
      setBusy(null);
    }
  }

  async function saveNote() {
    setBusy("note");
    const body = {
      clientActionId: Crypto.randomUUID(),
      caseId: item.caseId,
      at: new Date().toISOString(),
      language,
      ...(noteText.trim() ? { text: noteText.trim() } : {}),
      ...(recording ? { audioBase64: recording.base64, audioMime: recording.mime, audioSeconds: recording.seconds } : {}),
      ...(lastVisitId ? { visitId: lastVisitId } : {}),
    };
    try {
      await api("/api/agent/notes", body, 60000);
      setOutcome({ kind: "info", text: "Note saved to the case." });
      void loadHistory();
    } catch (e) {
      if (!(e instanceof OfflineError)) {
        setOutcome({ kind: "info", text: "Server refused the note." });
        return;
      }
      await enqueue({ clientActionId: body.clientActionId, path: "/api/agent/notes", body, label: `Note: ${item.borrowerName}` });
      props.onQueued();
      setOutcome({ kind: "queued", text: "No signal. Note saved on the phone and will sync later." });
    } finally {
      setNoteText("");
      setRecording(null);
      setBusy(null);
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={props.onBack} accessibilityRole="button">
        <Text style={{ color: colors.primary, fontWeight: "600" }}>‹ Worklist</Text>
      </Pressable>

      <Card>
        <View style={styles.between}>
          <Text style={styles.h1}>{item.borrowerName}</Text>
          <Pill text={`${item.riskBand} ${item.riskScore.toFixed(0)}`} color={bandColor(item.riskBand)} />
        </View>
        <Text style={styles.muted}>
          {item.accountNumber} · {item.product === "MSME" ? "Business loan" : "Two-wheeler loan"} · {item.phoneMasked}
        </Text>
        <Text style={styles.text}>
          {item.address}, {item.pincode}
        </Text>
        <Text style={styles.text}>
          {inr(item.overdueAmount)} overdue · EMI {inr(item.emiAmount)} · {item.dpd} days past due
        </Text>
      </Card>

      <Card>
        <Text style={styles.label}>Why this case is on top</Text>
        {item.reasons.map((r) => (
          <Text key={r.text} style={styles.text}>
            • {r.text} (+{r.points})
          </Text>
        ))}
      </Card>

      <Card>
        <Text style={styles.label}>Visit</Text>
        <View style={{ gap: 6 }}>
          {PLACES.map((p) => (
            <Pressable key={p.code} onPress={() => setPlace(p.code)} style={styles.row} accessibilityRole="radio" accessibilityState={{ selected: place === p.code }}>
              <Text style={{ fontSize: 18, color: colors.primary }}>{place === p.code ? "◉" : "○"}</Text>
              <Text style={styles.text}>{p.label}</Text>
            </Pressable>
          ))}
        </View>
        <Button title="Check in here" onPress={checkIn} busy={busy === "checkin"} disabled={!!busy} />
        <Button title="Call borrower" onPress={requestCall} kind="secondary" busy={busy === "call"} disabled={!!busy} />
      </Card>

      {outcome && <OutcomeCard outcome={outcome} />}

      <CollectPayment caseId={item.caseId} overdueAmount={item.overdueAmount} onPaid={() => void loadHistory()} />

      <PromiseCard
        caseId={item.caseId}
        borrowerName={item.borrowerName}
        emiAmount={item.emiAmount}
        openPromise={item.openPromise}
        onChanged={() => void loadHistory()}
      />
      <DisputeCard caseId={item.caseId} borrowerName={item.borrowerName} onChanged={() => void loadHistory()} />

      <Card>
        <Text style={styles.label}>Borrower's own words</Text>
        <View style={[styles.row, { flexWrap: "wrap" }]}>
          {LANGUAGES.map((l) => (
            <Pressable key={l.code} onPress={() => setLanguage(l.code)} accessibilityRole="radio" accessibilityState={{ selected: language === l.code }}>
              <Pill text={l.label} color={language === l.code ? colors.primary : colors.muted} />
            </Pressable>
          ))}
        </View>
        <TextInput
          style={[styles.input, { minHeight: 80, textAlignVertical: "top" }]}
          multiline
          placeholder="Reason for non-payment, promised date, circumstances…"
          value={noteText}
          onChangeText={setNoteText}
        />
        <VoiceRecorder value={recording} onChange={setRecording} />
        <Button title="Save note" onPress={saveNote} busy={busy === "note"} disabled={!!busy || (!noteText.trim() && !recording)} />
      </Card>

      <Card>
        <Text style={styles.label}>Case history</Text>
        {history === null ? (
          <Text style={styles.muted}>History needs signal.</Text>
        ) : history.length === 0 ? (
          <Text style={styles.muted}>Nothing yet.</Text>
        ) : (
          history.map((h, i) => (
            <View key={i} style={{ paddingVertical: 4 }}>
              <Text style={styles.text}>
                {formatTime(h.at)} · {h.title}
              </Text>
              {!!h.detail && <Text style={styles.muted}>{h.detail}</Text>}
            </View>
          ))
        )}
      </Card>
    </ScrollView>
  );
}

function OutcomeCard({ outcome }: { outcome: Outcome }) {
  if (outcome.kind === "info" || outcome.kind === "queued") {
    return (
      <View style={[styles.banner, { backgroundColor: colors.warnBg }]}>
        <Text style={styles.text}>{outcome.text}</Text>
      </View>
    );
  }
  if (outcome.kind === "blocked") {
    const d = outcome.decision;
    return (
      <View style={[styles.banner, { backgroundColor: colors.blockedBg, gap: 6 }]}>
        <Text style={[styles.h2, { color: colors.high }]}>Not allowed{outcome.offline ? " (checked on phone)" : ""}</Text>
        {d.checks.filter((c) => !c.passed).map((c) => (
          <View key={c.rule}>
            <Text style={styles.text}>• {c.detail}</Text>
            <Text style={styles.muted}>{RULE_SOURCE[c.rule]}</Text>
          </View>
        ))}
        {d.nextAllowedAt && <Text style={styles.text}>You can try again from {formatTime(d.nextAllowedAt)}.</Text>}
      </View>
    );
  }
  const r = outcome.result;
  const tone = r.confidence === "HIGH" ? colors.allowedBg : r.confidence === "MEDIUM" ? colors.warnBg : colors.blockedBg;
  return (
    <View style={[styles.banner, { backgroundColor: tone, gap: 4 }]}>
      <Text style={styles.h2}>Checked in · {r.confidence?.toLowerCase()} confidence</Text>
      {r.distanceMeters !== null && <Text style={styles.text}>{r.distanceMeters} m from the borrower's address</Text>}
      {r.flags.map((f) => (
        <Text key={f.code} style={styles.text}>
          • {f.detail}
        </Text>
      ))}
      {r.needsReview && <Text style={styles.text}>Sent to your manager for review.</Text>}
    </View>
  );
}
