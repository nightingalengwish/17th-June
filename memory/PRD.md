# Nightingale AI — Product Requirements Doc

## Overview
Nightingale AI ("ENGWISH AI") is a mobile-first AI-powered spoken-English roleplay training app. Users practise real workplace conversations (customer support, sales, travel agent, hospital reception, hotel booking, etc.) by speaking with an AI customer that stays in character. After each call, a detailed performance report is generated.

## Tech Stack
- **Frontend**: React Native Expo SDK 54, expo-router, TypeScript, react-native-reanimated, expo-audio, expo-file-system/legacy, @expo/vector-icons (Feather)
- **Backend**: FastAPI + Motor (async MongoDB)
- **AI** (via Emergent Universal Key):
  - GPT-4o for in-character roleplay (`emergentintegrations.LlmChat`)
  - Whisper-1 for speech-to-text (`OpenAISpeechToText`)
  - OpenAI TTS-1 (voice: nova) for AI voice (`OpenAITextToSpeech`)

## Implemented Features
1. **Dashboard** — today/total minutes, sessions count, avg score, continue-practice card, 12 categories, recent reports
2. **Scenario library** — 20 seeded scenarios, filterable by category
3. **Scenario briefing** — CRM-style customer file, objective, hidden challenges
4. **Live Call Screen** — collapsible customer panel, animated AI visualizer, live transcript (yellow user bubbles, white AI bubbles), call timer, mic/mute/end-call buttons, text-input fallback, "Replay {Customer}" pill button
5. **Post-call Report** — 0-100 overall, 6 category bars, strengths, expandable mistakes, vocab upgrades, recommendations, transcript, share, retry CTA
6. **Reports History**
7. **Admin Console** (PIN-protected, default 4242) — scenarios/sessions/reports tabs
8. **20 seeded scenarios** across e-commerce, hospitality, sales, travel, healthcare, banking, telecom, social, etc.

## Recent Fixes (in order)
1. Bundle syntax-error cleanup
2. Whisper transcription: tuple `(filename, bytes, mime)` instead of file path
3. Web audio playback via Blob URL
4. User message bubble text/color contrast → yellow `#FCD34D` background with `#0F172A` text
5. iOS audio routing → loudspeaker via `setAudioModeAsync({playsInSilentMode:true, shouldRouteThroughEarpiece:false})`
6. iOS playback file write via `expo-file-system/legacy` (LATEST — pending user verification on reload)

## Pending (tomorrow)
- Verify iOS audio playback after Expo Go reload
- **Option A — Auto-VAD hands-free mode** (browser + native VAD with expo-audio metering; loops STT → GPT → TTS without manual mic tap)
- **Option B — OpenAI Realtime API mode** (WebRTC, GPT-4o realtime, sub-second latency, interruption support) — **needs user's own OpenAI API key**
- Default mode preference (hands-free on/off)

## Business Enhancement Opportunities (future)
- Pro subscription gating Realtime mode (Stripe-keyed)
- Custom-scenario builder for corporate L&D
- Shareable LinkedIn/WhatsApp score cards (Share button groundwork already in place)

## API Surface (all prefixed `/api`)
- `GET /categories` · `GET /scenarios` · `GET /scenarios/{id}` · `POST/PUT/DELETE /scenarios` (admin)
- `POST /sessions/start` · `POST /sessions/{id}/turn` · `POST /sessions/{id}/end` · `GET /sessions/{id}`
- `GET /reports?guest_id=` · `GET /reports/{id}`
- `GET /stats?guest_id=`
- `POST /admin/login` · `GET /admin/sessions` · `GET /admin/reports` (require `X-Admin-Pin` header)
