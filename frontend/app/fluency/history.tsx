// Fluency Progress History list.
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

export default function FluencyHistory() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<any[]>([]);

  const load = useCallback(async () => {
    try {
      const guestId = await getGuestId();
      const data = await api.fluencyHistory(guestId);
      setItems(data.history || []);
    } catch (e: any) {
      console.warn("History load failed", e?.message);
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

  const latest = items[0];
  const oldest = items.length > 1 ? items[items.length - 1] : null;
  const trend = latest && oldest ? (latest.total_score ?? 0) - (oldest.total_score ?? 0) : null;

  // Build a simple sparkline (pure RN)
  const maxScore = 100;
  const points = items.slice().reverse(); // chronological
  const sparkW = 100;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}>
            <Feather name="chevron-left" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Progress History</Text>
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
            {/* Summary */}
            <View style={styles.summaryCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.summaryOverline}>LATEST SCORE</Text>
                <Text style={styles.summaryBig}>{latest.total_score}</Text>
                <Text style={styles.summaryMeta}>
                  {latest.level?.code} · {latest.level?.label}
                </Text>
                {trend !== null && (
                  <Text
                    style={[
                      styles.summaryTrend,
                      {
                        color: trend > 0 ? colors.success : trend < 0 ? colors.danger : colors.textSecondary,
                      },
                    ]}
                  >
                    {trend > 0 ? "↑" : trend < 0 ? "↓" : "→"} {Math.abs(trend)} pts since first assessment
                  </Text>
                )}
              </View>
              {/* Tiny sparkline */}
              {points.length > 1 && (
                <View style={styles.spark}>
                  {points.map((p, i) => {
                    const h = Math.max(6, ((p.total_score ?? 0) / maxScore) * 60);
                    return <View key={i} style={[styles.sparkBar, { height: h, width: Math.max(4, sparkW / points.length - 2) }]} />;
                  })}
                </View>
              )}
            </View>

            {/* List */}
            <Text style={styles.sectionTitle}>All Assessments</Text>
            {items.map((it) => (
              <TouchableOpacity
                key={it.id}
                style={styles.row}
                onPress={() => router.push({ pathname: "/fluency/result/[id]", params: { id: it.id } })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>
                    Score {it.total_score} · <Text style={{ color: colors.accent }}>{it.level?.code}</Text>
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
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border, borderStyle: "dashed",
    padding: spacing.xl,
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: { fontSize: 17, fontWeight: "700", color: colors.textPrimary, marginTop: 4 },
  emptySub: { fontSize: 13, color: colors.textSecondary, textAlign: "center" },
  primaryBtn: {
    marginTop: spacing.md,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingHorizontal: spacing.xl, paddingVertical: 12,
  },
  primaryBtnText: { color: colors.primaryFg, fontWeight: "700" },
  summaryCard: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    marginBottom: spacing.lg,
    alignItems: "center",
  },
  summaryOverline: { fontSize: 10, fontWeight: "800", color: colors.accent, letterSpacing: 1.5 },
  summaryBig: { fontSize: 40, fontWeight: "800", color: colors.textPrimary, lineHeight: 44, marginTop: 4 },
  summaryMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  summaryTrend: { fontSize: 12, fontWeight: "700", marginTop: 6 },
  spark: {
    flexDirection: "row", alignItems: "flex-end", gap: 2, height: 60,
  },
  sparkBar: {
    backgroundColor: colors.accent,
    borderRadius: 2,
  },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary, marginBottom: spacing.sm },
  row: {
    flexDirection: "row", alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  rowTitle: { fontSize: 15, fontWeight: "700", color: colors.textPrimary },
  rowSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
});
