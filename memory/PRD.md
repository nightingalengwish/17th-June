# Nightingale AI — Product Requirements Doc (MVP)

## Overview
Nightingale AI ("ENGWISH AI") is a mobile-first **AI-powered spoken-English roleplay training** app. Users practise real workplace conversations — customer support, sales, travel agent, hospital reception, hotel booking, etc. — by speaking with an AI customer that stays in character. After each call, a detailed performance report is generated.

## Tech Stack
- **Frontend**: React Native Expo (SDK 54) with expo-router, TypeScript, react-native-reanimated, expo-audio (recording), @expo/vector-icons (Feather)
- **Backend**: FastAPI + Motor (async MongoDB)
- **AI**:
  - **Chat**: OpenAI GPT-4o via `emergentintegrations.LlmChat` (Emergent Universal Key)
  - **STT**: OpenAI Whisper-1 via `emergentintegrations.OpenAISpeechToText`
  - **TTS**: OpenAI TTS-1 (voice: nova) via `emergentintegrations.OpenAITextToSpeech`
- **Storage**: MongoDB (collections: `scenarios`, `sessions`, `reports`)

## Core Features (✅ implemented)
1. **Dashboard** — practice stats (today / total / sessions / avg score), continue practice card, all 12 scenario categories, recent reports.
2. **Scenario library** — 20 seeded scenarios, filter by category, difficulty + duration pills.
3. **Scenario briefing** — full customer file (name/order/product/booking/etc), objective, hidden challenges.
4. **Live Call Screen** — most important screen:
   - Auto-starts session, plays AI opening line (TTS audio)
   - Collapsible CRM-style customer info panel
   - Animated AI waveform / state visualizer (idle / speaking / listening / thinking)
   - Live transcript bubbles
   - Mic record button (web: MediaRecorder, native: expo-audio) + text-input fallback
   - Mute and End-call controls + call timer
5. **Post-call Report** — 0-100 overall score, 6 category bars (Grammar / Fluency / Confidence / Communication / Professionalism / Listening), strengths, expandable mistakes with corrections, vocab upgrades, recommendations, missed opportunities, full transcript, share button, "practice again" CTA.
6. **Reports History** — all past reports, sorted newest first, with score badges.
7. **Admin Console** (PIN-protected, default `4242`):
   - Scenarios tab — list + delete
   - Sessions tab — all sessions across guests
   - Reports tab — all reports
8. **20 Seeded Scenarios** — Pre-order Red Dress, Refund Wrong Size, London Hotel, Tea-Party Hobbies, Nissan Patrol Sales, Stale Food Refund, Hospital Appointment, Visa+Flight, Surprise Party, LPG Address Change, Internet Complaint, Airline Baggage, Restaurant Booking, Phone Warranty, Credit Card Fraud, Interview Schedule, Bali Honeymoon, Laptop BSOD, Data-Science Enrollment, Pharmacy Medicines.

## Key Design Decisions
- **Light theme only**, Slate + Forest palette, Linear/Zendesk/Notion aesthetic (per design_guidelines.json)
- **No authentication** — guest_id auto-generated on first launch, persisted via AsyncStorage
- **Text-fallback** alongside voice recording so users without a mic (or testing in a sandboxed browser) can still complete a call
- **Audio**: m4a on native, webm on web — both supported by Whisper-1

## API Surface (all prefixed `/api`)
- `GET /categories` · `GET /scenarios` · `GET /scenarios/{id}` · `POST /scenarios` · `PUT /scenarios/{id}` · `DELETE /scenarios/{id}`
- `POST /sessions/start` · `POST /sessions/{id}/turn` · `POST /sessions/{id}/end` · `GET /sessions/{id}`
- `GET /reports?guest_id=` · `GET /reports/{id}`
- `GET /stats?guest_id=`
- `POST /admin/login` · `GET /admin/sessions` · `GET /admin/reports` (require X-Admin-Pin header)

## Business Enhancement Opportunities (future)
- Tiered subscription ("Free 5 calls / Pro unlimited") gated by Stripe
- Custom-scenario builder for corporate L&D buyers (B2B)
- Shareable score cards (LinkedIn / WhatsApp) — already groundwork via Share button
