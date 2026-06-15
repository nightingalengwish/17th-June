import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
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
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";

import { api, getGuestId } from "@/src/api";
import { audioFormatForPlatform, playBase64Mp3, setNativePlaybackMode, setNativeRecordingMode, uriToBase64 } from "@/src/audio";
import { categoryColors, colors, difficultyColor, radii, spacing } from "@/src/theme";
import { WebVAD, isHandsFreeSupported } from "@/src/vad";

type Msg = { role: "user" | "assistant"; content: string; ts?: string };

export default function CallScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string; role?: string }>();
  const params = useLocalSearchParams<{ role?: string }>();
  const roleChoice: "agent" | "customer" = params.role === "customer" ? "customer" : "agent";

  const [scenario, setScenario] = useState<any | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [phase, setPhase] = useState<"loading" | "starting" | "ready" | "ai_speaking" | "listening" | "thinking" | "ending">("loading");
  const [textInput, setTextInput] = useState("");
  const [muted, setMuted] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [lastAiAudio, setLastAiAudio] = useState<string>("");
  const [handsFree, setHandsFree] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [showCaptions, setShowCaptions] = useState(false);
  const [showCompanyBanner, setShowCompanyBanner] = useState(true);
  const [playbook, setPlaybook] = useState<{ step: string; example: string }[]>([]);
  const [playbookIdx, setPlaybookIdx] = useState(0);
  const [playbookHidden, setPlaybookHidden] = useState(false);

  // Red-Dress scenario gets a custom UI per spec
  const isRedDress = id === "scn-001";
  const [rdShowDetails, setRdShowDetails] = useState(false);
  const [rdFullModal, setRdFullModal] = useState(false);
  const [liveTips, setLiveTips] = useState<string[]>([]);
  const [tipIdx, setTipIdx] = useState(0);
  const aiScale = useSharedValue(1);
  const userScale = useSharedValue(1);

  useEffect(() => {
    if (isRedDress) setShowCaptions(true);
  }, [isRedDress]);

  useEffect(() => {
    if (phase === "ai_speaking") {
      aiScale.value = withRepeat(
        withTiming(1.18, { duration: 600, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      );
    } else {
      cancelAnimation(aiScale);
      aiScale.value = withTiming(1, { duration: 150 });
    }
  }, [phase, aiScale]);

  useEffect(() => {
    if (phase === "listening") {
      userScale.value = withRepeat(
        withTiming(1.2, { duration: 500, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      );
    } else {
      cancelAnimation(userScale);
      userScale.value = withTiming(1, { duration: 150 });
    }
  }, [phase, userScale]);

  const aiBtnStyle = useAnimatedStyle(() => ({ transform: [{ scale: aiScale.value }] }));
  const userBtnStyle = useAnimatedStyle(() => ({ transform: [{ scale: userScale.value }] }));

  const startTimeRef = useRef<number>(Date.now());
  const transcriptRef = useRef<ScrollView | null>(null);

  // expo-audio recorder (works on web + native)
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const permissionAskedRef = useRef(false);
  const vadRef = useRef<WebVAD | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const mutedRef = useRef(false);
  const handsFreeRef = useRef(false);
  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);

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

  const [bootError, setBootError] = useState<string>("");
  const bootSession = useCallback(async () => {
    if (!id) return;
    try {
      setBootError("");
      setPhase("starting");
      const guestId = await getGuestId();
      const sc = await api.getScenario(id);
      setScenario(sc);
      const startResp = await api.startSession(sc.id, guestId, "nova", roleChoice);
      setSessionId(startResp.session_id);
      setMessages([{ role: "assistant", content: startResp.ai_text }]);
      setLastAiAudio(startResp.ai_audio_b64 || "");
      setPlaybook(Array.isArray(startResp.playbook) ? startResp.playbook : []);
      setPlaybookIdx(0);
      setLiveTips(Array.isArray(startResp.live_tips) ? startResp.live_tips : []);
      setTipIdx(0);
      setPhase("ai_speaking");
      if (startResp.ai_audio_b64 && !mutedRef.current) {
        await playBase64Mp3(startResp.ai_audio_b64);
      }
      setPhase("ready");
    } catch (e: any) {
      console.warn("Start session failed", e?.message);
      setBootError(e?.message || "Couldn't connect to the call server. Check your internet and try again.");
      setPhase("loading");
    }
  }, [id]);

  // ----- Boot: load scenario, start session, play opening line -----
  useEffect(() => {
    bootSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ----- Recording (expo-audio works on web + native) -----
  const ensureMicPermission = useCallback(async () => {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          "Microphone permission needed",
          "Please enable microphone access in your browser/device settings to use voice. You can also type your reply below."
        );
        return false;
      }
      await setNativeRecordingMode();
      permissionAskedRef.current = true;
      return true;
    } catch (e) {
      console.warn("Mic permission failed", e);
      return false;
    }
  }, []);

  const startRecording = useCallback(async () => {
    if (phase !== "ready") return;
    const ok = await ensureMicPermission();
    if (!ok) return;
    try {
      setPhase("listening");
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
    } catch (e: any) {
      console.warn("Recording start failed", e?.message);
      Alert.alert(
        "Couldn't start microphone",
        "Please allow mic access in your browser/device settings, or use the text input below."
      );
      setPhase("ready");
    }
  }, [audioRecorder, ensureMicPermission, phase]);

  const stopRecordingAndSend = useCallback(async () => {
    if (phase !== "listening") return;
    setPhase("thinking");
    let phaseReset = false;
    try {
      await audioRecorder.stop();
      await setNativePlaybackMode();
      const uri = audioRecorder.uri;
      if (!uri) throw new Error("No recording captured. Please hold the mic a bit longer.");
      const audioB64 = await uriToBase64(uri);
      const format = audioFormatForPlatform();

      if (!sessionId) return;
      const guestId = await getGuestId();
      const resp = await api.sessionTurn(sessionId, {
        guest_id: guestId,
        audio_base64: audioB64,
        audio_format: format,
      });
      setMessages(resp.messages);
      setLastAiAudio(resp.ai_audio_b64 || "");
      if (Array.isArray(resp.live_tips) && resp.live_tips.length > 0) {
        setLiveTips(resp.live_tips);
        setTipIdx(0);
      }
      setPhase("ai_speaking");
      if (!muted && resp.ai_audio_b64) {
        // Don't let a stuck audio call lock the UI — race with a hard 12s cap
        await Promise.race([
          playBase64Mp3(resp.ai_audio_b64),
          new Promise((res) => setTimeout(res, 12000)),
        ]);
      }
    } catch (e: any) {
      console.warn("Turn failed", e?.message);
      Alert.alert("Couldn't send your voice", e?.message || "Try again, or use the text input below.");
    } finally {
      // ALWAYS reset to ready so the mic button never gets permanently disabled
      setPhase("ready");
      phaseReset = true;
    }
    if (!phaseReset) setPhase("ready"); // double-safety
  }, [audioRecorder, muted, phase, sessionId]);

  // Unified utterance processor: takes raw audio b64 + format and runs a full turn.
  const processUtterance = useCallback(
    async (audioB64: string, format: string): Promise<void> => {
      const sid = sessionIdRef.current;
      if (!sid || !audioB64) return;
      setPhase("thinking");
      try {
        const guestId = await getGuestId();
        const resp = await api.sessionTurn(sid, {
          guest_id: guestId,
          audio_base64: audioB64,
          audio_format: format,
          fast: handsFreeRef.current,
        });
        setMessages(resp.messages);
        setLastAiAudio(resp.ai_audio_b64 || "");
        if (Array.isArray(resp.live_tips) && resp.live_tips.length > 0) {
          setLiveTips(resp.live_tips);
          setTipIdx(0);
        }
        setPhase("ai_speaking");
        if (!mutedRef.current && resp.ai_audio_b64) {
          await playBase64Mp3(resp.ai_audio_b64);
        }
      } catch (e: any) {
        console.warn("processUtterance failed", e?.message);
      } finally {
        setPhase("ready");
        // resume hands-free listening
        if (handsFreeRef.current && vadRef.current) {
          try { await vadRef.current.resume(); } catch {}
        }
      }
    },
    []
  );

  const startHandsFree = useCallback(async () => {
    if (!isHandsFreeSupported()) {
      Alert.alert(
        "Hands-free is browser-only for now",
        "Live hands-free auto-listen currently works on the web preview. Native iOS auto-listen and OpenAI Realtime are coming next!"
      );
      setHandsFree(false);
      return;
    }
    try {
      const vad = new WebVAD(
        {
          onSpeechStart: () => setPhase("listening"),
          onSpeechEnd: async (b64, fmt) => {
            // While we process, pause VAD so it doesn't pick up AI's voice
            vadRef.current?.pause();
            await processUtterance(b64, fmt);
          },
          onLevel: (lvl) => setMicLevel(lvl),
          onError: (msg) => {
            console.warn("VAD error", msg);
            Alert.alert("Microphone error", msg);
            setHandsFree(false);
          },
        },
        { silenceMs: 1100, speechThreshold: 0.045, minSpeechMs: 400 }
      );
      vadRef.current = vad;
      await vad.start();
      setPhase("ready");
    } catch (e: any) {
      console.warn("startHandsFree failed", e?.message);
      Alert.alert("Couldn't start hands-free", e?.message || "Allow microphone access and try again.");
      setHandsFree(false);
    }
  }, [processUtterance]);

  const stopHandsFree = useCallback(() => {
    try { vadRef.current?.stop(); } catch {}
    vadRef.current = null;
    setMicLevel(0);
    setPhase("ready");
  }, []);

  const toggleHandsFree = useCallback(async () => {
    if (handsFree) {
      setHandsFree(false);
      stopHandsFree();
    } else {
      setHandsFree(true);
      await startHandsFree();
    }
  }, [handsFree, startHandsFree, stopHandsFree]);

  useEffect(() => {
    return () => {
      try { vadRef.current?.stop(); } catch {}
    };
  }, []);

  useEffect(() => {
    if (!scenario?.company || !showCompanyBanner) return;
    const t = setTimeout(() => setShowCompanyBanner(false), 4500);
    return () => clearTimeout(t);
  }, [scenario?.company, showCompanyBanner]);

  const sendText = useCallback(async () => {
    const txt = textInput.trim();
    if (!txt || !sessionId) return;
    setTextInput("");
    setPhase("thinking");
    try {
      const guestId = await getGuestId();
      const resp = await api.sessionTurn(sessionId, { guest_id: guestId, text: txt });
      setMessages(resp.messages);
      setLastAiAudio(resp.ai_audio_b64 || "");
      if (Array.isArray(resp.live_tips) && resp.live_tips.length > 0) {
        setLiveTips(resp.live_tips);
        setTipIdx(0);
      }
      setPhase("ai_speaking");
      if (!muted && resp.ai_audio_b64) {
        await Promise.race([
          playBase64Mp3(resp.ai_audio_b64),
          new Promise((res) => setTimeout(res, 12000)),
        ]);
      }
    } catch (e: any) {
      console.warn("Text turn failed", e?.message);
      Alert.alert("Couldn't send", e?.message || "Try again");
    } finally {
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
          {bootError ? (
            <>
              <Feather name="wifi-off" size={28} color={colors.danger} />
              <Text style={[styles.loaderText, { color: colors.danger, textAlign: "center", paddingHorizontal: 24 }]}>
                {bootError}
              </Text>
              <TouchableOpacity onPress={bootSession} style={styles.retryBtn} testID="retry-call-btn">
                <Feather name="rotate-cw" size={14} color={colors.primaryFg} />
                <Text style={styles.retryBtnText}>Retry</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => router.back()} testID="cancel-call-btn">
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.loaderText}>Setting up your call…</Text>
            </>
          )}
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

  // ============================================================
  // RED-DRESS scenario gets a completely custom dark UI per spec
  // ============================================================
  if (isRedDress) {
    const tipFallback = playbook[Math.min(playbookIdx, (playbook.length || 1) - 1)]?.step;
    const currentTipText = liveTips.length > 0
      ? liveTips[tipIdx % liveTips.length]
      : (tipFallback || "Tap the mic and greet Priya — confirm her order and listen for her concern.");
    const totalTips = liveTips.length || 1;

    // Quick details for the dropdown (most relevant for an e-commerce call)
    const quickFields = ["product", "sku", "price", "available_sizes", "delivery_eta"] as const;
    const ci = (scenario.customer_info || {}) as Record<string, any>;
    const quickPairs: { label: string; value: string }[] = [];
    quickFields.forEach((k) => {
      if (ci[k]) quickPairs.push({ label: k.replace(/_/g, " ").toUpperCase(), value: String(ci[k]) });
    });

    const allEntries = Object.entries(ci);

    return (
      <SafeAreaView style={rdStyles.safe} edges={["top", "bottom"]}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          {/* Top bar */}
          <View style={rdStyles.topbar}>
            <TouchableOpacity onPress={endCall} style={rdStyles.topIcon} testID="back-button">
              <Feather name="chevron-down" size={20} color="#FFFFFF" />
            </TouchableOpacity>
            <View style={{ flex: 1, alignItems: "center" }}>
              <Text style={rdStyles.topTitle}>Live Practice Call</Text>
              <Text style={rdStyles.topSub}>{fmt(elapsed)} · in progress</Text>
            </View>
            <TouchableOpacity
              onPress={() => setShowCaptions((c) => !c)}
              style={[rdStyles.ccBtn, showCaptions && rdStyles.ccBtnOn]}
              testID="captions-toggle"
            >
              <Text style={[rdStyles.ccBtnTxt, showCaptions && { color: "#0F172A" }]}>CC</Text>
            </TouchableOpacity>
            <View style={rdStyles.liveDot} />
          </View>

          {/* ACTIVE CUSTOMER card — tap to expand inline details */}
          <TouchableOpacity
            style={rdStyles.customerCard}
            activeOpacity={0.85}
            onPress={() => setRdShowDetails((v) => !v)}
            testID="customer-card"
          >
            <View style={rdStyles.avatar}>
              <Text style={rdStyles.avatarTxt}>PS</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={rdStyles.cardOverline}>ACTIVE CUSTOMER</Text>
              <Text style={rdStyles.cardName}>Priya Sharma</Text>
              <Text style={rdStyles.cardMeta}>Premium · Mumbai, MH</Text>
            </View>
            <Feather name={rdShowDetails ? "chevron-up" : "chevron-down"} size={18} color="#94A3B8" />
          </TouchableOpacity>

          {rdShowDetails && (
            <View style={rdStyles.detailsCard} testID="customer-details-dropdown">
              {quickPairs.length === 0 ? (
                <Text style={rdStyles.detailEmpty}>No quick details available.</Text>
              ) : (
                quickPairs.map((p) => (
                  <View key={p.label} style={rdStyles.detailRow}>
                    <Text style={rdStyles.detailLabel}>{p.label}</Text>
                    <Text style={rdStyles.detailVal} numberOfLines={1}>{p.value}</Text>
                  </View>
                ))
              )}
              <TouchableOpacity
                style={rdStyles.fullBtn}
                onPress={() => setRdFullModal(true)}
                testID="open-full-details"
              >
                <Feather name="user" size={14} color="#FFFFFF" />
                <Text style={rdStyles.fullBtnTxt}>View full details</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* TRANSCRIPT */}
          <ScrollView
            ref={transcriptRef}
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: 14, paddingBottom: 0, gap: 10 }}
            onContentSizeChange={() => transcriptRef.current?.scrollToEnd({ animated: true })}
          >
            {messages.length === 0 ? (
              <View style={rdStyles.emptyState}>
                <Feather name="phone-incoming" size={22} color="#475569" />
                <Text style={rdStyles.emptyTxt}>Tap the mic to greet Priya.</Text>
              </View>
            ) : (
              messages.map((m, i) => (
                <View key={i} style={[rdStyles.msgRow, m.role === "user" && { justifyContent: "flex-end" }]}>
                  {m.role === "assistant" && (
                    <View style={rdStyles.bubbleAvatar}>
                      <Text style={rdStyles.bubbleAvatarTxt}>PS</Text>
                    </View>
                  )}
                  <View style={[rdStyles.bubble, m.role === "user" ? rdStyles.bubbleMe : rdStyles.bubbleAi]}>
                    <Text style={[rdStyles.bubbleTxt, m.role === "user" && { color: "#FFFFFF" }]}>{m.content}</Text>
                    <View style={rdStyles.bubbleFoot}>
                      <Text style={[rdStyles.bubbleTime, m.role === "user" && { color: "#E0E7FF" }]}>
                        {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </Text>
                      {m.role === "user" && <Text style={rdStyles.bubbleTick}>✓✓</Text>}
                    </View>
                  </View>
                </View>
              ))
            )}

            {/* LIVE TIPS card with Next button */}
            {!playbookHidden && (
              <View style={rdStyles.coachCard} testID="tip-card">
                <View style={rdStyles.coachHead}>
                  <Feather name="zap" size={14} color="#FBBF24" />
                  <Text style={rdStyles.coachTitle}>What to Say Next</Text>
                  {liveTips.length > 0 && (
                    <View style={rdStyles.stepPill}>
                      <Text style={rdStyles.stepPillTxt}>
                        Tip {(tipIdx % totalTips) + 1} of {totalTips}
                      </Text>
                    </View>
                  )}
                </View>
                <Text style={rdStyles.coachLine}>{currentTipText}</Text>
                {liveTips.length > 1 && (
                  <View style={rdStyles.tipFooter}>
                    <TouchableOpacity
                      style={rdStyles.nextTipBtn}
                      onPress={() => setTipIdx((i) => (i + 1) % liveTips.length)}
                      testID="next-tip-btn"
                    >
                      <Text style={rdStyles.nextTipTxt}>Next</Text>
                      <Feather name="chevron-right" size={14} color="#1E293B" />
                    </TouchableOpacity>
                  </View>
                )}
                {phase === "thinking" && liveTips.length === 0 && (
                  <Text style={rdStyles.tipPending}>Generating live tip…</Text>
                )}
              </View>
            )}
            <View style={{ height: 8 }} />
          </ScrollView>

          {showCaptions && messages.length > 0 && (
            <View style={rdStyles.capCard} testID="live-captions">
              <Text style={rdStyles.capHead}>LIVE CAPTIONS · CC ON</Text>
              {messages.slice(-1).map((m, i) => (
                <Text key={i} style={rdStyles.capLine} numberOfLines={2}>
                  <Text style={[rdStyles.capTag, m.role === "assistant" && { color: "#A78BFA" }]}>
                    {m.role === "assistant" ? "AI: " : "You: "}
                  </Text>
                  {m.content}
                </Text>
              ))}
            </View>
          )}

          <View style={rdStyles.bottom}>
            <Animated.View style={[aiBtnStyle, { alignItems: "center", gap: 6 }]}>
              <View style={[rdStyles.bigBtn, { backgroundColor: "#8B5CF6" }]}>
                <Feather name="message-circle" size={22} color="#FFFFFF" />
              </View>
              <Text style={rdStyles.bigBtnLabel}>AI Speaking</Text>
            </Animated.View>
            <Animated.View style={[userBtnStyle, { alignItems: "center", gap: 6 }]}>
              <Pressable
                onPress={() => (phase === "listening" ? stopRecordingAndSend() : startRecording())}
                disabled={phase !== "ready" && phase !== "listening"}
                style={[
                  rdStyles.bigBtn,
                  { backgroundColor: phase === "listening" ? "#EF4444" : "#1E293B" },
                  phase !== "ready" && phase !== "listening" && { opacity: 0.5 },
                ]}
                testID="mic-button"
              >
                <Feather name={phase === "listening" ? "square" : "mic"} size={22} color="#FFFFFF" />
              </Pressable>
              <Text style={rdStyles.bigBtnLabel}>{phase === "listening" ? "Stop" : "Tap to Talk"}</Text>
            </Animated.View>
            <View style={{ alignItems: "center", gap: 6 }}>
              <Pressable onPress={endCall} style={[rdStyles.bigBtn, { backgroundColor: "#EF4444" }]} testID="end-call-button">
                <Feather name="phone-off" size={20} color="#FFFFFF" />
              </Pressable>
              <Text style={rdStyles.bigBtnLabel}>End Call</Text>
            </View>
          </View>

          {/* FULL DETAILS MODAL */}
          <Modal
            visible={rdFullModal}
            transparent
            animationType="slide"
            onRequestClose={() => setRdFullModal(false)}
          >
            <View style={rdStyles.modalBackdrop}>
              <View style={rdStyles.modalSheet}>
                <View style={rdStyles.modalHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={rdStyles.modalTitle}>Customer Profile</Text>
                    <Text style={rdStyles.modalSub}>Priya Sharma · Premium customer</Text>
                  </View>
                  <TouchableOpacity onPress={() => setRdFullModal(false)} style={rdStyles.modalClose} testID="close-full-details">
                    <Feather name="x" size={18} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
                <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 10 }}>
                  {allEntries.length === 0 ? (
                    <Text style={rdStyles.detailEmpty}>No customer details available.</Text>
                  ) : (
                    allEntries.map(([k, v]) => (
                      <View key={k} style={rdStyles.modalRow}>
                        <Text style={rdStyles.modalLabel}>{k.replace(/_/g, " ").toUpperCase()}</Text>
                        <Text style={rdStyles.modalVal}>{String(v)}</Text>
                      </View>
                    ))
                  )}
                </ScrollView>
              </View>
            </View>
          </Modal>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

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
          <TouchableOpacity
            onPress={() => setShowCaptions((c) => !c)}
            style={[styles.iconBtn, showCaptions && { backgroundColor: colors.primary, borderColor: colors.primary }]}
            testID="captions-toggle"
          >
            <Text style={[styles.ccText, showCaptions && { color: colors.primaryFg }]}>CC</Text>
          </TouchableOpacity>
        </View>

        {/* COMPANY BANNER */}
        {scenario.company && showCompanyBanner && (
          <View style={styles.companyBanner} testID="company-banner">
            <Feather name="phone-incoming" size={14} color="#065F46" />
            <Text style={styles.companyBannerText}>
              {roleChoice === "customer"
                ? `Calling ${scenario.company}…`
                : `You are taking this call for ${scenario.company}`}
            </Text>
            <TouchableOpacity onPress={() => setShowCompanyBanner(false)} testID="dismiss-banner">
              <Feather name="x" size={14} color="#065F46" />
            </TouchableOpacity>
          </View>
        )}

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

          {/* PLAYBOOK CHECKLIST CARD — top priority guidance */}
          {!playbookHidden && playbook.length > 0 && playbookIdx < playbook.length ? (
            <View style={styles.playbookCard} testID="playbook-card">
              <View style={styles.playbookHeader}>
                <Feather name="list" size={13} color={colors.accent} />
                <Text style={styles.playbookHeaderText}>
                  WHAT TO SAY NEXT · Step {playbookIdx + 1} of {playbook.length}
                </Text>
                <TouchableOpacity onPress={() => setPlaybookHidden(true)} testID="playbook-hide">
                  <Feather name="x" size={14} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <Text style={styles.playbookStep}>{playbook[playbookIdx].step}</Text>
              <View style={styles.playbookExampleBox}>
                <Text style={styles.playbookExampleLabel}>SUGGESTED PHRASE</Text>
                <Text style={styles.playbookExample}>{`"${playbook[playbookIdx].example}"`}</Text>
              </View>
              <View style={styles.playbookActions}>
                <TouchableOpacity
                  onPress={() => setPlaybookIdx((i) => Math.min(playbook.length, i + 1))}
                  style={styles.playbookCheckBtn}
                  testID="playbook-next"
                >
                  <Feather name="check" size={14} color={colors.primaryFg} />
                  <Text style={styles.playbookCheckText}>
                    {playbookIdx + 1 === playbook.length ? "Done — finish call" : "Got it · Next step"}
                  </Text>
                </TouchableOpacity>
                {playbookIdx > 0 && (
                  <TouchableOpacity
                    onPress={() => setPlaybookIdx((i) => Math.max(0, i - 1))}
                    style={styles.playbookBackBtn}
                    testID="playbook-back"
                  >
                    <Feather name="corner-up-left" size={13} color={colors.textSecondary} />
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ) : null}
          {playbookHidden && playbook.length > 0 ? (
            <TouchableOpacity
              style={styles.playbookShowChip}
              onPress={() => setPlaybookHidden(false)}
              testID="playbook-show"
            >
              <Feather name="list" size={12} color={colors.accent} />
              <Text style={styles.playbookShowText}>Show call playbook</Text>
            </TouchableOpacity>
          ) : null}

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
          {!!lastAiAudio && (
            <TouchableOpacity
              style={styles.replayBtnSmall}
              onPress={() => playBase64Mp3(lastAiAudio)}
              testID="replay-ai-audio"
            >
              <Feather name="play" size={12} color={colors.accent} />
              <Text style={styles.replayBtnSmallText}>Replay {customerName.split(" ")[0]}</Text>
            </TouchableOpacity>
          )}

          {/* Hands-free toggle */}
          <TouchableOpacity
            style={[styles.handsFreeChip, handsFree && styles.handsFreeChipActive]}
            onPress={toggleHandsFree}
            testID="handsfree-toggle"
          >
            <Feather
              name={handsFree ? "radio" : "mic"}
              size={13}
              color={handsFree ? "#065F46" : colors.textSecondary}
            />
            <Text style={[styles.handsFreeChipText, handsFree && styles.handsFreeChipTextActive]}>
              {handsFree ? "Hands-free ON · listening" : "Try hands-free mode"}
            </Text>
            {handsFree && (
              <View style={styles.levelBar}>
                <View style={[styles.levelFill, { width: `${Math.min(100, micLevel * 600)}%` }]} />
              </View>
            )}
          </TouchableOpacity>

          {/* CAPTIONS / TRANSCRIPT */}
          {showCaptions ? (
            <View style={styles.transcriptCard}>
              <Text style={styles.transcriptHeader}>LIVE TRANSCRIPT · CC ON</Text>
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
                    <Text style={[styles.bubbleRole, m.role === "user" && styles.bubbleRoleUser]}>
                      {m.role === "user" ? "YOU" : customerName.toUpperCase()}
                    </Text>
                    <Text style={[styles.bubbleText, m.role === "user" && styles.bubbleTextUser]}>{m.content}</Text>
                  </View>
                ))}
                {phase === "thinking" && (
                  <View style={[styles.bubble, styles.bubbleAi]}>
                    <ActivityIndicator color={colors.textSecondary} size="small" />
                  </View>
                )}
              </ScrollView>
            </View>
          ) : (
            // Running captions — only show the latest line and only while someone is "speaking"
            (phase === "ai_speaking" || phase === "listening" || phase === "thinking") && messages.length > 0 ? (
              <View style={styles.captionBox} testID="running-captions">
                <Text style={styles.captionRole}>
                  {phase === "listening" ? "YOU" : customerName.toUpperCase()}
                </Text>
                <Text style={styles.captionText} numberOfLines={3}>
                  {phase === "thinking"
                    ? "…"
                    : phase === "listening"
                      ? (messages[messages.length - 1]?.role === "user" ? messages[messages.length - 1].content : "Listening…")
                      : messages[messages.length - 1]?.content || ""}
                </Text>
              </View>
            ) : null
          )}
        </ScrollView>

        {/* BOTTOM CONTROLS */}
        {isRedDress ? (
          <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}>
            {/* In-body Live Captions */}
            {messages.length > 0 && (
              <View style={styles.liveCapCard}>
                <Text style={styles.liveCapHeader}>LIVE CAPTIONS · CC ON</Text>
                {messages.slice(-2).map((m, i) => (
                  <View key={i} style={{ flexDirection: "row", marginTop: 4, gap: 8 }}>
                    <Text style={[styles.liveCapTag, m.role === "assistant" && { color: "#A78BFA" }]}>
                      {m.role === "assistant" ? "AI:" : "You:"}
                    </Text>
                    <Text style={styles.liveCapTxt} numberOfLines={2}>{m.content}</Text>
                  </View>
                ))}
              </View>
            )}

            <View style={styles.threeBtnRow}>
              {/* AI Speaking */}
              <Animated.View style={[aiBtnStyle, { alignItems: "center", gap: 6 }]}>
                <View style={[styles.bigRoundBtn, { backgroundColor: "#8B5CF6" }]}>
                  <Feather name="message-circle" size={22} color="#FFFFFF" />
                </View>
                <Text style={styles.bigRoundLabel}>AI Speaking</Text>
              </Animated.View>

              {/* Mute / mic (user-controlled) */}
              <Animated.View style={[userBtnStyle, { alignItems: "center", gap: 6 }]}>
                <Pressable
                  onPress={() => (phase === "listening" ? stopRecordingAndSend() : startRecording())}
                  disabled={phase !== "ready" && phase !== "listening"}
                  style={[
                    styles.bigRoundBtn,
                    { backgroundColor: phase === "listening" ? "#EF4444" : "#1E293B" },
                    phase !== "ready" && phase !== "listening" && { opacity: 0.5 },
                  ]}
                  testID="mic-button"
                >
                  <Feather name={phase === "listening" ? "square" : "mic"} size={22} color="#FFFFFF" />
                </Pressable>
                <Text style={styles.bigRoundLabel}>
                  {phase === "listening" ? "Stop" : "Tap to Talk"}
                </Text>
              </Animated.View>

              {/* End Call */}
              <View style={{ alignItems: "center", gap: 6 }}>
                <Pressable onPress={endCall} style={[styles.bigRoundBtn, { backgroundColor: "#EF4444" }]} testID="end-call-button">
                  <Feather name="phone-off" size={20} color="#FFFFFF" />
                </Pressable>
                <Text style={styles.bigRoundLabel}>End Call</Text>
              </View>
            </View>
            <Text style={styles.hint}>
              {phase === "listening"
                ? "Recording… tap to stop."
                : phase === "ai_speaking"
                  ? "Customer is speaking…"
                  : "Tap the mic to reply."}
            </Text>
          </View>
        ) : (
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
        )}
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

async function _unused_blobToBase64(_: Blob) {
  return "";
}
_unused_blobToBase64;

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loader: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md },
  loaderText: { fontSize: 13, color: colors.textSecondary },
  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.primary,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: radii.button,
    marginTop: spacing.md,
  },
  retryBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 14 },
  cancelText: { color: colors.textSecondary, fontSize: 13, marginTop: spacing.sm },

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
  phaseLabel: { textAlign: "center", color: colors.textSecondary, fontSize: 13, fontWeight: "600", marginBottom: spacing.sm },
  replayBtnSmall: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.accentSubtle,
    marginBottom: spacing.lg,
  },
  replayBtnSmallText: { fontSize: 11, fontWeight: "700", color: colors.accent, letterSpacing: 0.3 },
  handsFreeChip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.lg,
  },
  handsFreeChipActive: { backgroundColor: "#D1FAE5", borderColor: "#6EE7B7" },
  handsFreeChipText: { fontSize: 12, fontWeight: "600", color: colors.textSecondary },
  handsFreeChipTextActive: { color: "#065F46" },
  levelBar: { width: 40, height: 4, borderRadius: 2, backgroundColor: "rgba(6,95,70,0.15)", overflow: "hidden" },
  levelFill: { height: 4, backgroundColor: "#10B981" },

  ccText: { fontSize: 11, fontWeight: "700", color: colors.textPrimary, letterSpacing: 0.5 },
  companyBanner: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    backgroundColor: "#D1FAE5",
    borderWidth: 1,
    borderColor: "#6EE7B7",
    borderRadius: radii.button,
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  companyBannerText: { flex: 1, fontSize: 13, fontWeight: "700", color: "#065F46" },
  captionBox: {
    marginTop: spacing.md,
    backgroundColor: colors.primary,
    borderRadius: radii.card,
    padding: spacing.md,
  },
  captionRole: { fontSize: 10, fontWeight: "700", color: "rgba(255,255,255,0.55)", letterSpacing: 1, marginBottom: 4 },
  captionText: { fontSize: 16, lineHeight: 22, color: colors.primaryFg, fontWeight: "500" },

  playbookCard: {
    marginTop: spacing.md,
    backgroundColor: "#FFFBEB",
    borderWidth: 1.5,
    borderColor: "#FDE68A",
    borderRadius: radii.card,
    padding: spacing.md,
  },
  playbookHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  playbookHeaderText: { flex: 1, fontSize: 10, fontWeight: "800", color: colors.accent, letterSpacing: 1.2 },
  playbookStep: { fontSize: 16, fontWeight: "700", color: colors.textPrimary, marginBottom: 8 },
  playbookExampleBox: {
    backgroundColor: "#FEF3C7",
    borderLeftWidth: 3,
    borderLeftColor: "#F59E0B",
    borderRadius: 8,
    padding: 10,
    marginBottom: spacing.sm,
  },
  playbookExampleLabel: { fontSize: 9, fontWeight: "800", color: "#92400E", letterSpacing: 1.2, marginBottom: 4 },
  playbookExample: { fontSize: 13, fontStyle: "italic", color: "#78350F", lineHeight: 19 },
  playbookActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  playbookCheckBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.accent,
    paddingVertical: 10,
    borderRadius: radii.button,
  },
  playbookCheckText: { color: colors.primaryFg, fontWeight: "700", fontSize: 13 },
  playbookBackBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.button,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  playbookShowChip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "center",
    gap: 6,
    backgroundColor: colors.accentSubtle,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.pill,
    marginTop: spacing.md,
  },
  playbookShowText: { fontSize: 11, fontWeight: "700", color: colors.accent },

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
  bubbleUser: { backgroundColor: "#FCD34D", alignSelf: "flex-end", maxWidth: "85%" },
  bubbleAi: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, alignSelf: "flex-start", maxWidth: "85%" },
  bubbleRole: { fontSize: 9, fontWeight: "700", letterSpacing: 1, marginBottom: 2, opacity: 0.6, color: colors.textTertiary },
  bubbleRoleUser: { color: "#78350F", opacity: 0.8 },
  bubbleText: { fontSize: 13, lineHeight: 19, color: colors.textPrimary },
  bubbleTextUser: { color: "#0F172A" },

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
  // Red Dress scenario — custom 3-button bottom + live captions
  liveCapCard: {
    backgroundColor: "rgba(15,23,42,0.92)",
    borderRadius: radii.input,
    paddingHorizontal: 14, paddingVertical: 10,
    marginBottom: spacing.md,
    marginHorizontal: spacing.sm,
  },
  liveCapHeader: { color: "#94A3B8", fontSize: 10, fontWeight: "800", letterSpacing: 1.5 },
  liveCapTag: { color: "#FFFFFF", fontSize: 12, fontWeight: "800", width: 32 },
  liveCapTxt: { flex: 1, color: "#E2E8F0", fontSize: 13, lineHeight: 18 },
  threeBtnRow: {
    flexDirection: "row", justifyContent: "space-around", alignItems: "center",
    paddingVertical: 8,
  },
  bigRoundBtn: {
    width: 64, height: 64, borderRadius: 999,
    alignItems: "center", justifyContent: "center",
    shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  bigRoundLabel: { color: colors.textPrimary, fontSize: 11, fontWeight: "700" },
  hint: { fontSize: 11, color: colors.textTertiary, textAlign: "center", marginTop: spacing.sm },
});

