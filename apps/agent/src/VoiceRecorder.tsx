import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { File } from "expo-file-system";
import { Button, colors, styles } from "./ui";

export interface Recording {
  base64: string;
  mime: string;
  seconds: number;
}

const MAX_SECONDS = 120; // keeps a note under the server's 2 MB limit at low quality

/** Records the borrower's statement in their own words. Audio stays on the phone until saved. */
export function VoiceRecorder({ value, onChange }: { value: Recording | null; onChange: (r: Recording | null) => void }) {
  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);
  const state = useAudioRecorderState(recorder);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (state.isRecording && state.durationMillis >= MAX_SECONDS * 1000) void stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.durationMillis, state.isRecording]);

  async function start() {
    setError(null);
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError("Microphone permission is needed to record a note.");
      return;
    }
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
    onChange(null);
    await recorder.prepareToRecordAsync();
    recorder.record();
  }

  async function stop() {
    const seconds = Math.round(state.durationMillis / 100) / 10;
    await recorder.stop();
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
    const uri = recorder.uri;
    if (!uri) {
      setError("Recording failed. Please try again.");
      return;
    }
    try {
      const base64 = await new File(uri).base64();
      onChange({ base64, mime: "audio/m4a", seconds });
    } catch {
      setError("Couldn't read the recording. Please try again.");
    }
  }

  return (
    <View style={{ gap: 6 }}>
      {state.isRecording ? (
        <Button title={`Stop recording (${Math.floor(state.durationMillis / 1000)}s)`} onPress={stop} />
      ) : (
        <Button title={value ? "Record again" : "Record voice note"} onPress={start} kind="secondary" />
      )}
      {value && !state.isRecording && <Text style={styles.muted}>Voice note ready: {value.seconds}s</Text>}
      {error && <Text style={{ color: colors.high }}>{error}</Text>}
    </View>
  );
}
