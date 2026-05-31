// Fluency Part B Lobby — shows the 3 AI calls + lets the user start each or skip.
import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";

import { api, getGuestId } from "@/src/api";
import { colors, radii, spacing } from "@/src/theme";

interface Scenario {
  idx: number;
  id: string;
  title: string;
  subtitle: string;
  user_role: string;
  ai_role: string;
  company: string;
  issue: string;
  issue_tag: string;
  instructions: string;
}

interface CallState {
  scenario_id?: string;
  evaluation?: { score: number; max: number; skills: any; overall_note?: string };
  completed?: boolean;
  duration_seconds?: number;
}

export default function PartBLobby() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [loading, setLoading] = useState(true);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [calls, setCalls] = useState<(CallState | null)[]>([null, null, null]);
  const [finalizing, setFinalizing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) {
      setLoadError("No assessment selected. Please start a new assessment first.");
      setLoading(false);
      return;
    }
    try {
      setLoadError(null);
      const guestId = await getGuestId();
      const data = await api.fluencyPartbSetup(String(id), guestId);
      setScenarios(data.scenarios);
      setCalls(data.calls || [null, null, null]);
    } catch (e: any) {
      console.warn("Partb setup failed", e?.message);
      const msg = String(e?.message || "");
      if (msg.includes("404") || msg.toLowerCase().includes("not found")) {
        setLoadError("This assessment was not found. It may have been cleared.");
      } else {
        setLoadError("Could not load Part B. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Refresh on focus so we pick up completed calls when user returns
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const allDone = calls.every((c) => c && c.evaluation);
  const anyDone = calls.some((c) => c && c.evaluation);

  const finalize = async (skip: boolean) => {
    if (!id) return;
    setFinalizing(true);
    try {
      const guestId = await getGuestId();
      await api.fluencyFinalize(String(id), guestId, skip);
      router.replace({ pathname: "/fluency/result/[id]", params: { id: String(id) } });
    } catch (e: any) {
      console.warn("Finalize failed", e?.message);
      Alert.alert("Could not finalise", e?.message || "Please try again.");
    } finally {
      setFinalizing(false);
    }
  };

  const onSkip = () => {
    Alert.alert(
      "Skip Part B?",
      "Your score will be based on Part A only. You can take Part B in a future assessment.",
      [
        { text: "Continue Part B", style: "cancel" },
        { text: "Skip & Finalise", onPress: () => finalize(true) },
      ],
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (loadError) {
    return (
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <View style={styles.headerRow}>
          <TouchableOpacity style={styles.headerBtn} onPress={() => router.replace("/fluency")}>
            <Feather name="x" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Part B · AI Voice Calls</Text>
          <View style={{ width: 36 }} />
        </View>
        <View style={styles.errorState}>
          <Feather name="alert-circle" size={28} color={colors.textTertiary} />
          <Text style={styles.errorTitle}>Can't open Part B</Text>
          <Text style={styles.errorSub}>{loadError}</Text>
          <TouchableOpacity
            style={styles.errorCta}
            onPress={() => router.replace("/fluency")}
            testID="partb-back-home"
          >
            <Feather name="arrow-left" size={14} color={colors.primaryFg} />
            <Text style={styles.errorCtaText}>Back to Fluency</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Header */}
        <View style={styles.headerRow}>
          <TouchableOpacity style={styles.headerBtn} onPress={() => router.replace("/fluency")}>
            <Feather name="x" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Part B · AI Voice Calls</Text>
          <View style={{ width: 36 }} />
        </View>

        <View style={styles.intro}>
          <Text style={styles.introTitle}>Three real-world calls (60 marks)</Text>
          <Text style={styles.introSub}>
            Each call is up to 10 minutes. Speak naturally. The AI speaks slowly in a neutral accent.
            Finishing each call rewards you with up to 20 marks; ending too early deducts 1 mark.
          </Text>
        </View>

        {/* Scenario cards */}
        {scenarios.map((s, i) => {
          const callState = calls[i];
          const isDone = !!(callState && callState.evaluation);
          const score = callState?.evaluation?.score;
          return (
            <View key={s.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={[styles.numBubble, isDone && { backgroundColor: colors.success }]}>
                  {isDone ? (
                    <Feather name="check" size={14} color={colors.primaryFg} />
                  ) : (
                    <Text style={styles.numBubbleText}>{i + 1}</Text>
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{s.title}</Text>
                  <Text style={styles.cardSubtitle}>{s.subtitle}</Text>
                </View>
                {isDone && (
                  <View style={styles.scoreBadge}>
                    <Text style={styles.scoreBadgeText}>{score}/20</Text>
                  </View>
                )}
              </View>
              <View style={styles.roleRow}>
                <View style={styles.rolePill}>
                  <Feather name="user" size={11} color={colors.textSecondary} />
                  <Text style={styles.rolePillText}>You: {s.user_role}</Text>
                </View>
                <View style={styles.rolePill}>
                  <Feather name="cpu" size={11} color={colors.textSecondary} />
                  <Text style={styles.rolePillText}>AI: {s.ai_role}</Text>
                </View>
              </View>
              <Text style={styles.contextLabel}>SITUATION</Text>
              <Text style={styles.contextText}>{s.issue}</Text>
              <TouchableOpacity
                style={[styles.callCta, isDone && { backgroundColor: colors.surfaceAlt }]}
                onPress={() =>
                  router.push({
                    pathname: "/fluency/partb/[call]",
                    params: { call: String(i), id: String(id) },
                  })
                }
                disabled={finalizing}
                testID={`start-call-${i}`}
              >
                <Feather
                  name={isDone ? "refresh-cw" : "phone"}
                  size={16}
                  color={isDone ? colors.textPrimary : colors.primaryFg}
                />
                <Text style={[styles.callCtaText, isDone && { color: colors.textPrimary }]}>
                  {isDone ? "Re-take Call" : "Start Call"}
                </Text>
              </TouchableOpacity>
            </View>
          );
        })}

        {/* Finalise */}
        <TouchableOpacity
          style={[styles.finaliseBtn, !allDone && { opacity: 0.5 }]}
          onPress={() => finalize(false)}
          disabled={!allDone || finalizing}
          testID="finalize-fluency"
        >
          {finalizing ? (
            <ActivityIndicator color={colors.primaryFg} />
          ) : (
            <>
              <Feather name="award" size={18} color={colors.primaryFg} />
              <Text style={styles.finaliseBtnText}>
                {allDone ? "View Final Result" : `Complete all 3 calls (${calls.filter((c) => c?.evaluation).length}/3)`}
              </Text>
            </>
          )}
        </TouchableOpacity>

        {!allDone && (
          <TouchableOpacity style={styles.skipBtn} onPress={onSkip} disabled={finalizing}>
            <Text style={styles.skipBtnText}>
              {anyDone ? "Finalise with what I've done" : "Skip Part B (Part A score only)"}
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl * 2 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.lg },
  headerBtn: {
    width: 36, height: 36, borderRadius: radii.button,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    alignItems: "center", justifyContent: "center",
  },
  headerTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  intro: { marginBottom: spacing.lg, gap: 6 },
  introTitle: { fontSize: 18, fontWeight: "700", color: colors.textPrimary },
  introSub: { fontSize: 13, color: colors.textSecondary, lineHeight: 19 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.sm },
  numBubble: {
    width: 28, height: 28, borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: "center", justifyContent: "center",
  },
  numBubbleText: { color: colors.primaryFg, fontWeight: "800", fontSize: 13 },
  cardTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  cardSubtitle: { fontSize: 12, color: colors.textSecondary, marginTop: 1 },
  scoreBadge: {
    backgroundColor: colors.success, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999,
  },
  scoreBadgeText: { color: colors.primaryFg, fontWeight: "800", fontSize: 12 },
  roleRow: { flexDirection: "row", gap: 6, marginVertical: spacing.sm, flexWrap: "wrap" },
  rolePill: {
    flexDirection: "row", alignItems: "center", gap: 4,
    backgroundColor: colors.surfaceAlt, borderRadius: 999,
    paddingHorizontal: 10, paddingVertical: 4,
  },
  rolePillText: { fontSize: 11, color: colors.textSecondary, fontWeight: "600" },
  contextLabel: { fontSize: 10, fontWeight: "800", color: colors.accent, letterSpacing: 1, marginTop: spacing.sm },
  contextText: { fontSize: 13, color: colors.textPrimary, marginTop: 4, lineHeight: 19 },
  callCta: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingVertical: 12,
    marginTop: spacing.md,
  },
  callCtaText: { color: colors.primaryFg, fontWeight: "700", fontSize: 14 },
  finaliseBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
    backgroundColor: colors.accent,
    borderRadius: radii.button,
    paddingVertical: 16,
    marginTop: spacing.lg,
  },
  finaliseBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 15 },
  skipBtn: { padding: spacing.md, alignItems: "center" },
  skipBtnText: { color: colors.textSecondary, fontWeight: "600", fontSize: 13, textDecorationLine: "underline" },
  errorState: {
    flex: 1, alignItems: "center", justifyContent: "center",
    padding: spacing.xl, gap: spacing.sm,
  },
  errorTitle: { fontSize: 18, fontWeight: "700", color: colors.textPrimary, marginTop: 4 },
  errorSub: { fontSize: 13, color: colors.textSecondary, textAlign: "center" },
  errorCta: {
    marginTop: spacing.md,
    flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.xl, paddingVertical: 12,
    borderRadius: radii.button,
  },
  errorCtaText: { color: colors.primaryFg, fontWeight: "700", fontSize: 14 },
});
