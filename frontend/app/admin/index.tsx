import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api, clearAdminPin, getAdminPin, setAdminPin } from "@/src/api";
import { colors, radii, spacing } from "@/src/theme";

export default function AdminScreen() {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [authed, setAuthed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<"scenarios" | "sessions" | "reports">("scenarios");
  const [scenarios, setScenarios] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);

  useEffect(() => {
    (async () => {
      const saved = await getAdminPin();
      if (saved) {
        try {
          await api.adminLogin(saved);
          setPin(saved);
          setAuthed(true);
        } catch {
          await clearAdminPin();
        }
      }
    })();
  }, []);

  const doLogin = useCallback(async () => {
    if (!pin) return;
    setLoading(true);
    try {
      await api.adminLogin(pin);
      await setAdminPin(pin);
      setAuthed(true);
    } catch (e: any) {
      Alert.alert("Invalid PIN", "Default admin PIN is 4242");
    } finally {
      setLoading(false);
    }
  }, [pin]);

  const loadAll = useCallback(async () => {
    if (!authed) return;
    setLoading(true);
    try {
      const [s, ses, rep] = await Promise.all([
        api.listScenarios(),
        api.adminSessions(pin),
        api.adminReports(pin),
      ]);
      setScenarios(s.scenarios);
      setSessions(ses.sessions);
      setReports(rep.reports);
    } catch (e: any) {
      console.warn(e);
    } finally {
      setLoading(false);
    }
  }, [authed, pin]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const deleteScenario = (id: string, title: string) => {
    Alert.alert("Delete scenario?", title, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await api.adminDeleteScenario(pin, id);
            loadAll();
          } catch (e: any) {
            Alert.alert("Failed", e?.message || "");
          }
        },
      },
    ]);
  };

  if (!authed) {
    return (
      <SafeAreaView style={styles.safe} edges={["top"]}>
        <View style={styles.topbar}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} testID="back-button">
            <Feather name="chevron-left" size={22} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.topTitle}>Admin Console</Text>
          <View style={{ width: 36 }} />
        </View>

        <View style={styles.loginCard}>
          <Feather name="shield" size={28} color={colors.accent} />
          <Text style={styles.loginTitle}>Enter Admin PIN</Text>
          <Text style={styles.loginSub}>Default PIN is 4242 (change via ADMIN_PIN env)</Text>
          <TextInput
            value={pin}
            onChangeText={setPin}
            placeholder="• • • •"
            placeholderTextColor={colors.textTertiary}
            keyboardType="number-pad"
            secureTextEntry
            style={styles.pinInput}
            testID="admin-pin-input"
            maxLength={8}
          />
          <TouchableOpacity onPress={doLogin} style={styles.loginBtn} disabled={loading} testID="admin-login-button">
            {loading ? <ActivityIndicator color={colors.primaryFg} /> : <Text style={styles.loginBtnText}>Unlock</Text>}
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.topbar}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} testID="back-button">
          <Feather name="chevron-left" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.topTitle}>Admin Console</Text>
        <TouchableOpacity
          onPress={async () => {
            await clearAdminPin();
            setAuthed(false);
            setPin("");
          }}
          style={styles.backBtn}
          testID="admin-logout"
        >
          <Feather name="log-out" size={18} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      <View style={styles.tabs}>
        {(["scenarios", "sessions", "reports"] as const).map((t) => (
          <TouchableOpacity
            key={t}
            onPress={() => setTab(t)}
            style={[styles.tab, tab === t && styles.tabActive]}
            testID={`admin-tab-${t}`}
          >
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>{t.toUpperCase()}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.list} testID="admin-content">
          {tab === "scenarios" &&
            scenarios.map((s) => (
              <View key={s.id} style={styles.row} testID={`admin-scenario-${s.id}`}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {s.title}
                  </Text>
                  <Text style={styles.rowSub}>
                    {s.category} · {s.difficulty} · {s.duration_min}m
                  </Text>
                </View>
                <TouchableOpacity onPress={() => deleteScenario(s.id, s.title)} testID={`delete-${s.id}`}>
                  <Feather name="trash-2" size={18} color={colors.danger} />
                </TouchableOpacity>
              </View>
            ))}
          {tab === "sessions" &&
            (sessions.length === 0 ? (
              <Text style={styles.emptyText}>No sessions yet.</Text>
            ) : (
              sessions.map((s) => (
                <View key={s.id} style={styles.row} testID={`admin-session-${s.id}`}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{s.scenario_title}</Text>
                    <Text style={styles.rowSub}>
                      {s.status} · {(s.messages || []).length} turns ·{" "}
                      {new Date(s.started_at).toLocaleString()}
                    </Text>
                  </View>
                </View>
              ))
            ))}
          {tab === "reports" &&
            (reports.length === 0 ? (
              <Text style={styles.emptyText}>No reports yet.</Text>
            ) : (
              reports.map((r) => (
                <TouchableOpacity
                  key={r.id}
                  style={styles.row}
                  onPress={() => router.push({ pathname: "/report/[id]", params: { id: r.id } })}
                  testID={`admin-report-${r.id}`}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{r.scenario_title}</Text>
                    <Text style={styles.rowSub}>
                      Score {r.overall_score} · {new Date(r.created_at).toLocaleString()}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={16} color={colors.textTertiary} />
                </TouchableOpacity>
              ))
            ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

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
  loginCard: {
    margin: spacing.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.xl,
    alignItems: "center",
    gap: spacing.md,
  },
  loginTitle: { fontSize: 18, fontWeight: "700", color: colors.textPrimary },
  loginSub: { fontSize: 12, color: colors.textSecondary, textAlign: "center" },
  pinInput: {
    width: "60%",
    textAlign: "center",
    fontSize: 24,
    letterSpacing: 8,
    paddingVertical: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.input,
    backgroundColor: colors.background,
    color: colors.textPrimary,
  },
  loginBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 14,
    paddingHorizontal: 32,
    borderRadius: radii.button,
    minWidth: 160,
    alignItems: "center",
  },
  loginBtnText: { color: colors.primaryFg, fontWeight: "700", fontSize: 15 },
  tabs: { flexDirection: "row", padding: spacing.md, gap: spacing.sm },
  tab: {
    flex: 1,
    paddingVertical: spacing.sm + 2,
    backgroundColor: colors.surface,
    borderRadius: radii.button,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { fontSize: 11, fontWeight: "700", color: colors.textSecondary, letterSpacing: 1 },
  tabTextActive: { color: colors.primaryFg },
  list: { padding: spacing.md, gap: spacing.sm + 2, paddingBottom: spacing.xxl },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.button,
    padding: spacing.md,
  },
  rowTitle: { fontSize: 14, fontWeight: "600", color: colors.textPrimary },
  rowSub: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  emptyText: { color: colors.textSecondary, textAlign: "center", padding: spacing.xl },
});
