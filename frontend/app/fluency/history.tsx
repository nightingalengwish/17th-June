// Fluency Progress / History — score trend chart + skill deltas + assessment list.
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
import Svg, { Circle, Line, Path } from "react-native-svg";

import { api, getGuestId } from "@/src/api";
import { colors, radii, spacing } from "@/src/theme";

interface AssessmentRow {
  id: string;
  completed_at: string;
  total_score: number;
  level: { code: string; label: string } | null;
  skill_scores: Record<string, number | null> | null;
}

const SKILL_KEYS: Array<{ key: string; label: string; icon: any }> = [
  { key: "listening", label: "Listening", icon: "headphones" },
  { key: "vocabulary", label: "Vocabulary", icon: "book-open" },
  { key: "sentence_formation", label: "Sentence", icon: "edit-3" },
  { key: "grammar", label: "Grammar", icon: "check-circle" },
  { key: "pronunciation", label: "Pronunciation", icon: "mic" },
];

export default function FluencyProgress() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<AssessmentRow[]>([]);

  const load = useCallback(async () => {
    try {
      const guestId = await getGuestId();
      const data = await api.fluencyHistory(guestId);
      setItems((data.history as AssessmentRow[]) || []);
    } catch (e: any) {
      console.warn("Progress load failed", e?.message);
    } finally {
      setLoading(false);
    }
  }, []);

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

  // Chronological (oldest → newest)
  const points = items.slice().reverse();
  const latest = items[0];
  const previous = items[1];
  const first = points[0];

  const deltaLatest = latest && previous ? (latest.total_score ?? 0) - (previous.total_score ?? 0) : null;
  const deltaFirst = latest && first && first !== latest ? (latest.total_score ?? 0) - (first.total_score ?? 0) : null;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}>
            <Feather name="chevron-left" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Your Progress</Text>
          <View style={{ width: 36 }} />
        </View>

        {items.length === 0 ? (
          <View style={styles.emptyState}>
            <Feather name="bar-chart-2" size={28} color={colors.textTertiary} />
            <Text style={styles.emptyTitle}>No assessments yet</Text>
            <Text style={styles.emptySub}>
              Take your first fluency assessment to start tracking your progress.
            </Text>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => router.replace("/fluency")}
            >
              <Text style={styles.primaryBtnText}>Take Assessment</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* Hero summary */}
            <View style={styles.heroCard}>
              <Text style={styles.heroOverline}>LATEST SCORE</Text>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
                <Text style={styles.heroScore}>{latest.total_score}</Text>
                <View style={styles.heroLevelBadge}>
                  <Text style={styles.heroLevelText}>{latest.level?.code}</Text>
                </View>
              </View>
              <Text style={styles.heroLabel}>{latest.level?.label}</Text>

              <View style={styles.deltaRow}>
                <DeltaPill label="vs previous" value={deltaLatest} />
                {deltaFirst !== null && <DeltaPill label="since start" value={deltaFirst} />}
                <View style={[styles.deltaPill, { backgroundColor: colors.surfaceAlt }]}>
                  <Feather name="bar-chart-2" size={12} color={colors.textSecondary} />
                  <Text style={styles.deltaLabel}>{items.length} taken</Text>
                </View>
              </View>
            </View>

            {/* Trend chart */}
            {points.length >= 2 && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Score Trend</Text>
                <TrendChart points={points.map((p) => p.total_score ?? 0)} />
                <View style={styles.chartAxisRow}>
                  <Text style={styles.axisText}>
                    {new Date(points[0].completed_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  </Text>
                  <Text style={styles.axisText}>
                    {new Date(points[points.length - 1].completed_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  </Text>
                </View>
              </View>
            )}

            {/* Skill-wise progress */}
            {latest.skill_scores && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Skill-wise Progress</Text>
                {SKILL_KEYS.map(({ key, label, icon }) => {
                  const curr = latest.skill_scores?.[key];
                  const firstVal = first?.skill_scores?.[key];
                  const delta =
                    curr !== null && curr !== undefined && firstVal !== null && firstVal !== undefined && first !== latest
                      ? Math.round((curr as number) - (firstVal as number))
                      : null;
                  return (
                    <View key={key} style={styles.skillRow}>
                      <Feather
                        name={icon}
                        size={14}
                        color={curr === null || curr === undefined ? colors.textTertiary : colors.accent}
                      />
                      <Text
                        style={[
                          styles.skillLabel,
                          (curr === null || curr === undefined) && { color: colors.textTertiary },
                        ]}
                      >
                        {label}
                      </Text>
                      <View style={styles.skillBarTrack}>
                        <View
                          style={[
                            styles.skillBarFill,
                            {
                              width: `${curr ?? 0}%`,
                              backgroundColor:
                                curr === null || curr === undefined
                                  ? colors.textTertiary
                                  : (curr as number) >= 70
                                    ? colors.success
                                    : (curr as number) >= 50
                                      ? colors.warning
                                      : colors.danger,
                            },
                          ]}
                        />
                      </View>
                      <Text style={styles.skillPct}>
                        {curr === null || curr === undefined ? "—" : `${curr}%`}
                      </Text>
                      {delta !== null && delta !== 0 && (
                        <View
                          style={[
                            styles.skillDelta,
                            { backgroundColor: delta > 0 ? "#D1FAE5" : "#FEE2E2" },
                          ]}
                        >
                          <Feather
                            name={delta > 0 ? "trending-up" : "trending-down"}
                            size={10}
                            color={delta > 0 ? "#065F46" : "#7F1D1D"}
                          />
                          <Text
                            style={[
                              styles.skillDeltaText,
                              { color: delta > 0 ? "#065F46" : "#7F1D1D" },
                            ]}
                          >
                            {delta > 0 ? "+" : ""}
                            {delta}
                          </Text>
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            )}

            {/* All assessments list */}
            <Text style={styles.sectionTitle}>All Assessments</Text>
            {items.map((it) => (
              <TouchableOpacity
                key={it.id}
                style={styles.row}
                onPress={() => router.push({ pathname: "/fluency/result/[id]", params: { id: it.id } })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>
                    Score {it.total_score} ·{" "}
                    <Text style={{ color: colors.accent }}>{it.level?.code}</Text>
                  </Text>
                  <Text style={styles.rowSub}>
                    {new Date(it.completed_at).toLocaleString()} · {it.level?.label}
                  </Text>
                </View>
                <Feather name="chevron-right" size={18} color={colors.textTertiary} />
              </TouchableOpacity>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function DeltaPill({ label, value }: { label: string; value: number | null }) {
  if (value === null) {
    return (
      <View style={[styles.deltaPill, { backgroundColor: colors.surfaceAlt }]}>
        <Feather name="minus" size={12} color={colors.textSecondary} />
        <Text style={styles.deltaLabel}>—</Text>
        <Text style={styles.deltaSub}>{label}</Text>
      </View>
    );
  }
  const positive = value > 0;
  const neutral = value === 0;
  const bg = neutral ? colors.surfaceAlt : positive ? "#D1FAE5" : "#FEE2E2";
  const fg = neutral ? colors.textSecondary : positive ? "#065F46" : "#7F1D1D";
  return (
    <View style={[styles.deltaPill, { backgroundColor: bg }]}>
      <Feather
        name={neutral ? "minus" : positive ? "trending-up" : "trending-down"}
        size={12}
        color={fg}
      />
      <Text style={[styles.deltaLabel, { color: fg }]}>
        {positive ? "+" : ""}
        {value}
      </Text>
      <Text style={[styles.deltaSub, { color: fg, opacity: 0.8 }]}>{label}</Text>
    </View>
  );
}

// Pure SVG line chart — minimal, no extra deps.
function TrendChart({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const W = 320;
  const H = 140;
  const padX = 12;
  const padY = 18;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;
  const maxVal = 100;
  const minVal = 0;

  const xFor = (i: number) => padX + (i / (points.length - 1)) * innerW;
  const yFor = (v: number) => padY + (1 - (v - minVal) / (maxVal - minVal)) * innerH;

  // Smooth path (line)
  const d = points
    .map((v, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(v).toFixed(1)}`)
    .join(" ");

  // Area under the line
  const dArea =
    d +
    ` L ${xFor(points.length - 1).toFixed(1)} ${(padY + innerH).toFixed(1)} L ${xFor(0).toFixed(1)} ${(padY + innerH).toFixed(1)} Z`;

  // Horizontal gridlines at 25, 50, 75
  const grid = [25, 50, 75];

  return (
    <View style={{ alignItems: "center" }}>
      <Svg width={W} height={H}>
        {grid.map((g) => (
          <Line
            key={g}
            x1={padX}
            y1={yFor(g)}
            x2={W - padX}
            y2={yFor(g)}
            stroke={colors.border}
            strokeDasharray="4 4"
            strokeWidth={1}
          />
        ))}
        <Path d={dArea} fill={colors.accent} opacity={0.12} />
        <Path d={d} stroke={colors.accent} strokeWidth={2.5} fill="none" />
        {points.map((v, i) => (
          <Circle
            key={i}
            cx={xFor(i)}
            cy={yFor(v)}
            r={4}
            fill="#FFFFFF"
            stroke={colors.accent}
            strokeWidth={2}
          />
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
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
  headerTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  emptyState: {
    backgroundColor: colors.surface, borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border, borderStyle: "dashed",
    padding: spacing.xl, alignItems: "center", gap: 8,
  },
  emptyTitle: { fontSize: 17, fontWeight: "700", color: colors.textPrimary, marginTop: 4 },
  emptySub: { fontSize: 13, color: colors.textSecondary, textAlign: "center" },
  primaryBtn: {
    marginTop: spacing.md,
    backgroundColor: colors.primary, borderRadius: radii.button,
    paddingHorizontal: spacing.xl, paddingVertical: 12,
  },
  primaryBtnText: { color: colors.primaryFg, fontWeight: "700" },

  heroCard: {
    backgroundColor: colors.surface, borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg, marginBottom: spacing.lg, gap: 4,
  },
  heroOverline: { fontSize: 10, fontWeight: "800", color: colors.accent, letterSpacing: 1.5 },
  heroScore: { fontSize: 44, fontWeight: "800", color: colors.textPrimary, lineHeight: 48 },
  heroLevelBadge: { backgroundColor: colors.primary, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  heroLevelText: { color: colors.primaryFg, fontWeight: "800", fontSize: 12, letterSpacing: 1 },
  heroLabel: { fontSize: 13, color: colors.textSecondary, fontWeight: "500" },
  deltaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: spacing.sm },
  deltaPill: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999,
  },
  deltaLabel: { fontSize: 12, fontWeight: "800" },
  deltaSub: { fontSize: 11, fontWeight: "600" },

  card: {
    backgroundColor: colors.surface, borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg, marginBottom: spacing.lg,
  },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary, marginBottom: spacing.sm },
  chartAxisRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 4, paddingHorizontal: 8 },
  axisText: { fontSize: 10, color: colors.textTertiary, fontWeight: "600" },

  skillRow: {
    flexDirection: "row", alignItems: "center", gap: 8,
    paddingVertical: 6,
  },
  skillLabel: { width: 90, fontSize: 12, color: colors.textPrimary, fontWeight: "600" },
  skillBarTrack: { flex: 1, height: 6, backgroundColor: colors.surfaceAlt, borderRadius: 999, overflow: "hidden" },
  skillBarFill: { height: 6, borderRadius: 999 },
  skillPct: { fontSize: 12, color: colors.textPrimary, fontWeight: "800", width: 40, textAlign: "right" },
  skillDelta: {
    flexDirection: "row", alignItems: "center", gap: 2,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999,
    minWidth: 38, justifyContent: "center",
  },
  skillDeltaText: { fontSize: 10, fontWeight: "800" },

  row: {
    flexDirection: "row", alignItems: "center",
    backgroundColor: colors.surface, borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, marginBottom: spacing.sm,
  },
  rowTitle: { fontSize: 15, fontWeight: "700", color: colors.textPrimary },
  rowSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
});
