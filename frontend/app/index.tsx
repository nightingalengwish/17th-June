import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api, getGuestId } from "@/src/api";
import { categoryColors, colors, radii, spacing } from "@/src/theme";
import { levelForScore } from "@/src/utils/fluencyLevels";

interface Stats {
  total_sessions: number;
  total_minutes: number;
  today_minutes: number;
  avg_score: number;
  active_days: number;
  recent_reports: Array<{ id: string; scenario_title: string; overall_score: number; created_at: string }>;
  continue_practice: { session_id: string; scenario_id: string; scenario_title: string } | null;
}

interface Category {
  key: string;
  label: string;
}

export default function Dashboard() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [scenarioCounts, setScenarioCounts] = useState<Record<string, number>>({});
  const [fluency, setFluency] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const guestId = await getGuestId();
      const [s, cats, all, fl] = await Promise.all([
        api.stats(guestId),
        api.listCategories(),
        api.listScenarios(),
        api.fluencyCurrent(guestId).catch(() => null),
      ]);
      setStats(s);
      setCategories(cats.categories);
      setFluency(fl);
      const counts: Record<string, number> = {};
      all.scenarios.forEach((sc: any) => {
        counts[sc.category] = (counts[sc.category] || 0) + 1;
      });
      setScenarioCounts(counts);
    } catch (e: any) {
      console.warn("Dashboard load failed", e?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = () => {
    setRefreshing(true);
    load();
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

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        testID="dashboard-scroll"
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.overline} testID="brand-overline">NIGHTINGALE · AI</Text>
            <Text style={styles.title} testID="dashboard-title">Good day, Agent.</Text>
            <Text style={styles.subtitle}>Pick a scenario and step into your shift.</Text>
          </View>
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => router.push("/admin")}
            testID="admin-button"
          >
            <Feather name="settings" size={18} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        {/* Continue practice */}
        {stats?.continue_practice && (
          <TouchableOpacity
            style={styles.continueCard}
            onPress={() =>
              router.push({
                pathname: "/call/[id]",
                params: { id: stats.continue_practice!.scenario_id, resume: stats.continue_practice!.session_id },
              })
            }
            testID="continue-practice-card"
          >
            <View>
              <Text style={styles.continueLabel}>RESUME LAST CALL</Text>
              <Text style={styles.continueTitle}>{stats.continue_practice.scenario_title}</Text>
            </View>
            <Feather name="play-circle" size={32} color={colors.primaryFg} />
          </TouchableOpacity>
        )}

        {/* Fluency Assessment card */}
        <TouchableOpacity
          style={styles.fluencyCard}
          onPress={() => router.push("/fluency")}
          testID="fluency-card"
          activeOpacity={0.85}
        >
          <View style={styles.fluencyLeft}>
            <Text style={styles.fluencyOverline}>FLUENCY ASSESSMENT</Text>
            {fluency?.has_assessment ? (
              <>
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}>
                  <Text style={styles.fluencyScore}>{fluency.total_score}</Text>
                  <View style={styles.fluencyBadge}>
                    <Text style={styles.fluencyBadgeText}>
                      {fluency.level?.code || levelForScore(fluency.total_score).code}
                    </Text>
                  </View>
                </View>
                <Text style={styles.fluencyMeta}>
                  {fluency.level?.label || levelForScore(fluency.total_score).label}
                </Text>
                {fluency.completed_at && (
                  <Text style={styles.fluencyDate}>
                    Last: {new Date(fluency.completed_at).toLocaleDateString()}
                    {typeof fluency.trend === "number" && (
                      <Text
                        style={{
                          color:
                            fluency.trend > 0
                              ? colors.success
                              : fluency.trend < 0
                                ? colors.danger
                                : colors.textSecondary,
                          fontWeight: "700",
                        }}
                      >
                        {"   "}
                        {fluency.trend > 0 ? "↑" : fluency.trend < 0 ? "↓" : "→"}
                        {fluency.trend !== 0 ? ` ${Math.abs(fluency.trend)}` : ""}
                      </Text>
                    )}
                  </Text>
                )}
              </>
            ) : (
              <>
                <Text style={styles.fluencyTitleEmpty}>Get Your Fluency Score</Text>
                <Text style={styles.fluencyMeta}>
                  A scientific 5-skill test built for working professionals.
                </Text>
              </>
            )}
            <View style={styles.fluencyCta}>
              <Feather name={fluency?.has_assessment ? "refresh-cw" : "play-circle"} size={14} color={colors.accent} />
              <Text style={styles.fluencyCtaText}>
                {fluency?.has_assessment ? "Take Again" : "Take Assessment"}
              </Text>
            </View>
          </View>
          <View style={styles.fluencyIconWrap}>
            <Feather name="award" size={24} color={colors.accent} />
          </View>
        </TouchableOpacity>

        {/* Stats grid */}
        <View style={styles.statsGrid}>
          <StatCard label="Today" value={`${stats?.today_minutes ?? 0}m`} icon="clock" testID="stat-today" />
          <StatCard label="Total mins" value={`${stats?.total_minutes ?? 0}`} icon="bar-chart-2" testID="stat-total" />
          <StatCard label="Sessions" value={`${stats?.total_sessions ?? 0}`} icon="phone" testID="stat-sessions" />
          <StatCard label="Avg score" value={`${stats?.avg_score ?? 0}`} icon="award" testID="stat-avg" />
        </View>

        {/* Primary CTA */}
        <TouchableOpacity
          style={styles.cta}
          onPress={() => router.push("/scenarios")}
          testID="browse-scenarios-cta"
        >
          <Feather name="phone-call" size={18} color={colors.primaryFg} />
          <Text style={styles.ctaText}>Start a New Roleplay</Text>
        </TouchableOpacity>

        {/* Categories */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Scenario Categories</Text>
          <TouchableOpacity onPress={() => router.push("/scenarios")} testID="view-all-scenarios">
            <Text style={styles.linkText}>View all</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.catGrid}>
          {categories.map((c) => {
            const palette = categoryColors[c.key] || { bg: colors.surfaceAlt, fg: colors.textPrimary, emoji: "📞" };
            return (
              <TouchableOpacity
                key={c.key}
                style={[styles.catCard, { backgroundColor: palette.bg }]}
                onPress={() =>
                  router.push({ pathname: "/scenarios", params: { category: c.key } })
                }
                testID={`category-${c.key}`}
              >
                <Text style={styles.catEmoji}>{palette.emoji}</Text>
                <Text style={[styles.catLabel, { color: palette.fg }]}>{c.label}</Text>
                <Text style={[styles.catCount, { color: palette.fg }]}>
                  {scenarioCounts[c.key] || 0} scenarios
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Recent Reports */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Recent Reports</Text>
          <TouchableOpacity onPress={() => router.push("/reports")} testID="view-all-reports">
            <Text style={styles.linkText}>All reports</Text>
          </TouchableOpacity>
        </View>
        {stats?.recent_reports?.length ? (
          stats.recent_reports.map((r) => (
            <TouchableOpacity
              key={r.id}
              style={styles.reportRow}
              onPress={() => router.push({ pathname: "/report/[id]", params: { id: r.id } })}
              testID={`recent-report-${r.id}`}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.reportTitle} numberOfLines={1}>
                  {r.scenario_title}
                </Text>
                <Text style={styles.reportSub}>
                  {new Date(r.created_at).toLocaleDateString()} ·{" "}
                  <Text style={styles.scoreInline}>{r.overall_score}/100</Text>
                </Text>
              </View>
              <Feather name="chevron-right" size={18} color={colors.textTertiary} />
            </TouchableOpacity>
          ))
        ) : (
          <View style={styles.emptyState} testID="empty-reports">
            <Feather name="inbox" size={24} color={colors.textTertiary} />
            <Text style={styles.emptyText}>
              No calls yet. Finish your first roleplay to see your performance report.
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function StatCard({ label, value, icon, testID }: { label: string; value: string; icon: any; testID: string }) {
  return (
    <View style={styles.statCard} testID={testID}>
      <Feather name={icon} size={16} color={colors.textSecondary} />
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl * 2 },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    marginBottom: spacing.xl,
  },
  overline: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 2,
    color: colors.accent,
    marginBottom: 4,
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    color: colors.textPrimary,
    marginBottom: 4,
  },
  subtitle: { fontSize: 14, color: colors.textSecondary },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  continueCard: {
    backgroundColor: colors.primary,
    borderRadius: radii.card,
    padding: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.lg,
  },
  continueLabel: { fontSize: 11, color: "#94A3B8", fontWeight: "700", letterSpacing: 1.5 },
  continueTitle: { fontSize: 16, color: colors.primaryFg, fontWeight: "600", marginTop: 4 },
  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  statCard: {
    flexBasis: "47%",
    flexGrow: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  statValue: { fontSize: 24, fontWeight: "700", color: colors.textPrimary, marginTop: spacing.sm },
  statLabel: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  cta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingVertical: 16,
    marginBottom: spacing.xl,
  },
  ctaText: { color: colors.primaryFg, fontSize: 16, fontWeight: "600" },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: spacing.md,
    marginBottom: spacing.md,
  },
  sectionTitle: { fontSize: 18, fontWeight: "700", color: colors.textPrimary },
  linkText: { fontSize: 13, color: colors.accent, fontWeight: "600" },
  catGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md, marginBottom: spacing.xl },
  catCard: {
    flexBasis: "47%",
    flexGrow: 1,
    borderRadius: radii.card,
    padding: spacing.lg,
  },
  catEmoji: { fontSize: 26, marginBottom: 8 },
  catLabel: { fontSize: 14, fontWeight: "700" },
  catCount: { fontSize: 11, opacity: 0.7, marginTop: 2 },
  reportRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  reportTitle: { fontSize: 15, color: colors.textPrimary, fontWeight: "600" },
  reportSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  scoreInline: { color: colors.accent, fontWeight: "700" },
  emptyState: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: "dashed",
    borderRadius: radii.card,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  emptyText: { color: colors.textSecondary, fontSize: 13, textAlign: "center" },
  fluencyCard: {
    flexDirection: "row",
    backgroundColor: colors.accentSubtle,
    borderRadius: radii.card,
    padding: spacing.lg,
    marginBottom: spacing.lg,
    alignItems: "stretch",
  },
  fluencyLeft: { flex: 1, gap: 4 },
  fluencyOverline: { fontSize: 10, fontWeight: "800", color: colors.accent, letterSpacing: 1.5 },
  fluencyScore: { fontSize: 36, fontWeight: "800", color: colors.primary, lineHeight: 40 },
  fluencyBadge: {
    backgroundColor: colors.primary, paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 999,
  },
  fluencyBadgeText: { color: colors.primaryFg, fontSize: 12, fontWeight: "800", letterSpacing: 1 },
  fluencyTitleEmpty: { fontSize: 18, fontWeight: "700", color: colors.primary, marginTop: 2 },
  fluencyMeta: { fontSize: 13, color: colors.textSecondary, fontWeight: "500" },
  fluencyDate: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  fluencyCta: {
    flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10,
    alignSelf: "flex-start",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999,
    borderWidth: 1, borderColor: colors.accent,
  },
  fluencyCtaText: { color: colors.accent, fontWeight: "800", fontSize: 12, letterSpacing: 0.3 },
  fluencyIconWrap: {
    width: 56, height: 56, borderRadius: 999,
    backgroundColor: "#FFFFFF",
    alignItems: "center", justifyContent: "center",
    alignSelf: "flex-start",
  },
});
