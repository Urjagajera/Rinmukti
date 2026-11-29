import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import type { Worklist, WorkItem } from "../types";
import { bandColor, Button, Card, colors, formatTime, inr, Pill, styles } from "../ui";

const SMA_LABEL: Record<string, string> = { SMA_0: "SMA-0", SMA_1: "SMA-1", SMA_2: "SMA-2", NPA: "NPA" };

export function WorklistScreen(props: {
  worklist: Worklist | null;
  fromCache: boolean;
  refreshing: boolean;
  pending: number;
  failed: number;
  onRefresh: () => void;
  onOpen: (item: WorkItem) => void;
  onSignOut: () => void;
}) {
  const { worklist } = props;
  return (
    <View style={styles.screen}>
      <FlatList
        contentContainerStyle={styles.content}
        data={worklist?.items ?? []}
        keyExtractor={(i) => String(i.caseId)}
        refreshControl={<RefreshControl refreshing={props.refreshing} onRefresh={props.onRefresh} />}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <View style={styles.between}>
              <View style={{ flex: 1 }}>
                <Text style={styles.h1}>Today's worklist</Text>
                <Text style={styles.muted}>
                  {worklist ? `${worklist.agent.fullName} · ${worklist.items.length} cases, highest priority first` : "Loading…"}
                </Text>
              </View>
              <Pressable onPress={props.onSignOut} accessibilityRole="button">
                <Text style={{ color: colors.primary, fontWeight: "600" }}>Sign out</Text>
              </Pressable>
            </View>
            {props.fromCache && worklist && (
              <View style={[styles.banner, { backgroundColor: colors.warnBg }]}>
                <Text style={styles.text}>Offline: showing the list saved at {formatTime(worklist.generatedAt)}.</Text>
              </View>
            )}
            {(props.pending > 0 || props.failed > 0) && (
              <View style={[styles.banner, { backgroundColor: props.failed ? colors.blockedBg : colors.warnBg }]}>
                <Text style={styles.text}>
                  {props.pending} action(s) waiting to sync{props.failed ? `, ${props.failed} refused by server` : ""}. Pull down to retry.
                </Text>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          worklist ? <Text style={styles.muted}>No cases assigned.</Text> : <Button title="Retry" onPress={props.onRefresh} kind="secondary" />
        }
        renderItem={({ item, index }) => (
          <Pressable onPress={() => props.onOpen(item)} accessibilityRole="button">
            <Card>
              <View style={styles.between}>
                <Text style={styles.h2}>
                  {index + 1}. {item.borrowerName}
                </Text>
                <Pill text={`${item.riskBand} ${item.riskScore.toFixed(0)}`} color={bandColor(item.riskBand)} />
              </View>
              <Text style={styles.text}>
                {inr(item.overdueAmount)} overdue · {item.dpd} days · {SMA_LABEL[item.smaBucket] ?? item.smaBucket}
              </Text>
              <Text style={styles.muted}>
                {item.address} · {item.pincode}
              </Text>
              <Text style={styles.muted} numberOfLines={1}>
                Why: {item.reasons.slice(0, 2).map((r) => r.text).join("; ")}
              </Text>
              {item.openPromise && (
                <Text style={styles.text}>
                  Promised {inr(item.openPromise.amountPaise / 100)} by {item.openPromise.promisedDate}
                </Text>
              )}
              {item.brokenPromises90d > 0 && (
                <Text style={{ color: colors.high, fontSize: 13 }}>{item.brokenPromises90d} promise(s) broken in 90 days</Text>
              )}
              {item.lastVisitAt && <Text style={styles.muted}>Last visit {formatTime(item.lastVisitAt)}</Text>}
            </Card>
          </Pressable>
        )}
      />
    </View>
  );
}
