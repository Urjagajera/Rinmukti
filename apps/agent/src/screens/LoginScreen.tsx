import { useState } from "react";
import { KeyboardAvoidingView, Platform, Text, TextInput, View } from "react-native";
import { api, ApiError, apiBaseUrl, OfflineError, setToken } from "../api";
import type { Agent } from "../types";
import { Button, colors, styles } from "../ui";

export function LoginScreen({ onSignedIn }: { onSignedIn: (agent: Agent) => void }) {
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ token: string; agent: Agent }>("/api/agent/login", { employeeCode: code, pin });
      await setToken(r.token);
      onSignedIn(r.agent);
    } catch (e) {
      setError(
        e instanceof OfflineError
          ? `Can't reach the server at ${apiBaseUrl()}. Check Wi-Fi and that the API is running.`
          : e instanceof ApiError && e.status === 401
            ? "Employee code or PIN is wrong."
            : "Sign-in failed. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[styles.screen, { justifyContent: "center" }]}>
      <View style={[styles.content, { gap: 14 }]}>
        <Text style={styles.h1}>Rinmukti</Text>
        <Text style={styles.muted}>Field agent sign-in</Text>
        <TextInput
          style={styles.input}
          placeholder="Employee code"
          autoCapitalize="characters"
          autoCorrect={false}
          value={code}
          onChangeText={setCode}
        />
        <TextInput
          style={styles.input}
          placeholder="PIN"
          keyboardType="number-pad"
          secureTextEntry
          maxLength={8}
          value={pin}
          onChangeText={setPin}
        />
        {error && <Text style={{ color: colors.high }}>{error}</Text>}
        <Button title="Sign in" onPress={signIn} busy={busy} disabled={!code || pin.length < 4} />
        <Text style={styles.muted}>Server: {apiBaseUrl()}</Text>
      </View>
    </KeyboardAvoidingView>
  );
}
