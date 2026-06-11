// Fluency Assessment runner — Phase 2 (Listening / Vocab / Grammar / Sentence Formation / Pronunciation).
import { Feather } from "@expo/vector-icons";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  useAudioRecorder,
} from "expo-audio";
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
import {
  audioFormatForPlatform,
  playBase64Mp3,
  setNativePlaybackMode,
  setNativeRecordingMode,
  uriToBase64,
} from "@/src/audio";
import { colors, radii, spacing } from "@/src/theme";
import { storage } from "@/src/utils/storage";

const PROGRESS_KEY = "engwish.fluency_progress";

type Section = "listening" | "vocabulary" | "grammar" | "sentence_formation" | "pronunciation";

interface Pack {
  listening: { index: number; audio_text: string; question: string; type?: "dictation" | "comprehension" }[];
  vocabulary: { index: number; stem: string; options: string[] }[];
  grammar: { index: number; stem: string; options: string[] }[];
  sentence_formation: { index: number; prompt: string; must_include: string[] }[];
}

const SECTION_ORDER: Section[] = ["listening", "vocabulary", "grammar", "sentence_formation", "pronunciation"];
const SECTION_LABELS: Record<Section, string> = {
  listening: "Listening & Comprehension",
  vocabulary: "Vocabulary",
  grammar: "Grammar",
  sentence_formation: "Sentence Formation",
  pronunciation: "Pronunciation",
};
const SECTION_ICONS: Record<Section, any> = {
  listening: "headphones",
  vocabulary: "book-open",
  grammar: "check-circle",
  sentence_formation: "edit-3",
  pronunciation: "mic",
};

const PRONUNCIATION_COUNT = 2;

