// Fluency Part B Call screen — one AI roleplay call (up to 10 min, push-to-talk).
import { Feather } from "@expo/vector-icons";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  useAudioRecorder,
} from "expo-audio";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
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

interface Scenario {
  idx: number;
  id: string;
  title: string;
  subtitle: string;
  user_role: string;
  ai_role: string;
  company: string;
  issue: string;
  instructions: string;
}

interface Msg {
  role: "user" | "assistant";
  content: string;
}

const TARGET_DURATION_SEC = 600; // 10 minutes
const MIN_COMPLETE_SEC = 300;    // 5 min to count as "completed"

export default function PartBCall() {
  const router = useRouter();
  const { call, id } = useLocalSearchParams<{ call: string; id: string }>();
  const callIdx = Number(call || "0");

  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [phase, setPhase] = useState<"loading" | "ready" | "listening" | "thinking" | "ai_speaking" | "ended">("loading");
  const [elapsed, setElapsed] = useState(0);
  const [ending, setEnding] = useState(false);
  const [summary, setSummary] = useState<any>(null);
  const [showCaptions, setShowCaptions] = useState(true);

  const startedAtRef = useRef<number>(Date.now());
  const tickRef = useRef<any>(null);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const permissionAskedRef = useRef(false);

  // ---- Load scenario ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const guestId = await getGuestId();
        const data = await api.fluencyPartbSetup(String(id), guestId);
        if (cancelled) return;
        const sc = data.scenarios[callIdx];
        if (!sc) throw new Error("Invalid call index");
        setScenario(sc);
        setPhase("ready");
      } catch (e: any) {
        console.warn("PartB call load failed", e?.message);
        Alert.alert("Error", "Could not load this call.");
        router.back();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [callIdx, id, router]);

  // ---- Timer ----
  useEffect(() => {
    startedAtRef.current = Date.now();
    tickRef.current = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
  }, []);

  const timeText = useMemo(() => {
    const remaining = Math.max(0, TARGET_DURATION_SEC - elapsed);
    const m = Math.floor(remaining / 60);
    const s = remaining % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  }, [elapsed]);

  const timeOverrun = elapsed >= TARGET_DURATION_SEC;
  const isMinReached = elapsed >= MIN_COMPLETE_SEC;

  // ---- Mic perms ----
  const ensureMicPermission = useCallback(async () => {
    // Always re-arm recording mode (TTS playback after each AI turn flips it to playback mode)
    try { await setNativeRecordingMode(); } catch (e) { console.warn("Set recording mode failed", e); }
    if (permissionAskedRef.current) return true;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Microphone needed", "Please enable mic access to take this call.");
        return false;
      }
      permissionAskedRef.current = true;
      return true;
    } catch (e) {
      console.warn("Mic permission failed", e);
      return false;
    }
  }, []);

  // ---- Push-to-talk ----
  const startRecording = useCallback(async () => {
    if (phase !== "ready") return;
    const ok = await ensureMicPermission();
    if (!ok) return;
    try {
      setPhase("listening");
      // Small settle delay so the prior recorder finalises cleanly between turns
      await new Promise((r) => setTimeout(r, 200));
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
    } catch (e: any) {
      console.warn("Rec start failed", e?.message);
      Alert.alert("Couldn't start mic", e?.message || "Try again.");
      setPhase("ready");
    }
  }, [audioRecorder, ensureMicPermission, phase]);

  const stopRecordingAndSend = useCallback(async () => {
    if (phase !== "listening") return;
    setPhase("thinking");
    try {
      try { await audioRecorder.stop(); } catch {}
      await setNativePlaybackMode();
      const uri = audioRecorder.uri;
      if (!uri) throw new Error("No recording captured.");
      const b64 = await uriToBase64(uri);
      const format = audioFormatForPlatform();
      const guestId = await getGuestId();
      const resp = await api.fluencyPartbTurn(String(id), callIdx, guestId, b64, format);
      setMessages((prev) => [
        ...prev,
        { role: "user", content: resp.user_transcript },
        { role: "assistant", content: resp.ai_text },
      ]);
      setPhase("ai_speaking");
      if (resp.ai_audio_b64) {
        await playBase64Mp3(resp.ai_audio_b64);
      }
      // Re-arm mic for the next turn immediately (defensive)
      try { await setNativeRecordingMode(); } catch {}
      setPhase("ready");
    } catch (e: any) {
      console.warn("Turn failed", e?.message);
      Alert.alert("Couldn't send your voice", e?.message || "Try again.");
      try { await setNativeRecordingMode(); } catch {}
      setPhase("ready");
    }
  }, [audioRecorder, phase, id, callIdx]);

  // ---- End call & grade ----
  const endCall = useCallback(async () => {
    if (ending) return;
    setEnding(true);
    setPhase("ended");
    if (tickRef.current) clearInterval(tickRef.current);
    try {
      const guestId = await getGuestId();
      const duration = Math.floor((Date.now() - startedAtRef.current) / 1000);
      const completed = duration >= MIN_COMPLETE_SEC;
      const res = await api.fluencyPartbEnd(String(id), callIdx, guestId, duration, completed);
      setSummary(res);
    } catch (e: any) {
      console.warn("End call failed", e?.message);
      Alert.alert("Couldn't grade the call", e?.message || "Please try again.");
      setEnding(false);
      setPhase("ready");
    }
  }, [ending, id, callIdx]);

  const promptEnd = () => {
    Alert.alert(
      isMinReached ? "End the call?" : "End early?",
      isMinReached
        ? "You'll be graded on what you've spoken so far."
        : `You've spoken for less than 5 minutes. Ending now will deduct 1 mark. Continue talking for at least ${Math.ceil((MIN_COMPLETE_SEC - elapsed) / 60)} more minute(s) to avoid the penalty.`,
      [
        { text: "Keep talking", style: "cancel" },
        { text: "End call", style: "destructive", onPress: endCall },
      ],
    );
  };

  // ---- Render ----
  if (phase === "loading" || !scenario) {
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
      {/* Header / Timer */}
      <View style={styles.header}>
        <TouchableOpacity onPress={promptEnd} style={styles.headerBtn}>
          <Feather name="x" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text style={styles.headerTitle}>{scenario.title}</Text>
          <Text style={styles.headerSub}>
            Call {callIdx + 1} of 3 · {scenario.company}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => setShowCaptions((v) => !v)}
          style={[styles.ccBtn, showCaptions && styles.ccBtnActive]}
          testID="cc-toggle"
        >
          <Text style={[styles.ccBtnText, showCaptions && { color: colors.primaryFg }]}>CC</Text>
        </TouchableOpacity>
        <View style={[styles.timer, timeOverrun && { backgroundColor: colors.warning }, isMinReached && !timeOverrun && { backgroundColor: colors.success }]}>
          <Feather name="clock" size={12} color={colors.primaryFg} />
          <Text style={styles.timerText}>{timeText}</Text>
        </View>
      </View>

      {/* Banner */}
      <View style={styles.banner}>
        <Text style={styles.bannerLabel}>SITUATION</Text>
        <Text style={styles.bannerText}>{scenario.issue}</Text>
        <View style={styles.bannerRow}>
          <Text style={styles.bannerRole}>You are: {scenario.user_role}</Text>
          <Text style={styles.bannerRole}>AI: {scenario.ai_role}</Text>
        </View>
      </View>

      {/* Transcript */}
      <ScrollView style={styles.transcript} contentContainerStyle={{ padding: spacing.md, gap: spacing.sm }}>
        {messages.length === 0 ? (
          <View style={styles.emptyState}>
            <Feather name="phone-incoming" size={20} color={colors.textTertiary} />
            <Text style={styles.emptyText}>Tap the mic to start speaking.</Text>
          </View>
        ) : (
          messages.map((m, i) => (
            <View
              key={i}
              style={[
                styles.bubble,
                m.role === "user" ? styles.bubbleUser : styles.bubbleAi,
              ]}
            >
              <Text style={[styles.bubbleLabel, m.role === "user" && { color: colors.primaryFg }]}>
                {m.role === "user" ? "YOU" : scenario.ai_role.toUpperCase()}
              </Text>
              <Text style={[styles.bubbleText, m.role === "user" && { color: colors.primaryFg }]}>
                {m.content}
              </Text>
            </View>
          ))
        )}
        {phase === "thinking" && (
          <View style={styles.indicator}>
            <ActivityIndicator color={colors.accent} size="small" />
            <Text style={styles.indicatorText}>AI is thinking…</Text>
          </View>
        )}
      </ScrollView>

      {/* Controls */}
      {showCaptions && messages.length > 0 && (
        <View style={styles.captionStrip}>
          <Text style={styles.captionLabel}>{messages[messages.length - 1].role === "assistant" ? scenario.ai_role.toUpperCase() : "YOU"}</Text>
          <Text style={styles.captionText} numberOfLines={3}>
            {messages[messages.length - 1].content}
          </Text>
        </View>
      )}
      <View style={styles.controls}>
        <TouchableOpacity
          style={[
            styles.micBtn,
            phase === "listening" && styles.micBtnRecording,
            (phase === "thinking" || phase === "ai_speaking") && { opacity: 0.5 },
          ]}
          onPress={phase === "listening" ? stopRecordingAndSend : startRecording}
          disabled={phase === "thinking" || phase === "ai_speaking" || phase === "ended"}
          testID="partb-mic"
        >
          {phase === "listening" ? (
            <Feather name="square" size={28} color={colors.primaryFg} />
          ) : (
            <Feather name="mic" size={28} color={colors.primaryFg} />
          )}
        </TouchableOpacity>
        <Text style={styles.micHint}>
          {phase === "ready"
            ? "Tap mic to speak"
            : phase === "listening"
              ? "Listening… tap to send"
              : phase === "thinking"
                ? "Processing…"
                : phase === "ai_speaking"
                  ? "AI is speaking…"
                  : "Call ended"}
        </Text>
        <TouchableOpacity style={styles.endBtn} onPress={promptEnd} disabled={ending} testID="end-call">
          <Feather name="phone-off" size={14} color={colors.danger} />
          <Text style={styles.endBtnText}>End Call</Text>
        </TouchableOpacity>
      </View>

      {/* Summary modal */}
      <Modal visible={!!summary} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalIconWrap}>
              <Feather
                name={summary?.completed ? "check-circle" : "alert-circle"}
                size={36}
                color={summary?.completed ? colors.success : colors.warning}
              />
            </View>
            <Text style={styles.modalTitle}>Call {callIdx + 1} · Graded</Text>
            <Text style={styles.modalScore}>
              {summary?.score} <Text style={styles.modalScoreMax}>/ {summary?.max}</Text>
            </Text>
            {!summary?.completed && (
              <Text style={styles.modalIncomplete}>
                Call ended early — 1 mark deducted.
              </Text>
            )}
            {summary?.note && <Text style={styles.modalNote}>{summary.note}</Text>}
            {summary?.skills && (
              <View style={styles.modalSkills}>
                {Object.entries(summary.skills).map(([k, v]) => (
                  <View key={k} style={styles.modalSkillRow}>
                    <Text style={styles.modalSkillLabel}>{labelForSkill(k)}</Text>
                    <Text style={styles.modalSkillValue}>{String(v)}%</Text>
                  </View>
                ))}
              </View>
            )}
            <TouchableOpacity
              style={styles.modalCta}
              onPress={() => {
                setSummary(null);
                router.replace({ pathname: "/fluency/partb", params: { id: String(id) } });
              }}
            >
              <Text style={styles.modalCtaText}>
                {callIdx < 2 ? "Continue to Next Call" : "View Final Result"}
              </Text>
              <Feather name="arrow-right" size={16} color={colors.primaryFg} />
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function labelForSkill(k: string): string {
  return ({
    listening: "Listening",
    vocabulary: "Vocabulary",
    sentence_formation: "Sentence Formation",
    grammar: "Grammar",
    pronunciation: "Pronunciation",
  } as any)[k] || k;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  headerBtn: {
    width: 36, height: 36, alignItems: "center", justifyContent: "center",
    borderRadius: radii.button, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border,
  },
  headerTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary },
  headerSub: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  timer: {
    flexDirection: "row", alignItems: "center", gap: 4,
    backgroundColor: colors.primary, paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 999,
  },
  timerText: { color: colors.primaryFg, fontWeight: "800", fontSize: 12, fontVariant: ["tabular-nums"] },
  ccBtn: {
    width: 38, height: 28, borderRadius: 8,
    backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border,
    alignItems: "center", justifyContent: "center", marginRight: 6,
  },
  ccBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  ccBtnText: { color: colors.textPrimary, fontWeight: "800", fontSize: 11, letterSpacing: 1 },
  captionStrip: {
    backgroundColor: "rgba(15,23,42,0.92)",
    paddingHorizontal: 16, paddingVertical: 10,
    marginHorizontal: spacing.md, marginBottom: 4,
    borderRadius: radii.input,
  },
  captionLabel: { color: "#94A3B8", fontSize: 10, fontWeight: "800", letterSpacing: 1, marginBottom: 2 },
  captionText: { color: "#FFFFFF", fontSize: 14, fontWeight: "500", lineHeight: 18 },
  banner: {
    backgroundColor: colors.accentSubtle,
    margin: spacing.md, padding: spacing.md, borderRadius: radii.card,
  },
  bannerLabel: { fontSize: 10, fontWeight: "800", color: colors.accent, letterSpacing: 1 },
  bannerText: { fontSize: 13, color: colors.textPrimary, marginTop: 4, lineHeight: 18 },
  bannerRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 8 },
  bannerRole: { fontSize: 11, color: colors.textSecondary, fontWeight: "600" },
  transcript: { flex: 1 },
  emptyState: { alignItems: "center", padding: spacing.xl, gap: 8 },
  emptyText: { color: colors.textTertiary, fontSize: 13 },
  bubble: {
    padding: spacing.md, borderRadius: radii.card,
    maxWidth: "86%",
  },
  bubbleUser: { alignSelf: "flex-end", backgroundColor: colors.primary },
  bubbleAi: { alignSelf: "flex-start", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  bubbleLabel: { fontSize: 10, fontWeight: "800", color: colors.textSecondary, letterSpacing: 1, marginBottom: 4 },
  bubbleText: { fontSize: 14, color: colors.textPrimary, lineHeight: 19 },
  indicator: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: spacing.md },
  indicatorText: { color: colors.textSecondary, fontSize: 12 },
  controls: {
    alignItems: "center", gap: spacing.sm,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
    borderTopWidth: 1, borderTopColor: colors.border,
  },
  micBtn: {
    width: 72, height: 72, borderRadius: 999,
    backgroundColor: colors.primary,
    alignItems: "center", justifyContent: "center",
  },
  micBtnRecording: { backgroundColor: colors.danger },
  micHint: { color: colors.textSecondary, fontSize: 12 },
  endBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999,
    borderWidth: 1, borderColor: colors.danger,
  },
  endBtnText: { color: colors.danger, fontWeight: "700", fontSize: 12 },
  modalBackdrop: {
    flex: 1, backgroundColor: "rgba(15,23,42,0.6)", alignItems: "center", justifyContent: "center", padding: spacing.lg,
  },
  modalCard: {
    width: "100%", maxWidth: 380,
    backgroundColor: "#FFFFFF", borderRadius: radii.card, padding: spacing.lg,
    alignItems: "center",
  },
  modalIconWrap: { marginBottom: 6 },
  modalTitle: { fontSize: 14, fontWeight: "700", color: colors.textSecondary, letterSpacing: 1 },
  modalScore: { fontSize: 56, fontWeight: "800", color: colors.textPrimary, lineHeight: 60, marginVertical: spacing.sm },
  modalScoreMax: { fontSize: 18, color: colors.textTertiary, fontWeight: "700" },
  modalIncomplete: { color: colors.warning, fontWeight: "700", fontSize: 12, marginBottom: 6 },
  modalNote: { color: colors.textSecondary, fontSize: 13, textAlign: "center", marginBottom: spacing.md, lineHeight: 18 },
  modalSkills: {
    width: "100%", backgroundColor: colors.surfaceAlt, borderRadius: radii.input,
    padding: spacing.md, gap: 4, marginBottom: spacing.md,
  },
  modalSkillRow: { flexDirection: "row", justifyContent: "space-between" },
  modalSkillLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: "600" },
  modalSkillValue: { color: colors.textPrimary, fontSize: 12, fontWeight: "800" },
  modalCta: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    backgroundColor: colors.primary, borderRadius: radii.button,
    paddingVertical: 14, paddingHorizontal: spacing.xl, alignSelf: "stretch",
  },
  modalCtaText: { color: colors.primaryFg, fontWeight: "700", fontSize: 14 },
});
