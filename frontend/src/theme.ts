// Shared design tokens (Light theme only, Slate + Forest palette).
export const colors = {
  background: "#FFFFFF",
  surface: "#F8FAFC",
  surfaceAlt: "#F1F5F9",
  border: "#E2E8F0",
  borderStrong: "#CBD5E1",
  primary: "#0F172A",
  primaryFg: "#FFFFFF",
  accent: "#065F46",
  accentSubtle: "#D1FAE5",
  textPrimary: "#0F172A",
  textSecondary: "#475569",
  textTertiary: "#94A3B8",
  success: "#10B981",
  warning: "#F59E0B",
  danger: "#EF4444",
  dangerSubtle: "#FEE2E2",
};

export const radii = {
  card: 16,
  button: 12,
  input: 10,
  pill: 999,
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};

export const fontWeights = {
  regular: "400" as const,
  medium: "500" as const,
  semibold: "600" as const,
  bold: "700" as const,
};

export const categoryColors: Record<string, { bg: string; fg: string; emoji: string }> = {
  ecommerce: { bg: "#EEF2FF", fg: "#3730A3", emoji: "🛍️" },
  hospitality: { bg: "#FEF3C7", fg: "#92400E", emoji: "🏨" },
  social: { bg: "#FCE7F3", fg: "#9D174D", emoji: "🫖" },
  sales: { bg: "#DBEAFE", fg: "#1E40AF", emoji: "🚗" },
  food: { bg: "#FFE4E6", fg: "#9F1239", emoji: "🍱" },
  healthcare: { bg: "#D1FAE5", fg: "#065F46", emoji: "🏥" },
  travel: { bg: "#E0F2FE", fg: "#075985", emoji: "✈️" },
  utility: { bg: "#FEF9C3", fg: "#854D0E", emoji: "🔧" },
  telecom: { bg: "#EDE9FE", fg: "#5B21B6", emoji: "📡" },
  banking: { bg: "#FEE2E2", fg: "#991B1B", emoji: "💳" },
  professional: { bg: "#E0E7FF", fg: "#3730A3", emoji: "💼" },
  education: { bg: "#FCE7F3", fg: "#9D174D", emoji: "🎓" },
};

export function difficultyColor(d: string) {
  if (d === "Beginner") return { bg: "#D1FAE5", fg: "#065F46" };
  if (d === "Intermediate") return { bg: "#FEF3C7", fg: "#92400E" };
  return { bg: "#FEE2E2", fg: "#991B1B" };
}
