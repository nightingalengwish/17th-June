// Home dashboard — premium purple-themed redesign per spec.
import { Feather, Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { api, getGuestId } from "@/src/api";

// ----- Theme constants -----
const PURPLE = "#6C3AED";
const PURPLE_DARK = "#5B21B6";
const PURPLE_SOFT = "#EDE9FE";
const BG = "#F8F7FF";
const SURFACE = "#FFFFFF";
const TEXT = "#0F172A";
const TEXT_MUTED = "#64748B";
const TEXT_FAINT = "#94A3B8";
const BORDER = "#EEEAF8";

const SKILL_META: Record<string, { label: string; color: string; bg: string; icon: any; lib: "feather" | "ion" | "mat" }> = {
  listening: { label: "Listening", color: PURPLE, bg: "#EDE9FE", icon: "headphones", lib: "feather" },
  pronunciation: { label: "Pronunciation", color: "#10B981", bg: "#D1FAE5", icon: "graphic-eq", lib: "mat" },
  vocabulary: { label: "Vocabulary", color: "#3B82F6", bg: "#DBEAFE", icon: "book-open", lib: "feather" },
  grammar: { label: "Grammar", color: "#F59E0B", bg: "#FEF3C7", icon: "edit-3", lib: "feather" },
  sentence_formation: { label: "Sentence Form", color: "#EC4899", bg: "#FCE7F3", icon: "message-square", lib: "feather" },
};

const SKILL_ORDER = ["listening", "pronunciation", "vocabulary", "grammar", "sentence_formation"];

const PRACTICE_CATEGORIES = [
  { id: "Job Interview", title: "Job Interview", icon: "briefcase", lib: "feather", color: PURPLE, bg: "#EDE9FE" },
  { id: "Shopping", title: "Shopping", icon: "shopping-bag", lib: "feather", color: "#10B981", bg: "#D1FAE5" },
  { id: "Travel", title: "Travel", icon: "airplane", lib: "ion", color: "#3B82F6", bg: "#DBEAFE" },
  { id: "Banking", title: "Banking", icon: "bank", lib: "mat", color: "#F59E0B", bg: "#FEF3C7" },
  { id: "Food Delivery", title: "Food & Restaurants", icon: "silverware-fork-knife", lib: "mat", color: "#EC4899", bg: "#FCE7F3" },
  { id: "Technical Support", title: "Technical Support", icon: "headset", lib: "mat", color: "#14B8A6", bg: "#CCFBF1" },
];

const TIPS = [
  "Grammar Tip: \u201CHas\u201D and \u201CHave\u201D are the same, they only change as per subject.",
  "Speaking Tip: Speak slowly and clearly \u2014 understandable English is better than fast English.",
  "Listening Tip: Watch English shows with subtitles to train your ear.",
  "Vocabulary Tip: Learn 3 new words a day and use them in a sentence.",
  "Confidence Tip: Don\u2019t fear mistakes \u2014 they are how you learn.",
];

function renderIcon(name: string, lib: "feather" | "ion" | "mat", size: number, color: string) {
  if (lib === "ion") return <Ionicons name={name as any} size={size} color={color} />;
  if (lib === "mat") return <MaterialCommunityIcons name={name as any} size={size} color={color} />;
  return <Feather name={name as any} size={size} color={color} />;
}

// ----- Helper: circular progress ring (SVG) -----
function CircularProgress({ value, size = 124, stroke = 10 }: { value: number; size?: number; stroke?: number }) {
  const v = Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (v / 100) * c;
  const ratingLabel = v >= 90 ? "Excellent" : v >= 70 ? "Good" : v >= 50 ? "Keep going" : v > 0 ? "Just started" : "—";
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={PURPLE_SOFT} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={PURPLE}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={{ position: "absolute", alignItems: "center" }}>
        <Text style={{ fontSize: 30, fontWeight: "800", color: TEXT }}>{v > 0 ? v : 0}</Text>
        <Text style={{ fontSize: 11, fontWeight: "700", color: PURPLE, marginTop: 2 }}>{v > 0 ? ratingLabel : "Start"}</Text>
        {v > 0 && <Text style={{ fontSize: 9, color: TEXT_MUTED, marginTop: 1 }}>Keep it up!</Text>}
      </View>
    </View>
  );
}

