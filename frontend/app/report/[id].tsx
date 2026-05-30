import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { playBase64Mp3 } from "@/src/audio";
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

        {/* INTERACTIVE TRANSCRIPT */}
        <SectionTitle>Conversation Transcript</SectionTitle>
        <Text style={styles.transcriptHint}>
          Tap any of your words for meaning &amp; synonyms · double-tap to hear pronunciation ·{" "}
          <Text style={{ color: "#DC2626", fontWeight: "700" }}>red</Text> = incorrect ·{" "}
          <Text style={{ color: "#B45309", fontWeight: "700" }}>yellow</Text> = better phrase available
        </Text>
        <InteractiveTranscript
          transcript={report.transcript || []}
          annotatedUserLines={report.annotated_user_lines || []}
        />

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

// =============== Interactive Transcript ==================
type Seg = { text: string; type?: "red" | "yellow" | null; suggestion?: string };
type AnnotatedLine = { original: string; segments: Seg[] };
type Msg = { role: "user" | "assistant"; content: string };

function InteractiveTranscript({ transcript, annotatedUserLines }: { transcript: Msg[]; annotatedUserLines: AnnotatedLine[] }) {
  const [wordModal, setWordModal] = useState<{ word: string; loading: boolean; meaning: string; phonetic: string; synonyms: string[]; example: string } | null>(null);
  const [suggestionToast, setSuggestionToast] = useState<{ type: "red" | "yellow"; original: string; suggestion: string } | null>(null);
  const tapTimerRef = useRef<any>(null);

  const openWord = useCallback(async (w: string) => {
    const clean = w.replace(/[^A-Za-z\-']/g, "");
    if (!clean) return;
    setWordModal({ word: clean, loading: true, meaning: "", phonetic: "", synonyms: [], example: "" });
    try {
      const data = await api.defineWord(clean);
      setWordModal({ word: clean, loading: false, meaning: data.meaning || "", phonetic: data.phonetic || "", synonyms: data.synonyms || [], example: data.example || "" });
    } catch {
      setWordModal({ word: clean, loading: false, meaning: "Couldn't fetch meaning.", phonetic: "", synonyms: [], example: "" });
    }
  }, []);

  const speakWord = useCallback(async (w: string) => {
    // Use device-native TTS for instant playback (no network round-trip)
    try {
      const Speech: any = await import("expo-speech");
      Speech.stop?.();
      Speech.speak(w, { rate: 0.95, pitch: 1.0 });
    } catch {
      // Fallback to network TTS if expo-speech fails for any reason
      try {
        const r = await api.sayWord(w);
        if (r?.audio_b64) await playBase64Mp3(r.audio_b64);
      } catch (e) {
        console.warn("speakWord failed", e);
      }
    }
  }, []);

  const handleWordTap = useCallback((w: string) => {
    if (tapTimerRef.current) {
      clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      speakWord(w);
    } else {
      tapTimerRef.current = setTimeout(() => {
        tapTimerRef.current = null;
        openWord(w);
      }, 160);
    }
  }, [openWord, speakWord]);

  // Render any line as a series of tappable words. `segments` controls red/yellow highlights.
  const renderTappableLine = (segments: Seg[], textStyle: any) => (
    <Text style={textStyle}>
      {segments.map((seg, si) => {
        const isErr = seg.type === "red" || seg.type === "yellow";
        const wrapStyle = isErr ? (seg.type === "red" ? styles.segRed : styles.segYellow) : undefined;
        const parts = seg.text.split(/(\s+)/);
        return (
          <Text
            key={si}
            style={wrapStyle}
            onPress={isErr && seg.suggestion ? () => setSuggestionToast({ type: seg.type as any, original: seg.text, suggestion: seg.suggestion! }) : undefined}
          >
            {parts.map((part, wi) => {
              if (!/[A-Za-z]/.test(part)) return <Text key={wi}>{part}</Text>;
              return (
                <Text
                  key={wi}
                  onPress={(e: any) => { e?.stopPropagation?.(); handleWordTap(part); }}
                  style={styles.tapWord}
                >
                  {part}
                </Text>
              );
            })}
          </Text>
        );
      })}
    </Text>
  );

  let userIdx = 0;
  const renderUserLine = (line: string) => {
    const annotated = annotatedUserLines[userIdx];
    userIdx += 1;
    const segments: Seg[] = annotated?.segments?.length ? annotated.segments : [{ text: line, type: null }];
    return renderTappableLine(segments, styles.userLineText);
  };
  const renderAiLine = (line: string) => renderTappableLine([{ text: line, type: null }], styles.aiLineText);

  return (
    <View style={styles.itBox} testID="interactive-transcript">
      {transcript.map((m, i) => (
        <View key={i} style={[styles.itBubble, m.role === "user" ? styles.itBubbleUser : styles.itBubbleAi]}>
          <Text style={[styles.itRole, m.role === "user" && styles.itRoleUser]}>
            {m.role === "user" ? "YOU" : "CUSTOMER"}
          </Text>
          {m.role === "user" ? renderUserLine(m.content) : renderAiLine(m.content)}
        </View>
      ))}

      <Modal visible={!!suggestionToast} transparent animationType="fade" onRequestClose={() => setSuggestionToast(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setSuggestionToast(null)}>
          <Pressable style={styles.suggestionCard} onPress={(e) => e.stopPropagation()}>
            <Text style={[styles.suggestionTag, suggestionToast?.type === "red" ? styles.suggestionTagRed : styles.suggestionTagYellow]}>
              {suggestionToast?.type === "red" ? "INCORRECT" : "BETTER PHRASE"}
            </Text>
            <Text style={styles.suggestionOriginal}>&ldquo;{suggestionToast?.original}&rdquo;</Text>
            <Feather name="arrow-down" size={16} color={colors.textTertiary} style={{ alignSelf: "center", marginVertical: 6 }} />
            <Text style={styles.suggestionFix}>&ldquo;{suggestionToast?.suggestion}&rdquo;</Text>
            <TouchableOpacity onPress={() => setSuggestionToast(null)} style={styles.suggestionClose}>
              <Text style={styles.suggestionCloseText}>Got it</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={!!wordModal} transparent animationType="fade" onRequestClose={() => setWordModal(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setWordModal(null)}>
          <Pressable style={styles.wordCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.wordHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.wordTitle}>{wordModal?.word}</Text>
                {!!wordModal?.phonetic && (
                  <Text style={styles.wordPhonetic} testID="word-phonetic">{wordModal.phonetic}</Text>
                )}
              </View>
              <TouchableOpacity onPress={() => wordModal && speakWord(wordModal.word)} style={styles.wordSpeakBtn} testID="speak-word">
                <Feather name="volume-2" size={16} color={colors.primaryFg} />
              </TouchableOpacity>
            </View>
            {wordModal?.loading ? (
              <ActivityIndicator color={colors.primary} style={{ marginVertical: 16 }} />
            ) : (
              <>
                <Text style={styles.wordSection}>MEANING</Text>
                <Text style={styles.wordMeaning}>{wordModal?.meaning}</Text>
                {!!wordModal?.example && (
                  <>
                    <Text style={styles.wordSection}>EXAMPLE</Text>
                    <Text style={styles.wordExample}>&ldquo;{wordModal.example}&rdquo;</Text>
                  </>
                )}
                {(wordModal?.synonyms?.length || 0) > 0 && (
                  <>
                    <Text style={styles.wordSection}>SYNONYMS</Text>
                    <View style={styles.synRow}>
                      {wordModal?.synonyms.map((s, i) => (
                        <TouchableOpacity key={i} style={styles.synChip} onPress={() => speakWord(s)}>
                          <Text style={styles.synText}>{s}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                )}
              </>
            )}
            <TouchableOpacity onPress={() => setWordModal(null)} style={styles.suggestionClose}>
              <Text style={styles.suggestionCloseText}>Close</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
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

  // Interactive transcript
  transcriptHint: { fontSize: 11, color: colors.textSecondary, lineHeight: 17, marginBottom: spacing.sm },
  itBox: { gap: spacing.sm },
  itBubble: { borderRadius: 14, padding: spacing.md },
  itBubbleUser: { backgroundColor: "#FFFBEB", borderLeftWidth: 3, borderLeftColor: "#F59E0B" },
  itBubbleAi: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  itRole: { fontSize: 9, fontWeight: "800", letterSpacing: 1.5, marginBottom: 4, color: colors.textTertiary },
  itRoleUser: { color: "#92400E" },
  userLineText: { fontSize: 14, lineHeight: 22, color: colors.textPrimary },
  aiLineText: { fontSize: 14, lineHeight: 22, color: colors.textPrimary },
  tapWord: { color: colors.textPrimary },
  segRed: { color: "#DC2626", textDecorationLine: "underline", textDecorationStyle: "solid", fontWeight: "700" },
  segYellow: { color: "#B45309", backgroundColor: "#FEF3C7", fontWeight: "600" },

  // Modals
  modalBackdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)", alignItems: "center", justifyContent: "center", padding: spacing.lg },
  suggestionCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: colors.background,
    borderRadius: 18,
    padding: spacing.lg,
    alignItems: "stretch",
  },
  suggestionTag: { alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 4, borderRadius: radii.pill, fontSize: 10, fontWeight: "800", letterSpacing: 1, marginBottom: spacing.md },
  suggestionTagRed: { backgroundColor: "#FEE2E2", color: "#991B1B" },
  suggestionTagYellow: { backgroundColor: "#FEF3C7", color: "#92400E" },
  suggestionOriginal: { fontSize: 15, fontStyle: "italic", color: colors.textSecondary, textAlign: "center" },
  suggestionFix: { fontSize: 17, fontWeight: "700", color: colors.accent, textAlign: "center" },
  suggestionClose: {
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: radii.button,
    marginTop: spacing.lg,
    alignItems: "center",
  },
  suggestionCloseText: { color: colors.primaryFg, fontWeight: "700" },
  wordCard: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: colors.background,
    borderRadius: 20,
    padding: spacing.lg,
  },
  wordHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.md },
  wordTitle: { fontSize: 24, fontWeight: "800", color: colors.textPrimary, textTransform: "lowercase" },
  wordPhonetic: { fontSize: 14, color: colors.textSecondary, marginTop: 2, fontStyle: "italic", fontFamily: "monospace" },
  wordSpeakBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  wordSection: { fontSize: 10, fontWeight: "800", letterSpacing: 1.5, color: colors.textTertiary, marginTop: spacing.md, marginBottom: 4 },
  wordMeaning: { fontSize: 14, lineHeight: 20, color: colors.textPrimary },
  wordExample: { fontSize: 13, lineHeight: 19, color: colors.textSecondary, fontStyle: "italic" },
  synRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  synChip: { paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colors.accentSubtle, borderRadius: radii.pill },
  synText: { fontSize: 13, color: colors.accent, fontWeight: "600" },
});
