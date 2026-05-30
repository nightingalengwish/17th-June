// Fluency Result screen — displays score, level, skill breakdown.
import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { colors, radii, spacing } from "@/src/theme";
import { levelForScore } from "@/src/utils/fluencyLevels";

const SKILL_LABELS: Record<string, { label: string; icon: any }> = {
  listening: { label: "Listening & Comprehension", icon: "headphones" },
  vocabulary: { label: "Vocabulary", icon: "book-open" },
  sentence_formation: { label: "Sentence Formation", icon: "edit-3" },
  grammar: { label: "Grammar", icon: "check-circle" },
  pronunciation: { label: "Pronunciation", icon: "mic" },
};

export default function FluencyResult() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<any>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const data = await api.fluencyResult(String(id));
      setResult(data);
    } catch (e: any) {
      console.warn("Result load failed", e?.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (!result?.result) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <Text style={styles.muted}>No result found.</Text>
          <TouchableOpacity onPress={() => router.replace("/fluency")} style={styles.linkBtn}>
            <Text style={styles.linkText}>Back to Fluency</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const r = result.result;
  const score = r.total_score ?? 0;
  const level = r.level ?? levelForScore(score);
  const skills = r.skill_scores ?? {};

  const onShare = async () => {
    try {
      await Share.share({
        message: `I just took the ENGWISH AI Fluency Assessment and scored ${score}/100 — level ${level.code} (${level.label}). Check it out!`,
      });
    } catch {}
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Header */}
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.replace("/")} style={styles.headerBtn} testID="result-home">
            <Feather name="home" size={18} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Your Fluency Score</Text>
          <TouchableOpacity onPress={onShare} style={styles.headerBtn} testID="result-share">
            <Feather name="share-2" size={18} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>

        {/* Big score hero */}
        <View style={styles.hero}>
          <Text style={styles.heroOverline}>YOUR ENGLISH FLUENCY SCORE</Text>
          <Text style={styles.bigScore}>{score}</Text>
          <Text style={styles.outOf}>out of 100</Text>
          <View style={styles.levelBadge}>
            <Text style={styles.levelBadgeCode}>{level.code}</Text>
            <Text style={styles.levelBadgeLabel}>{level.label}</Text>
          </View>
        </View>

        {r.phase === 1 && (
          <View style={styles.phaseBanner}>
            <Feather name="info" size={14} color={colors.warning} />
            <Text style={styles.phaseBannerText}>
              {r.phase_note || "Phase 1 score (Part A only). Part B coming soon."}
            </Text>
          </View>
        )}

        {/* Part B Call results */}
        {Array.isArray(r.calls) && r.calls.length > 0 && (
          <>
            <Text style={styles.sectionTitle}>Part B — Voice Calls</Text>
            <View style={styles.callsList}>
              {r.calls.map((c: any, i: number) => (
                <View key={i} style={styles.callRow}>
                  <View style={styles.callBubble}>
                    <Text style={styles.callBubbleText}>{i + 1}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.callTitle}>{c.title || c.scenario_id}</Text>
                    {c.note ? (
                      <Text style={styles.callNote} numberOfLines={2}>
                        {c.note}
                      </Text>
                    ) : null}
                    <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                      {!c.completed && (
                        <View style={styles.callTag}>
                          <Text style={styles.callTagText}>Incomplete · -1</Text>
                        </View>
                      )}
                      {c.duration_seconds ? (
                        <Text style={styles.callMeta}>
                          {Math.floor(c.duration_seconds / 60)}m {c.duration_seconds % 60}s
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <Text style={styles.callScore}>
                    {c.score}
                    <Text style={styles.callScoreMax}>/{c.max}</Text>
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}

        {/* Skill breakdown */}
        <Text style={styles.sectionTitle}>Skill Breakdown</Text>
        <View style={styles.skillList}>
          {["listening", "vocabulary", "sentence_formation", "grammar", "pronunciation"].map((key) => {
            const pct = skills[key];
            const isLocked = pct === null || pct === undefined;
            const meta = SKILL_LABELS[key];
            return (
              <View key={key} style={styles.skillRow}>
                <Feather name={meta.icon} size={16} color={isLocked ? colors.textTertiary : colors.accent} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.skillLabel, isLocked && { color: colors.textTertiary }]}>
                    {meta.label}
                  </Text>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          width: `${isLocked ? 0 : pct}%`,
                          backgroundColor: isLocked
                            ? colors.textTertiary
                            : pct >= 70
                              ? colors.success
                              : pct >= 50
                                ? colors.warning
                                : colors.danger,
                        },
                      ]}
                    />
                  </View>
                </View>
                <Text style={[styles.skillPct, isLocked && { color: colors.textTertiary }]}>
                  {isLocked ? "—" : `${pct}%`}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Strengths */}
        {r.strengths?.length > 0 && (
          <View style={[styles.summaryCard, { backgroundColor: "#D1FAE5" }]}>
            <View style={styles.summaryHeader}>
              <Feather name="trending-up" size={16} color="#065F46" />
              <Text style={[styles.summaryTitle, { color: "#065F46" }]}>Your Strengths</Text>
            </View>
            {r.strengths.map((s: string, i: number) => (
              <Text key={i} style={[styles.summaryItem, { color: "#065F46" }]}>
                • {s}
              </Text>
            ))}
          </View>
        )}

        {/* Improvements */}
        {r.improvements?.length > 0 && (
          <View style={[styles.summaryCard, { backgroundColor: "#FEF3C7" }]}>
            <View style={styles.summaryHeader}>
              <Feather name="target" size={16} color="#92400E" />
              <Text style={[styles.summaryTitle, { color: "#92400E" }]}>Areas to Improve</Text>
            </View>
            {r.improvements.map((s: string, i: number) => (
              <Text key={i} style={[styles.summaryItem, { color: "#92400E" }]}>
                • {s}
              </Text>
            ))}
          </View>
        )}

        {/* CTAs */}
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={() => router.replace("/scenarios")}
          testID="practice-cta"
        >
          <Feather name="phone-call" size={18} color={colors.primaryFg} />
          <Text style={styles.primaryBtnText}>Practice with ENGWISH</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={() => router.push("/fluency/history")}
          testID="see-history-cta"
        >
          <Feather name="bar-chart-2" size={16} color={colors.textPrimary} />
          <Text style={styles.secondaryBtnText}>View Progress History</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  muted: { color: colors.textSecondary },
  linkBtn: { padding: 10 },
  linkText: { color: colors.accent, fontWeight: "700" },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl * 2 },
  headerRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    marginBottom: spacing.lg,
  },
  headerBtn: {
    width: 36, height: 36, borderRadius: radii.button,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    alignItems: "center", justifyContent: "center",
  },
  headerTitle: { fontSize: 15, fontWeight: "700", color: colors.textPrimary },
  hero: {
    backgroundColor: colors.primary,
    borderRadius: radii.card,
    padding: spacing.xl,
    alignItems: "center",
    marginBottom: spacing.lg,
  },
  heroOverline: { color: "#94A3B8", fontWeight: "800", fontSize: 11, letterSpacing: 2, marginBottom: 6 },
  bigScore: { color: colors.primaryFg, fontSize: 96, fontWeight: "800", lineHeight: 96 },
  outOf: { color: "#94A3B8", fontSize: 12, marginTop: 4 },
  levelBadge: {
    flexDirection: "row", alignItems: "center", gap: spacing.sm,
    marginTop: spacing.lg,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: spacing.md, paddingVertical: 10,
    borderRadius: 999,
  },
  levelBadgeCode: {
    fontSize: 14, fontWeight: "800",
    backgroundColor: colors.primary, color: colors.primaryFg,
    paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999,
    letterSpacing: 1,
  },
  levelBadgeLabel: { fontSize: 13, fontWeight: "700", color: colors.textPrimary },
  phaseBanner: {
    flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: "#FEF3C7",
    borderRadius: radii.button,
    paddingHorizontal: spacing.md, paddingVertical: 10,
    marginBottom: spacing.lg,
  },
  phaseBannerText: { color: "#92400E", fontSize: 12, flex: 1, fontWeight: "500" },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary, marginBottom: spacing.sm },
  skillList: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  skillRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  skillLabel: { fontSize: 13, color: colors.textPrimary, fontWeight: "600", marginBottom: 4 },
  barTrack: { height: 6, backgroundColor: colors.surfaceAlt, borderRadius: 999, overflow: "hidden" },
  barFill: { height: 6, borderRadius: 999 },
  skillPct: { fontSize: 13, color: colors.textPrimary, fontWeight: "700", width: 44, textAlign: "right" },
  summaryCard: { borderRadius: radii.card, padding: spacing.md, marginBottom: spacing.md },
  summaryHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  summaryTitle: { fontSize: 13, fontWeight: "800", letterSpacing: 0.5 },
  summaryItem: { fontSize: 13, lineHeight: 20, fontWeight: "500" },
  primaryBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingVertical: 16,
    marginTop: spacing.lg,
  },
  primaryBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 15 },
  secondaryBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm,
    backgroundColor: colors.surface,
    borderColor: colors.border, borderWidth: 1,
    borderRadius: radii.button,
    paddingVertical: 14,
    marginTop: spacing.sm,
  },
  secondaryBtnText: { color: colors.textPrimary, fontWeight: "600", fontSize: 14 },
  callsList: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  callRow: {
    flexDirection: "row", alignItems: "center", gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1, borderBottomColor: colors.surfaceAlt,
  },
  callBubble: {
    width: 28, height: 28, borderRadius: 999, backgroundColor: colors.primary,
    alignItems: "center", justifyContent: "center",
  },
  callBubbleText: { color: colors.primaryFg, fontWeight: "800", fontSize: 12 },
  callTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary },
  callNote: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  callTag: {
    backgroundColor: "#FEE2E2", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999,
  },
  callTagText: { color: colors.danger, fontSize: 10, fontWeight: "800", letterSpacing: 0.5 },
  callMeta: { fontSize: 10, color: colors.textTertiary, fontWeight: "600", alignSelf: "center" },
  callScore: { fontSize: 22, fontWeight: "800", color: colors.textPrimary },
  callScoreMax: { fontSize: 12, color: colors.textTertiary, fontWeight: "700" },
});
