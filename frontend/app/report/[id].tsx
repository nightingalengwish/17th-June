import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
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

const CATS = ["grammar", "fluency", "confidence", "communication", "professionalism", "listening"] as const;
const CAT_LABELS: Record<string, string> = {
  grammar: "Grammar",
  fluency: "Fluency",
  confidence: "Confidence",
  communication: "Communication",
  professionalism: "Professionalism",
  listening: "Listening",
};

export default function ReportScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [report, setReport] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [openMistakes, setOpenMistakes] = useState<Record<number, boolean>>({});
  const [showTranscript, setShowTranscript] = useState(false);

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const r = await api.getReport(id);
        setReport(r);
      } catch (e) {
        console.warn(e);
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  if (loading || !report) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.loaderText}>Generating your report…</Text>
        </View>
      </SafeAreaView>
    );
  }

  const scoreColor = report.overall_score >= 80 ? colors.success : report.overall_score >= 60 ? colors.warning : colors.danger;

  const onShare = async () => {
    const lines = [
      `Nightingale AI — Roleplay Report`,
      `Scenario: ${report.scenario_title}`,
      `Score: ${report.overall_score}/100`,
      `Summary: ${report.summary}`,
    ];
    await Share.share({ message: lines.join("\n") });
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.topbar}>
        <TouchableOpacity onPress={() => router.replace("/")} style={styles.backBtn} testID="back-button">
          <Feather name="x" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.topTitle}>Performance Report</Text>
        <TouchableOpacity onPress={onShare} style={styles.backBtn} testID="share-button">
          <Feather name="share-2" size={18} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Score hero */}
        <View style={styles.hero}>
          <Text style={styles.scenarioLabel} numberOfLines={1}>
            {report.scenario_title}
          </Text>
          <Text style={[styles.score, { color: scoreColor }]} testID="overall-score">
            {report.overall_score}
            <Text style={styles.scoreOf}> / 100</Text>
          </Text>
          <Text style={styles.summary}>{report.summary}</Text>
        </View>

        {/* Category scores */}
        <SectionTitle>Category Scores</SectionTitle>
        <View style={styles.scoresList} testID="category-scores">
          {CATS.map((cat) => {
            const v = report.scores?.[cat] ?? 0;
            return (
              <View key={cat} style={styles.scoreRow}>
                <View style={{ flex: 1 }}>
                  <View style={styles.scoreRowTop}>
                    <Text style={styles.scoreLabel}>{CAT_LABELS[cat]}</Text>
                    <Text style={styles.scoreNum}>{v}</Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${v}%` }]} />
                  </View>
                </View>
              </View>
            );
          })}
        </View>

        {/* Strengths */}
        {report.strengths?.length ? (
          <>
            <SectionTitle>What you did well</SectionTitle>
            <View style={styles.bulletList}>
              {report.strengths.map((s: string, i: number) => (
                <View key={i} style={styles.bulletRow}>
                  <Feather name="check-circle" size={14} color={colors.success} />
                  <Text style={styles.bulletText}>{s}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        {/* Mistakes */}
        {report.mistakes?.length ? (
          <>
            <SectionTitle>Mistakes &amp; Corrections</SectionTitle>
            <View style={{ gap: spacing.sm }} testID="mistakes-list">
              {report.mistakes.map((m: any, i: number) => {
                const open = !!openMistakes[i];
                return (
                  <View key={i} style={styles.mistakeCard}>
                    <TouchableOpacity
                      onPress={() => setOpenMistakes((p) => ({ ...p, [i]: !p[i] }))}
                      style={styles.mistakeHead}
                      testID={`mistake-${i}`}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.mistakeCat}>{m.category}</Text>
                        <Text style={styles.mistakePhrase}>“{m.phrase}”</Text>
                      </View>
                      <Feather name={open ? "chevron-up" : "chevron-down"} size={16} color={colors.textSecondary} />
                    </TouchableOpacity>
                    {open && (
                      <View style={styles.mistakeBody}>
                        <Text style={styles.mistakeIssue}>{m.issue}</Text>
                        <View style={styles.suggestionBox}>
                          <Text style={styles.suggestionLabel}>BETTER</Text>
                          <Text style={styles.suggestionText}>{m.suggestion}</Text>
                        </View>
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          </>
        ) : null}

        {/* Vocab upgrades */}
        {report.vocab_upgrades?.length ? (
          <>
            <SectionTitle>Vocabulary Upgrades</SectionTitle>
            <View style={styles.vocabGrid}>
              {report.vocab_upgrades.map((v: any, i: number) => (
                <View key={i} style={styles.vocabCard}>
                  <Text style={styles.vocabOrig}>{v.original}</Text>
                  <Feather name="arrow-right" size={12} color={colors.textTertiary} />
                  <Text style={styles.vocabNew}>{v.upgrade}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        {/* Recommendations */}
        {report.recommendations?.length ? (
          <>
            <SectionTitle>Recommendations</SectionTitle>
            <View style={styles.bulletList}>
              {report.recommendations.map((r: string, i: number) => (
                <View key={i} style={styles.bulletRow}>
                  <Feather name="trending-up" size={14} color={colors.accent} />
                  <Text style={styles.bulletText}>{r}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        {/* Missed opportunities */}
        {report.missed_opportunities?.length ? (
          <>
            <SectionTitle>Missed Opportunities</SectionTitle>
            <View style={styles.bulletList}>
              {report.missed_opportunities.map((r: string, i: number) => (
                <View key={i} style={styles.bulletRow}>
                  <Feather name="zap" size={14} color={colors.warning} />
                  <Text style={styles.bulletText}>{r}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        {/* Transcript */}
        <SectionTitle>Conversation Transcript</SectionTitle>
        <TouchableOpacity
          onPress={() => setShowTranscript((s) => !s)}
          style={styles.transcriptToggle}
          testID="toggle-transcript"
        >
          <Feather name={showTranscript ? "eye-off" : "eye"} size={14} color={colors.textPrimary} />
          <Text style={styles.transcriptToggleText}>
            {showTranscript ? "Hide" : "Show"} full conversation ({report.transcript?.length || 0} messages)
          </Text>
        </TouchableOpacity>
        {showTranscript && (
          <View style={styles.transcriptBox} testID="transcript-box">
            {report.transcript?.map((m: any, i: number) => (
              <View key={i} style={[styles.tBubble, m.role === "user" ? styles.tBubbleUser : styles.tBubbleAi]}>
                <Text style={styles.tRole}>{m.role === "user" ? "YOU" : "CUSTOMER"}</Text>
                <Text style={styles.tText}>{m.content}</Text>
              </View>
            ))}
          </View>
        )}

        <TouchableOpacity
          style={styles.replayBtn}
          onPress={() => router.replace({ pathname: "/scenarios/[id]", params: { id: report.scenario_id } })}
          testID="practice-again-button"
        >
          <Feather name="rotate-ccw" size={16} color={colors.primaryFg} />
          <Text style={styles.replayText}>Practice this scenario again</Text>
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  loaderText: { fontSize: 13, color: colors.textSecondary },
  topbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  topTitle: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  backBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },

  scroll: { padding: spacing.lg },
  hero: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.xl,
    marginBottom: spacing.lg,
  },
  scenarioLabel: { fontSize: 12, color: colors.textTertiary, fontWeight: "600", marginBottom: spacing.md },
  score: { fontSize: 64, fontWeight: "700", lineHeight: 70 },
  scoreOf: { fontSize: 18, color: colors.textTertiary, fontWeight: "600" },
  summary: { fontSize: 14, color: colors.textSecondary, textAlign: "center", marginTop: spacing.sm, lineHeight: 20 },

  sectionTitle: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.5,
    color: colors.textTertiary,
    marginTop: spacing.xl,
    marginBottom: spacing.md,
  },

  scoresList: { gap: spacing.md },
  scoreRow: {},
  scoreRowTop: { flexDirection: "row", justifyContent: "space-between", marginBottom: 6 },
  scoreLabel: { fontSize: 13, color: colors.textPrimary, fontWeight: "600" },
  scoreNum: { fontSize: 13, color: colors.textPrimary, fontWeight: "700" },
  barTrack: { height: 6, backgroundColor: colors.surfaceAlt, borderRadius: 3, overflow: "hidden" },
  barFill: { height: 6, backgroundColor: colors.primary, borderRadius: 3 },

  bulletList: { gap: spacing.sm },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    borderRadius: radii.button,
  },
  bulletText: { fontSize: 13, color: colors.textPrimary, lineHeight: 19, flex: 1 },

  mistakeCard: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: radii.card,
    overflow: "hidden",
  },
  mistakeHead: { flexDirection: "row", alignItems: "center", padding: spacing.md, gap: spacing.sm },
  mistakeCat: { fontSize: 10, fontWeight: "700", color: "#991B1B", letterSpacing: 1, textTransform: "uppercase" },
  mistakePhrase: { fontSize: 14, color: "#7F1D1D", marginTop: 2, fontStyle: "italic" },
  mistakeBody: { borderTopWidth: 1, borderTopColor: "#FECACA", padding: spacing.md, gap: spacing.sm },
  mistakeIssue: { fontSize: 13, color: "#7F1D1D" },
  suggestionBox: {
    backgroundColor: colors.accentSubtle,
    borderRadius: radii.button,
    padding: spacing.sm + 2,
  },
  suggestionLabel: { fontSize: 10, fontWeight: "700", color: colors.accent, letterSpacing: 1, marginBottom: 4 },
  suggestionText: { fontSize: 13, color: colors.accent, fontWeight: "600" },

  vocabGrid: { gap: spacing.sm },
  vocabCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.button,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  vocabOrig: { fontSize: 13, color: colors.textSecondary, textDecorationLine: "line-through" },
  vocabNew: { fontSize: 13, color: colors.textPrimary, fontWeight: "700" },

  transcriptToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radii.button,
  },
  transcriptToggleText: { fontSize: 13, color: colors.textPrimary, fontWeight: "600" },
  transcriptBox: { gap: spacing.sm, marginTop: spacing.sm },
  tBubble: { padding: 10, borderRadius: 10 },
  tBubbleUser: { backgroundColor: colors.primary, alignSelf: "flex-end", maxWidth: "85%" },
  tBubbleAi: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignSelf: "flex-start", maxWidth: "85%" },
  tRole: { fontSize: 9, fontWeight: "700", letterSpacing: 1, marginBottom: 2, color: colors.textTertiary },
  tText: { fontSize: 13, color: colors.textPrimary, lineHeight: 18 },

  replayBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingVertical: 16,
    marginTop: spacing.xl,
  },
  replayText: { color: colors.primaryFg, fontWeight: "700", fontSize: 15 },
});
