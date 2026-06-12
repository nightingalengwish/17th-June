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

  // Red Dress scenario gets a custom premium briefing UI
  if (id === "scn-001") {
    return (
      <SafeAreaView style={rdBrf.safe} edges={["top"]}>
        <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
          {/* Top bar */}
          <View style={rdBrf.topbar}>
            <TouchableOpacity onPress={() => router.back()} style={rdBrf.backBtn}>
              <Feather name="chevron-left" size={20} color="#FFFFFF" />
            </TouchableOpacity>
            <Text style={rdBrf.topTitle}>Scenario Briefing</Text>
            <View style={{ width: 36 }} />
          </View>

          {/* Scenario hero card */}
          <View style={rdBrf.hero}>
            <Text style={rdBrf.heroEyebrow}>SCENARIO {scenario.id?.toUpperCase() || "SCN-001"}</Text>
            <Text style={rdBrf.heroTitle}>Pre-order Query: Red Dress</Text>
            <Text style={rdBrf.heroSub}>An Indian customer wants to order an evening gown but has questions before paying.</Text>
            <View style={rdBrf.heroChips}>
              <View style={rdBrf.heroChip}><Feather name="shopping-bag" size={11} color="#FFFFFF" /><Text style={rdBrf.heroChipTxt}>E-commerce</Text></View>
              <View style={rdBrf.heroChip}><Feather name="trending-up" size={11} color="#FFFFFF" /><Text style={rdBrf.heroChipTxt}>{scenario.difficulty || "Easy"}</Text></View>
              <View style={rdBrf.heroChip}><Feather name="clock" size={11} color="#FFFFFF" /><Text style={rdBrf.heroChipTxt}>~5 min</Text></View>
            </View>
          </View>

          {/* Customer Details */}
          <Text style={rdBrf.sectionTitle}>Customer Details</Text>
          <View style={rdBrf.card}>
            <View style={rdBrf.custHead}>
              <View style={rdBrf.custAvatar}><Text style={rdBrf.custAvatarTxt}>PS</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={rdBrf.custName}>Priya Sharma</Text>
                <Text style={rdBrf.custMeta}>Premium Customer · Mumbai, MH</Text>
              </View>
            </View>
            <View style={rdBrf.detailGrid}>
              {[
                { icon: "mail", k: "Email", v: "priya.sharma@gmail.com" },
                { icon: "phone", k: "Phone", v: "+91 98765 43210" },
                { icon: "map-pin", k: "Address", v: "B-1204 Oberoi Splendor, Mumbai 400063" },
                { icon: "message-square", k: "Preferred Contact", v: "WhatsApp & Email" },
                { icon: "user", k: "Customer Type", v: "Returning · 12 prior orders" },
                { icon: "globe", k: "Language", v: "English (Hindi accent)" },
              ].map((d) => (
                <View key={d.k} style={rdBrf.detailRow}>
                  <Feather name={d.icon as any} size={14} color="#8B5CF6" />
                  <View style={{ flex: 1 }}>
                    <Text style={rdBrf.detailK}>{d.k}</Text>
                    <Text style={rdBrf.detailV}>{d.v}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>

          {/* Query + Objective */}
          <View style={{ flexDirection: "row", paddingHorizontal: 14, gap: 10, marginTop: 8 }}>
            <View style={[rdBrf.miniCard, { borderColor: "#FBBF24" }]}>
              <Text style={[rdBrf.miniLabel, { color: "#92400E" }]}>CUSTOMER QUERY</Text>
              <Text style={rdBrf.miniTxt}>Wants to confirm sizing, delivery time, and return policy before placing the order.</Text>
            </View>
            <View style={[rdBrf.miniCard, { borderColor: "#10B981" }]}>
              <Text style={[rdBrf.miniLabel, { color: "#065F46" }]}>KEY OBJECTIVE</Text>
              <Text style={rdBrf.miniTxt}>Resolve her concerns, confirm the order, and offer free delivery.</Text>
            </View>
          </View>

          {/* Product details */}
          <Text style={rdBrf.sectionTitle}>Product Details</Text>
          <View style={rdBrf.card}>
            <Text style={rdBrf.prodTitle}>Red Velvet Evening Gown</Text>
            <Text style={rdBrf.prodSku}>SKU · VG-RED-2401</Text>
            <View style={rdBrf.prodGrid}>
              {[
                { k: "Price", v: "₹ 8,499" },
                { k: "Available Sizes", v: "XS, S, M, L, XL" },
                { k: "Colors", v: "Crimson Red" },
                { k: "Delivery", v: "3–5 business days" },
                { k: "Return Policy", v: "7-day easy returns" },
                { k: "In Stock", v: "Yes · 24 units" },
              ].map((r) => (
                <View key={r.k} style={rdBrf.prodRow}>
                  <Text style={rdBrf.prodK}>{r.k}</Text>
                  <Text style={rdBrf.prodV}>{r.v}</Text>
                </View>
              ))}
            </View>
          </View>

          {/* Role pick (keep existing API) */}
          <Text style={rdBrf.sectionTitle}>You will play</Text>
          <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 14 }}>
            {(["agent", "customer"] as const).map((r) => (
              <TouchableOpacity
                key={r}
                onPress={() => setRole(r)}
                style={[rdBrf.roleChip, role === r && rdBrf.roleChipActive]}
              >
                <Text style={[rdBrf.roleChipTxt, role === r && { color: "#FFFFFF" }]}>
                  {r === "agent" ? "Support Agent" : "Customer (Priya)"}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* CTA */}
          <TouchableOpacity
            style={rdBrf.cta}
            onPress={() => router.push({ pathname: "/call/[id]", params: { id: scenario.id, role } })}
            testID="start-practice-call"
          >
            <Feather name="phone-call" size={18} color="#FFFFFF" />
            <Text style={rdBrf.ctaTxt}>Start Practice Call</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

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

const rdBrf = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#FFFFFF" },
  topbar: { flexDirection: "row", alignItems: "center", padding: 14, justifyContent: "space-between" },
  backBtn: { width: 36, height: 36, borderRadius: 12, backgroundColor: "#8B5CF6", alignItems: "center", justifyContent: "center" },
  topTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  hero: { backgroundColor: "#8B5CF6", margin: 14, borderRadius: 18, padding: 18, gap: 8 },
  heroEyebrow: { fontSize: 10, fontWeight: "800", letterSpacing: 1.2, color: "#DDD6FE" },
  heroTitle: { fontSize: 22, fontWeight: "800", color: "#FFFFFF" },
  heroSub: { fontSize: 13, color: "#EDE9FE", lineHeight: 18 },
  heroChips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  heroChip: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(255,255,255,0.18)", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
  heroChipTxt: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  sectionTitle: { fontSize: 14, fontWeight: "800", color: "#0F172A", marginHorizontal: 14, marginTop: 14, marginBottom: 8 },
  card: { backgroundColor: "#FFFFFF", borderRadius: 16, padding: 14, marginHorizontal: 14, borderWidth: 1, borderColor: "#EEEAF8" },
  custHead: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 },
  custAvatar: { width: 44, height: 44, borderRadius: 999, backgroundColor: "#EDE9FE", alignItems: "center", justifyContent: "center" },
  custAvatarTxt: { color: "#8B5CF6", fontWeight: "800" },
  custName: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  custMeta: { fontSize: 12, color: "#64748B", marginTop: 1 },
  detailGrid: { gap: 10 },
  detailRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  detailK: { fontSize: 10, fontWeight: "800", color: "#8B5CF6", letterSpacing: 0.8 },
  detailV: { fontSize: 13, color: "#0F172A", marginTop: 1 },
  miniCard: { flex: 1, backgroundColor: "#FFFFFF", borderRadius: 12, padding: 12, borderWidth: 1 },
  miniLabel: { fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  miniTxt: { fontSize: 12, color: "#0F172A", marginTop: 4, lineHeight: 17 },
  prodTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  prodSku: { fontSize: 11, color: "#64748B", marginTop: 2 },
  prodGrid: { marginTop: 10, gap: 8 },
  prodRow: { flexDirection: "row", justifyContent: "space-between" },
  prodK: { fontSize: 12, color: "#64748B", fontWeight: "600" },
  prodV: { fontSize: 13, color: "#0F172A", fontWeight: "700" },
  roleChip: { flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: "center", borderWidth: 1, borderColor: "#EEEAF8", backgroundColor: "#FFFFFF" },
  roleChipActive: { backgroundColor: "#8B5CF6", borderColor: "#8B5CF6" },
  roleChipTxt: { color: "#0F172A", fontWeight: "700", fontSize: 13 },
  cta: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#8B5CF6", borderRadius: 14, paddingVertical: 16, margin: 14, marginTop: 18 },
  ctaTxt: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
});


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
