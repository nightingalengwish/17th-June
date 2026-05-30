// API client + guest-id management for Nightingale AI.
import { storage } from "@/src/utils/storage";

const BASE = process.env.EXPO_PUBLIC_BACKEND_URL || "";

const GUEST_KEY = "nightingale.guest_id";
const ADMIN_PIN_KEY = "nightingale.admin_pin";

function uuid(): string {
  // RFC4122 v4-ish lite (good enough for guest id)
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function getGuestId(): Promise<string> {
  const existing = await storage.getItem<string>(GUEST_KEY, "");
  if (existing && typeof existing === "string" && existing.length > 0) {
    return existing;
  }
  const id = "g-" + uuid();
  await storage.setItem(GUEST_KEY, id);
  return id;
}

export async function setAdminPin(pin: string) {
  await storage.setItem(ADMIN_PIN_KEY, pin);
}
export async function getAdminPin(): Promise<string> {
  return (await storage.getItem<string>(ADMIN_PIN_KEY, "")) || "";
}
export async function clearAdminPin() {
  await storage.removeItem(ADMIN_PIN_KEY);
}

async function request<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${BASE}/api${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`API ${res.status}: ${txt}`);
  }
  return res.json();
}

export const api = {
  listCategories: () => request<{ categories: { key: string; label: string }[] }>("/categories"),
  listScenarios: (params?: { category?: string; difficulty?: string }) => {
    const q = new URLSearchParams();
    if (params?.category) q.append("category", params.category);
    if (params?.difficulty) q.append("difficulty", params.difficulty);
    const qs = q.toString();
    return request<{ scenarios: any[] }>(`/scenarios${qs ? "?" + qs : ""}`);
  },
  getScenario: (id: string) => request<any>(`/scenarios/${id}`),
  stats: (guestId: string) => request<any>(`/stats?guest_id=${encodeURIComponent(guestId)}`),
  startSession: (scenarioId: string, guestId: string, voice = "nova", roleChoice: "agent" | "customer" = "agent") =>
    request<any>("/sessions/start", {
      method: "POST",
      body: JSON.stringify({ scenario_id: scenarioId, guest_id: guestId, voice, role_choice: roleChoice }),
    }),
  sessionTurn: (
    sessionId: string,
    payload: { guest_id: string; text?: string; audio_base64?: string; audio_format?: string; voice?: string; fast?: boolean }
  ) =>
    request<any>(`/sessions/${sessionId}/turn`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  endSession: (sessionId: string, guestId: string) =>
    request<any>(`/sessions/${sessionId}/end`, {
      method: "POST",
      body: JSON.stringify({ guest_id: guestId }),
    }),
  listReports: (guestId: string) =>
    request<{ reports: any[] }>(`/reports?guest_id=${encodeURIComponent(guestId)}`),
  getReport: (reportId: string) => request<any>(`/reports/${reportId}`),
  defineWord: (w: string) => request<any>(`/word?w=${encodeURIComponent(w)}`),
  sayWord: (text: string) => request<{ audio_b64: string }>(`/say?text=${encodeURIComponent(text)}`),
  // Fluency Assessment
  fluencyStart: (guestId: string) =>
    request<{
      assessment_id: string;
      pack: {
        listening: { index: number; audio_text: string; question: string }[];
        vocabulary: { index: number; stem: string; options: string[] }[];
        grammar: { index: number; stem: string; options: string[] }[];
        sentence_formation: { index: number; prompt: string; must_include: string[] }[];
      };
    }>("/fluency/start", {
      method: "POST",
      body: JSON.stringify({ guest_id: guestId }),
    }),
  fluencyComplete: (assessmentId: string, guestId: string, answers: any) =>
    request<any>(`/fluency/${assessmentId}/complete`, {
      method: "POST",
      body: JSON.stringify({ guest_id: guestId, answers }),
    }),
  fluencyResult: (assessmentId: string) => request<any>(`/fluency/result/${assessmentId}`),
  fluencyCurrent: (guestId: string) =>
    request<any>(`/fluency/current?guest_id=${encodeURIComponent(guestId)}`),
  fluencyHistory: (guestId: string) =>
    request<{ history: any[] }>(`/fluency/history?guest_id=${encodeURIComponent(guestId)}`),
  // Phase 2: Pronunciation + Part B
  fluencyPronunciationParagraphs: (assessmentId: string, guestId: string) =>
    request<{ paragraphs: { id: string; text: string }[] }>(
      `/fluency/${assessmentId}/pronunciation/paragraphs?guest_id=${encodeURIComponent(guestId)}`,
    ),
  fluencyPronunciationSubmit: (
    assessmentId: string,
    qIdx: number,
    guestId: string,
    audioB64: string,
    audioFormat: string,
  ) =>
    request<{ q_idx: number; transcript: string; score: number; note: string }>(
      `/fluency/${assessmentId}/pronunciation/${qIdx}`,
      {
        method: "POST",
        body: JSON.stringify({ guest_id: guestId, audio_b64: audioB64, audio_format: audioFormat }),
      },
    ),
  fluencyPartbSetup: (assessmentId: string, guestId: string) =>
    request<{
      scenarios: {
        idx: number; id: string; title: string; subtitle: string;
        user_role: string; ai_role: string; company: string;
        issue: string; issue_tag: string; instructions: string;
      }[];
      calls: any[];
    }>(`/fluency/${assessmentId}/partb/setup`, {
      method: "POST",
      body: JSON.stringify({ guest_id: guestId }),
    }),
  fluencyPartbTurn: (
    assessmentId: string,
    callIdx: number,
    guestId: string,
    audioB64: string,
    audioFormat: string,
  ) =>
    request<{ user_transcript: string; ai_text: string; ai_audio_b64: string; turn_count: number }>(
      `/fluency/${assessmentId}/partb/${callIdx}/turn`,
      {
        method: "POST",
        body: JSON.stringify({ guest_id: guestId, audio_b64: audioB64, audio_format: audioFormat }),
      },
    ),
  fluencyPartbEnd: (
    assessmentId: string,
    callIdx: number,
    guestId: string,
    durationSeconds: number,
    completed: boolean,
  ) =>
    request<{ call_idx: number; score: number; max: number; completed: boolean; skills: any; note: string }>(
      `/fluency/${assessmentId}/partb/${callIdx}/end`,
      {
        method: "POST",
        body: JSON.stringify({ guest_id: guestId, duration_seconds: durationSeconds, completed }),
      },
    ),
  fluencyFinalize: (assessmentId: string, guestId: string, skipPartB = false) =>
    request<any>(`/fluency/${assessmentId}/finalize`, {
      method: "POST",
      body: JSON.stringify({ guest_id: guestId, skip_part_b: skipPartB }),
    }),
  // Admin
  adminLogin: (pin: string) =>
    request<{ ok: boolean }>("/admin/login", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  adminSessions: (pin: string) =>
    request<{ sessions: any[] }>("/admin/sessions", {
      headers: { "X-Admin-Pin": pin },
    }),
  adminReports: (pin: string) =>
    request<{ reports: any[] }>("/admin/reports", {
      headers: { "X-Admin-Pin": pin },
    }),
  adminCreateScenario: (pin: string, body: any) =>
    request<any>("/scenarios", {
      method: "POST",
      headers: { "X-Admin-Pin": pin },
      body: JSON.stringify(body),
    }),
  adminUpdateScenario: (pin: string, id: string, body: any) =>
    request<any>(`/scenarios/${id}`, {
      method: "PUT",
      headers: { "X-Admin-Pin": pin },
      body: JSON.stringify(body),
    }),
  adminDeleteScenario: (pin: string, id: string) =>
    request<any>(`/scenarios/${id}`, {
      method: "DELETE",
      headers: { "X-Admin-Pin": pin },
    }),
};
