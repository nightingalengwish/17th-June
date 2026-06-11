// Profile screen — minimal MVP stub.
import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function Profile() {
  const router = useRouter();
  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.headerRow}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}>
          <Feather name="chevron-left" size={20} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Profile</Text>
        <View style={{ width: 36 }} />
      </View>
      <View style={styles.content}>
        <View style={styles.avatar}>
          <Feather name="user" size={36} color="#0EA5E9" />
        </View>
        <Text style={styles.name}>Guest User</Text>
        <Text style={styles.subtitle}>Sign-in coming soon</Text>
        <TouchableOpacity style={styles.cta} onPress={() => router.replace("/")}>
          <Feather name="home" size={16} color="#FFFFFF" />
          <Text style={styles.ctaText}>Back to Home</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#F0F9FF" },
  headerRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 16, paddingVertical: 12,
  },
  headerBtn: {
    width: 36, height: 36, borderRadius: 12,
    backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E0F2FE",
    alignItems: "center", justifyContent: "center",
  },
  headerTitle: { fontSize: 16, fontWeight: "700", color: "#0F172A" },
  content: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 32 },
  avatar: {
    width: 84, height: 84, borderRadius: 999,
    backgroundColor: "#E0F2FE", alignItems: "center", justifyContent: "center",
  },
  name: { fontSize: 20, fontWeight: "700", color: "#0F172A", marginTop: 8 },
  subtitle: { fontSize: 13, color: "#64748B" },
  cta: {
    marginTop: 16, flexDirection: "row", alignItems: "center", gap: 6,
    backgroundColor: "#0EA5E9", paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12,
  },
  ctaText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
});
