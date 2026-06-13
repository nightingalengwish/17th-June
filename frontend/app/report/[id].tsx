import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import Svg, { Circle } from "react-native-svg";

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

  // ============================================================
  // RED-DRESS scenario gets a custom white-themed report per spec
  // ============================================================
  if (report.scenario_id === "scn-001") {
    return <RedDressReport report={report} />;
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

// =============================================================
// RED-DRESS Custom After-Call Report (white theme + tabs)
// =============================================================
type Seg2 = { text: string; type?: "red" | "yellow" | null; suggestion?: string };
type AnnotatedLine2 = { original: string; segments: Seg2[] };
type Msg2 = { role: "user" | "assistant"; content: string };

function RedDressReport({ report }: { report: any }) {
  const router = useRouter();
  const [tab, setTab] = useState<"summary" | "transcript" | "analysis" | "tips">("transcript");
  const [popover, setPopover] = useState<{ type: "red" | "yellow"; original: string; suggestion: string } | null>(null);

  const score = Number(report.overall_score || 0);
  const scoreColor =
    score >= 80 ? "#10B981" : score >= 60 ? "#F59E0B" : "#EF4444";
  const scoreLabel =
    score >= 85 ? "Excellent" : score >= 70 ? "Good" : score >= 55 ? "Fair" : "Needs Practice";

  const duration = Number(report.duration_sec || 0);
  const durationLabel = useMemo(() => {
    if (!duration) return "—";
    const mm = Math.floor(duration / 60);
    const ss = duration % 60;
    return `${mm.toString().padStart(2, "0")}:${ss.toString().padStart(2, "0")} min`;
  }, [duration]);

  const dateLabel = useMemo(() => {
    try {
      const d = new Date(report.created_at);
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) +
        " • " +
        d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  }, [report.created_at]);

  // Distribute timestamps evenly across the duration for transcript display
  const transcript: Msg2[] = useMemo(() => report.transcript || [], [report.transcript]);
  const annotatedLines: AnnotatedLine2[] = report.annotated_user_lines || [];
  const lineTimestamps = useMemo(() => {
    const total = transcript.length || 1;
    return transcript.map((_, i) => {
      const t = Math.round((duration * (i + 1)) / total);
      const mm = Math.floor(t / 60);
      const ss = t % 60;
      return `${mm.toString().padStart(2, "0")}:${ss.toString().padStart(2, "0")}`;
    });
  }, [transcript, duration]);

  const onShare = async () => {
    const lines = [
      `ENGWISH AI — After Call Report`,
      `Scenario: ${report.scenario_title}`,
      `Score: ${score}/100 (${scoreLabel})`,
      report.summary ? `Summary: ${report.summary}` : "",
    ].filter(Boolean);
    await Share.share({ message: lines.join("\n") });
  };

  // Map each user-only line back to its original transcript index for timestamps
  const visibleWithMeta = useMemo(() => {
    let uIdx = 0;
    const result: { msg: Msg2; ts: string; userIdx: number }[] = [];
    transcript.forEach((m, i) => {
      if (m.role === "user") {
        result.push({ msg: m, ts: lineTimestamps[i], userIdx: uIdx });
        uIdx += 1;
      }
    });
    return result;
  }, [transcript, lineTimestamps]);

  // Performance Overview — 5 user-friendly metrics (mapped from backend scores)
  const perfMetrics = [
    { key: "fluency", label: "Fluency", icon: "message-circle" as const },
    { key: "grammar", label: "Grammar", icon: "edit-3" as const },
    { key: "communication", label: "Vocabulary", icon: "book-open" as const },
    { key: "listening", label: "Pronunciation", icon: "mic" as const },
    { key: "confidence", label: "Confidence", icon: "smile" as const },
  ];

  // Build "useful" tips — only show items tied to user's actual speech
  const vocabUpgrades = Array.isArray(report.vocab_upgrades) ? report.vocab_upgrades : [];
  const mistakes = Array.isArray(report.mistakes) ? report.mistakes : [];
  const missed = Array.isArray(report.missed_opportunities) ? report.missed_opportunities : [];
  const tipsAvailable = vocabUpgrades.length > 0 || mistakes.length > 0 || missed.length > 0;

  return (
    <SafeAreaView style={rdr.safe} edges={["top"]}>
      {/* Top bar — minimal: back · centered title · share icon */}
      <View style={rdr.topbar}>
        <TouchableOpacity onPress={() => router.replace("/")} style={rdr.iconBtn} testID="back-button">
          <Feather name="arrow-left" size={18} color="#0F172A" />
        </TouchableOpacity>
        <Text style={rdr.topTitleCenter}>After Call Report</Text>
        <TouchableOpacity onPress={onShare} style={rdr.iconBtn} testID="share-button">
          <Feather name="share" size={16} color="#0F172A" />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={rdr.scroll}>
        {/* HERO CARD — image, title, date · time · duration, big gauge */}
        <View style={rdr.hero}>
          <View style={rdr.dressBox}>
            <Text style={rdr.dressEmoji}>👗</Text>
          </View>
          <View style={{ flex: 1, paddingHorizontal: 12 }}>
            <Text style={rdr.heroTitle} numberOfLines={2}>{report.scenario_title}</Text>
            <View style={rdr.metaRow}>
              <Feather name="calendar" size={11} color="#64748B" />
              <Text style={rdr.metaSubtxt}>{dateLabel}</Text>
              <View style={rdr.dotSep} />
              <Text style={rdr.metaSubtxt}>{durationLabel}</Text>
            </View>
          </View>
          <View style={rdr.gaugeBox}>
            <ScoreGauge value={score} color={scoreColor} />
            <Text style={rdr.gaugeLabel}>Overall Fluency</Text>
            <Text style={[rdr.gaugeLabelBold, { color: scoreColor }]}>{scoreLabel}</Text>
          </View>
        </View>

        {/* TABS — Summary | Transcript | Analysis | Tips */}
        <View style={rdr.tabs}>
          {(["summary", "transcript", "analysis", "tips"] as const).map((t) => (
            <TouchableOpacity
              key={t}
              onPress={() => setTab(t)}
              style={rdr.tabBtn}
              testID={`tab-${t}`}
            >
              <Feather
                name={
                  t === "summary" ? "message-square" :
                  t === "transcript" ? "file-text" :
                  t === "analysis" ? "bar-chart-2" :
                  "star"
                }
                size={13}
                color={tab === t ? "#7C3AED" : "#64748B"}
              />
              <Text style={[rdr.tabTxt, tab === t && rdr.tabTxtActive]}>
                {t === "summary" ? "Summary" :
                 t === "transcript" ? "Transcript" :
                 t === "analysis" ? "Analysis" : "Tips"}
              </Text>
              {tab === t && <View style={rdr.tabUnderline} />}
            </TouchableOpacity>
          ))}
        </View>

        {/* TAB CONTENT */}
        {tab === "summary" && (
          <View style={rdr.card} testID="summary-tab">
            <Text style={rdr.cardTitle}>Call Summary</Text>
            {report.summary ? (
              <Text style={rdr.summaryText}>{report.summary}</Text>
            ) : (
              <Text style={rdr.empty}>No summary available.</Text>
            )}

            {Array.isArray(report.strengths) && report.strengths.length > 0 && (
              <View style={{ marginTop: 16 }}>
                <Text style={rdr.subHead}>What You Did Well</Text>
                {report.strengths.map((s: string, i: number) => (
                  <View key={i} style={rdr.bulletRow}>
                    <View style={[rdr.bulletDot, { backgroundColor: "#10B981" }]} />
                    <Text style={rdr.bulletTxt}>{s}</Text>
                  </View>
                ))}
              </View>
            )}

            {Array.isArray(report.missed_opportunities) && report.missed_opportunities.length > 0 && (
              <View style={{ marginTop: 16 }}>
                <Text style={rdr.subHead}>Missed Opportunities</Text>
                {report.missed_opportunities.map((s: string, i: number) => (
                  <View key={i} style={rdr.bulletRow}>
                    <View style={[rdr.bulletDot, { backgroundColor: "#F59E0B" }]} />
                    <Text style={rdr.bulletTxt}>{s}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {tab === "transcript" && (
          <View style={rdr.card} testID="transcript-tab">
            <View style={rdr.transHead}>
              <View style={{ flex: 1 }}>
                <Text style={rdr.cardTitle}>Customer Transcript</Text>
                <Text style={rdr.cardSub}>Everything you said in this call.</Text>
              </View>
              <View style={rdr.legend}>
                <View style={rdr.legendItem}>
                  <View style={[rdr.legendDot, { backgroundColor: "#FCA5A5" }]} />
                  <Text style={rdr.legendTxt}>Needs Improvement</Text>
                </View>
                <View style={rdr.legendItem}>
                  <View style={[rdr.legendDot, { backgroundColor: "#FCD34D" }]} />
                  <Text style={rdr.legendTxt}>Better Alternative</Text>
                </View>
              </View>
            </View>

            <View style={{ marginTop: 14, gap: 12 }}>
              {visibleWithMeta.length === 0 ? (
                <Text style={rdr.empty}>No transcript available.</Text>
              ) : (
                visibleWithMeta.map((it, i) => {
                  const segs: Seg2[] = annotatedLines[it.userIdx]?.segments?.length
                    ? annotatedLines[it.userIdx].segments
                    : [{ text: it.msg.content, type: null }];
                  return (
                    <View key={i} style={rdr.lineRow}>
                      <View style={rdr.lineIcon}>
                        <Feather name="user" size={11} color="#64748B" />
                      </View>
                      <Text style={rdr.lineTs}>{it.ts}</Text>
                      <Text style={rdr.lineBody}>
                        {segs.map((seg, si) => {
                          const isErr = seg.type === "red" || seg.type === "yellow";
                          if (!isErr) {
                            return (
                              <Text key={si} style={rdr.lineText}>
                                {seg.text}
                              </Text>
                            );
                          }
                          return (
                            <Text
                              key={si}
                              style={[rdr.lineText, seg.type === "red" ? rdr.hlRed : rdr.hlYellow]}
                              onPress={() =>
                                seg.suggestion &&
                                setPopover({ type: seg.type as any, original: seg.text, suggestion: seg.suggestion })
                              }
                            >
                              {seg.text}
                            </Text>
                          );
                        })}
                      </Text>
                    </View>
                  );
                })
              )}
            </View>

            <View style={rdr.footerHint}>
              <Feather name="info" size={12} color="#94A3B8" />
              <Text style={rdr.footerHintTxt}>
                Tap highlighted words to see better alternatives.
              </Text>
            </View>
          </View>
        )}

        {tab === "analysis" && (
          <View style={rdr.card} testID="analysis-tab">
            <Text style={rdr.cardTitle}>Skill Breakdown</Text>
            <Text style={rdr.cardSub}>How you performed across the six fluency dimensions.</Text>
            <View style={{ marginTop: 14, gap: 14 }}>
              {CATS.map((cat) => {
                const v = Number(report.scores?.[cat] ?? 0);
                const c = v >= 80 ? "#10B981" : v >= 60 ? "#F59E0B" : "#EF4444";
                return (
                  <View key={cat}>
                    <View style={rdr.scoreTop}>
                      <Text style={rdr.scoreLbl}>{CAT_LABELS[cat]}</Text>
                      <Text style={[rdr.scoreVal, { color: c }]}>{v}</Text>
                    </View>
                    <View style={rdr.barTrack}>
                      <View style={[rdr.barFill, { width: `${Math.min(100, Math.max(0, v))}%`, backgroundColor: c }]} />
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {tab === "tips" && (
          <View style={rdr.card} testID="tips-tab">
            <Text style={rdr.cardTitle}>Improvement Suggestions</Text>
            <Text style={rdr.cardSub}>Specific things to try based on what you actually said.</Text>

            {!tipsAvailable ? (
              <View style={{ alignItems: "center", paddingVertical: 28 }}>
                <Feather name="check-circle" size={28} color="#10B981" />
                <Text style={[rdr.empty, { textAlign: "center", marginTop: 8 }]}>
                  Great call — no specific corrections needed.
                </Text>
              </View>
            ) : (
              <View style={{ marginTop: 12, gap: 12 }}>
                {vocabUpgrades.length > 0 && (
                  <View>
                    <Text style={rdr.subHead}>Phrasing Upgrades</Text>
                    <View style={{ gap: 8 }}>
                      {vocabUpgrades.map((v: any, i: number) => (
                        <View key={`v${i}`} style={rdr.upgradeRow}>
                          <Text style={rdr.upgradeFrom}>{v.original}</Text>
                          <Feather name="arrow-right" size={12} color="#94A3B8" />
                          <Text style={rdr.upgradeTo}>{v.upgrade}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                {mistakes.length > 0 && (
                  <View style={{ marginTop: 8 }}>
                    <Text style={rdr.subHead}>Corrections</Text>
                    <View style={{ gap: 8 }}>
                      {mistakes.map((m: any, i: number) => (
                        <View key={`m${i}`} style={rdr.tipCard}>
                          <View style={rdr.tipHeadRow}>
                            <View style={rdr.tipCatPill}>
                              <Text style={rdr.tipCatTxt}>{m.category || "Tip"}</Text>
                            </View>
                          </View>
                          <Text style={rdr.tipOrig}>“{m.phrase}”</Text>
                          {m.issue ? <Text style={rdr.tipIssue}>{m.issue}</Text> : null}
                          {m.suggestion ? (
                            <View style={rdr.tipFix}>
                              <Feather name="arrow-down" size={12} color="#10B981" />
                              <Text style={rdr.tipFixTxt}>“{m.suggestion}”</Text>
                            </View>
                          ) : null}
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                {missed.length > 0 && (
                  <View style={{ marginTop: 8 }}>
                    <Text style={rdr.subHead}>Try Next Time</Text>
                    {missed.map((s: string, i: number) => (
                      <View key={`o${i}`} style={rdr.bulletRow}>
                        <View style={[rdr.bulletDot, { backgroundColor: "#F59E0B" }]} />
                        <Text style={rdr.bulletTxt}>{s}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}
          </View>
        )}

        {/* PERFORMANCE OVERVIEW — always visible footer card */}
        <View style={rdr.card}>
          <Text style={rdr.cardTitle}>Performance Overview</Text>
          <View style={rdr.perfRow}>
            {perfMetrics.map((m) => {
              const v = Number(report.scores?.[m.key] ?? 0);
              const c = v >= 80 ? "#10B981" : v >= 60 ? "#F59E0B" : "#EF4444";
              return (
                <View key={m.key} style={rdr.perfCell}>
                  <Feather name={m.icon} size={20} color={c} />
                  <Text style={rdr.perfLbl}>{m.label}</Text>
                  <Text style={[rdr.perfVal, { color: c }]}>{v}/100</Text>
                </View>
              );
            })}
          </View>
        </View>

        {/* PRACTICE AGAIN — big outlined button at the very bottom */}
        <TouchableOpacity
          onPress={() => router.replace({ pathname: "/scenarios/[id]", params: { id: report.scenario_id } })}
          style={rdr.bigPracticeBtn}
          testID="practice-again-button"
        >
          <Feather name="rotate-cw" size={16} color="#7C3AED" />
          <Text style={rdr.bigPracticeTxt}>Practice Again</Text>
        </TouchableOpacity>

        <View style={{ height: 24 }} />
      </ScrollView>

      {/* BETTER PHRASE POPOVER */}
      <Modal visible={!!popover} transparent animationType="fade" onRequestClose={() => setPopover(null)}>
        <Pressable style={rdr.popBackdrop} onPress={() => setPopover(null)}>
          <Pressable style={rdr.popCard} onPress={(e) => e.stopPropagation()}>
            <View style={rdr.popHead}>
              <View style={rdr.popIcon}>
                <Feather name="star" size={14} color="#7C3AED" />
              </View>
              <Text style={rdr.popTitle}>Better Phrase</Text>
            </View>
            <Text style={rdr.popOriginal}>&ldquo;{popover?.original}&rdquo;</Text>
            <View style={rdr.popArrow}>
              <Feather name="arrow-down" size={14} color="#94A3B8" />
            </View>
            <Text style={rdr.popSuggestion}>&ldquo;{popover?.suggestion}&rdquo;</Text>
            {popover?.type === "yellow" && (
              <>
                <Text style={rdr.popWhy}>Why?</Text>
                <Text style={rdr.popWhyTxt}>This sounds more natural and polite.</Text>
              </>
            )}
            {popover?.type === "red" && (
              <>
                <Text style={rdr.popWhy}>Why?</Text>
                <Text style={rdr.popWhyTxt}>This is grammatically incorrect — use the corrected version above.</Text>
              </>
            )}
            <TouchableOpacity onPress={() => setPopover(null)} style={rdr.popClose}>
              <Text style={rdr.popCloseTxt}>Got it</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

function Stat({ label, value, icon, valueColor }: { label: string; value: string; icon: any; valueColor?: string }) {
  return (
    <View style={rdr.statBox}>
      <View style={rdr.statHeadRow}>
        <Feather name={icon} size={11} color="#94A3B8" />
        <Text style={rdr.statLbl}>{label}</Text>
      </View>
      <Text style={[rdr.statVal, valueColor && { color: valueColor }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function ScoreGauge({ value, color }: { value: number; color: string }) {
  const size = 88;
  const stroke = 9;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const sweep = Math.PI * 1.5; // 270° arc
  const arcLen = (circumference * 3) / 4;
  const progress = Math.min(100, Math.max(0, value)) / 100;
  const dash = arcLen * progress;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} style={{ transform: [{ rotate: "135deg" }] }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="#E2E8F0"
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${arcLen} ${circumference}`}
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference}`}
        />
      </Svg>
      <View style={{ position: "absolute", alignItems: "center" }}>
        <Text style={{ fontSize: 24, fontWeight: "800", color: "#0F172A" }}>{Math.round(value)}</Text>
        <Text style={{ fontSize: 10, color: "#94A3B8", fontWeight: "600" }}>/ 100</Text>
      </View>
    </View>
  );
}

const rdr = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#F8FAFC" },
  topbar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E2E8F0",
    gap: 8,
  },
  iconBtn: {
    width: 36, height: 36, borderRadius: 10,
    backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center",
  },
  topTitle: { fontSize: 16, fontWeight: "800", color: "#0F172A" },
  topTitleCenter: { flex: 1, textAlign: "center", fontSize: 16, fontWeight: "800", color: "#7C3AED" },
  topSub: { fontSize: 11, color: "#64748B", marginTop: 1 },
  shareBtn: {
    flexDirection: "row", alignItems: "center", gap: 5,
    borderWidth: 1, borderColor: "#C4B5FD",
    paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8,
  },
  shareBtnTxt: { color: "#7C3AED", fontSize: 12, fontWeight: "700" },
  practiceBtn: {
    flexDirection: "row", alignItems: "center", gap: 5,
    backgroundColor: "#7C3AED",
    paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8,
  },
  practiceBtnTxt: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },

  scroll: { padding: 14, gap: 14 },

  // HERO
  hero: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  dressBox: {
    width: 72, height: 72, borderRadius: 12,
    backgroundColor: "#FEE2E2", alignItems: "center", justifyContent: "center",
  },
  dressEmoji: { fontSize: 38 },
  heroTitle: { fontSize: 17, fontWeight: "800", color: "#0F172A" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6, flexWrap: "wrap" },
  difficultyPill: { backgroundColor: "#DCFCE7", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  difficultyTxt: { color: "#15803D", fontSize: 10, fontWeight: "800", letterSpacing: 0.3 },
  dotSep: { width: 3, height: 3, borderRadius: 999, backgroundColor: "#CBD5E1" },
  metaSubtxt: { color: "#64748B", fontSize: 11, fontWeight: "500" },
  gridStats: { flexDirection: "row", marginTop: 10, gap: 10, flexWrap: "wrap" },
  statBox: { flexBasis: "30%", flexGrow: 1, minWidth: 90, gap: 2 },
  statHeadRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  statLbl: { color: "#94A3B8", fontSize: 10, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.4 },
  statVal: { color: "#0F172A", fontSize: 13, fontWeight: "700" },
  gaugeBox: { alignItems: "center", justifyContent: "center", gap: 2, minWidth: 90 },
  gaugeLabel: { fontSize: 10, color: "#64748B", marginTop: 4, fontWeight: "600" },
  gaugeLabelBold: { fontSize: 12, fontWeight: "800" },

  // TABS
  tabs: {
    flexDirection: "row",
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  tabBtn: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 11, gap: 4, flexDirection: "row" },
  tabTxt: { color: "#64748B", fontSize: 12, fontWeight: "700" },
  tabTxtActive: { color: "#7C3AED" },
  tabUnderline: { position: "absolute", bottom: 2, left: "20%", right: "20%", height: 2, backgroundColor: "#7C3AED", borderRadius: 2 },

  // CARDS
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  cardTitle: { fontSize: 16, fontWeight: "800", color: "#0F172A" },
  cardSub: { fontSize: 12, color: "#64748B", marginTop: 2 },
  summaryText: { fontSize: 14, color: "#334155", lineHeight: 21, marginTop: 10 },
  subHead: { fontSize: 11, color: "#475569", fontWeight: "800", letterSpacing: 0.6, textTransform: "uppercase", marginBottom: 8 },
  bulletRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 4 },
  bulletDot: { width: 7, height: 7, borderRadius: 999, marginTop: 7 },
  bulletTxt: { color: "#334155", fontSize: 13, lineHeight: 19, flex: 1 },
  empty: { color: "#94A3B8", fontSize: 13, fontStyle: "italic", marginTop: 8 },

  // TRANSCRIPT
  transHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  aiToggle: {
    flexDirection: "row", alignItems: "center", gap: 4,
    borderWidth: 1, borderColor: "#C4B5FD",
    paddingHorizontal: 9, paddingVertical: 6, borderRadius: 8,
  },
  aiToggleOn: { backgroundColor: "#7C3AED", borderColor: "#7C3AED" },
  aiToggleTxt: { color: "#7C3AED", fontSize: 11, fontWeight: "700" },
  legend: { flexDirection: "row", gap: 14, marginTop: 10 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 999 },
  legendTxt: { color: "#64748B", fontSize: 11, fontWeight: "600" },
  lineRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  lineIcon: {
    width: 22, height: 22, borderRadius: 999,
    backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center", marginTop: 1,
  },
  lineTs: { color: "#94A3B8", fontSize: 11, fontWeight: "700", minWidth: 38, marginTop: 3 },
  lineBody: { flex: 1 },
  lineText: { color: "#0F172A", fontSize: 14, lineHeight: 21 },
  aiTag: { color: "#7C3AED", fontWeight: "800", fontSize: 12 },
  hlRed: { backgroundColor: "#FECACA", color: "#7F1D1D", borderRadius: 4 },
  hlYellow: { backgroundColor: "#FEF3C7", color: "#92400E", borderRadius: 4 },
  footerHint: {
    flexDirection: "row", alignItems: "center", gap: 6,
    marginTop: 14, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#F1F5F9",
  },
  footerHintTxt: { color: "#94A3B8", fontSize: 11, flex: 1 },

  // ANALYSIS
  scoreTop: { flexDirection: "row", justifyContent: "space-between", marginBottom: 5 },
  scoreLbl: { color: "#0F172A", fontSize: 13, fontWeight: "700" },
  scoreVal: { fontSize: 13, fontWeight: "800" },
  barTrack: { height: 7, backgroundColor: "#F1F5F9", borderRadius: 999, overflow: "hidden" },
  barFill: { height: 7, borderRadius: 999 },

  // POPOVER
  popBackdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)", alignItems: "center", justifyContent: "center", padding: 16 },
  popCard: { width: "100%", maxWidth: 320, backgroundColor: "#FFFFFF", borderRadius: 16, padding: 16 },
  popHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  popIcon: { width: 26, height: 26, borderRadius: 999, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" },
  popTitle: { fontSize: 15, fontWeight: "800", color: "#0F172A" },
  popOriginal: { fontSize: 13, color: "#94A3B8", textAlign: "center", textDecorationLine: "line-through" },
  popArrow: { alignItems: "center", marginVertical: 4 },
  popSuggestion: { fontSize: 15, color: "#10B981", textAlign: "center", fontWeight: "700" },
  popWhy: { fontSize: 11, color: "#475569", fontWeight: "800", marginTop: 12 },
  popWhyTxt: { fontSize: 12, color: "#64748B", marginTop: 3, lineHeight: 18 },
  popClose: { marginTop: 14, alignSelf: "flex-end" },
  popCloseTxt: { color: "#7C3AED", fontWeight: "800", fontSize: 13 },

  // TIPS TAB
  upgradeRow: {
    flexDirection: "row", alignItems: "center", gap: 8,
    backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: "#E2E8F0",
    paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10,
  },
  upgradeFrom: { color: "#64748B", fontSize: 13, textDecorationLine: "line-through" },
  upgradeTo: { color: "#0F172A", fontSize: 13, fontWeight: "700", flex: 1 },
  tipCard: {
    backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: "#E2E8F0",
    padding: 12, borderRadius: 10, gap: 6,
  },
  tipHeadRow: { flexDirection: "row" },
  tipCatPill: { backgroundColor: "#FEF3C7", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, alignSelf: "flex-start" },
  tipCatTxt: { color: "#92400E", fontSize: 10, fontWeight: "800", letterSpacing: 0.3 },
  tipOrig: { color: "#334155", fontSize: 13, fontStyle: "italic" },
  tipIssue: { color: "#64748B", fontSize: 12, lineHeight: 18 },
  tipFix: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  tipFixTxt: { color: "#047857", fontSize: 13, fontWeight: "700", flex: 1 },

  // PERFORMANCE OVERVIEW (footer card)
  perfRow: { flexDirection: "row", marginTop: 14, justifyContent: "space-between", gap: 4 },
  perfCell: { flex: 1, alignItems: "center", gap: 4 },
  perfLbl: { color: "#64748B", fontSize: 11, fontWeight: "600", textAlign: "center" },
  perfVal: { fontSize: 13, fontWeight: "800" },

  // BIG PRACTICE AGAIN BOTTOM BUTTON
  bigPracticeBtn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
    borderWidth: 1.5, borderColor: "#7C3AED",
    backgroundColor: "#FFFFFF",
    paddingVertical: 16, borderRadius: 12,
  },
  bigPracticeTxt: { color: "#7C3AED", fontSize: 15, fontWeight: "800" },
});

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
