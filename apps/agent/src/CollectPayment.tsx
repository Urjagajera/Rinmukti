import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Text, TextInput, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import * as Crypto from "expo-crypto";
import { api, apiBaseUrl, ApiError, OfflineError } from "./api";
import { Button, Card, colors, formatTime, inr, styles } from "./ui";

interface PaymentLink {
  id: number;
  shortUrl: string | null;
  amountPaise: number;
  amountPaidPaise: number;
  status: string;
  createdAt: string;
}
interface CasePayments {
  caseStatus: string;
  links: PaymentLink[];
  receipts: Array<{ receiptNo: string; token: string; amountPaise: number; paidAt: string }>;
}

/**
 * On-the-spot collection: the borrower scans the QR code and pays on their own phone.
 * The app never marks anything paid; it only shows what the payment gateway has confirmed.
 */
export function CollectPayment({ caseId, overdueAmount, onPaid }: { caseId: number; overdueAmount: number; onPaid: () => void }) {
  const [amount, setAmount] = useState(String(Math.round(overdueAmount)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CasePayments | null>(null);
  const paidNotified = useRef(false);

  const load = useCallback(async () => {
    try {
      const d = await api<CasePayments>(`/api/agent/cases/${caseId}/payments`);
      setData(d);
      if (d.caseStatus === "paid" && !paidNotified.current) {
        paidNotified.current = true;
        onPaid();
      }
    } catch {
      /* keep the last known state; the next poll will try again */
    }
  }, [caseId, onPaid]);

  const open = data?.links.find((l) => l.status === "created" || l.status === "partially_paid");

  // Poll while a link is waiting, so the agent sees the gateway confirmation within seconds.
  useEffect(() => {
    void load();
    if (!open) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load, open?.id]);

  async function createLink() {
    setBusy(true);
    setError(null);
    const rupees = Number(amount);
    if (!Number.isFinite(rupees) || rupees < 1) {
      setError("Enter an amount of at least ₹1.");
      setBusy(false);
      return;
    }
    try {
      await api("/api/agent/payment-links", {
        clientActionId: Crypto.randomUUID(),
        caseId,
        amountPaise: Math.round(rupees * 100),
      });
      await load();
    } catch (e) {
      setError(
        e instanceof OfflineError
          ? "Payment links need signal. Ask the borrower to pay later from the reminder link."
          : e instanceof ApiError && typeof e.body === "object" && e.body && "message" in e.body
            ? String((e.body as { message: string }).message)
            : "Couldn't create the payment link.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={styles.label}>Collect payment</Text>
      {data?.caseStatus === "paid" && (
        <View style={[styles.banner, { backgroundColor: colors.allowedBg }]}>
          <Text style={styles.h2}>Paid: confirmed by the payment gateway</Text>
        </View>
      )}
      {open?.shortUrl ? (
        <View style={{ alignItems: "center", gap: 8 }}>
          <Text style={styles.text}>Ask the borrower to scan and pay {inr(open.amountPaise / 100)}</Text>
          <View style={{ padding: 12, backgroundColor: "#fff", borderRadius: 8 }}>
            <QRCode value={open.shortUrl} size={200} />
          </View>
          <Text style={styles.muted}>Waiting for the gateway to confirm… (checks every 3 seconds)</Text>
          <Button title="Open link on this phone" kind="secondary" onPress={() => void Linking.openURL(open.shortUrl!)} />
        </View>
      ) : data?.caseStatus !== "paid" ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.muted}>Amount (₹)</Text>
          <TextInput style={styles.input} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
          <Button title="Create payment QR" onPress={createLink} busy={busy} />
        </View>
      ) : null}
      {error && <Text style={{ color: colors.high }}>{error}</Text>}
      {data?.receipts.map((r) => (
        <View key={r.receiptNo} style={[styles.between, { paddingTop: 6 }]}>
          <Text style={styles.text}>
            {inr(r.amountPaise / 100)} · {formatTime(r.paidAt)}
          </Text>
          <Text style={{ color: colors.primary, fontWeight: "600" }} onPress={() => void Linking.openURL(`${apiBaseUrl()}/r/${r.token}`)}>
            Receipt {r.receiptNo}
          </Text>
        </View>
      ))}
    </Card>
  );
}
