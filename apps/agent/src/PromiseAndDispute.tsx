import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import * as Crypto from "expo-crypto";
import { api, ApiError, OfflineError } from "./api";
import { enqueue } from "./outbox";
import { Button, Card, colors, inr, Pill, styles } from "./ui";

const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiError && typeof e.body === "object" && e.body && "message" in e.body
    ? String((e.body as { message: string }).message)
    : fallback;

/** India date N days from now, as YYYY-MM-DD. */
function istDatePlus(days: number) {
  const d = new Date(Date.now() + 330 * 60_000 + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

const DATE_CHOICES = [
  { label: "Tomorrow", days: 1 },
  { label: "In 3 days", days: 3 },
  { label: "In a week", days: 7 },
  { label: "In 15 days", days: 15 },
];

export function PromiseCard(props: {
  caseId: number;
  borrowerName: string;
  emiAmount: number;
  openPromise: { amountPaise: number; promisedDate: string } | null;
  onChanged: () => void;
}) {
  const [amount, setAmount] = useState(String(Math.round(props.emiAmount)));
  const [days, setDays] = useState(7);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    const rupees = Number(amount);
    if (!Number.isFinite(rupees) || rupees < 1) {
      setMessage({ ok: false, text: "Enter an amount of at least ₹1." });
      return;
    }
    setBusy(true);
    setMessage(null);
    const body = {
      clientActionId: Crypto.randomUUID(),
      caseId: props.caseId,
      amountPaise: Math.round(rupees * 100),
      promisedDate: istDatePlus(days),
      source: "field_visit" as const,
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    try {
      await api("/api/agent/promises", body);
      setMessage({ ok: true, text: `Promise recorded: ${inr(rupees)} by ${body.promisedDate}.` });
      setNote("");
      props.onChanged();
    } catch (e) {
      if (e instanceof OfflineError) {
        await enqueue({ clientActionId: body.clientActionId, path: "/api/agent/promises", body, label: `Promise: ${props.borrowerName}` });
        setMessage({ ok: true, text: "No signal. Promise saved on the phone and will sync later." });
        props.onChanged();
      } else {
        setMessage({ ok: false, text: errorText(e, "The server refused the promise.") });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={styles.label}>Promise to pay</Text>
      {props.openPromise && (
        <View style={[styles.banner, { backgroundColor: colors.warnBg }]}>
          <Text style={styles.text}>
            Open promise: {inr(props.openPromise.amountPaise / 100)} by {props.openPromise.promisedDate}. A new one replaces it.
          </Text>
        </View>
      )}
      <Text style={styles.muted}>Amount (₹)</Text>
      <TextInput style={styles.input} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
      <Text style={styles.muted}>Pay by</Text>
      <View style={[styles.row, { flexWrap: "wrap" }]}>
        {DATE_CHOICES.map((c) => (
          <Pressable key={c.days} onPress={() => setDays(c.days)} accessibilityRole="radio" accessibilityState={{ selected: days === c.days }}>
            <Pill text={`${c.label} (${istDatePlus(c.days).slice(5)})`} color={days === c.days ? colors.primary : colors.muted} />
          </Pressable>
        ))}
      </View>
      <TextInput
        style={[styles.input, { minHeight: 60, textAlignVertical: "top" }]}
        multiline
        placeholder="What the borrower said (optional)"
        value={note}
        onChangeText={setNote}
      />
      <Button title="Record promise" onPress={save} busy={busy} />
      {message && <Text style={{ color: message.ok ? colors.low : colors.high }}>{message.text}</Text>}
    </Card>
  );
}

const REASONS = [
  { code: "ALREADY_PAID", label: "Already paid" },
  { code: "AMOUNT_WRONG", label: "Amount wrong" },
  { code: "NOT_MY_LOAN", label: "Not my loan" },
  { code: "HARASSMENT", label: "Complaint about contact" },
  { code: "OTHER", label: "Other" },
] as const;

export function DisputeCard(props: { caseId: number; borrowerName: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof REASONS)[number]["code"]>("ALREADY_PAID");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    setBusy(true);
    setMessage(null);
    const body = { clientActionId: Crypto.randomUUID(), caseId: props.caseId, reason, note: note.trim() };
    try {
      await api("/api/agent/disputes", body);
      setMessage({ ok: true, text: "Dispute recorded and sent to the right person. Recovery contact is on hold until it is resolved." });
      setOpen(false);
      props.onChanged();
    } catch (e) {
      if (e instanceof OfflineError) {
        await enqueue({ clientActionId: body.clientActionId, path: "/api/agent/disputes", body, label: `Dispute: ${props.borrowerName}` });
        setMessage({ ok: true, text: "No signal. Dispute saved on the phone and will sync later." });
        setOpen(false);
      } else {
        setMessage({ ok: false, text: errorText(e, "The server refused the dispute.") });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={styles.label}>Borrower disputes the dues?</Text>
      {!open ? (
        <Button title="Record a dispute" kind="secondary" onPress={() => setOpen(true)} />
      ) : (
        <View style={{ gap: 8 }}>
          <View style={[styles.row, { flexWrap: "wrap" }]}>
            {REASONS.map((r) => (
              <Pressable key={r.code} onPress={() => setReason(r.code)} accessibilityRole="radio" accessibilityState={{ selected: reason === r.code }}>
                <Pill text={r.label} color={reason === r.code ? colors.primary : colors.muted} />
              </Pressable>
            ))}
          </View>
          <TextInput
            style={[styles.input, { minHeight: 70, textAlignVertical: "top" }]}
            multiline
            placeholder="What exactly the borrower disputes"
            value={note}
            onChangeText={setNote}
          />
          <Button title="Send dispute" onPress={save} busy={busy} disabled={note.trim().length < 3} />
        </View>
      )}
      {message && <Text style={{ color: message.ok ? colors.low : colors.high }}>{message.text}</Text>}
    </Card>
  );
}
