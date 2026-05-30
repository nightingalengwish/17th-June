// Fluency level utilities — maps a numeric score (0-100) to a level code, label, and brand colour.

export type FluencyLevel = {
  code: string;
  label: string;
  cutoff: number;
  color: string;
  bg: string;
  fg: string;
};

// (cutoff, code, label, primary colour for badge bg, accent fg)
const LEVEL_TABLE: FluencyLevel[] = [
  { cutoff: 95, code: "Native", label: "Highly Educated Native Speaker", color: "#065F46", bg: "#D1FAE5", fg: "#065F46" },
  { cutoff: 90, code: "A1",     label: "Almost Native",                  color: "#15803D", bg: "#DCFCE7", fg: "#14532D" },
  { cutoff: 80, code: "A2",     label: "Advanced Fluent",                color: "#0E7490", bg: "#CFFAFE", fg: "#155E75" },
  { cutoff: 70, code: "B1",     label: "Upper Intermediate",             color: "#1D4ED8", bg: "#DBEAFE", fg: "#1E3A8A" },
  { cutoff: 60, code: "B2",     label: "Intermediate",                   color: "#7C3AED", bg: "#EDE9FE", fg: "#5B21B6" },
  { cutoff: 50, code: "C1",     label: "Lower Intermediate",             color: "#C2410C", bg: "#FFEDD5", fg: "#9A3412" },
  { cutoff: 40, code: "C2",     label: "Elementary",                     color: "#B91C1C", bg: "#FEE2E2", fg: "#7F1D1D" },
  { cutoff: 30, code: "D1",     label: "Beginner",                       color: "#9F1239", bg: "#FCE7F3", fg: "#831843" },
  { cutoff: 20, code: "D2",     label: "Basic User",                     color: "#737373", bg: "#F5F5F4", fg: "#3F3F46" },
  { cutoff: 0,  code: "D3",     label: "Very Limited",                   color: "#525252", bg: "#F1F5F9", fg: "#334155" },
] as any;

export function levelForScore(score: number): FluencyLevel {
  for (const lvl of LEVEL_TABLE as unknown as FluencyLevel[]) {
    if (score >= lvl.cutoff) return lvl;
  }
  return LEVEL_TABLE[LEVEL_TABLE.length - 1] as unknown as FluencyLevel;
}

export function nextLevel(currentScore: number): FluencyLevel | null {
  const cur = levelForScore(currentScore);
  const list = LEVEL_TABLE as unknown as FluencyLevel[];
  const idx = list.findIndex((l) => l.code === cur.code);
  if (idx <= 0) return null; // already at top
  return list[idx - 1];
}

export function formatTrend(trend: number | null | undefined): { text: string; positive: boolean | null } {
  if (trend === null || trend === undefined) return { text: "First assessment", positive: null };
  if (trend > 0) return { text: `+${trend} since last`, positive: true };
  if (trend < 0) return { text: `${trend} since last`, positive: false };
  return { text: "No change", positive: null };
}
