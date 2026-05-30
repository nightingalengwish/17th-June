// Fluency Assessment runner — Phase 1 (Listening, Vocabulary, Grammar, Sentence Formation).
import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api, getGuestId } from "@/src/api";
import { playBase64Mp3 } from "@/src/audio";
import { colors, radii, spacing } from "@/src/theme";

type Section = "listening" | "vocabulary" | "grammar" | "sentence_formation";

interface Pack {
  listening: { index: number; audio_text: string; question: string }[];
  vocabulary: { index: number; stem: string; options: string[] }[];
  grammar: { index: number; stem: string; options: string[] }[];
  sentence_formation: { index: number; prompt: string; must_include: string[] }[];
}

const SECTION_ORDER: Section[] = ["listening", "vocabulary", "grammar", "sentence_formation"];
const SECTION_LABELS: Record<Section, string> = {
  listening: "Listening & Comprehension",
  vocabulary: "Vocabulary",
  grammar: "Grammar",
  sentence_formation: "Sentence Formation",
};
const SECTION_ICONS: Record<Section, any> = {
  listening: "headphones",
  vocabulary: "book-open",
  grammar: "check-circle",
  sentence_formation: "edit-3",
};

export default function FluencyAssessment() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [pack, setPack] = useState<Pack | null>(null);
  const [section, setSection] = useState<Section>("listening");
  const [qIndex, setQIndex] = useState(0); // index within current section
  const [submitting, setSubmitting] = useState(false);

  // Answers state, kept as arrays in the same order as the pack
  const [answers, setAnswers] = useState<{
    listening: string[];
    vocabulary: number[];
    grammar: number[];
    sentence_formation: string[];
  }>({
    listening: [],
    vocabulary: [],
    grammar: [],
    sentence_formation: [],
  });

  // Listening-specific UI state
  const [playsLeft, setPlaysLeft] = useState(3);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const audioCacheRef = useRef<Record<number, string>>({}); // listening idx -> audio_b64

  // ---- Initial load ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // We don't re-fetch the pack here because /fluency/start already returned it.
        // The intro screen pushed us via params; in case of a hard refresh we'd need
        // re-fetch but for now we treat the assessment as ephemeral state from start.
        // To avoid loss on refresh, we fetch fresh via the backend cache (start route).
        // But there's no "resume" endpoint that returns the safe pack; for resilience,
        // store the pack in memory on the intro screen and pass via global? Simpler:
        // refresh by calling start again would create a NEW assessment. Instead, gracefully
        // tell the user to restart if they refresh.
        // → We will rely on the intro flow.
        // Hydrate from session storage if available
        const cached = (globalThis as any).__fluency_pack as Pack | undefined;
        if (cached) {
          if (!cancelled) {
            setPack(cached);
            setAnswers({
              listening: Array(cached.listening.length).fill(""),
              vocabulary: Array(cached.vocabulary.length).fill(-1),
              grammar: Array(cached.grammar.length).fill(-1),
              sentence_formation: Array(cached.sentence_formation.length).fill(""),
            });
            setLoading(false);
          }
          return;
        }
        // No cached pack — refetch via start (creates a new id, but we replace the URL)
        const guestId = await getGuestId();
        const fresh = await api.fluencyStart(guestId);
        (globalThis as any).__fluency_pack = fresh.pack as Pack;
        if (!cancelled) {
          setPack(fresh.pack as Pack);
          setAnswers({
            listening: Array(fresh.pack.listening.length).fill(""),
            vocabulary: Array(fresh.pack.vocabulary.length).fill(-1),
            grammar: Array(fresh.pack.grammar.length).fill(-1),
            sentence_formation: Array(fresh.pack.sentence_formation.length).fill(""),
          });
          router.replace({ pathname: "/fluency/assessment", params: { id: fresh.assessment_id } });
          setLoading(false);
        }
      } catch (e: any) {
        console.warn("Assessment load failed", e?.message);
        Alert.alert("Error", "Could not load assessment. Please try again.");
        router.back();
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reset plays-left when listening question changes
  useEffect(() => {
    if (section === "listening") setPlaysLeft(3);
  }, [section, qIndex]);

  // ---- Helpers ----
  const totalQuestions =
    (pack?.listening.length ?? 0) +
    (pack?.vocabulary.length ?? 0) +
    (pack?.grammar.length ?? 0) +
    (pack?.sentence_formation.length ?? 0);

  const answeredSoFar = (() => {
    if (!pack) return 0;
    let count = 0;
    for (const s of SECTION_ORDER) {
      if (s === section) {
        count += qIndex;
        break;
      }
      count += pack[s].length;
    }
    return count;
  })();

  const currentSectionItems = pack ? pack[section] : [];
  const currentItem: any = currentSectionItems[qIndex];

  const playListeningClip = useCallback(async () => {
    if (!pack) return;
    if (playsLeft <= 0) return;
    setLoadingAudio(true);
    try {
      let b64 = audioCacheRef.current[qIndex];
      if (!b64) {
        const audio = await api.sayWord(pack.listening[qIndex].audio_text);
        b64 = audio.audio_b64;
        audioCacheRef.current[qIndex] = b64;
      }
      await playBase64Mp3(b64);
      setPlaysLeft((p) => p - 1);
    } catch (e: any) {
      console.warn("Listen play failed", e?.message);
      Alert.alert("Audio Error", "Could not play this clip. Please try again.");
    } finally {
      setLoadingAudio(false);
    }
  }, [pack, qIndex, playsLeft]);

  const isCurrentAnswered = (): boolean => {
    if (!pack) return false;
    if (section === "listening") {
      return (answers.listening[qIndex] || "").trim().length > 0;
    }
    if (section === "sentence_formation") {
      return (answers.sentence_formation[qIndex] || "").trim().length > 3;
    }
    if (section === "vocabulary") return answers.vocabulary[qIndex] >= 0;
    if (section === "grammar") return answers.grammar[qIndex] >= 0;
    return false;
  };

  const goNext = async () => {
    if (!pack) return;
    if (!isCurrentAnswered()) {
      Alert.alert("Please answer first", "You need to answer this question before continuing.");
      return;
    }
    // last item in section?
    if (qIndex + 1 < currentSectionItems.length) {
      setQIndex((i) => i + 1);
      return;
    }
    const sIdx = SECTION_ORDER.indexOf(section);
    if (sIdx + 1 < SECTION_ORDER.length) {
      setSection(SECTION_ORDER[sIdx + 1]);
      setQIndex(0);
      return;
    }
    // FINAL submission
    await submitAll();
  };

  const goBack = () => {
    if (qIndex > 0) {
      setQIndex((i) => i - 1);
      return;
    }
    const sIdx = SECTION_ORDER.indexOf(section);
    if (sIdx > 0) {
      const prevSec = SECTION_ORDER[sIdx - 1];
      setSection(prevSec);
      setQIndex((pack?.[prevSec]?.length ?? 1) - 1);
    }
  };

  const submitAll = async () => {
    if (!id) return;
    setSubmitting(true);
    try {
      const guestId = await getGuestId();
      const result = await api.fluencyComplete(String(id), guestId, answers);
      // Clear cached pack so a new attempt re-fetches
      delete (globalThis as any).__fluency_pack;
      router.replace({
        pathname: "/fluency/result/[id]",
        params: { id: result.assessment_id || String(id) },
      });
    } catch (e: any) {
      console.warn("Submit failed", e?.message);
      Alert.alert("Submission failed", "Please try again in a moment.");
    } finally {
      setSubmitting(false);
    }
  };

  const onQuit = () => {
    Alert.alert(
      "Quit assessment?",
      "Your answers will be discarded.",
      [
        { text: "Continue", style: "cancel" },
        {
          text: "Quit",
          style: "destructive",
          onPress: () => {
            delete (globalThis as any).__fluency_pack;
            router.replace("/fluency");
          },
        },
      ],
    );
  };

  // ---- Render ----
  if (loading || !pack) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.loaderText}>Preparing your assessment…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (submitting) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.loaderText}>Grading your answers… this can take ~10s.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const progressPct = Math.round(((answeredSoFar + (isCurrentAnswered() ? 1 : 0)) / totalQuestions) * 100);

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        {/* Header */}
        <View style={styles.headerRow}>
          <TouchableOpacity style={styles.headerBtn} onPress={onQuit} testID="quit-fluency">
            <Feather name="x" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={styles.headerOverline}>{SECTION_LABELS[section]}</Text>
            <Text style={styles.headerSub}>
              Question {answeredSoFar + 1} of {totalQuestions}
            </Text>
          </View>
          <View style={styles.headerBtn} />
        </View>

        {/* Progress bar */}
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Section icon + chip */}
          <View style={styles.sectionChipRow}>
            <View style={styles.sectionChip}>
              <Feather name={SECTION_ICONS[section]} size={14} color={colors.accent} />
              <Text style={styles.sectionChipText}>{SECTION_LABELS[section].toUpperCase()}</Text>
            </View>
          </View>

          {/* ---- LISTENING ---- */}
          {section === "listening" && (
            <View>
              <Text style={styles.qPrompt}>Listen and answer in your own words.</Text>
              <TouchableOpacity
                style={[styles.playBtn, (playsLeft <= 0 || loadingAudio) && { opacity: 0.6 }]}
                onPress={playListeningClip}
                disabled={playsLeft <= 0 || loadingAudio}
                testID="play-listen-clip"
              >
                {loadingAudio ? (
                  <ActivityIndicator color={colors.primaryFg} />
                ) : (
                  <>
                    <Feather name="play" size={20} color={colors.primaryFg} />
                    <Text style={styles.playBtnText}>
                      Play Audio Clip ({playsLeft}/3 plays left)
                    </Text>
                  </>
                )}
              </TouchableOpacity>
              <Text style={styles.helperHint}>You can replay the clip up to 3 times.</Text>

              <Text style={styles.qLabel}>{currentItem.question}</Text>
              <TextInput
                style={styles.textArea}
                placeholder="Type your answer here…"
                placeholderTextColor={colors.textTertiary}
                multiline
                numberOfLines={4}
                value={answers.listening[qIndex] || ""}
                onChangeText={(t) =>
                  setAnswers((prev) => {
                    const arr = [...prev.listening];
                    arr[qIndex] = t;
                    return { ...prev, listening: arr };
                  })
                }
                testID="listening-input"
              />
            </View>
          )}

          {/* ---- VOCABULARY / GRAMMAR (MCQ) ---- */}
          {(section === "vocabulary" || section === "grammar") && (
            <View>
              <Text style={styles.qLabel}>{currentItem.stem}</Text>
              <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
                {currentItem.options.map((opt: string, oi: number) => {
                  const selected =
                    (section === "vocabulary" ? answers.vocabulary[qIndex] : answers.grammar[qIndex]) === oi;
                  return (
                    <TouchableOpacity
                      key={oi}
                      style={[styles.option, selected && styles.optionSelected]}
                      onPress={() =>
                        setAnswers((prev) => {
                          if (section === "vocabulary") {
                            const arr = [...prev.vocabulary];
                            arr[qIndex] = oi;
                            return { ...prev, vocabulary: arr };
                          }
                          const arr = [...prev.grammar];
                          arr[qIndex] = oi;
                          return { ...prev, grammar: arr };
                        })
                      }
                      testID={`mcq-${section}-${oi}`}
                    >
                      <View style={[styles.optionMarker, selected && styles.optionMarkerSelected]}>
                        <Text style={[styles.optionMarkerLetter, selected && { color: colors.primaryFg }]}>
                          {String.fromCharCode(65 + oi)}
                        </Text>
                      </View>
                      <Text style={[styles.optionText, selected && styles.optionTextSelected]}>{opt}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {/* ---- SENTENCE FORMATION ---- */}
          {section === "sentence_formation" && (
            <View>
              <Text style={styles.qPrompt}>Write 1 natural English sentence for this situation:</Text>
              <View style={styles.promptCard}>
                <Text style={styles.promptText}>{currentItem.prompt}</Text>
                {currentItem.must_include?.length > 0 && (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
                    {currentItem.must_include.map((tag: string, i: number) => (
                      <View key={i} style={styles.tagPill}>
                        <Text style={styles.tagPillText}>{tag}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
              <TextInput
                style={styles.textArea}
                placeholder="Write your sentence here…"
                placeholderTextColor={colors.textTertiary}
                multiline
                numberOfLines={4}
                value={answers.sentence_formation[qIndex] || ""}
                onChangeText={(t) =>
                  setAnswers((prev) => {
                    const arr = [...prev.sentence_formation];
                    arr[qIndex] = t;
                    return { ...prev, sentence_formation: arr };
                  })
                }
                testID="sentence-input"
              />
            </View>
          )}
        </ScrollView>

        {/* Footer nav */}
        <View style={styles.footer}>
          {answeredSoFar > 0 ? (
            <TouchableOpacity style={styles.backBtn} onPress={goBack} testID="prev-question">
              <Feather name="chevron-left" size={18} color={colors.textPrimary} />
              <Text style={styles.backBtnText}>Back</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          <TouchableOpacity
            style={[
              styles.nextBtn,
              !isCurrentAnswered() && { opacity: 0.5 },
            ]}
            onPress={goNext}
            disabled={!isCurrentAnswered()}
            testID="next-question"
          >
            <Text style={styles.nextBtnText}>
              {answeredSoFar + 1 === totalQuestions ? "Submit Assessment" : "Next"}
            </Text>
            <Feather
              name={answeredSoFar + 1 === totalQuestions ? "check" : "chevron-right"}
              size={18}
              color={colors.primaryFg}
            />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  loaderText: { color: colors.textSecondary, fontSize: 13 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  headerBtn: {
    width: 36, height: 36, alignItems: "center", justifyContent: "center",
    borderRadius: radii.button, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border,
  },
  headerOverline: { fontSize: 13, fontWeight: "700", color: colors.textPrimary },
  headerSub: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  progressTrack: {
    height: 4,
    backgroundColor: colors.surfaceAlt,
    marginHorizontal: spacing.lg,
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: { height: 4, backgroundColor: colors.accent, borderRadius: 999 },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
  sectionChipRow: { flexDirection: "row", marginBottom: spacing.md },
  sectionChip: {
    flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: colors.accentSubtle,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999,
  },
  sectionChipText: { fontSize: 10, fontWeight: "800", color: colors.accent, letterSpacing: 1 },

  qPrompt: { fontSize: 13, color: colors.textSecondary, marginBottom: spacing.md },
  qLabel: { fontSize: 18, fontWeight: "600", color: colors.textPrimary, lineHeight: 26, marginTop: spacing.md },
  textArea: {
    backgroundColor: colors.surface,
    borderRadius: radii.input,
    borderColor: colors.border, borderWidth: 1,
    padding: spacing.md,
    fontSize: 15,
    color: colors.textPrimary,
    minHeight: 100,
    textAlignVertical: "top",
    marginTop: spacing.md,
  },

  playBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingVertical: 14,
  },
  playBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 14 },
  helperHint: { fontSize: 11, color: colors.textTertiary, marginTop: 6, textAlign: "center" },

  option: {
    flexDirection: "row", alignItems: "center", gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.button,
    padding: spacing.md,
    borderWidth: 1, borderColor: colors.border,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: "#F8FAFC" },
  optionMarker: {
    width: 28, height: 28, borderRadius: 999,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center", justifyContent: "center",
    borderWidth: 1, borderColor: colors.border,
  },
  optionMarkerSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionMarkerLetter: { fontWeight: "800", color: colors.textPrimary, fontSize: 12 },
  optionText: { flex: 1, color: colors.textPrimary, fontSize: 14, fontWeight: "500" },
  optionTextSelected: { color: colors.textPrimary },

  promptCard: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.input,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  promptText: { fontSize: 16, fontWeight: "600", color: colors.textPrimary, lineHeight: 22 },
  tagPill: {
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingHorizontal: 8, paddingVertical: 3,
    borderWidth: 1, borderColor: colors.border,
  },
  tagPillText: { fontSize: 10, color: colors.textSecondary, fontWeight: "700", letterSpacing: 0.5 },

  footer: {
    flexDirection: "row",
    padding: spacing.lg,
    gap: spacing.md,
    borderTopWidth: 1, borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  backBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: spacing.md, paddingVertical: 12,
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    borderColor: colors.border, borderWidth: 1,
  },
  backBtnText: { color: colors.textPrimary, fontWeight: "600", fontSize: 14 },
  nextBtn: {
    flex: 1,
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    backgroundColor: colors.primary,
    borderRadius: radii.button,
    paddingVertical: 14,
  },
  nextBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 14 },
});