const rdStyles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#0F172A" },
  topbar: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 14, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: "#1E293B",
  },
  topIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: "#1E293B", alignItems: "center", justifyContent: "center" },
  topTitle: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  topSub: { color: "#94A3B8", fontSize: 11, marginTop: 2 },
  liveDot: { width: 12, height: 12, borderRadius: 999, backgroundColor: "#10B981" },
  customerCard: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: "#1E293B", borderRadius: 14,
    margin: 14, padding: 14,
    borderWidth: 1, borderColor: "#334155",
  },
  avatar: { width: 44, height: 44, borderRadius: 999, backgroundColor: "#8B5CF6", alignItems: "center", justifyContent: "center" },
  avatarTxt: { color: "#FFFFFF", fontWeight: "800" },
  cardOverline: { fontSize: 9, fontWeight: "800", color: "#A78BFA", letterSpacing: 1.2 },
  cardName: { color: "#FFFFFF", fontSize: 16, fontWeight: "700", marginTop: 2 },
  cardMeta: { color: "#94A3B8", fontSize: 12, marginTop: 1 },
  emptyState: { alignItems: "center", padding: 32, gap: 10 },
  emptyTxt: { color: "#64748B", fontSize: 13 },
  msgRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  bubbleAvatar: { width: 28, height: 28, borderRadius: 999, backgroundColor: "#8B5CF6", alignItems: "center", justifyContent: "center" },
  bubbleAvatarTxt: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
  bubble: { maxWidth: "78%", padding: 12, borderRadius: 16 },
  bubbleAi: { backgroundColor: "#1E293B", borderTopLeftRadius: 4 },
  bubbleMe: { backgroundColor: "#8B5CF6", borderTopRightRadius: 4 },
  bubbleTxt: { color: "#E2E8F0", fontSize: 14, lineHeight: 19 },
  bubbleFoot: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4, alignSelf: "flex-end" },
  bubbleTime: { color: "#64748B", fontSize: 10 },
  bubbleTick: { color: "#A5B4FC", fontSize: 11, fontWeight: "800" },
  coachCard: {
    backgroundColor: "#1E293B", borderRadius: 14, padding: 12,
    borderWidth: 1, borderColor: "#FBBF24",
    marginTop: 6,
  },
  coachHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  coachTitle: { flex: 1, color: "#FBBF24", fontWeight: "800", fontSize: 12 },
  stepPill: { backgroundColor: "#FBBF24", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  stepPillTxt: { color: "#1E293B", fontWeight: "800", fontSize: 10 },
  coachLine: { color: "#E2E8F0", fontSize: 13, lineHeight: 18 },
  capCard: {
    backgroundColor: "#1E293B", marginHorizontal: 14, marginBottom: 8,
    borderRadius: 12, padding: 10,
  },
  capHead: { color: "#94A3B8", fontSize: 9, fontWeight: "800", letterSpacing: 1.2, marginBottom: 4 },
  capTag: { color: "#FFFFFF", fontWeight: "800" },
  capLine: { color: "#E2E8F0", fontSize: 13, lineHeight: 18 },
  bottom: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    paddingTop: 16,
    paddingBottom: 18,
    borderTopWidth: 1,
    borderTopColor: "#1E293B",
    backgroundColor: "#0F172A",
    flexShrink: 0,
    minHeight: 110,
  },
  bigBtn: {
    width: 60, height: 60, borderRadius: 999,
    alignItems: "center", justifyContent: "center",
    shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  bigBtnLabel: { color: "#E2E8F0", fontSize: 11, fontWeight: "700", marginTop: 2 },
  // CC toggle in topbar
  ccBtn: {
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8,
    borderWidth: 1, borderColor: "#334155", marginRight: 8,
  },
  ccBtnOn: { backgroundColor: "#FBBF24", borderColor: "#FBBF24" },
  ccBtnTxt: { color: "#94A3B8", fontSize: 12, fontWeight: "800", letterSpacing: 0.5 },
  // Customer details dropdown
  detailsCard: {
    backgroundColor: "#1E293B",
    marginHorizontal: 14, marginTop: -6, marginBottom: 6,
    borderRadius: 12, padding: 12, gap: 6,
    borderWidth: 1, borderColor: "#334155",
  },
  detailEmpty: { color: "#64748B", fontSize: 13, fontStyle: "italic" },
  detailRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4, gap: 12 },
  detailLabel: { color: "#94A3B8", fontSize: 10, fontWeight: "800", letterSpacing: 0.8 },
  detailVal: { color: "#E2E8F0", fontSize: 13, fontWeight: "600", flexShrink: 1, textAlign: "right" },
  fullBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    backgroundColor: "#8B5CF6", paddingVertical: 9, borderRadius: 10, marginTop: 8,
  },
  fullBtnTxt: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  // Tip card "Next" button
  tipFooter: { flexDirection: "row", justifyContent: "flex-end", marginTop: 8 },
  nextTipBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    backgroundColor: "#FBBF24", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999,
  },
  nextTipTxt: { color: "#1E293B", fontWeight: "800", fontSize: 12 },
  tipPending: { color: "#94A3B8", fontSize: 11, fontStyle: "italic", marginTop: 6 },
  // Full-details modal
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
  modalSheet: { backgroundColor: "#0F172A", borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: "82%" },
  modalHeader: {
    flexDirection: "row", alignItems: "center",
    paddingHorizontal: 16, paddingTop: 16, paddingBottom: 10,
    borderBottomWidth: 1, borderBottomColor: "#1E293B",
  },
  modalTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "800" },
  modalSub: { color: "#94A3B8", fontSize: 12, marginTop: 2 },
  modalClose: { width: 32, height: 32, borderRadius: 999, backgroundColor: "#1E293B", alignItems: "center", justifyContent: "center" },
  modalRow: {
    backgroundColor: "#1E293B", borderRadius: 12, padding: 12,
    borderWidth: 1, borderColor: "#334155",
  },
  modalLabel: { color: "#94A3B8", fontSize: 10, fontWeight: "800", letterSpacing: 0.8, marginBottom: 4 },
  modalVal: { color: "#E2E8F0", fontSize: 14, fontWeight: "600" },
});

CallScreen.displayName = "CallScreen";
