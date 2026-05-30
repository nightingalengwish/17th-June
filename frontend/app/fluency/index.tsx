// Fluency assessment intro / launch screen.
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api, getGuestId } from "@/src/api";
import { colors, radii, spacing } from "@/src/theme";
import { formatTrend, levelForScore } from "@/src/utils/fluencyLevels";

export default function FluencyIntro() {
  const router = useRouter();
  const [current, setCurrent] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      const guestId = await getGuestId();
      const c = await api.fluencyCurrent(guestId);
      setCurrent(c);
    } catch (e: any) {
      console.warn("Load current fluency failed", e?.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const startAssessment = async () => {
    setStarting(true);
    try {
      const guestId = await getGuestId();
      const pack = await api.fluencyStart(guestId);
      // Cache pack in memory for the assessment runner to consume
      (globalThis as any).__fluency_pack = pack.pack;
      router.replace({
        pathname: "/fluency/assessment",
        params: { id: pack.assessment_id },
      });
    } catch (e: any) {
      console.warn("Start fluency failed", e?.message);
      alert("Could not start assessment. Please try again.");
    } finally {
      setStarting(false);
    }
  };

  const score = current?.total_score ?? null;
  const level = score !== null ? (current?.level ?? levelForScore(score)) : null;
  const trend = formatTrend(current?.trend);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Header */}
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} testID="fluency-back">
            <Feather name="chevron-left" size={22} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Fluency Assessment</Text>
          <View style={{ width: 36 }} />
        </View>

        {/* Current level card */}
        {current?.has_assessment ? (
          <View style={styles.currentCard}>
            <Text style={styles.currentOverline}>CURRENT FLUENCY</Text>
            <View style={styles.currentRow}>
              <Text style={styles.currentScore}>{score}</Text>
              <View style={[styles.levelBadge, { backgroundColor: "#0F172A" }]}>
                <Text style={styles.levelBadgeCode}>{level?.code}</Text>
              </View>
            </View>
            <Text style={styles.currentLabel}>{level?.label}</Text>
            <Text style={styles.currentMeta}>
              {trend.text}
              {current?.completed_at && (
                <>
                  {"  ·  Last: "}
                  {new Date(current.completed_at).toLocaleDateString()}
                </>
              )}
            </Text>
          </View>
        ) : (
          <View style={styles.emptyHero}>
            <Feather name="award" size={28} color={colors.accent} />
            <Text style={styles.emptyTitle}>Get your fluency score</Text>
            <Text style={styles.emptySub}>
              A scientific, balanced English assessment built for working professionals.
            </Text>
          </View>
        )}

        {/* What's tested */}
        <Text style={styles.sectionTitle}>What this assessment measures</Text>
        <View style={styles.skillList}>
          <SkillRow icon="headphones" label="Listening & Comprehension" weight="30%" />
          <SkillRow icon="book-open" label="Vocabulary" weight="25%" />
          <SkillRow icon="edit-3" label="Sentence Formation" weight="20%" />
          <SkillRow icon="check-circle" label="Grammar" weight="15%" />
          <SkillRow icon="mic" label="Pronunciation" weight="10%" muted hint="Phase 2" />
        </View>

        {/* Quick info */}
        <View style={styles.infoCard}>
          <Feather name="clock" size={16} color={colors.textSecondary} />
          <Text style={styles.infoText}>~8–10 minutes · 18 questions · 4 skills</Text>
        </View>
        <View style={styles.infoCard}>
          <Feather name="info" size={16} color={colors.textSecondary} />
          <Text style={styles.infoText}>
            Phase 1 is live. Part B (3 live AI calls) and Pronunciation come in Phase 2.
          </Text>
        </View>

        {/* CTA buttons */}
        <TouchableOpacity
          style={[styles.primaryBtn, starting && { opacity: 0.7 }]}
          onPress={startAssessment}
          disabled={starting}
          testID="start-fluency"
        >
          {starting ? (
            <ActivityIndicator color={colors.primaryFg} />
          ) : (
            <>
              <Feather name="play-circle" size={18} color={colors.primaryFg} />
              <Text style={styles.primaryBtnText}>
                {current?.has_assessment ? "Take Assessment Again" : "Start Assessment"}
              </Text>
            </>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={() => router.push("/fluency/history")}
          testID="view-fluency-history"
        >
          <Feather name="bar-chart-2" size={16} color={colors.textPrimary} />
          <Text style={styles.secondaryBtnText}>View Progress History</Text>
        </TouchableOpacity>

        {current?.has_assessment && current?.assessment_id && (
          <TouchableOpacity
            style={styles.linkRow}
            onPress={() =>
              router.push({ pathname: "/fluency/result/[id]", params: { id: current.assessment_id } })
            }
          >
            <Text style={styles.linkText}>View previous result</Text>
            <Feather name="chevron-right" size={16} color={colors.accent} />
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SkillRow({
  icon,
  label,
  weight,
  muted,
  hint,
}: {
  icon: any;
  label: string;
  weight: string;
  muted?: boolean;
  hint?: string;
}) {
  return (
    <View style={[styles.skillRow, muted && styles.skillRowMuted]}>
      <Feather name={icon} size={16} color={muted ? colors.textTertiary : colors.accent} />
      <Text style={[styles.skillLabel, muted && { color: colors.textTertiary }]}>{label}</Text>
      {hint ? <Text style={styles.skillHint}>{hint}</Text> : null}
      <Text style={[styles.skillWeight, muted && { color: colors.textTertiary }]}>{weight}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl * 2 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.lg,
  },
  backBtn: {
    width: 36, height: 36, borderRadius: radii.button,
    alignItems: "center", justifyContent: "center",
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  headerTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  currentCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.lg,
  },
  currentOverline: { fontSize: 11, fontWeight: "700", letterSpacing: 1.5, color: colors.accent, marginBottom: 8 },
  currentRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  currentScore: { fontSize: 48, fontWeight: "800", color: colors.textPrimary, lineHeight: 52 },
  levelBadge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  levelBadgeCode: { color: "#FFF", fontWeight: "800", fontSize: 13, letterSpacing: 1 },
  currentLabel: { fontSize: 15, fontWeight: "600", color: colors.textPrimary, marginTop: 6 },
  currentMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 6 },
  emptyHero: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.xl,
    alignItems: "center",
    gap: 8,
    marginBottom: spacing.lg,
  },
  emptyTitle: { fontSize: 18, fontWeight: "700", color: colors.textPrimary, marginTop: 4 },
  emptySub: { fontSize: 13, color: colors.textSecondary, textAlign: "center" },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary, marginBottom: spacing.sm, marginTop: spacing.sm },
  skillList: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    marginBottom: spacing.lg,
    overflow: "hidden",
  },
  skillRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: spacing.md,
    gap: spacing.sm,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  skillRowMuted: { opacity: 0.85 },
  skillLabel: { flex: 1, fontSize: 14, color: colors.textPrimary, fontWeight: "500" },
  skillHint: { fontSize: 10, color: colors.warning, fontWeight: "700", letterSpacing: 1, marginRight: 6 },
  skillWeight: { fontSize: 13, color: colors.textSecondary, fontWeight: "700" },
  infoCard: {
    flexDirection: "row", gap: spacing.sm, alignItems: "center",
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.button,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  infoText: { color: colors.textSecondary, fontSize: 12, flex: 1 },
  primaryBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingVertical: 16,
    marginTop: spacing.lg,
  },
  primaryBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 15 },
  secondaryBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderColor: colors.border, borderWidth: 1,
    borderRadius: radii.button,
    paddingVertical: 14,
    marginTop: spacing.sm,
  },
  secondaryBtnText: { color: colors.textPrimary, fontWeight: "600", fontSize: 14 },
  linkRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    marginTop: spacing.lg,
  },
  linkText: { color: colors.accent, fontWeight: "600", fontSize: 13 },
});
