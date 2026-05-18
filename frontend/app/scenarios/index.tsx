import { Feather } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { categoryColors, colors, difficultyColor, radii, spacing } from "@/src/theme";

export default function ScenariosList() {
  const router = useRouter();
  const params = useLocalSearchParams<{ category?: string }>();
  const [scenarios, setScenarios] = useState<any[]>([]);
  const [categories, setCategories] = useState<{ key: string; label: string }[]>([]);
  const [activeCategory, setActiveCategory] = useState<string | undefined>(params.category);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, c] = await Promise.all([
        api.listScenarios(activeCategory ? { category: activeCategory } : undefined),
        api.listCategories(),
      ]);
      setScenarios(s.scenarios);
      setCategories(c.categories);
    } catch (e) {
      console.warn(e);
    } finally {
      setLoading(false);
    }
  }, [activeCategory]);

  useEffect(() => {
    load();
  }, [load]);

  const headerLabel = useMemo(() => {
    if (!activeCategory) return "All Scenarios";
    return categories.find((c) => c.key === activeCategory)?.label || "Scenarios";
  }, [activeCategory, categories]);

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.topbar}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} testID="back-button">
          <Feather name="chevron-left" size={22} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.topTitle}>{headerLabel}</Text>
        <View style={{ width: 36 }} />
      </View>

      {/* Category chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsWrap}
      >
        <Chip
          label="All"
          active={!activeCategory}
          onPress={() => setActiveCategory(undefined)}
          testID="chip-all"
        />
        {categories.map((c) => (
          <Chip
            key={c.key}
            label={c.label}
            active={activeCategory === c.key}
            onPress={() => setActiveCategory(c.key)}
            testID={`chip-${c.key}`}
          />
        ))}
      </ScrollView>

      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.list} testID="scenarios-list">
          {scenarios.map((s) => {
            const palette = categoryColors[s.category] || { bg: colors.surfaceAlt, fg: colors.textPrimary, emoji: "📞" };
            const diff = difficultyColor(s.difficulty);
            return (
              <TouchableOpacity
                key={s.id}
                style={styles.card}
                onPress={() => router.push({ pathname: "/scenarios/[id]", params: { id: s.id } })}
                testID={`scenario-card-${s.id}`}
              >
                <View style={[styles.iconBox, { backgroundColor: palette.bg }]}>
                  <Text style={{ fontSize: 26 }}>{palette.emoji}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {s.title}
                  </Text>
                  <Text style={styles.cardRole} numberOfLines={1}>
                    You: {s.user_role}
                  </Text>
                  <View style={styles.metaRow}>
                    <View style={[styles.diffPill, { backgroundColor: diff.bg }]}>
                      <Text style={[styles.diffText, { color: diff.fg }]}>{s.difficulty}</Text>
                    </View>
                    <Text style={styles.metaText}>
                      <Feather name="clock" size={11} color={colors.textTertiary} /> {s.duration_min}m
                    </Text>
                  </View>
                </View>
                <Feather name="chevron-right" size={18} color={colors.textTertiary} />
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function Chip({
  label,
  active,
  onPress,
  testID,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[styles.chip, active && styles.chipActive]}
      testID={testID}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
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
  chipsWrap: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.sm },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    marginRight: 8,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13, color: colors.textSecondary, fontWeight: "500" },
  chipTextActive: { color: colors.primaryFg, fontWeight: "600" },
  loader: { flex: 1, alignItems: "center", justifyContent: "center" },
  list: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.card,
    padding: spacing.md,
  },
  iconBox: {
    width: 56,
    height: 56,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: { fontSize: 15, fontWeight: "600", color: colors.textPrimary },
  cardRole: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm },
  diffPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill },
  diffText: { fontSize: 10, fontWeight: "700" },
  metaText: { fontSize: 11, color: colors.textTertiary },
});