export default function FluencyAssessment() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [pack, setPack] = useState<Pack | null>(null);
  const [pronParagraphs, setPronParagraphs] = useState<{ id: string; text: string }[]>([]);
  const [section, setSection] = useState<Section>("listening");
  const [qIndex, setQIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);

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

  // Pronunciation results: index -> { score (0|1|2), note, transcript }
  const [pronResults, setPronResults] = useState<Record<number, { score: number; note: string; transcript: string }>>({});

  // Listening-specific UI state
  const [playsLeft, setPlaysLeft] = useState(3);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const audioCacheRef = useRef<Record<number, string>>({});

  // Pronunciation recording state
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [recording, setRecording] = useState(false);
  const [pronGrading, setPronGrading] = useState(false);
  const permissionAskedRef = useRef(false);

  // ---- Initial load (with resume support) ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cached = (globalThis as any).__fluency_pack as Pack | undefined;
        let aid = String(id || "");
        let restoredAnswers: any = null;
        let restoredPron: any = null;
        let restoredSection: Section | null = null;
        let restoredQIndex: number | null = null;
        let restoredPack: Pack | null = null;

        // 1. Try AsyncStorage resume (only if matching assessment id)
        const saved = await storage.getItem<any>(PROGRESS_KEY, null as any);
        if (saved && saved.assessment_id && (saved.assessment_id === aid || !aid)) {
          aid = saved.assessment_id;
          restoredPack = saved.pack;
          restoredAnswers = saved.answers;
          restoredPron = saved.pronResults;
          restoredSection = saved.section as Section;
          restoredQIndex = typeof saved.qIndex === "number" ? saved.qIndex : 0;
          if (!aid) {
            router.replace({ pathname: "/fluency/assessment", params: { id: aid } });
          }
        }

        const finalisePack = (p: Pack, ans?: any, pron?: any, sec?: Section, qi?: number) => {
          setPack(p);
          setAnswers(
            ans || {
              listening: Array(p.listening.length).fill(""),
              vocabulary: Array(p.vocabulary.length).fill(-1),
              grammar: Array(p.grammar.length).fill(-1),
              sentence_formation: Array(p.sentence_formation.length).fill(""),
            },
          );
          if (pron) setPronResults(pron);
          if (sec) setSection(sec);
          if (typeof qi === "number") setQIndex(qi);
        };

        if (restoredPack) {
          if (cancelled) return;
          finalisePack(restoredPack, restoredAnswers, restoredPron, restoredSection || "listening", restoredQIndex ?? 0);
        } else if (cached) {
          if (cancelled) return;
          finalisePack(cached);
        } else {
          // Fresh start
          const guestId = await getGuestId();
          const fresh = await api.fluencyStart(guestId);
          (globalThis as any).__fluency_pack = fresh.pack as Pack;
          if (cancelled) return;
          finalisePack(fresh.pack as Pack);
          aid = fresh.assessment_id;
          router.replace({ pathname: "/fluency/assessment", params: { id: aid } });
        }

        // Pronunciation paragraphs in parallel
        try {
          const guestId = await getGuestId();
          const pr = await api.fluencyPronunciationParagraphs(aid, guestId);
          if (!cancelled) setPronParagraphs(pr.paragraphs);
        } catch (e: any) {
          console.warn("Pronunciation paragraphs load failed", e?.message);
        }
        if (!cancelled) setLoading(false);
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

  // ---- Auto-save progress to AsyncStorage ----
  useEffect(() => {
    if (!pack || !id) return;
    const t = setTimeout(() => {
      storage
        .setItem(PROGRESS_KEY, {
          assessment_id: String(id),
          pack,
          answers,
          pronResults,
          section,
          qIndex,
          updated_at: new Date().toISOString(),
        })
        .catch(() => {});
    }, 350);
    return () => clearTimeout(t);
  }, [pack, id, answers, pronResults, section, qIndex]);

  useEffect(() => {
    if (section === "listening") setPlaysLeft(3);
    // Reset any stale recording state when navigating to a new question (fixes Q20 mic bug)
    if (section === "pronunciation") {
      setRecording(false);
      setPronGrading(false);
    }
  }, [section, qIndex]);

  // ---- Counts ----
  const sectionCount = (s: Section): number => {
    if (!pack) return 0;
    if (s === "pronunciation") return PRONUNCIATION_COUNT;
    return pack[s].length;
  };

  const totalQuestions =
    (pack?.listening.length ?? 0) +
    (pack?.vocabulary.length ?? 0) +
    (pack?.grammar.length ?? 0) +
    (pack?.sentence_formation.length ?? 0) +
    PRONUNCIATION_COUNT;

  const answeredSoFar = (() => {
    if (!pack) return 0;
    let count = 0;
    for (const s of SECTION_ORDER) {
      if (s === section) {
        count += qIndex;
        break;
      }
      count += sectionCount(s);
    }
    return count;
  })();

  const currentItem: any = (() => {
    if (!pack) return null;
    if (section === "pronunciation") return pronParagraphs[qIndex] || null;
    return pack[section][qIndex];
  })();

  // ---- Helpers ----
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

  // ---- Mic perms ----
  const ensureMicPermission = useCallback(async () => {
    // Always re-arm recording mode (after grading, mode may be playback)
    try {
      await setNativeRecordingMode();
    } catch (e) {
      console.warn("Set recording mode failed", e);
    }
    if (permissionAskedRef.current) return true;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          "Microphone permission needed",
          "Please enable microphone access to complete the pronunciation section.",
        );
        return false;
      }
      permissionAskedRef.current = true;
      return true;
    } catch (e) {
      console.warn("Mic permission failed", e);
      return false;
    }
  }, []);

  const startRecording = useCallback(async () => {
    const ok = await ensureMicPermission();
    if (!ok) return;
    try {
      setRecording(true);
      // Small settle delay so the prior recorder finalises cleanly (fixes Q20 mic on web/native)
      await new Promise((r) => setTimeout(r, 250));
      // Belt-and-braces: re-arm recording mode in case it slipped to playback after grading Q19
      try { await setNativeRecordingMode(); } catch {}
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
    } catch (e: any) {
      console.warn("Recording start failed", e?.message);
      Alert.alert("Couldn't start microphone", "Please allow mic access and try again.");
      setRecording(false);
    }
  }, [audioRecorder, ensureMicPermission]);

  const stopAndGradePronunciation = useCallback(async () => {
    if (!recording) return;
    setRecording(false);
    setPronGrading(true);
    try {
      await audioRecorder.stop();
      await setNativePlaybackMode();
      const uri = audioRecorder.uri;
      if (!uri) throw new Error("No recording captured.");
      const b64 = await uriToBase64(uri);
      const format = audioFormatForPlatform();
      const guestId = await getGuestId();
      const resp = await api.fluencyPronunciationSubmit(String(id), qIndex, guestId, b64, format);
      setPronResults((p) => ({
        ...p,
        [qIndex]: { score: resp.score, note: resp.note, transcript: resp.transcript },
      }));
    } catch (e: any) {
      console.warn("Pron grading failed", e?.message);
      Alert.alert("Submission failed", e?.message || "Please try again.");
    } finally {
      setPronGrading(false);
    }
  }, [audioRecorder, recording, qIndex, id]);

  const isCurrentAnswered = (): boolean => {
    if (!pack) return false;
    if (section === "listening") return (answers.listening[qIndex] || "").trim().length > 0;
    if (section === "sentence_formation") return (answers.sentence_formation[qIndex] || "").trim().length > 3;
    if (section === "vocabulary") return answers.vocabulary[qIndex] >= 0;
    if (section === "grammar") return answers.grammar[qIndex] >= 0;
    if (section === "pronunciation") return pronResults[qIndex] !== undefined;
    return false;
  };

  const goNext = async () => {
    if (!pack) return;
    if (!isCurrentAnswered()) {
      Alert.alert("Please answer first", "You need to complete this question before continuing.");
      return;
    }
    if (qIndex + 1 < sectionCount(section)) {
      setQIndex((i) => i + 1);
      return;
    }
    const sIdx = SECTION_ORDER.indexOf(section);
    if (sIdx + 1 < SECTION_ORDER.length) {
      setSection(SECTION_ORDER[sIdx + 1]);
      setQIndex(0);
      return;
    }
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
      setQIndex(sectionCount(prevSec) - 1);
    }
  };

  const submitAll = async () => {
    if (!id) return;
    setSubmitting(true);
    try {
      const guestId = await getGuestId();
      await api.fluencyComplete(String(id), guestId, answers);
      delete (globalThis as any).__fluency_pack;
      await storage.removeItem(PROGRESS_KEY).catch(() => {});
      router.replace({
        pathname: "/fluency/partb",
        params: { id: String(id) },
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
      "Exit assessment?",
      "Your progress will be saved. You can resume from where you left off.",
      [
        { text: "Keep going", style: "cancel" },
        {
          text: "Save & Exit",
          onPress: () => {
            // progress already auto-saved; just navigate away
            router.replace("/fluency");
          },
        },
        {
          text: "Discard",
          style: "destructive",
          onPress: async () => {
            delete (globalThis as any).__fluency_pack;
            await storage.removeItem(PROGRESS_KEY).catch(() => {});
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
          <Text style={styles.loaderText}>Grading Part A… this can take ~10s.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const progressPct = Math.round(((answeredSoFar + (isCurrentAnswered() ? 1 : 0)) / totalQuestions) * 100);
  const pronCurrentResult = pronResults[qIndex];

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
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
          <View style={styles.sectionChipRow}>
            <View style={styles.sectionChip}>
              <Feather name={SECTION_ICONS[section]} size={14} color={colors.accent} />
              <Text style={styles.sectionChipText}>{SECTION_LABELS[section].toUpperCase()}</Text>
            </View>
          </View>

          {/* ---- LISTENING ---- */}
          {section === "listening" && (
            <View>
              {currentItem?.type === "dictation" ? (
                <>
                  <View style={styles.listeningTypeBadge}>
                    <Feather name="edit-2" size={11} color={colors.accent} />
                    <Text style={styles.listeningTypeBadgeText}>DICTATION</Text>
                  </View>
                  <Text style={styles.qPrompt}>
                    Listen carefully and write what the speaker says, <Text style={{ fontWeight: "800" }}>word for word</Text>.
                  </Text>
                </>
              ) : (
                <>
                  <View style={[styles.listeningTypeBadge, { backgroundColor: "#EDE9FE" }]}>
                    <Feather name="message-circle" size={11} color="#7C3AED" />
                    <Text style={[styles.listeningTypeBadgeText, { color: "#7C3AED" }]}>COMPREHENSION</Text>
                  </View>
                  <Text style={styles.qPrompt}>
                    Listen and write <Text style={{ fontWeight: "800" }}>what the speaker is trying to say</Text> in your own words.
                  </Text>
                </>
              )}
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
                    <Text style={styles.playBtnText}>Play Audio Clip ({playsLeft}/3 plays left)</Text>
                  </>
                )}
              </TouchableOpacity>
              <Text style={styles.helperHint}>You can replay the clip up to 3 times.</Text>
              {currentItem?.type === "comprehension" && (
                <Text style={styles.qLabel}>{currentItem.question}</Text>
              )}
              <TextInput
                style={styles.textArea}
                placeholder={
                  currentItem?.type === "dictation"
                    ? "Type exactly what you heard…"
                    : "Explain what the speaker means…"
                }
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
                      <Text style={styles.optionText}>{opt}</Text>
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

          {/* ---- PRONUNCIATION ---- */}
          {section === "pronunciation" && (
            <View>
              <Text style={styles.qPrompt}>Read this paragraph aloud, clearly and at a natural pace.</Text>
              {currentItem ? (
                <View style={styles.paragraphCard}>
                  <Text style={styles.paragraphText}>{currentItem.text}</Text>
                </View>
              ) : (
                <Text style={styles.muted}>Loading paragraph…</Text>
              )}

              {pronCurrentResult ? (
                <View style={styles.pronResultCard}>
                  <View style={styles.pronResultRow}>
                    <Feather
                      name={pronCurrentResult.score === 2 ? "check-circle" : pronCurrentResult.score === 1 ? "alert-circle" : "x-circle"}
                      size={22}
                      color={pronCurrentResult.score === 2 ? colors.success : pronCurrentResult.score === 1 ? colors.warning : colors.danger}
                    />
                    <Text style={styles.pronResultLabel}>
                      Recorded · {pronCurrentResult.score === 2 ? "Clear" : pronCurrentResult.score === 1 ? "Mostly clear" : "Unclear"}
                    </Text>
                  </View>
                  {pronCurrentResult.note ? (
                    <Text style={styles.pronResultNote}>{pronCurrentResult.note}</Text>
                  ) : null}
                  {pronCurrentResult.transcript ? (
                    <View style={styles.transcriptBox}>
                      <Text style={styles.transcriptLabel}>What we heard:</Text>
                      <Text style={styles.transcriptText}>{pronCurrentResult.transcript}</Text>
                    </View>
                  ) : null}
                  <TouchableOpacity
                    style={styles.recordAgainBtn}
                    onPress={() => {
                      setPronResults((p) => {
                        const np = { ...p };
                        delete np[qIndex];
                        return np;
                      });
                    }}
                    testID="record-again"
                  >
                    <Feather name="refresh-cw" size={14} color={colors.textPrimary} />
                    <Text style={styles.recordAgainText}>Record Again</Text>
                  </TouchableOpacity>
                </View>
              ) : pronGrading ? (
                <View style={styles.recordBtnDisabled}>
                  <ActivityIndicator color={colors.primaryFg} />
                  <Text style={styles.recordBtnText}>Grading your speech…</Text>
                </View>
              ) : recording ? (
                <TouchableOpacity
                  style={[styles.recordBtn, { backgroundColor: colors.danger }]}
                  onPress={stopAndGradePronunciation}
                  testID="stop-recording"
                >
                  <View style={styles.recordPulse} />
                  <Text style={styles.recordBtnText}>Stop & Submit</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.recordBtn}
                  onPress={startRecording}
                  disabled={!currentItem}
                  testID="start-recording"
                >
                  <Feather name="mic" size={22} color={colors.primaryFg} />
                  <Text style={styles.recordBtnText}>Tap to Record</Text>
                </TouchableOpacity>
              )}
              <Text style={styles.helperHint}>
                Speak naturally. Regional accents are fine — we only check clarity.
              </Text>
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
            style={[styles.nextBtn, !isCurrentAnswered() && { opacity: 0.5 }]}
            onPress={goNext}
            disabled={!isCurrentAnswered()}
            testID="next-question"
          >
            <Text style={styles.nextBtnText}>
              {answeredSoFar + 1 === totalQuestions ? "Continue to Part B" : "Next"}
            </Text>
            <Feather
              name={answeredSoFar + 1 === totalQuestions ? "phone-call" : "chevron-right"}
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
  muted: { color: colors.textTertiary, marginTop: spacing.md },
  headerRow: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm, paddingBottom: spacing.sm,
  },
  headerBtn: {
    width: 36, height: 36, alignItems: "center", justifyContent: "center",
    borderRadius: radii.button, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border,
  },
  headerOverline: { fontSize: 13, fontWeight: "700", color: colors.textPrimary },
  headerSub: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  progressTrack: {
    height: 4, backgroundColor: colors.surfaceAlt,
    marginHorizontal: spacing.lg, borderRadius: 999, overflow: "hidden",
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
  listeningTypeBadge: {
    flexDirection: "row", alignItems: "center", gap: 5,
    backgroundColor: colors.accentSubtle,
    paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 999, alignSelf: "flex-start",
    marginBottom: spacing.sm,
  },
  listeningTypeBadgeText: { fontSize: 10, fontWeight: "800", color: colors.accent, letterSpacing: 1 },
  qLabel: { fontSize: 18, fontWeight: "600", color: colors.textPrimary, lineHeight: 26, marginTop: spacing.md },
  textArea: {
    backgroundColor: colors.surface, borderRadius: radii.input,
    borderColor: colors.border, borderWidth: 1,
    padding: spacing.md, fontSize: 15, color: colors.textPrimary,
    minHeight: 100, textAlignVertical: "top", marginTop: spacing.md,
  },

  playBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm,
    backgroundColor: colors.primary, borderRadius: radii.button, paddingVertical: 14,
  },
  playBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 14 },
  helperHint: { fontSize: 11, color: colors.textTertiary, marginTop: 6, textAlign: "center" },

  option: {
    flexDirection: "row", alignItems: "center", gap: spacing.md,
    backgroundColor: colors.surface, borderRadius: radii.button,
    padding: spacing.md, borderWidth: 1, borderColor: colors.border,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: "#F8FAFC" },
  optionMarker: {
    width: 28, height: 28, borderRadius: 999, backgroundColor: colors.surfaceAlt,
    alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border,
  },
  optionMarkerSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionMarkerLetter: { fontWeight: "800", color: colors.textPrimary, fontSize: 12 },
  optionText: { flex: 1, color: colors.textPrimary, fontSize: 14, fontWeight: "500" },

  promptCard: {
    backgroundColor: colors.surfaceAlt, borderRadius: radii.input,
    padding: spacing.md, marginTop: spacing.md,
  },
  promptText: { fontSize: 16, fontWeight: "600", color: colors.textPrimary, lineHeight: 22 },
  tagPill: {
    backgroundColor: "#FFFFFF", borderRadius: 999,
    paddingHorizontal: 8, paddingVertical: 3,
    borderWidth: 1, borderColor: colors.border,
  },
  tagPillText: { fontSize: 10, color: colors.textSecondary, fontWeight: "700", letterSpacing: 0.5 },

  // Pronunciation
  paragraphCard: {
    backgroundColor: colors.primary,
    borderRadius: radii.card,
    padding: spacing.lg,
    marginTop: spacing.md, marginBottom: spacing.md,
  },
  paragraphText: { fontSize: 17, lineHeight: 26, color: colors.primaryFg, fontWeight: "500" },
  recordBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.md,
    backgroundColor: colors.accent, borderRadius: radii.button, paddingVertical: 18,
    marginTop: spacing.sm,
  },
  recordBtnDisabled: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.md,
    backgroundColor: colors.textTertiary, borderRadius: radii.button, paddingVertical: 18,
    marginTop: spacing.sm,
  },
  recordBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 15 },
  recordPulse: {
    width: 14, height: 14, borderRadius: 999, backgroundColor: "#FECACA",
  },
  pronResultCard: {
    backgroundColor: colors.surface, borderRadius: radii.card,
    borderColor: colors.border, borderWidth: 1,
    padding: spacing.md, marginTop: spacing.md,
  },
  pronResultRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  pronResultLabel: { fontSize: 15, fontWeight: "700", color: colors.textPrimary },
  pronResultNote: { fontSize: 13, color: colors.textSecondary, marginTop: 6 },
  transcriptBox: {
    marginTop: spacing.sm, padding: spacing.sm,
    backgroundColor: colors.surfaceAlt, borderRadius: radii.input,
  },
  transcriptLabel: { fontSize: 10, fontWeight: "800", color: colors.textSecondary, letterSpacing: 1, marginBottom: 2 },
  transcriptText: { fontSize: 13, color: colors.textPrimary, fontStyle: "italic" },
  recordAgainBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    marginTop: spacing.md, padding: 10, borderRadius: radii.button,
    backgroundColor: colors.surfaceAlt, alignSelf: "center",
  },
  recordAgainText: { color: colors.textPrimary, fontWeight: "600", fontSize: 12 },

  footer: {
    flexDirection: "row", padding: spacing.lg, gap: spacing.md,
    borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.background,
  },
  backBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: spacing.md, paddingVertical: 12, borderRadius: radii.button,
    backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1,
  },
  backBtnText: { color: colors.textPrimary, fontWeight: "600", fontSize: 14 },
  nextBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    backgroundColor: colors.primary, borderRadius: radii.button, paddingVertical: 14,
  },
  nextBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 14 },
});
