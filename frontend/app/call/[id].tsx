import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { api, getGuestId } from "@/src/api";
import { audioFormatForPlatform, playBase64Mp3, uriToBase64 } from "@/src/audio";
import { categoryColors, colors, difficultyColor, radii, spacing } from "@/src/theme";

type Msg = { role: "user" | "assistant"; content: string; ts?: string };

export default function CallScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [scenario, setScenario] = useState<any | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [phase, setPhase] = useState<"loading" | "starting" | "ready" | "ai_speaking" | "listening" | "thinking" | "ending">("loading");
  const [textInput, setTextInput] = useState("");
  const [muted, setMuted] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [elapsed, setElapsed] = useState(0);

  const startTimeRef = useRef<number>(Date.now());
  const transcriptRef = useRef<ScrollView | null>(null);

  // Mic recorder refs
  const mediaRecorderRef = useRef<any>(null);
  const chunksRef = useRef<Blob[]>([]);
  const nativeRecorderRef = useRef<any>(null);

  // ----- Animated AI waveform -----
  const wave = useSharedValue(0);
  useEffect(() => {
    if (phase === "ai_speaking") {
      wave.value = withRepeat(withTiming(1, { duration: 700, easing: Easing.inOut(Easing.ease) }), -1, true);
    } else if (phase === "listening") {
      wave.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.ease) }), -1, true);
    } else {
      cancelAnimation(wave);
      wave.value = withTiming(0, { duration: 300 });
    }
  }, [phase, wave]);

  const ringStyle1 = useAnimatedStyle(() => ({ transform: [{ scale: 1 + wave.value * 0.25 }], opacity: 0.7 - wave.value * 0.4 }));
  const ringStyle2 = useAnimatedStyle(() => ({ transform: [{ scale: 1 + wave.value * 0.45 }], opacity: 0.5 - wave.value * 0.4 }));

  // ----- Timer -----
  useEffect(() => {
    startTimeRef.current = Date.now();
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startTimeRef.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  // ----- Auto-scroll transcript -----
  useEffect(() => {
    requestAnimationFrame(() => transcriptRef.current?.scrollToEnd({ animated: true }));
  }, [messages]);

  // ----- Boot: load scenario, start session, play opening line -----
  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        setPhase("starting");
        const guestId = await getGuestId();
        const sc = await api.getScenario(id);
        setScenario(sc);
        const startResp = await api.startSession(sc.id, guestId, "nova");
        setSessionId(startResp.session_id);
        setMessages([{ role: "assistant", content: startResp.ai_text }]);
        setPhase("ai_speaking");
        if (startResp.ai_audio_b64 && !muted) {
          await playBase64Mp3(startResp.ai_audio_b64);
        }
        setPhase("ready");
      } catch (e: any) {
        console.warn("Start session failed", e?.message);
        Alert.alert("Couldn't start call", e?.message || "Unknown error");
        router.back();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ----- Recording -----
  const startRecording = useCallback(async () => {
    if (phase !== "ready") return;
    try {
      setPhase("listening");
      if (Platform.OS === "web") {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mr = new MediaRecorder(stream);
        chunksRef.current = [];
        mr.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunksRef.current.push(ev.data);
        };
        mr.start();
        mediaRecorderRef.current = { mr, stream };
      } else {
        const { AudioModule, useAudioRecorder, RecordingPresets, setAudioModeAsync } = await import("expo-audio");
        // imperative path: use AudioModule directly is not available — fall back to creating recorder via module
        // For native we use the module-level helper if exposed; otherwise we instruct user this is web-first MVP.
        // expo-audio exposes a hook pattern; for an imperative approach we lean on createAudioRecorder (if available)
        // Best effort: ask permission then start
        const perm = await AudioModule.requestRecordingPermissionsAsync();
        if (!perm.granted) {
          Alert.alert("Microphone permission needed", "Please allow microphone access to talk.");
          setPhase("ready");
          return;
        }
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true } as any);
        const rec = (AudioModule as any).createRecorder
          ? (AudioModule as any).createRecorder(RecordingPresets.HIGH_QUALITY)
          : null;
        if (!rec) {
          Alert.alert("Voice unsupported on this device", "Use the text input below to continue.");
          setPhase("ready");
          return;
        }
        await rec.prepareToRecordAsync();
        rec.record();
        nativeRecorderRef.current = rec;
      }
    } catch (e: any) {
      console.warn("Recording start failed", e?.message);
      Alert.alert("Microphone error", "Please allow microphone access, or use the text input below.");
      setPhase("ready");
    }
  }, [phase]);

  const stopRecordingAndSend = useCallback(async () => {
    if (phase !== "listening") return;
    setPhase("thinking");
    try {
      let audioB64 = "";
      let format = audioFormatForPlatform();

      if (Platform.OS === "web") {
        const mrWrap = mediaRecorderRef.current;
        if (!mrWrap?.mr) throw new Error("No recorder active");
        const { mr, stream } = mrWrap;
        const blob: Blob = await new Promise((resolve) => {
          mr.onstop = () => {
            const b = new Blob(chunksRef.current, { type: chunksRef.current[0]?.type || "audio/webm" });
            resolve(b);
          };
          mr.stop();
        });
        stream.getTracks().forEach((t: MediaStreamTrack) => t.stop());
        mediaRecorderRef.current = null;
        audioB64 = await blobToBase64(blob);
        format = "webm";
      } else {
        const rec = nativeRecorderRef.current;
        if (!rec) throw new Error("No recorder active");
        await rec.stop();
        const uri = rec.uri;
        nativeRecorderRef.current = null;
        if (!uri) throw new Error("Recording produced no file");
        audioB64 = await uriToBase64(uri);
        format = "m4a";
      }

      if (!sessionId) return;
      const guestId = await getGuestId();
      const resp = await api.sessionTurn(sessionId, {
        guest_id: guestId,
        audio_base64: audioB64,
        audio_format: format,
      });
      setMessages(resp.messages);
      setPhase("ai_speaking");
      if (!muted && resp.ai_audio_b64) {
        await playBase64Mp3(resp.ai_audio_b64);
      }
      setPhase("ready");
    } catch (e: any) {
      console.warn("Turn failed", e?.message);
      Alert.alert("Couldn't send your voice", e?.message || "Try again, or use text input.");
      setPhase("ready");
    }
  }, [muted, phase, sessionId]);

  const sendText = useCallback(async () => {
    const txt = textInput.trim();
    if (!txt || !sessionId) return;
    setTextInput("");
    setPhase("thinking");
    try {
      const guestId = await getGuestId();
      const resp = await api.sessionTurn(sessionId, { guest_id: guestId, text: txt });
      setMessages(resp.messages);
      setPhase("ai_speaking");
      if (!muted && resp.ai_audio_b64) {
        await playBase64Mp3(resp.ai_audio_b64);
      }
      setPhase("ready");
    } catch (e: any) {
      console.warn("Text turn failed", e?.message);
      Alert.alert("Couldn't send", e?.message || "Try again");
      setPhase("ready");
    }
  }, [muted, sessionId, textInput]);

  const endCall = useCallback(async () => {
    if (!sessionId) return router.back();
    setPhase("ending");
    try {
      const guestId = await getGuestId();
      const report = await api.endSession(sessionId, guestId);
      router.replace({ pathname: "/report/[id]", params: { id: report.id } });
    } catch (e: any) {
      console.warn("End call failed", e?.message);
      Alert.alert("Couldn't generate report", e?.message || "Try again");
      setPhase("ready");
    }
  }, [router, sessionId]);

  if (phase === "loading" || phase === "starting" || !scenario) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.loaderText}>Setting up your call…</Text>
        </View>
      </SafeAreaView>
    );
  }

  const palette = categoryColors[scenario.category] || { bg: colors.surfaceAlt, fg: colors.textPrimary, emoji: "📞" };
  const diff = difficultyColor(scenario.difficulty);
  const customerName =
    scenario.customer_info?.name ||
    scenario.customer_info?.guest_name ||
    scenario.customer_info?.candidate ||
    scenario.customer_info?.patient_name ||
    scenario.customer_info?.friend ||
    "Customer";
  const infoEntries = Object.entries(scenario.customer_info || {}).slice(0, 8);

  const phaseLabel: Record<typeof phase, string> = {
    loading: "",
    starting: "",
    ready: "Tap mic to speak",
    listening: "Listening…",
    ai_speaking: `${customerName} is speaking…`,
    thinking: "Processing…",
    ending: "Wrapping up…",
  } as any;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {/* TOP BAR */}
        <View style={styles.topbar}>
          <TouchableOpacity onPress={endCall} style={styles.iconBtn} testID="back-button">
            <Feather name="chevron-down" size={20} color={colors.textPrimary} />
          </TouchableOpacity>
          <View style={{ flex: 1, alignItems: "center" }}>
            <Text style={styles.topTitle} numberOfLines={1}>
              {scenario.title}
            </Text>
            <View style={styles.topMeta}>
              <View style={[styles.miniPill, { backgroundColor: diff.bg }]}>
                <Text style={[styles.miniPillText, { color: diff.fg }]}>{scenario.difficulty}</Text>
              </View>
              <Text style={styles.timer} testID="call-timer">{fmt(elapsed)}</Text>
            </View>
          </View>
          <View style={styles.iconBtn} />
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {/* CUSTOMER INFO PANEL */}
          <TouchableOpacity
            style={[styles.panelHeader, { backgroundColor: palette.bg }]}
            onPress={() => setPanelOpen((p) => !p)}
            testID="customer-panel-toggle"
          >
            <Text style={{ fontSize: 22 }}>{palette.emoji}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.panelLabel, { color: palette.fg }]}>ACTIVE CUSTOMER</Text>
              <Text style={[styles.panelName, { color: palette.fg }]}>{customerName}</Text>
            </View>
            <Feather name={panelOpen ? "chevron-up" : "chevron-down"} size={18} color={palette.fg} />
          </TouchableOpacity>
          {panelOpen && (
            <View style={styles.panelBody} testID="customer-info-panel">
              {infoEntries.map(([k, v]) => (
                <View key={k} style={styles.kv}>
                  <Text style={styles.kvKey}>{prettyKey(k)}</Text>
                  <Text style={styles.kvVal} numberOfLines={2}>
                    {String(v)}
                  </Text>
                </View>
              ))}
              <View style={styles.objBar}>
                <Feather name="target" size={12} color={colors.accent} />
                <Text style={styles.objText} numberOfLines={2}>
                  {scenario.objective}
                </Text>
              </View>
            </View>
          )}

          {/* AI VISUALIZER */}
          <View style={styles.visualizerWrap}>
            <Animated.View style={[styles.ring, styles.ringOuter, ringStyle2]} />
            <Animated.View style={[styles.ring, styles.ringInner, ringStyle1]} />
            <View style={styles.core}>
              <Feather
                name={phase === "ai_speaking" ? "volume-2" : phase === "listening" ? "mic" : "phone"}
                size={28}
                color={colors.primaryFg}
              />
            </View>
          </View>
          <Text style={styles.phaseLabel} testID="phase-label">
            {phaseLabel[phase] || ""}
          </Text>

          {/* TRANSCRIPT */}
          <View style={styles.transcriptCard}>
            <Text style={styles.transcriptHeader}>LIVE TRANSCRIPT</Text>
            <ScrollView
              ref={transcriptRef}
              style={styles.transcriptScroll}
              contentContainerStyle={{ paddingBottom: spacing.sm }}
              testID="transcript-scroll"
            >
              {messages.map((m, i) => (
                <View
                  key={i}
                  style={[styles.bubble, m.role === "user" ? styles.bubbleUser : styles.bubbleAi]}
                >
                  <Text style={styles.bubbleRole}>
                    {m.role === "user" ? "YOU" : customerName.toUpperCase()}
                  </Text>
                  <Text style={styles.bubbleText}>{m.content}</Text>
                </View>
              ))}
              {phase === "thinking" && (
                <View style={[styles.bubble, styles.bubbleAi]}>
                  <ActivityIndicator color={colors.textSecondary} size="small" />
                </View>
              )}
            </ScrollView>
          </View>
        </ScrollView>

        {/* BOTTOM CONTROLS */}
        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
          <View style={styles.textRow}>
            <TextInput
              value={textInput}
              onChangeText={setTextInput}
              placeholder="…or type a reply"
              placeholderTextColor={colors.textTertiary}
              style={styles.textInput}
              multiline
              testID="text-input"
              editable={phase === "ready" || phase === "ai_speaking"}
              onSubmitEditing={sendText}
            />
            <TouchableOpacity
              onPress={sendText}
              style={[styles.sendBtn, !textInput.trim() && { opacity: 0.4 }]}
              disabled={!textInput.trim()}
              testID="send-text-button"
            >
              <Feather name="send" size={16} color={colors.primaryFg} />
            </TouchableOpacity>
          </View>

          <View style={styles.controlRow}>
            <TouchableOpacity
              onPress={() => setMuted((m) => !m)}
              style={[styles.smallBtn, muted && { backgroundColor: colors.dangerSubtle, borderColor: "transparent" }]}
              testID="mute-button"
            >
              <Feather name={muted ? "volume-x" : "volume-2"} size={18} color={muted ? colors.danger : colors.textPrimary} />
            </TouchableOpacity>

            <Pressable
              onPress={() => (phase === "listening" ? stopRecordingAndSend() : startRecording())}
              disabled={phase !== "ready" && phase !== "listening"}
              style={[
                styles.micBtn,
                phase === "listening" && { backgroundColor: colors.danger },
                phase !== "ready" && phase !== "listening" && { opacity: 0.5 },
              ]}
              testID="mic-button"
            >
              <Feather name={phase === "listening" ? "square" : "mic"} size={26} color={colors.primaryFg} />
            </Pressable>

            <TouchableOpacity onPress={endCall} style={[styles.smallBtn, styles.endBtn]} testID="end-call-button">
              <Feather name="phone-off" size={18} color={colors.primaryFg} />
            </TouchableOpacity>
          </View>
          <Text style={styles.hint}>
            {phase === "listening" ? "Tap the red button when done." : "Hold a conversation. Speak or type."}
          </Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function prettyKey(k: string) {
  return k
    .split("_")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => {
      const res = r.result as string;
      const i = res.indexOf(",");
      resolve(i >= 0 ? res.slice(i + 1) : res);
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md },
  loaderText: { fontSize: 13, color: colors.textSecondary },

  topbar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  iconBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  topTitle: { fontSize: 15, fontWeight: "700", color: colors.textPrimary },
  topMeta: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 },
  miniPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radii.pill },
  miniPillText: { fontSize: 10, fontWeight: "700" },
  timer: { fontSize: 12, color: colors.textSecondary, fontWeight: "600" },

  body: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.lg },

  panelHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.card,
  },
  panelLabel: { fontSize: 10, fontWeight: "700", letterSpacing: 1.5, opacity: 0.7 },
  panelName: { fontSize: 16, fontWeight: "700", marginTop: 2 },
  panelBody: {
    backgroundColor: colors.surface,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: radii.card,
    borderBottomRightRadius: radii.card,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginTop: -8,
    paddingTop: spacing.md,
  },
  kv: { flexDirection: "row", paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border, gap: spacing.md },
  kvKey: { flex: 0.4, fontSize: 10, color: colors.textSecondary, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.5 },
  kvVal: { flex: 0.6, fontSize: 12, color: colors.textPrimary, fontWeight: "500" },
  objBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: spacing.sm,
    backgroundColor: colors.accentSubtle,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.button,
  },
  objText: { fontSize: 12, color: colors.accent, fontWeight: "600", flex: 1 },

  visualizerWrap: { alignItems: "center", justifyContent: "center", marginTop: spacing.xl, marginBottom: spacing.md, height: 140 },
  ring: { position: "absolute", borderRadius: 999, backgroundColor: colors.accent },
  ringOuter: { width: 140, height: 140 },
  ringInner: { width: 110, height: 110 },
  core: {
    width: 80,
    height: 80,
    borderRadius: 999,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  phaseLabel: { textAlign: "center", color: colors.textSecondary, fontSize: 13, fontWeight: "600", marginBottom: spacing.lg },

  transcriptCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  transcriptHeader: { fontSize: 10, fontWeight: "700", color: colors.textTertiary, letterSpacing: 1.5, marginBottom: spacing.sm },
  transcriptScroll: { maxHeight: 240 },
  bubble: { borderRadius: 12, padding: 10, marginBottom: 8 },
  bubbleUser: { backgroundColor: colors.primary, alignSelf: "flex-end", maxWidth: "85%" },
  bubbleAi: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, alignSelf: "flex-start", maxWidth: "85%" },
  bubbleRole: { fontSize: 9, fontWeight: "700", letterSpacing: 1, marginBottom: 2, opacity: 0.6, color: colors.textTertiary },
  bubbleText: { fontSize: 13, lineHeight: 19, color: colors.textPrimary },

  bottom: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    backgroundColor: colors.background,
  },
  textRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm, marginBottom: spacing.md },
  textInput: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.input,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    maxHeight: 80,
    fontSize: 14,
    color: colors.textPrimary,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.input,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  controlRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-around" },
  smallBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  micBtn: {
    width: 78,
    height: 78,
    borderRadius: 999,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  endBtn: { backgroundColor: colors.danger, borderColor: "transparent" },
  hint: { fontSize: 11, color: colors.textTertiary, textAlign: "center", marginTop: spacing.sm },
});

CallScreen.displayName = "CallScreen";