// ----- Skill row -----
function SkillRow({ skillKey, value }: { skillKey: string; value: number | null }) {
  const meta = SKILL_META[skillKey];
  const pct = value ?? 0;
  return (
    <View style={styles.skillRow}>
      <View style={[styles.skillIconBox, { backgroundColor: meta.bg }]}>
        {renderIcon(meta.icon, meta.lib, 14, meta.color)}
      </View>
      <Text style={styles.skillLabel}>{meta.label}</Text>
      <View style={styles.skillBarTrack}>
        <View style={[styles.skillBarFill, { width: `${pct}%`, backgroundColor: meta.color }]} />
      </View>
      <Text style={[styles.skillScore, { color: value === null ? TEXT_FAINT : meta.color }]}>
        {value === null ? "—" : value}
      </Text>
    </View>
  );
}

// ----- Stat card -----
function StatCard({
  icon, lib, label, value, iconColor = PURPLE, iconBg = PURPLE_SOFT,
}: {
  icon: string; lib: "feather" | "ion" | "mat"; label: string; value: string; iconColor?: string; iconBg?: string;
}) {
  return (
    <View style={styles.statCard}>
      <View style={[styles.statIconWrap, { backgroundColor: iconBg }]}>
        {renderIcon(icon, lib, 18, iconColor)}
      </View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

// ----- Bottom Nav -----
function BottomNav({ active }: { active: "home" | "practice" | "assessment" | "progress" | "profile" }) {
  const router = useRouter();
  const items: { key: string; label: string; icon: string; lib: "feather" | "ion" | "mat"; onPress: () => void }[] = [
    { key: "home", label: "Home", icon: "home", lib: "feather", onPress: () => router.replace("/") },
    { key: "practice", label: "Practice", icon: "phone", lib: "feather", onPress: () => router.push("/scenarios") },
    { key: "assessment", label: "Assessment", icon: "clipboard", lib: "feather", onPress: () => router.push("/fluency") },
    { key: "progress", label: "Progress", icon: "bar-chart-2", lib: "feather", onPress: () => router.push("/fluency/history") },
    { key: "profile", label: "Profile", icon: "user", lib: "feather", onPress: () => router.push("/profile") },
  ];
  return (
    <View style={styles.bottomNav}>
      {items.map((it) => {
        const isActive = it.key === active;
        return (
          <TouchableOpacity key={it.key} style={styles.navItem} onPress={it.onPress} testID={`nav-${it.key}`}>
            {renderIcon(it.icon, it.lib, 20, isActive ? PURPLE : TEXT_FAINT)}
            <Text style={[styles.navLabel, { color: isActive ? PURPLE : TEXT_FAINT, fontWeight: isActive ? "700" : "500" }]}>
              {it.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ----- Main screen -----
export default function Home() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [fluency, setFluency] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  const [tipIdx, setTipIdx] = useState(0);

  const load = useCallback(async () => {
    try {
      const guestId = await getGuestId();
      const [fl, s] = await Promise.all([
        api.fluencyCurrent(guestId).catch(() => null),
        api.stats(guestId).catch(() => null),
      ]);
      setFluency(fl);
      setStats(s);
      // Rotate tip daily
      const dayIdx = Math.floor(Date.now() / 86400000) % TIPS.length;
      setTipIdx(dayIdx);
    } catch (e: any) {
      console.warn("Home load failed", e?.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    load();
  }, [load]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={PURPLE} />
        </View>
      </SafeAreaView>
    );
  }

  const hasAssessment = !!fluency?.has_assessment;
  const skills = fluency?.skill_scores ?? {};
  const overall = fluency?.total_score ?? 0;

  const totalCalls = stats?.sessions ?? 0;
  const practiceMinutes = stats?.total_minutes ?? 0;
  const practiceHours = practiceMinutes > 0 ? (practiceMinutes / 60).toFixed(1) + "h" : "0h";
  // Vocab + streak: no data source yet → 0 (MVP)
  const vocabCount = 0;
  const streakDays = 0;

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return "Good Morning";
    if (h < 17) return "Good Afternoon";
    return "Good Evening";
  })();

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={PURPLE} />}
      >
        {/* Top bar */}
        <View style={styles.topBar}>
          <TouchableOpacity style={styles.topIconBtn} onPress={() => router.push("/profile")} testID="open-menu">
            <Feather name="menu" size={22} color={TEXT} />
          </TouchableOpacity>
          <View style={{ flex: 1 }} />
          <TouchableOpacity style={styles.topIconBtn} testID="notifications">
            <Feather name="bell" size={20} color={TEXT} />
            <View style={styles.notifDot} />
          </TouchableOpacity>
        </View>

        {/* Greeting */}
        <Text style={styles.greeting}>{greeting}, Agent! 👋</Text>
        <Text style={styles.subtitle}>Let&apos;s improve your English fluency today.</Text>

        {/* Skills Overview Card */}
        <View style={styles.card}>
          <View style={styles.skillsCardRow}>
            <View style={styles.skillsLeft}>
              {SKILL_ORDER.map((k) => (
                <SkillRow key={k} skillKey={k} value={skills[k] ?? null} />
              ))}
            </View>
            <View style={styles.skillsRight}>
              <Text style={styles.overallLabel}>Overall{"\n"}Fluency Score</Text>
              <CircularProgress value={overall} />
            </View>
          </View>
          {!hasAssessment && (
            <TouchableOpacity
              style={styles.takeAssessmentInline}
              onPress={() => router.push("/fluency")}
              testID="take-assessment-cta"
            >
              <Feather name="award" size={14} color={PURPLE} />
              <Text style={styles.takeAssessmentInlineText}>
                Take an assessment to see your real scores
              </Text>
              <Feather name="chevron-right" size={14} color={PURPLE} />
            </TouchableOpacity>
          )}
        </View>

        {/* Learning Stats — 4 small cards */}
        <View style={styles.statsRow}>
          <StatCard icon="phone" lib="feather" label="Total Calls" value={String(totalCalls)} />
          <StatCard icon="clock" lib="feather" label="Practice Time" value={practiceHours} />
          <StatCard
            icon="book"
            lib="feather"
            label="Vocabulary"
            value={vocabCount > 0 ? String(vocabCount) : "0"}
          />
          <StatCard
            icon="fire"
            lib="mat"
            label="Streak"
            value={streakDays > 0 ? `${streakDays} Days` : "0"}
            iconColor="#F97316"
            iconBg="#FFEDD5"
          />
        </View>

        {/* Tip of the Day */}
        <View style={styles.tipCard}>
          <View style={styles.tipIconWrap}>
            <Ionicons name="bulb" size={20} color={PURPLE} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.tipTitle}>Tip of the Day</Text>
            <Text style={styles.tipBody}>{TIPS[tipIdx]}</Text>
          </View>
          <Feather name="chevron-right" size={18} color={PURPLE} />
        </View>

        {/* Recommended Practice */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Recommended Practice</Text>
          <TouchableOpacity onPress={() => router.push("/scenarios")} testID="view-all-practice">
            <Text style={styles.viewAll}>View All</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.practiceGrid}>
          {PRACTICE_CATEGORIES.map((c) => (
            <Pressable
              key={c.id}
              style={({ pressed }) => [styles.practiceCard, pressed && { opacity: 0.7 }]}
              onPress={() => router.push("/scenarios")}
              testID={`practice-${c.id.replace(/\s/g, "-").toLowerCase()}`}
            >
              <View style={[styles.practiceIconBox, { backgroundColor: c.bg }]}>
                {renderIcon(c.icon, c.lib as any, 20, c.color)}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.practiceTitle}>{c.title}</Text>
                <Text style={styles.practiceSub}>Practice now</Text>
              </View>
              <Feather name="chevron-right" size={16} color={TEXT_FAINT} />
            </Pressable>
          ))}
        </View>
      </ScrollView>
      <BottomNav active="home" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: BG },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  scroll: { padding: 16, paddingBottom: 100 },

  // Top bar
  topBar: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  topIconBtn: {
    width: 40, height: 40, borderRadius: 12,
    backgroundColor: SURFACE, alignItems: "center", justifyContent: "center",
    shadowColor: PURPLE, shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  notifDot: {
    position: "absolute", top: 9, right: 11,
    width: 8, height: 8, borderRadius: 999, backgroundColor: PURPLE,
    borderWidth: 1.5, borderColor: SURFACE,
  },

  greeting: { fontSize: 24, fontWeight: "800", color: TEXT, marginTop: 4 },
  subtitle: { fontSize: 13, color: TEXT_MUTED, marginTop: 2, marginBottom: 16 },

  card: {
    backgroundColor: SURFACE, borderRadius: 20,
    padding: 16, marginBottom: 16,
    shadowColor: PURPLE, shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  skillsCardRow: { flexDirection: "row", gap: 12, alignItems: "center" },
  skillsLeft: { flex: 1, gap: 10 },
  skillsRight: { width: 128, alignItems: "center" },
  overallLabel: { fontSize: 11, fontWeight: "700", color: TEXT_MUTED, textAlign: "center", marginBottom: 6, lineHeight: 14 },

  skillRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  skillIconBox: {
    width: 26, height: 26, borderRadius: 8,
    alignItems: "center", justifyContent: "center",
  },
  skillLabel: { width: 86, fontSize: 12, color: TEXT, fontWeight: "600" },
  skillBarTrack: { flex: 1, height: 6, backgroundColor: PURPLE_SOFT, borderRadius: 999, overflow: "hidden" },
  skillBarFill: { height: 6, borderRadius: 999 },
  skillScore: { fontSize: 12, fontWeight: "800", width: 28, textAlign: "right" },

  takeAssessmentInline: {
    flexDirection: "row", alignItems: "center", gap: 6,
    marginTop: 14, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: BORDER,
  },
  takeAssessmentInlineText: { flex: 1, color: PURPLE, fontWeight: "700", fontSize: 12 },

  statsRow: { flexDirection: "row", gap: 10, marginBottom: 16 },
  statCard: {
    flex: 1,
    backgroundColor: SURFACE, borderRadius: 16, padding: 12,
    alignItems: "center",
    shadowColor: PURPLE, shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  statIconWrap: {
    width: 36, height: 36, borderRadius: 12,
    alignItems: "center", justifyContent: "center", marginBottom: 6,
  },
  statValue: { fontSize: 16, fontWeight: "800", color: TEXT },
  statLabel: { fontSize: 10, color: TEXT_MUTED, marginTop: 2, fontWeight: "600", textAlign: "center" },

  tipCard: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: PURPLE_SOFT, borderRadius: 16, padding: 14,
    marginBottom: 20,
    borderWidth: 1, borderColor: "#DDD6FE",
  },
  tipIconWrap: {
    width: 36, height: 36, borderRadius: 12,
    backgroundColor: SURFACE, alignItems: "center", justifyContent: "center",
  },
  tipTitle: { fontSize: 14, fontWeight: "800", color: PURPLE_DARK },
  tipBody: { fontSize: 12, color: TEXT_MUTED, marginTop: 2, lineHeight: 16 },

  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  sectionTitle: { fontSize: 16, fontWeight: "800", color: TEXT },
  viewAll: { fontSize: 13, color: PURPLE, fontWeight: "700" },

  practiceGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  practiceCard: {
    flexBasis: "48%",
    flexGrow: 1,
    flexDirection: "row", alignItems: "center", gap: 10,
    backgroundColor: SURFACE, borderRadius: 14, padding: 12,
    shadowColor: PURPLE, shadowOpacity: 0.05, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  practiceIconBox: {
    width: 38, height: 38, borderRadius: 10,
    alignItems: "center", justifyContent: "center",
  },
  practiceTitle: { fontSize: 13, fontWeight: "700", color: TEXT },
  practiceSub: { fontSize: 11, color: TEXT_MUTED, marginTop: 1 },

  bottomNav: {
    position: "absolute", left: 0, right: 0, bottom: 0,
    backgroundColor: SURFACE,
    flexDirection: "row", justifyContent: "space-around",
    paddingVertical: 10, paddingBottom: 18,
    borderTopWidth: 1, borderTopColor: BORDER,
    shadowColor: "#000", shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: -2 },
    elevation: 8,
  },
  navItem: { alignItems: "center", gap: 3, minWidth: 56 },
  navLabel: { fontSize: 10 },
});
