import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { categoryColors, colors, difficultyColor, radii, spacing } from "@/src/theme";

export default function ScenarioDetail() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [scenario, setScenario] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<"agent" | "customer">("agent");

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const s = await api.getScenario(id);
        setScenario(s);
      } catch (e) {
        console.warn(e);
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  if (loading || !scenario) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  const palette = categoryColors[scenario.category] || {
    bg: colors.surfaceAlt,
    fg: colors.textPrimary,
    emoji: "📞",
  };
  const diff = difficultyColor(scenario.difficulty);
  const infoEntries = Object.entries(scenario.customer_info || {});

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.topbar}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} testID="back-button">
          <Feather name="chevron-left" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.topTitle}>Scenario Briefing</Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={[styles.hero, { backgroundColor: palette.bg }]}>
          <Text style={{ fontSize: 40 }}>{palette.emoji}</Text>
          <Text style={[styles.heroTitle, { color: palette.fg }]} testID="scenario-title">
            {scenario.title}
          </Text>
          <View style={styles.heroRow}>
            <View style={[styles.diffPill, { backgroundColor: diff.bg }]}>
              <Text style={[styles.diffText, { color: diff.fg }]}>{scenario.difficulty}</Text>
            </View>
            <View style={styles.metaItem}>
              <Feather name="clock" size={12} color={palette.fg} />
              <Text style={[styles.metaText, { color: palette.fg }]}>{scenario.duration_min} min</Text>
            </View>
          </View>
        </View>

        <Section title="Your Role">
          <View style={styles.roleRow}>
            <TouchableOpacity
              onPress={() => setRole("agent")}
              style={[styles.roleBtn, role === "agent" && styles.roleBtnActive]}
              testID="role-agent"
            >
              <Feather name="briefcase" size={14} color={role === "agent" ? colors.primaryFg : colors.textPrimary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.roleLabel, role === "agent" && styles.roleLabelActive]}>I'm the Agent</Text>
                <Text style={[styles.roleSub, role === "agent" && styles.roleSubActive]} numberOfLines={2}>
                  {scenario.user_role}
                  {scenario.company ? ` · ${scenario.company}` : ""}
                </Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setRole("customer")}
              style={[styles.roleBtn, role === "customer" && styles.roleBtnActive]}
              testID="role-customer"
            >
              <Feather name="user" size={14} color={role === "customer" ? colors.primaryFg : colors.textPrimary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.roleLabel, role === "customer" && styles.roleLabelActive]}>I'm the Customer</Text>
                <Text style={[styles.roleSub, role === "customer" && styles.roleSubActive]} numberOfLines={2}>
                  {scenario.ai_role}
                </Text>
              </View>
            </TouchableOpacity>
          </View>
        </Section>

        <Section title="Context">
          <Text style={styles.body}>{scenario.context}</Text>
        </Section>

        <Section title="Your Objective">
          <View style={styles.objBox}>
            <Feather name="target" size={14} color={colors.accent} />
            <Text style={[styles.body, { flex: 1 }]}>{scenario.objective}</Text>
          </View>
        </Section>

        <Section title="Customer File">
          <View style={styles.infoGrid} testID="customer-info">
            {infoEntries.map(([k, v]) => (
              <View key={k} style={styles.infoRow}>
                <Text style={styles.infoKey}>{prettyKey(k)}</Text>
                <Text style={styles.infoVal} numberOfLines={3}>
                  {String(v)}
                </Text>
              </View>
            ))}
          </View>
        </Section>

        {scenario.hidden_challenges?.length ? (
          <Section title="Watch out for">
            {scenario.hidden_challenges.map((h: string, i: number) => (
              <View key={i} style={styles.challengeRow}>
                <Feather name="alert-circle" size={14} color={colors.warning} />
                <Text style={[styles.body, { flex: 1 }]}>{h}</Text>
              </View>
            ))}
          </Section>
        ) : null}

        <View style={{ height: 100 }} />
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={styles.callBtn}
          onPress={() => router.push({ pathname: "/call/[id]", params: { id: scenario.id, role } })}
          testID="start-call-button"
        >
          <Feather name="phone-call" size={18} color={colors.primaryFg} />
          <Text style={styles.callBtnText}>Start Roleplay Call</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function prettyKey(k: string) {
  return k
    .split("_")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  topbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  topTitle: { fontSize: 17, fontWeight: "700", color: colors.textPrimary },
  backBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
  hero: {
    borderRadius: radii.card,
    padding: spacing.xl,
    alignItems: "flex-start",
    marginBottom: spacing.xl,
  },
  heroTitle: { fontSize: 22, fontWeight: "700", marginTop: spacing.md },
  heroRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginTop: spacing.md },
  diffPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill },
  diffText: { fontSize: 11, fontWeight: "700" },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: { fontSize: 12, fontWeight: "600" },
  section: { marginBottom: spacing.lg },
  sectionTitle: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.5,
    color: colors.textTertiary,
    marginBottom: spacing.sm,
  },
  body: { fontSize: 14, color: colors.textPrimary, lineHeight: 21 },
  objBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.accentSubtle,
    borderRadius: radii.card,
    padding: spacing.md,
  },
  infoGrid: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
  },
  infoRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: "row",
    gap: spacing.md,
  },
  infoKey: {
    flex: 0.4,
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  infoVal: { flex: 0.6, fontSize: 13, color: colors.textPrimary, fontWeight: "500" },
  challengeRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: "#FFFBEB",
    borderRadius: radii.button,
    padding: spacing.sm,
    marginBottom: spacing.xs,
  },
  footer: {
    padding: spacing.lg,
    paddingBottom: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  callBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingVertical: 16,
  },
  callBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 16 },
  roleRow: { flexDirection: "row", gap: spacing.sm },
  roleBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.card,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  roleBtnActive: { borderColor: colors.primary, backgroundColor: colors.primary },
  roleLabel: { fontSize: 13, fontWeight: "700", color: colors.textPrimary },
  roleLabelActive: { color: colors.primaryFg },
  roleSub: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  roleSubActive: { color: "rgba(255,255,255,0.7)" },
});
