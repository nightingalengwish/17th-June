"""Nightingale AI / ENGWISH AI — FastAPI backend for spoken-English roleplay."""
import asyncio
import base64
import io
import json
import logging
import os
import re
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import APIRouter, FastAPI, Header, HTTPException
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field
from starlette.middleware.cors import CORSMiddleware

from emergentintegrations.llm.chat import LlmChat, UserMessage
from emergentintegrations.llm.openai.speech_to_text import OpenAISpeechToText
from emergentintegrations.llm.openai.text_to_speech import OpenAITextToSpeech

from scenarios_seed import get_seed_scenarios

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("nightingale")

# ---------------------------------------------------------------------------
# Env
# ---------------------------------------------------------------------------
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]
EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")
ADMIN_PIN = os.environ.get("ADMIN_PIN", "4242")
CHAT_MODEL_PROVIDER = "openai"
CHAT_MODEL_NAME = "gpt-4o"  # great for fast realistic roleplay

# ---------------------------------------------------------------------------
# DB
# ---------------------------------------------------------------------------
client = AsyncIOMotorClient(MONGO_URL)
db = client[DB_NAME]

scenarios_col = db.scenarios
sessions_col = db.sessions
reports_col = db.reports
fluency_col = db.fluency_assessments

# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------
app = FastAPI(title="Nightingale AI")
api = APIRouter(prefix="/api")


# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------
class ScenarioIn(BaseModel):
    title: str
    category: str
    difficulty: str
    duration_min: int
    user_role: str
    ai_role: str
    context: str
    objective: str
    customer_info: Dict[str, Any] = Field(default_factory=dict)
    panel_type: str = "generic"
    opening_line: str
    ai_system_prompt: str
    hidden_challenges: List[str] = Field(default_factory=list)


class ScenarioOut(ScenarioIn):
    id: str


class StartSessionIn(BaseModel):
    scenario_id: str
    guest_id: str
    voice: Optional[str] = "nova"
    role_choice: Optional[str] = "agent"   # "agent" (default) or "customer"


class TurnIn(BaseModel):
    guest_id: str
    audio_base64: Optional[str] = None
    audio_format: Optional[str] = "webm"  # m4a (native) | webm (web)
    text: Optional[str] = None  # fallback text input
    voice: Optional[str] = "nova"
    fast: Optional[bool] = False  # hands-free / low-latency mode


class EndSessionIn(BaseModel):
    guest_id: str


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _strip_id(doc: Dict[str, Any]) -> Dict[str, Any]:
    doc.pop("_id", None)
    return doc


def _require_admin(pin: Optional[str]):
    if pin != ADMIN_PIN:
        raise HTTPException(status_code=401, detail="Invalid admin PIN")


async def _seed_scenarios_if_empty():
    count = await scenarios_col.count_documents({})
    if count == 0:
        logger.info("Seeding %d scenarios", len(get_seed_scenarios()))
        await scenarios_col.insert_many(get_seed_scenarios())


# ---------------------------------------------------------------------------
# Voice helpers (OpenAI Whisper + TTS via Emergent key)
# ---------------------------------------------------------------------------
def _stt_client() -> OpenAISpeechToText:
    return OpenAISpeechToText(api_key=EMERGENT_LLM_KEY)


def _tts_client() -> OpenAITextToSpeech:
    return OpenAITextToSpeech(api_key=EMERGENT_LLM_KEY)


async def transcribe_b64(audio_b64: str, audio_format: str = "webm") -> str:
    audio_bytes = base64.b64decode(audio_b64)
    # whisper-1 needs a filename hint; webm / m4a / wav all supported
    if audio_format not in ("mp3", "mp4", "mpeg", "mpga", "m4a", "wav", "webm"):
        audio_format = "webm"
    mime = {
        "webm": "audio/webm",
        "m4a": "audio/m4a",
        "mp3": "audio/mpeg",
        "mp4": "audio/mp4",
        "wav": "audio/wav",
        "mpeg": "audio/mpeg",
        "mpga": "audio/mpeg",
    }.get(audio_format, "audio/webm")
    filename = f"audio.{audio_format}"
    stt = _stt_client()
    # Pass as (filename, bytes, mimetype) tuple — what the OpenAI/litellm client expects
    resp = await stt.transcribe(
        file=(filename, audio_bytes, mime),
        model="whisper-1",
        response_format="json",
    )
    if isinstance(resp, dict):
        text = resp.get("text", "")
    else:
        text = getattr(resp, "text", "") or str(resp)
    return (text or "").strip()


async def synth_tts_b64(text: str, voice: str = "nova") -> str:
    if not text.strip():
        return ""
    if voice not in ("alloy", "ash", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer"):
        voice = "nova"
    # Cap to TTS limit
    safe_text = text[:4000]
    tts = _tts_client()
    return await tts.generate_speech_base64(
        text=safe_text, model="tts-1", voice=voice, response_format="mp3"
    )


# ---------------------------------------------------------------------------
# Chat helpers
# ---------------------------------------------------------------------------
GLOBAL_GUARDRAILS = (
    "STRICT GUARDRAILS — read carefully:\n"
    "1. ONLY discuss details in the CUSTOMER INFO block above. If the user asks about anything outside it, say you don't have that info / you'd need to check.\n"
    "2. DO NOT quiz the user on technical knowledge (e.g., 'which has more HP?', 'what's the warranty in years?'). Their goal is to PRACTISE ENGLISH, not technical recall.\n"
    "3. Stay in character. Keep replies 1-3 short sentences. Speak like a real phone call.\n"
    "4. NEVER correct the user's English, NEVER teach grammar, NEVER mention you are an AI.\n"
    "5. If you don't know something, say a natural 'hmm, I'm not sure, can you check?' rather than inventing facts.\n"
)


def _generate_playbook(scenario: Dict[str, Any], role_choice: str) -> List[Dict[str, str]]:
    """Build a small role-aware call playbook with scenario-specific example phrases."""
    company = scenario.get("company") or "our company"
    info = scenario.get("customer_info") or {}
    customer_name = (
        info.get("name") or info.get("guest_name") or info.get("candidate") or info.get("patient_name") or
        info.get("friend") or info.get("patient") or "the customer"
    )
    first_name = customer_name.split()[0] if customer_name else "there"

    # Pick a likely identifier they'll need to verify
    verify_field = next(
        (k for k in ("order_id", "booking_id", "consumer_no", "account_no", "card_last4", "pnr", "service_tag", "bag_tag", "imei", "email", "phone") if k in info),
        "email",
    )
    verify_field_label = verify_field.replace("_", " ").title()

    if role_choice == "customer":
        return [
            {"step": "1. Open with the reason for calling", "example": f"Hi, I'm calling about {scenario['title'].lower()}. Am I speaking to {company}?"},
            {"step": "2. Share who you are", "example": f"My name is {first_name}. My {verify_field_label} is …"},
            {"step": "3. Clearly explain your problem or request", "example": "Here's what happened — could you help me with this?"},
            {"step": "4. Listen to the solution offered", "example": "Okay, just so I understand, you're saying that …"},
            {"step": "5. Ask any follow-up questions", "example": "And how long will it take? Will there be any extra cost?"},
            {"step": "6. Confirm the next steps", "example": "Great, so to confirm — you'll do X, and I should expect Y by Z."},
            {"step": "7. Close the call politely", "example": "Thank you so much for your help. Have a good day!"},
        ]

    # Agent
    return [
        {"step": "1. Greet the customer and introduce yourself", "example": f"Thank you for contacting {company}. My name is Alex — how may I help you today?"},
        {"step": "2. Acknowledge the issue & verify the customer", "example": f"I'm sorry to hear that. Before we proceed, could you please confirm your name and {verify_field_label}?"},
        {"step": "3. Probe with open questions to gather details", "example": "Could you tell me a bit more about what happened?"},
        {"step": "4. Restate the problem to confirm understanding", "example": f"Just to make sure I've got this right, {first_name} — you'd like us to …"},
        {"step": "5. Offer a clear solution or options", "example": "Here's what I can do for you right away …"},
        {"step": "6. Check if the customer is fully satisfied", "example": "Does that work for you, or is there anything else I can help with?"},
        {"step": "7. Wrap up professionally", "example": f"Thank you for choosing {company}, {first_name}. Have a wonderful day!"},
    ]


def _system_prompt_for(scenario: Dict[str, Any], role_choice: str = "agent") -> str:
    """Build a system prompt depending on who the user plays."""
    company = scenario.get("company") or "an unnamed company"
    customer_info_block = "\n".join(
        f"- {k.replace('_', ' ').title()}: {v}" for k, v in (scenario.get("customer_info") or {}).items()
    )

    if role_choice == "customer":
        # User plays the CUSTOMER → AI plays the professional agent at `company`
        return (
            f"You are a professional {scenario['user_role']} at {company}. "
            "You speak warm, courteous business English. Handle the customer's request following standard policy. "
            "Be helpful, empathetic, and confident. Identify the company in your greeting.\n\n"
            f"=== CUSTOMER FILE (on your screen, do NOT reveal at once) ===\n{customer_info_block}\n\n"
            f"=== SCENARIO ===\nA customer is calling about: {scenario['title']}.\nContext: {scenario['context']}\n\n"
            f"{GLOBAL_GUARDRAILS}"
        )

    # Default: user plays the AGENT at `company`, AI plays the customer/caller
    return (
        f"{scenario['ai_system_prompt']}\n\n"
        f"=== ROLEPLAY CONTEXT ===\n"
        f"Scenario: {scenario['title']}\n"
        f"You (AI) are: {scenario['ai_role']}\n"
        f"User is: {scenario['user_role']} working at {company}.\n"
        f"Setting: {scenario['context']}\n"
        f"Hidden challenges: {', '.join(scenario.get('hidden_challenges', []))}\n\n"
        f"=== KNOWN FACTS (do NOT invent more) ===\n{customer_info_block}\n\n"
        f"{GLOBAL_GUARDRAILS}"
    )


async def _ai_reply(scenario: Dict[str, Any], session_id: str, history: List[Dict[str, str]], user_text: str, fast: bool = False, role_choice: str = "agent") -> str:
    """Call GPT-4o (or mini in fast mode) with full history for an in-character reply.

    PERF NOTE: We pass the entire recent transcript inline in the user prompt instead of
    replaying past turns one-by-one. Replaying is N LLM round-trips per call (was the
    main source of growing latency as the call got longer).
    """
    model = "gpt-4o-mini" if fast else CHAT_MODEL_NAME
    sys_msg = _system_prompt_for(scenario, role_choice)
    if fast:
        sys_msg += "\n\nIMPORTANT: This is HANDS-FREE mode. Keep replies to a MAX of 2 short sentences."
    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=session_id,
        system_message=sys_msg,
    ).with_model(CHAT_MODEL_PROVIDER, model)

    # Build a transcript-grounded single user turn (one LLM round trip, no replay).
    transcript_block = ""
    # history already includes the latest user_msg, so drop it from the recap
    prior = history[:-1] if history else []
    if prior:
        lines = []
        for m in prior[-12:]:
            speaker = "AGENT" if m["role"] == "user" else "YOU"
            lines.append(f"{speaker}: {m['content']}")
        transcript_block = "\n[Recent conversation so far]\n" + "\n".join(lines) + "\n[End of recap]\n"

    full = f"{transcript_block}AGENT just said: \"{user_text}\"\nReply now in character, 1-3 short sentences."
    reply = await chat.send_message(UserMessage(text=full))
    return (reply or "").strip()


async def _generate_live_tips(
    scenario: Dict[str, Any],
    messages: List[Dict[str, str]],
    role_choice: str = "agent",
) -> List[str]:
    """Generate 3 contextual on-call tips for what the user should say next.

    Uses gpt-4o-mini for speed. Returns 3 short, actionable suggestions
    grounded in the live conversation so far.
    """
    if not EMERGENT_LLM_KEY:
        return []

    # Build short transcript (last 6 turns is enough context)
    history = messages[-6:] if messages else []
    transcript_lines = []
    speaker_user = "AGENT" if role_choice == "agent" else "CUSTOMER"
    speaker_ai = "CUSTOMER" if role_choice == "agent" else "AGENT"
    for m in history:
        speaker = speaker_user if m["role"] == "user" else speaker_ai
        transcript_lines.append(f"{speaker}: {m['content']}")
    transcript_block = "\n".join(transcript_lines) if transcript_lines else "(call just started, no turns yet)"

    info_block = ", ".join(
        f"{k}={v}" for k, v in (scenario.get("customer_info") or {}).items()
    )

    role_line = (
        f"The USER is playing the {scenario.get('user_role','support agent')} at {scenario.get('company','the company')}."
        if role_choice == "agent" else
        f"The USER is playing the customer/caller. They are speaking to the {scenario.get('ai_role','agent')}."
    )

    sys_msg = (
        "You are an in-ear spoken-English coach during a live roleplay call. "
        "Your only job is to suggest, in real time, what the USER should say next. "
        "Be concise. Output ONLY valid JSON, no markdown."
    )

    user_msg = (
        f"Scenario: {scenario.get('title','')}\n"
        f"{role_line}\n"
        f"Known facts: {info_block}\n\n"
        f"Live transcript so far (most recent last):\n{transcript_block}\n\n"
        "Give EXACTLY 3 short, actionable suggestions for what the USER should say or ask NEXT, "
        "given what the other side just said. Each suggestion must be a single full sentence the USER could literally speak. "
        "Use natural, professional, conversational English. No labels, no prefixes like 'Tip 1:'.\n\n"
        'Return JSON in this exact shape: {"tips": ["<suggestion 1>", "<suggestion 2>", "<suggestion 3>"]}'
    )

    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"tips-{uuid.uuid4()}",
            system_message=sys_msg,
        ).with_model(CHAT_MODEL_PROVIDER, "gpt-4o-mini")
        raw = await chat.send_message(UserMessage(text=user_msg))
        text = (raw or "").strip()
        if text.startswith("```"):
            text = text.strip("`")
            if text.lower().startswith("json"):
                text = text[4:]
            text = text.strip()
        data = json.loads(text)
        tips = data.get("tips") or []
        cleaned = []
        for t in tips:
            if isinstance(t, str):
                s = t.strip().strip('"').strip("'")
                if s:
                    cleaned.append(s)
        return cleaned[:3]
    except Exception as exc:
        logger.warning("live tips generation failed: %s", exc)
        return []


async def _generate_report(scenario: Dict[str, Any], messages: List[Dict[str, str]]) -> Dict[str, Any]:
    """Use GPT-4o to evaluate the user and produce a structured report."""
    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=f"report-{uuid.uuid4()}",
        system_message=(
            "You are a strict but encouraging spoken-English assessor for a roleplay training app. "
            "You analyse the AGENT (the user being trained) only — never the customer/AI. "
            "Output ONLY valid JSON, no markdown fences, no commentary."
        ),
    ).with_model(CHAT_MODEL_PROVIDER, CHAT_MODEL_NAME)

    transcript = "\n".join(
        [f"{'AGENT' if m['role'] == 'user' else 'CUSTOMER'}: {m['content']}" for m in messages]
    )

    instruction = f"""
Scenario: {scenario['title']}
User role: {scenario['user_role']}
AI role: {scenario['ai_role']}
Objective: {scenario['objective']}

Transcript:
{transcript}

Evaluate the AGENT only. Return JSON matching exactly this schema:
{{
  "overall_score": <int 0-100>,
  "scores": {{
    "grammar": <int 0-100>,
    "fluency": <int 0-100>,
    "confidence": <int 0-100>,
    "communication": <int 0-100>,
    "professionalism": <int 0-100>,
    "listening": <int 0-100>
  }},
  "summary": "<2-3 sentence overall feedback>",
  "strengths": ["<short bullet>", "<short bullet>", "<short bullet>"],
  "mistakes": [
    {{
      "phrase": "<exact phrase the agent said>",
      "issue": "<what was wrong>",
      "suggestion": "<better version>",
      "category": "Grammar | Vocabulary | Politeness | Clarity | Listening"
    }}
  ],
  "vocab_upgrades": [
    {{ "original": "<word/phrase>", "upgrade": "<more professional alternative>" }}
  ],
  "recommendations": ["<actionable tip>", "<actionable tip>", "<actionable tip>"],
  "missed_opportunities": ["<thing the agent should have asked/said>"],
  "annotated_user_lines": [
    {{
      "original": "<full original AGENT line, verbatim>",
      "segments": [
        {{ "text": "plain piece", "type": null }},
        {{ "text": "exact wrong substring", "type": "red", "suggestion": "fix" }},
        {{ "text": "exact awkward substring", "type": "yellow", "suggestion": "better word/phrase" }}
      ]
    }}
  ]
}}

Rules:
- If the transcript is too short or empty, still return the schema with low scores and a summary noting insufficient practice.
- Pick at most 5 mistakes and 5 vocab_upgrades.
- For `annotated_user_lines`: include ONE entry for every AGENT line in the transcript, in order. The `segments` array MUST reconstruct the EXACT original line when concatenated. Mark `type:"red"` only for clearly wrong grammar/word. Mark `type:"yellow"` for awkward/unprofessional but understandable phrasing. If a line is perfect, use a single segment with `type:null`.
- Be specific, quote real phrases.
"""
    raw = await chat.send_message(UserMessage(text=instruction))

    # Try to extract JSON
    cleaned = raw.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        data = json.loads(cleaned)
    except Exception:
        logger.warning("Report JSON parse failed; raw: %s", raw[:500])
        data = {
            "overall_score": 60,
            "scores": {
                "grammar": 60, "fluency": 60, "confidence": 60,
                "communication": 60, "professionalism": 60, "listening": 60,
            },
            "summary": "We couldn't fully evaluate this session, but here's a baseline.",
            "strengths": [],
            "mistakes": [],
            "vocab_upgrades": [],
            "recommendations": ["Practise more turns next time to get a detailed report."],
            "missed_opportunities": [],
        }
    return data


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@api.get("/")
async def root():
    return {"app": "Nightingale AI", "status": "ok"}


@api.get("/categories")
async def list_categories():
    # Distinct categories from scenarios
    cats = await scenarios_col.distinct("category")
    pretty = {
        "ecommerce": "E-commerce",
        "hospitality": "Hospitality",
        "social": "Social & Friends",
        "sales": "Sales",
        "food": "Food Delivery",
        "healthcare": "Healthcare",
        "travel": "Travel",
        "utility": "Utility Services",
        "telecom": "Telecom & Tech",
        "banking": "Banking",
        "professional": "Professional",
        "education": "Education",
    }
    return {"categories": [{"key": c, "label": pretty.get(c, c.title())} for c in sorted(cats)]}


@api.get("/scenarios")
async def list_scenarios(category: Optional[str] = None, difficulty: Optional[str] = None):
    q: Dict[str, Any] = {}
    if category:
        q["category"] = category
    if difficulty:
        q["difficulty"] = difficulty
    docs = await scenarios_col.find(q, {"_id": 0}).to_list(500)
    return {"scenarios": docs}


@api.get("/scenarios/{scenario_id}")
async def get_scenario(scenario_id: str):
    doc = await scenarios_col.find_one({"id": scenario_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Scenario not found")
    return doc


@api.post("/scenarios")
async def create_scenario(payload: ScenarioIn, x_admin_pin: Optional[str] = Header(None)):
    _require_admin(x_admin_pin)
    doc = payload.dict()
    doc["id"] = f"scn-{uuid.uuid4().hex[:8]}"
    await scenarios_col.insert_one(doc.copy())
    return _strip_id(doc)


@api.put("/scenarios/{scenario_id}")
async def update_scenario(scenario_id: str, payload: ScenarioIn, x_admin_pin: Optional[str] = Header(None)):
    _require_admin(x_admin_pin)
    update = payload.dict()
    res = await scenarios_col.update_one({"id": scenario_id}, {"$set": update})
    if res.matched_count == 0:
        raise HTTPException(404, "Scenario not found")
    doc = await scenarios_col.find_one({"id": scenario_id}, {"_id": 0})
    return doc


@api.delete("/scenarios/{scenario_id}")
async def delete_scenario(scenario_id: str, x_admin_pin: Optional[str] = Header(None)):
    _require_admin(x_admin_pin)
    res = await scenarios_col.delete_one({"id": scenario_id})
    if res.deleted_count == 0:
        raise HTTPException(404, "Scenario not found")
    return {"ok": True}


@api.get("/word")
async def define_word(w: str):
    """Return meaning + 4 synonyms for a single word. Used by report tap-on-word."""
    word = re.sub(r"[^A-Za-z\-']", "", (w or "").strip()).strip()
    if not word:
        raise HTTPException(400, "empty word")
    if len(word) > 40:
        raise HTTPException(400, "word too long")
    cached = await db.word_cache.find_one({"word": word.lower()}, {"_id": 0})
    if cached:
        return cached["data"]
    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=f"word-{uuid.uuid4()}",
        system_message="You are a friendly mini-dictionary. Output ONLY valid JSON, no markdown.",
    ).with_model(CHAT_MODEL_PROVIDER, "gpt-4o-mini")
    raw = await chat.send_message(UserMessage(text=(
        f"Give a SHORT plain-English meaning, the IPA phonetic spelling, 4 common synonyms, and a 1-sentence example for the word \"{word}\".\n"
        "Return JSON of shape: {\"meaning\": \"<1-line>\", \"phonetic\": \"<IPA in slashes e.g. /dɪˈlɪv.ər.i/>\", \"synonyms\": [\"a\",\"b\",\"c\",\"d\"], \"example\": \"<1 short example sentence>\"}"
    )))
    cleaned = re.sub(r"^```(?:json)?\s*", "", raw.strip())
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        data = json.loads(cleaned)
    except Exception:
        data = {"meaning": raw.strip()[:200], "synonyms": [], "example": ""}
    payload = {"word": word, **data}
    try:
        await db.word_cache.insert_one({"word": word.lower(), "data": payload})
    except Exception:
        pass
    return payload


@api.get("/say")
async def say_word(text: str, voice: str = "nova"):
    """Return base64 mp3 of the given short text. Used by double-tap pronunciation."""
    snippet = (text or "").strip()[:80]
    if not snippet:
        raise HTTPException(400, "empty text")
    audio_b64 = await synth_tts_b64(snippet, voice=voice)
    return {"audio_b64": audio_b64}


# ---------------- Sessions ----------------
@api.post("/sessions/start")
async def start_session(payload: StartSessionIn):
    scenario = await scenarios_col.find_one({"id": payload.scenario_id}, {"_id": 0})
    if not scenario:
        raise HTTPException(404, "Scenario not found")

    session_id = f"sess-{uuid.uuid4().hex[:10]}"
    role_choice = payload.role_choice if payload.role_choice in ("agent", "customer") else "agent"
    company = scenario.get("company") or ""

    # Decide opening line based on role
    if role_choice == "customer":
        # AI plays the executive at the company → AI greets first
        if company:
            opening = f"Thank you for calling {company}, this is Alex speaking. How may I help you today?"
        else:
            opening = "Hello, this is Alex speaking. How may I help you today?"
    else:
        # Default: AI is the customer/caller (existing behaviour)
        opening = scenario["opening_line"]

    session_doc = {
        "id": session_id,
        "scenario_id": scenario["id"],
        "scenario_title": scenario["title"],
        "company": company,
        "role_choice": role_choice,
        "guest_id": payload.guest_id,
        "started_at": _now().isoformat(),
        "ended_at": None,
        "status": "active",
        "messages": [{"role": "assistant", "content": opening, "ts": _now().isoformat()}],
        "voice": payload.voice or "nova",
    }
    await sessions_col.insert_one(session_doc.copy())

    # Run TTS + initial tips in parallel (tips only for the Red-Dress custom UI)
    show_tips = scenario.get("id") == "scn-001"
    tts_task = synth_tts_b64(opening, voice=payload.voice or "nova")
    tips_task = (
        _generate_live_tips(scenario, session_doc["messages"], role_choice)
        if show_tips else asyncio.sleep(0, result=[])
    )
    tts_res, tips_res = await asyncio.gather(tts_task, tips_task, return_exceptions=True)
    if isinstance(tts_res, Exception):
        logger.exception("TTS failed on session start: %s", tts_res)
        audio_b64 = ""
    else:
        audio_b64 = tts_res or ""
    if isinstance(tips_res, Exception):
        logger.warning("Initial live tips failed: %s", tips_res)
        live_tips = []
    else:
        live_tips = tips_res or []

    return {
        "session_id": session_id,
        "scenario": scenario,
        "company": company,
        "role_choice": role_choice,
        "ai_text": opening,
        "ai_audio_b64": audio_b64,
        "playbook": _generate_playbook(scenario, role_choice),
        "live_tips": live_tips,
    }


@api.post("/sessions/{session_id}/turn")
async def session_turn(session_id: str, payload: TurnIn):
    session = await sessions_col.find_one({"id": session_id}, {"_id": 0})
    if not session:
        raise HTTPException(404, "Session not found")
    if session["status"] != "active":
        raise HTTPException(400, "Session already ended")
    scenario = await scenarios_col.find_one({"id": session["scenario_id"]}, {"_id": 0})
    if not scenario:
        raise HTTPException(404, "Scenario missing")

    # --- 1) figure out user text (from audio or text) ---
    user_text = (payload.text or "").strip()
    if not user_text and payload.audio_base64:
        try:
            user_text = await transcribe_b64(payload.audio_base64, payload.audio_format or "webm")
        except Exception as exc:
            logger.exception("Transcription failed: %s", exc)
            raise HTTPException(500, f"Transcription failed: {exc}")
    if not user_text:
        raise HTTPException(400, "No audio or text provided")

    # --- 2) update session with user message ---
    user_msg = {"role": "user", "content": user_text, "ts": _now().isoformat()}
    messages = session["messages"] + [user_msg]

    # --- 3) call GPT for AI reply ---
    try:
        ai_text = await _ai_reply(
            scenario, session_id, messages, user_text,
            fast=bool(payload.fast),
            role_choice=session.get("role_choice", "agent"),
        )
    except Exception as exc:
        logger.exception("AI reply failed: %s", exc)
        raise HTTPException(500, f"AI reply failed: {exc}")

    if not ai_text:
        ai_text = "Hmm, can you repeat that please?"

    ai_msg = {"role": "assistant", "content": ai_text, "ts": _now().isoformat()}
    messages = messages + [ai_msg]
    await sessions_col.update_one({"id": session_id}, {"$set": {"messages": messages}})

    # --- 4 + 5) TTS and live tips IN PARALLEL ---
    voice = payload.voice or session.get("voice", "nova")
    show_tips = scenario.get("id") == "scn-001"  # Only the custom Red-Dress UI uses live tips
    tts_task = synth_tts_b64(ai_text, voice=voice)
    tips_task = (
        _generate_live_tips(scenario, messages, session.get("role_choice", "agent"))
        if show_tips else asyncio.sleep(0, result=[])
    )
    tts_res, tips_res = await asyncio.gather(tts_task, tips_task, return_exceptions=True)

    if isinstance(tts_res, Exception):
        logger.exception("TTS failed: %s", tts_res)
        audio_b64 = ""
    else:
        audio_b64 = tts_res or ""

    if isinstance(tips_res, Exception):
        logger.warning("turn live tips failed: %s", tips_res)
        live_tips = []
    else:
        live_tips = tips_res or []

    return {
        "session_id": session_id,
        "user_text": user_text,
        "ai_text": ai_text,
        "ai_audio_b64": audio_b64,
        "messages": messages,
        "live_tips": live_tips,
    }


@api.post("/sessions/{session_id}/end")
async def end_session(session_id: str, payload: EndSessionIn):
    session = await sessions_col.find_one({"id": session_id}, {"_id": 0})
    if not session:
        raise HTTPException(404, "Session not found")
    scenario = await scenarios_col.find_one({"id": session["scenario_id"]}, {"_id": 0})
    if not scenario:
        raise HTTPException(404, "Scenario missing")

    started = datetime.fromisoformat(session["started_at"])
    duration_sec = int((_now() - started).total_seconds())

    # Generate report
    try:
        report_data = await _generate_report(scenario, session["messages"])
    except Exception as exc:
        logger.exception("Report generation failed: %s", exc)
        report_data = {
            "overall_score": 0,
            "scores": {"grammar": 0, "fluency": 0, "confidence": 0,
                       "communication": 0, "professionalism": 0, "listening": 0},
            "summary": "Report generation failed.",
            "strengths": [],
            "mistakes": [],
            "vocab_upgrades": [],
            "recommendations": [],
            "missed_opportunities": [],
        }

    report_id = f"rep-{uuid.uuid4().hex[:10]}"
    report_doc = {
        "id": report_id,
        "session_id": session_id,
        "scenario_id": scenario["id"],
        "scenario_title": scenario["title"],
        "guest_id": payload.guest_id,
        "created_at": _now().isoformat(),
        "duration_sec": duration_sec,
        "transcript": session["messages"],
        **report_data,
    }
    await reports_col.insert_one(report_doc.copy())

    await sessions_col.update_one(
        {"id": session_id},
        {"$set": {"status": "completed", "ended_at": _now().isoformat(),
                  "duration_sec": duration_sec, "report_id": report_id}},
    )

    return _strip_id(report_doc)


@api.get("/sessions/{session_id}")
async def get_session(session_id: str):
    doc = await sessions_col.find_one({"id": session_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Session not found")
    return doc


# ---------------- Reports ----------------
@api.get("/reports")
async def list_reports(guest_id: str):
    docs = await reports_col.find({"guest_id": guest_id}, {"_id": 0}).sort("created_at", -1).to_list(200)
    # Trim transcript size for listing
    light = []
    for d in docs:
        light.append({
            "id": d["id"],
            "scenario_title": d.get("scenario_title"),
            "scenario_id": d.get("scenario_id"),
            "created_at": d.get("created_at"),
            "duration_sec": d.get("duration_sec", 0),
            "overall_score": d.get("overall_score", 0),
        })
    return {"reports": light}


@api.get("/reports/{report_id}")
async def get_report(report_id: str):
    doc = await reports_col.find_one({"id": report_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Report not found")
    return doc


# ---------------- Stats ----------------
@api.get("/stats")
async def stats(guest_id: str):
    docs = await reports_col.find({"guest_id": guest_id}, {"_id": 0}).to_list(500)
    total_sessions = len(docs)
    total_minutes = round(sum(d.get("duration_sec", 0) for d in docs) / 60, 1)
    avg_score = (
        round(sum(d.get("overall_score", 0) for d in docs) / total_sessions, 1)
        if total_sessions
        else 0
    )
    # Streak — count unique days with at least one report (last 7)
    days = set()
    for d in docs:
        try:
            days.add(d["created_at"][:10])
        except Exception:
            pass
    last_minutes_today = round(
        sum(
            d.get("duration_sec", 0)
            for d in docs
            if d.get("created_at", "").startswith(datetime.now(timezone.utc).strftime("%Y-%m-%d"))
        ) / 60,
        1,
    )

    # Recent 3
    docs_sorted = sorted(docs, key=lambda d: d.get("created_at", ""), reverse=True)
    recent = [
        {
            "id": d["id"],
            "scenario_title": d.get("scenario_title"),
            "overall_score": d.get("overall_score", 0),
            "created_at": d.get("created_at"),
        }
        for d in docs_sorted[:3]
    ]

    # Continue practice — last unfinished session
    open_session = await sessions_col.find_one(
        {"guest_id": guest_id, "status": "active"},
        {"_id": 0},
        sort=[("started_at", -1)],
    )
    continue_practice = None
    if open_session:
        continue_practice = {
            "session_id": open_session["id"],
            "scenario_id": open_session["scenario_id"],
            "scenario_title": open_session.get("scenario_title"),
        }

    return {
        "total_sessions": total_sessions,
        "total_minutes": total_minutes,
        "today_minutes": last_minutes_today,
        "avg_score": avg_score,
        "active_days": len(days),
        "recent_reports": recent,
        "continue_practice": continue_practice,
    }


# ---------------------------------------------------------------------------
# Fluency Assessment
# ---------------------------------------------------------------------------
FLUENCY_LEVELS = [
    (95, "Native", "Highly Educated Native Speaker"),
    (90, "A1", "Almost Native"),
    (80, "A2", "Advanced Fluent"),
    (70, "B1", "Upper Intermediate"),
    (60, "B2", "Intermediate"),
    (50, "C1", "Lower Intermediate"),
    (40, "C2", "Elementary"),
    (30, "D1", "Beginner"),
    (20, "D2", "Basic User"),
    (0,  "D3", "Very Limited"),
]


def _level_for_score(score: int) -> Dict[str, str]:
    for cutoff, code, label in FLUENCY_LEVELS:
        if score >= cutoff:
            return {"code": code, "label": label, "cutoff": cutoff}
    return {"code": "D3", "label": "Very Limited", "cutoff": 0}


# Skill weightings (per spec)
SKILL_WEIGHTS = {
    "listening": 30,
    "vocabulary": 25,
    "sentence_formation": 20,
    "grammar": 15,
    "pronunciation": 10,
}


# Phase 1: pronunciation + part B not yet implemented — we'll skip pronunciation in scoring
# and renormalise the remaining weights so the final score still maps to /100.

class FluencyStartIn(BaseModel):
    guest_id: str


class FluencyCompleteIn(BaseModel):
    guest_id: str
    answers: Dict[str, Any]  # {listening: ["..."], vocabulary: [0,2,...], grammar:[...], sentence_formation:["..."]}


async def _generate_assessment_pack() -> Dict[str, Any]:
    """Use GPT to create one fresh assessment question pack."""
    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=f"fluency-pack-{uuid.uuid4()}",
        system_message=(
            "You are an English fluency assessment designer for the GENERAL public — "
            "adults from ANY background (students, homemakers, professionals, retirees). "
            "You write fair, realistic questions in a NEUTRAL international English. "
            "Topics MUST be EVERYDAY / GENERAL — travel, family, food, shopping, weather, "
            "hobbies, health, neighbours, holidays, transport, daily routines. "
            "Strictly AVOID corporate / office / call-centre / BPO themes. "
            "Output ONLY valid JSON. No markdown fences, no commentary."
        ),
    ).with_model(CHAT_MODEL_PROVIDER, CHAT_MODEL_NAME)

    instruction = """
Generate ONE fresh English-fluency assessment pack for an adult learner from ANY background.
Use a NEUTRAL international English style. Use EVERYDAY topics ONLY (travel, family, food, shopping,
weather, hobbies, health, holidays, transport, neighbours, daily routines, school, friends).
STRICTLY AVOID corporate / office / call-centre / BPO / customer-service / professional themes.
Difficulty MUST gradually increase within each section (easy → harder).

Return JSON matching EXACTLY this schema:

{
  "listening": [
    // FIRST 3 ITEMS = "dictation" — user must write the EXACT words heard.
    // Keep audio_text SHORT (8–18 words), clear, no idioms, no ambiguous homophones.
    {
      "type": "dictation",
      "audio_text": "<a short, clear, EVERYDAY sentence the user will hear — they must transcribe it word-for-word>",
      "question": "Write exactly what you hear, word for word.",
      "model_answer": "<same as audio_text>",
      "key_points": ["<3–5 key words from audio_text the answer must contain>"]
    },
    // EXACTLY 3 dictation items, increasing length (8 → 18 words)

    // LAST 3 ITEMS = "comprehension" — user listens and writes WHAT THE SPEAKER MEANS / IS TRYING TO SAY.
    {
      "type": "comprehension",
      "audio_text": "<a short 1–3 sentence everyday clip the user will hear>",
      "question": "<short comprehension question, e.g. 'What is the speaker trying to say?' or 'What does the speaker want?'>",
      "model_answer": "<ideal short answer in the user's own words (1 sentence)>",
      "key_points": ["<keyword/idea>", "<keyword/idea>"]
    }
    // EXACTLY 3 comprehension items, increasing difficulty
  ],
  "vocabulary": [
    {
      "stem": "<a sentence using a GENERAL everyday word with a blank, or a 'what does X mean' style question>",
      "options": ["<a>", "<b>", "<c>", "<d>"],
      "correct_index": 0,
      "explanation": "<one-line why>"
    }
    // EXACTLY 5 items. Use GENERAL EVERYDAY words like:
    // borrow, lend, gather, recipe, journey, neighbour, urgent, polite, gentle, hurry,
    // delay, repair, fortunate, gather, suggest, complain, recommend, decide, prefer, manage, etc.
    // STRICTLY AVOID corporate words like escalate, compliance, follow-up, KPI, deadline, etc.
  ],
  "grammar": [
    {
      "stem": "<short MCQ testing PRACTICAL everyday spoken grammar (tense / SVA / question form / helping verb / preposition) — use general life examples (family, school, travel, food)>",
      "options": ["<a>", "<b>", "<c>", "<d>"],
      "correct_index": 0,
      "explanation": "<one-line why>"
    }
    // EXACTLY 3 items, general everyday context
  ],
  "sentence_formation": [
    {
      "prompt": "<an EVERYDAY situation the user must respond to in 1 full sentence — e.g. 'Politely ask a neighbour to lower their music.' or 'Tell your friend you can't come to dinner tonight.'>",
      "must_include": ["<grammar element they should use, e.g. 'future tense'>", "<key idea>"],
      "model_answer": "<an ideal example sentence>"
    }
    // EXACTLY 4 items, free text, EVERYDAY scenarios only (family/friends/neighbours/travel/food/shopping)
  ]
}

Rules:
- Make audio_text sound like SPOKEN English (contractions allowed, conversational, natural).
- Make MCQ options plausible — don't make wrong options obviously silly.
- IMPORTANT: For vocabulary AND grammar MCQs, VARY the position of the correct answer across questions
  (don't always put the correct option at index 0). Spread correct_index across 0, 1, 2, 3.
- NO corporate jargon ANYWHERE in this pack. Topics must feel like daily life, NOT office.
- Output JSON ONLY.
"""
    raw = await chat.send_message(UserMessage(text=instruction))
    cleaned = raw.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    data = json.loads(cleaned)

    # Light schema validation
    assert isinstance(data.get("listening"), list) and len(data["listening"]) == 6, "listening must be 6"
    assert isinstance(data.get("vocabulary"), list) and len(data["vocabulary"]) == 5, "vocabulary must be 5"
    assert isinstance(data.get("grammar"), list) and len(data["grammar"]) == 3, "grammar must be 3"
    assert isinstance(data.get("sentence_formation"), list) and len(data["sentence_formation"]) == 4, "sentence_formation must be 4"

    # Normalise listening item types — first 3 dictation, last 3 comprehension (in case GPT mis-tagged)
    for i, item in enumerate(data["listening"]):
        item["type"] = "dictation" if i < 3 else "comprehension"
        if item["type"] == "dictation":
            # Dictation: model_answer MUST equal audio_text
            item["model_answer"] = item.get("audio_text", "")
            item["question"] = "Write exactly what you hear, word for word."
    return data


async def _grade_free_text_answers(pack: Dict[str, Any], answers: Dict[str, Any]) -> Dict[str, List[int]]:
    """Batch-grade listening + sentence_formation answers via a single GPT call.
    Returns {listening: [0..2 per item], sentence_formation: [0..2 per item]}.
    Each item is scored 0 (no/incorrect), 1 (partial), or 2 (good).
    """
    listening_items = []
    for i, q in enumerate(pack["listening"]):
        listening_items.append({
            "i": i,
            "type": q.get("type", "comprehension"),  # dictation or comprehension
            "clip": q["audio_text"],
            "question": q["question"],
            "ideal": q["model_answer"],
            "key_points": q.get("key_points", []),
            "user_answer": (answers.get("listening", []) + [""] * 6)[i],
        })
    sentence_items = []
    for i, q in enumerate(pack["sentence_formation"]):
        sentence_items.append({
            "i": i,
            "prompt": q["prompt"],
            "ideal": q["model_answer"],
            "must_include": q.get("must_include", []),
            "user_answer": (answers.get("sentence_formation", []) + [""] * 4)[i],
        })

    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=f"fluency-grade-{uuid.uuid4()}",
        system_message=(
            "You are a FAIR, BALANCED English-fluency grader for adult learners from ANY background. "
            "You are neither lenient nor harsh.\n"
            "Score each answer on a strict 0-2 scale:\n"
            "  2 = good — the answer correctly addresses the question OR the sentence is grammatical and natural. "
            "Minor spelling/typo or stylistic differences MUST NOT cost a point.\n"
            "  1 = partial — captures the main idea but is incomplete, awkward, or has 1-2 grammar issues.\n"
            "  0 = wrong/empty — the answer is missing, off-topic, or has multiple serious errors.\n"
            "Be encouraging. Do NOT penalise informal phrasing or regional accent. "
            "Output ONLY valid JSON. No markdown fences."
        ),
    ).with_model(CHAT_MODEL_PROVIDER, CHAT_MODEL_NAME)

    prompt = json.dumps({
        "listening": listening_items,
        "sentence_formation": sentence_items,
        "instructions": (
            "LISTENING grading depends on the item's 'type':\n"
            "  • If type == 'dictation' — the user MUST transcribe the clip word-for-word. Be STRICT:\n"
            "      2 = ALL key content words are present in the same order. Minor punctuation, "
            "         contractions ('don't' vs 'do not'), and obvious spelling slips are fine.\n"
            "      1 = up to ~25% of content words missing or swapped (e.g. wrong tense, plural).\n"
            "      0 = more than ~25% missing, completely different sentence, or empty.\n"
            "      Do NOT reward paraphrasing — the task is to write EXACTLY what was heard.\n"
            "  • If type == 'comprehension' — grade by MEANING. Award 2 if the user clearly understood "
            "    even if worded differently. Award 1 if they got the gist but missed a detail. "
            "    Award 0 only if clearly wrong or empty.\n\n"
            "SENTENCE_FORMATION grading: Check grammar, naturalness, and whether the sentence accomplishes the prompt. "
            "Award 2 if it's a usable, natural English sentence (even if it doesn't word-for-word match must_include — "
            "as long as the meaning is conveyed). Award 1 if grammar is OK but slightly awkward. "
            "Award 0 for empty or clearly broken.\n\n"
            "Return JSON: {\"listening\":[{\"i\":0,\"score\":0|1|2,\"note\":\"short\"},...], "
            "\"sentence_formation\":[{\"i\":0,\"score\":0|1|2,\"note\":\"short\"},...]}"
        ),
    })
    raw = await chat.send_message(UserMessage(text=prompt))
    cleaned = re.sub(r"^```(?:json)?\s*", "", raw.strip())
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        graded = json.loads(cleaned)
    except Exception:
        logger.warning("Fluency grade parse failed: %s", raw[:400])
        graded = {"listening": [], "sentence_formation": []}

    def _to_scores(arr: List[Dict[str, Any]], n: int) -> List[int]:
        out = [0] * n
        notes = [""] * n
        for entry in arr:
            try:
                i = int(entry["i"])
                if 0 <= i < n:
                    out[i] = max(0, min(2, int(entry["score"])))
                    notes[i] = str(entry.get("note", ""))[:160]
            except Exception:
                continue
        return out, notes

    listen_scores, listen_notes = _to_scores(graded.get("listening", []), 6)
    sent_scores, sent_notes = _to_scores(graded.get("sentence_formation", []), 4)
    return {
        "listening": listen_scores,
        "listening_notes": listen_notes,
        "sentence_formation": sent_scores,
        "sentence_formation_notes": sent_notes,
    }


def _grade_mcq(pack_items: List[Dict[str, Any]], user_answers: List[Any]) -> List[int]:
    """Score MCQ items: 2 if correct, 0 otherwise."""
    out = []
    for i, q in enumerate(pack_items):
        try:
            ua = user_answers[i] if i < len(user_answers) else -1
            out.append(2 if int(ua) == int(q["correct_index"]) else 0)
        except Exception:
            out.append(0)
    return out


@api.post("/fluency/start")
async def fluency_start(payload: FluencyStartIn):
    """Generate a fresh assessment pack and create an assessment record."""
    try:
        pack = await _generate_assessment_pack()
    except Exception as e:
        logger.exception("Fluency pack generation failed")
        raise HTTPException(500, f"Could not generate assessment: {e}")

    assessment_id = "fa-" + uuid.uuid4().hex[:10]
    doc = {
        "id": assessment_id,
        "guest_id": payload.guest_id,
        "status": "in_progress",
        "created_at": _now().isoformat(),
        "completed_at": None,
        "pack": pack,
        "answers": None,
        "result": None,
    }
    await fluency_col.insert_one(doc)

    # Strip answers from the pack returned to client (mcq correct_index, model_answer, key_points)
    safe_pack = {
        "listening": [
            {"index": i, "audio_text": q["audio_text"], "question": q["question"], "type": q.get("type", "comprehension")}
            for i, q in enumerate(pack["listening"])
        ],
        "vocabulary": [
            {"index": i, "stem": q["stem"], "options": q["options"]}
            for i, q in enumerate(pack["vocabulary"])
        ],
        "grammar": [
            {"index": i, "stem": q["stem"], "options": q["options"]}
            for i, q in enumerate(pack["grammar"])
        ],
        "sentence_formation": [
            {"index": i, "prompt": q["prompt"], "must_include": q.get("must_include", [])}
            for i, q in enumerate(pack["sentence_formation"])
        ],
    }
    return {"assessment_id": assessment_id, "pack": safe_pack}


@api.post("/fluency/{assessment_id}/complete")
async def fluency_complete(assessment_id: str, payload: FluencyCompleteIn):
    """Submit answers, grade, persist, return full result."""
    doc = await fluency_col.find_one({"id": assessment_id, "guest_id": payload.guest_id})
    if not doc:
        raise HTTPException(404, "Assessment not found")
    if doc.get("status") == "completed":
        return doc.get("result", {})

    pack = doc["pack"]
    answers = payload.answers or {}

    # Grade MCQs synchronously
    vocab_scores = _grade_mcq(pack["vocabulary"], answers.get("vocabulary", []))
    grammar_scores = _grade_mcq(pack["grammar"], answers.get("grammar", []))

    # Grade free-text via GPT
    try:
        free_text = await _grade_free_text_answers(pack, answers)
    except Exception:
        logger.exception("Free-text grading failed")
        free_text = {
            "listening": [1] * 6,
            "sentence_formation": [1] * 4,
            "listening_notes": [""] * 6,
            "sentence_formation_notes": [""] * 4,
        }

    listen_raw = sum(free_text["listening"])      # /12
    vocab_raw = sum(vocab_scores)                  # /10
    grammar_raw = sum(grammar_scores)              # /6
    sent_raw = sum(free_text["sentence_formation"])  # /8

    listening_pct = round((listen_raw / 12) * 100)
    vocabulary_pct = round((vocab_raw / 10) * 100)
    grammar_pct = round((grammar_raw / 6) * 100)
    sentence_pct = round((sent_raw / 8) * 100)

    # Phase 1 weighted score: pronunciation skipped → renormalise weights over the other 4.
    used_weight = SKILL_WEIGHTS["listening"] + SKILL_WEIGHTS["vocabulary"] + SKILL_WEIGHTS["sentence_formation"] + SKILL_WEIGHTS["grammar"]
    weighted = (
        listening_pct * SKILL_WEIGHTS["listening"]
        + vocabulary_pct * SKILL_WEIGHTS["vocabulary"]
        + sentence_pct * SKILL_WEIGHTS["sentence_formation"]
        + grammar_pct * SKILL_WEIGHTS["grammar"]
    )
    total_score = round(weighted / used_weight)
    total_score = max(0, min(100, total_score))
    level = _level_for_score(total_score)

    # Strengths & improvements
    skill_pairs = [
        ("Listening & Comprehension", listening_pct),
        ("Vocabulary", vocabulary_pct),
        ("Sentence Formation", sentence_pct),
        ("Grammar", grammar_pct),
    ]
    skill_pairs_sorted = sorted(skill_pairs, key=lambda x: x[1], reverse=True)
    strengths = [s[0] for s in skill_pairs_sorted[:2] if s[1] >= 60]
    improvements = [s[0] for s in skill_pairs_sorted[-2:] if s[1] < 70]

    result = {
        "assessment_id": assessment_id,
        "total_score": total_score,
        "level": level,
        "skill_scores": {
            "listening": listening_pct,
            "vocabulary": vocabulary_pct,
            "sentence_formation": sentence_pct,
            "grammar": grammar_pct,
            "pronunciation": None,  # Phase 2
        },
        "raw_scores": {
            "listening": {"got": listen_raw, "max": 12, "per_item": free_text["listening"]},
            "vocabulary": {"got": vocab_raw, "max": 10, "per_item": vocab_scores},
            "grammar": {"got": grammar_raw, "max": 6, "per_item": grammar_scores},
            "sentence_formation": {"got": sent_raw, "max": 8, "per_item": free_text["sentence_formation"]},
        },
        "feedback_notes": {
            "listening": free_text.get("listening_notes", []),
            "sentence_formation": free_text.get("sentence_formation_notes", []),
        },
        "strengths": strengths,
        "improvements": improvements,
        "phase": 1,
        "phase_note": "Quick Fluency Check (Part A). Part B voice calls & pronunciation are coming soon.",
        "completed_at": _now().isoformat(),
    }

    await fluency_col.update_one(
        {"id": assessment_id},
        {"$set": {
            "status": "part_a_done",
            "answers": answers,
            "result": result,
        }},
    )
    return result


@api.get("/fluency/result/{assessment_id}")
async def fluency_result(assessment_id: str):
    doc = await fluency_col.find_one({"id": assessment_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Assessment not found")
    return {
        "id": doc["id"],
        "status": doc.get("status"),
        "created_at": doc.get("created_at"),
        "completed_at": doc.get("completed_at"),
        "result": doc.get("result"),
        # For reviewing answers + showing the full pack alongside result
        "pack": doc.get("pack"),
        "answers": doc.get("answers"),
    }


@api.get("/fluency/current")
async def fluency_current(guest_id: str):
    """Return the latest COMPLETED assessment summary (for dashboard card)."""
    doc = await fluency_col.find_one(
        {"guest_id": guest_id, "status": "completed"},
        {"_id": 0},
        sort=[("completed_at", -1)],
    )
    # Count of completed assessments for this guest
    count = await fluency_col.count_documents({"guest_id": guest_id, "status": "completed"})
    if not doc:
        return {"has_assessment": False, "assessment_count": count}
    r = doc.get("result", {}) or {}
    # Compute trend vs previous one
    prev = await fluency_col.find(
        {"guest_id": guest_id, "status": "completed"},
        {"_id": 0, "result": 1, "completed_at": 1},
    ).sort("completed_at", -1).limit(2).to_list(2)
    trend = None
    if len(prev) >= 2:
        last = (prev[0].get("result") or {}).get("total_score", 0)
        prior = (prev[1].get("result") or {}).get("total_score", 0)
        trend = last - prior
    return {
        "has_assessment": True,
        "assessment_id": doc["id"],
        "total_score": r.get("total_score"),
        "level": r.get("level"),
        "skill_scores": r.get("skill_scores"),
        "completed_at": doc.get("completed_at"),
        "trend": trend,
        "assessment_count": count,
    }


@api.get("/fluency/history")
async def fluency_history(guest_id: str):
    docs = await fluency_col.find(
        {"guest_id": guest_id, "status": "completed"},
        {"_id": 0, "id": 1, "completed_at": 1, "result": 1},
    ).sort("completed_at", -1).to_list(50)
    items = []
    for d in docs:
        r = d.get("result") or {}
        items.append({
            "id": d["id"],
            "completed_at": d.get("completed_at"),
            "total_score": r.get("total_score"),
            "level": r.get("level"),
            "skill_scores": r.get("skill_scores"),
        })
    return {"history": items}


# ---------------------------------------------------------------------------
# Fluency Phase 2 — Pronunciation + Part B (3 AI calls)
# ---------------------------------------------------------------------------
PRONUNCIATION_PARAGRAPHS: List[Dict[str, str]] = [
    {"id": "pr-1", "text": "Thank you for calling our customer support team. My name is Alex, and I'll be happy to assist you today. Could you please verify your account number so I can pull up your details?"},
    {"id": "pr-2", "text": "I appreciate your patience while I look into this for you. Based on what you've described, it sounds like there may have been a billing error on your most recent invoice."},
    {"id": "pr-3", "text": "Our technical team is currently investigating the connectivity issue you've reported. I'll personally follow up with them and get back to you within the hour with an update."},
    {"id": "pr-4", "text": "Just to confirm — you'd like us to ship the replacement to your office address starting next Monday. Is that correct? I can also email you the tracking details once it's dispatched."},
    {"id": "pr-5", "text": "I understand this has been frustrating, and I'm sorry for the inconvenience. Let me escalate this to my supervisor right away so we can find a quick resolution for you."},
    {"id": "pr-6", "text": "Before we wrap up, is there anything else I can help you with today? Your feedback is important to us, and we really appreciate you taking the time to share it."},
]


# Each Part B template defines a single 10-minute roleplay. We keep them in code (not DB)
# so they're always available and reproducible. The "issue_options" are randomly chosen per
# assessment so calls feel fresh between attempts.
PART_B_TEMPLATES: List[Dict[str, Any]] = [
    {
        "idx": 0,
        "id": "pb-customer",
        "title": "Customer Seeking Support",
        "subtitle": "Call a support agent about an issue",
        "user_role": "Customer",
        "ai_role": "Customer Support Agent",
        "company": "BrightConnect Telecom",
        "issue_options": [
            {"issue": "Home internet has been down for 2 days despite a previous service call.", "tag": "Internet outage"},
            {"issue": "A refund for a damaged product hasn't been processed after 3 weeks.", "tag": "Refund delay"},
            {"issue": "Your package was supposed to arrive 5 days ago and is still showing 'in transit'.", "tag": "Delivery delay"},
            {"issue": "You cannot log into your online account; password reset emails never arrive.", "tag": "Account access"},
            {"issue": "There's a charge of $89 on your statement that you did not authorise.", "tag": "Unknown charge"},
        ],
        "instructions_for_user": "You are calling support. Explain the issue clearly, answer the agent's questions, and try to reach a resolution.",
    },
    {
        "idx": 1,
        "id": "pb-interview",
        "title": "Job Interview",
        "subtitle": "Telephonic HR round for a customer service role",
        "user_role": "Job Applicant",
        "ai_role": "HR Recruiter",
        "company": "Atlas Global Services",
        "issue_options": [
            {"issue": "Customer Service Executive (voice process)", "tag": "Voice process"},
            {"issue": "Customer Support Representative (chat & email)", "tag": "Chat/Email"},
            {"issue": "Senior Customer Support Agent (escalations team)", "tag": "Escalations"},
        ],
        "instructions_for_user": "You are applying for this role. Answer the recruiter's questions professionally and concisely.",
    },
    {
        "idx": 2,
        "id": "pb-agent",
        "title": "Customer Support Agent",
        "subtitle": "You are the agent — help the customer resolve their issue",
        "user_role": "Customer Support Executive",
        "ai_role": "Customer (calling with an issue)",
        "company": "QuickCart",
        "issue_options": [
            {"issue": "Customer was double-charged for a recent order.", "tag": "Billing"},
            {"issue": "Customer needs help resetting their account password.", "tag": "Password reset"},
            {"issue": "Customer wants to return a product that doesn't fit.", "tag": "Product return"},
            {"issue": "Customer is upset because of repeated late deliveries.", "tag": "Service complaint"},
            {"issue": "Customer's order tracking has been stuck for 4 days.", "tag": "Order tracking"},
        ],
        "instructions_for_user": "You are the support agent. Listen, identify the issue, ask the right questions, and guide the customer to a solution.",
    },
]


PARTB_GLOBAL_RULES = (
    "GLOBAL FLUENCY-ASSESSMENT RULES — read carefully and follow without exception:\n"
    "1. Speak SLOWLY and CLEARLY. Use a NEUTRAL international English accent — no strong American/British/Indian markers.\n"
    "2. Use SHORT sentences (1-2 sentences per turn). Never deliver long monologues.\n"
    "3. Ask ONE question at a time. Wait for the user's answer before asking the next.\n"
    "4. Be patient. Allow the user time to respond. Do NOT rush.\n"
    "5. NEVER correct the user's English. NEVER mention you are evaluating them. NEVER reveal you are an AI.\n"
    "6. Stay strictly in character for the entire call.\n"
    "7. Keep the conversation natural and progressing. After ~7-9 minutes of dialogue, start guiding it to a polite, natural close.\n"
)


def _pick_pronunciation_paragraphs(seed: str) -> List[Dict[str, str]]:
    """Deterministically pick 2 paragraphs based on assessment id, so re-fetch is stable."""
    h = abs(hash(seed))
    n = len(PRONUNCIATION_PARAGRAPHS)
    a = h % n
    b = (h // n) % n
    if b == a:
        b = (a + 1) % n
    return [PRONUNCIATION_PARAGRAPHS[a], PRONUNCIATION_PARAGRAPHS[b]]


def _pick_partb_setup(seed: str) -> List[Dict[str, Any]]:
    """Pick one random issue per template for this assessment."""
    h = abs(hash(seed + "partb"))
    out = []
    for tpl in PART_B_TEMPLATES:
        opts = tpl["issue_options"]
        chosen = opts[(h + tpl["idx"]) % len(opts)]
        out.append({
            "idx": tpl["idx"],
            "id": tpl["id"],
            "title": tpl["title"],
            "subtitle": tpl["subtitle"],
            "user_role": tpl["user_role"],
            "ai_role": tpl["ai_role"],
            "company": tpl["company"],
            "issue": chosen["issue"],
            "issue_tag": chosen["tag"],
            "instructions": tpl["instructions_for_user"],
        })
    return out


def _build_partb_system_prompt(call_cfg: Dict[str, Any]) -> str:
    base = (
        f"You are playing the role of: **{call_cfg['ai_role']}** at company **{call_cfg['company']}**.\n"
        f"The user is playing the role of: **{call_cfg['user_role']}**.\n"
        f"CONTEXT FOR THIS CALL: {call_cfg['issue']}\n\n"
        f"{PARTB_GLOBAL_RULES}\n"
    )
    if call_cfg["id"] == "pb-customer":
        base += (
            "You are a friendly, patient support agent. Greet the caller, ask how you can help, "
            "let them describe the issue, ask 1-2 clarifying questions, then propose a clear resolution. "
            "Confirm next steps before closing.\n"
        )
    elif call_cfg["id"] == "pb-interview":
        base += (
            "You are an HR recruiter screening the candidate by phone. Start with a warm greeting. "
            "Cover these topics ONE AT A TIME, asking only when the previous answer is given: "
            "tell me about yourself, customer service experience, handling angry customers, teamwork, "
            "shift flexibility, salary expectations, transportation. Close politely.\n"
        )
    else:  # pb-agent
        base += (
            "You are the customer calling with a real frustration. Be polite but firm. Describe your issue, "
            "let the user (agent) ask questions and propose solutions. React naturally — be satisfied if the "
            "agent helps you, mildly disappointed if they don't. Wrap up the call when your issue is addressed.\n"
        )
    return base


async def _ai_reply_partb(call_cfg: Dict[str, Any], session_id: str, history: List[Dict[str, str]], user_text: str) -> str:
    system_msg = _build_partb_system_prompt(call_cfg)
    chat = LlmChat(api_key=EMERGENT_LLM_KEY, session_id=session_id, system_message=system_msg).with_model(CHAT_MODEL_PROVIDER, CHAT_MODEL_NAME)
    # Replay history so the LLM has context (last 12 turns)
    recent = history[-12:]
    for msg in recent:
        if msg.get("role") == "user":
            await chat.send_message(UserMessage(text=msg["content"]))
    reply = await chat.send_message(UserMessage(text=user_text))
    return (reply or "").strip()


async def _grade_pronunciation(paragraph: str, transcript: str) -> Dict[str, Any]:
    """Compare what the user said (transcript) to the target paragraph. Return {score 0-2, note}."""
    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=f"fluency-pron-{uuid.uuid4()}",
        system_message=(
            "You are a fair English pronunciation grader. You DO NOT penalise regional accents. "
            "You ONLY check: clarity (was every word intelligible enough for Whisper to transcribe?), "
            "word-by-word coverage (did they read all the words?), and rhythm/fluency (smooth reading vs choppy). "
            "Score 0-2: 2=clear & complete, 1=mostly clear but missed/garbled a few words, "
            "0=mostly missing/garbled or empty. Output JSON only."
        ),
    ).with_model(CHAT_MODEL_PROVIDER, CHAT_MODEL_NAME)

    payload = json.dumps({
        "target_paragraph": paragraph,
        "what_whisper_transcribed_user_said": transcript or "(empty)",
        "instructions": (
            "Compare the two. Return JSON: {\"score\":0|1|2, \"note\":\"short explanation\"} . "
            "Do NOT penalise small typos in the transcript (Whisper is imperfect). "
            "Award 2 if all key words are present and reading was fluent. "
            "Award 1 if a few words were dropped or merged. "
            "Award 0 if very little of the paragraph was captured."
        ),
    })
    raw = await chat.send_message(UserMessage(text=payload))
    cleaned = re.sub(r"^```(?:json)?\s*", "", raw.strip())
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        data = json.loads(cleaned)
        score = max(0, min(2, int(data.get("score", 0))))
        note = str(data.get("note", ""))[:200]
        return {"score": score, "note": note}
    except Exception:
        # Fallback: simple word-overlap heuristic
        target_words = set(w.strip(".,!?'").lower() for w in paragraph.split() if len(w) > 2)
        said_words = set(w.strip(".,!?'").lower() for w in (transcript or "").split() if len(w) > 2)
        overlap = len(target_words & said_words) / max(1, len(target_words))
        if overlap >= 0.75:
            return {"score": 2, "note": "Most words clearly transcribed."}
        if overlap >= 0.4:
            return {"score": 1, "note": "Some words missing from transcript."}
        return {"score": 0, "note": "Many words missing or unclear."}


async def _grade_partb_call(call_cfg: Dict[str, Any], transcript: List[Dict[str, str]], duration_seconds: int, completed: bool) -> Dict[str, Any]:
    """Background-evaluate one Part B call. Returns score (0-20) + 5 skill % + per-skill note."""
    # Only the user's utterances matter for skill grading
    user_lines = [m["content"] for m in transcript if m.get("role") == "user"]
    convo_text = "\n".join(
        f"[{m.get('role','user').upper()}] {m.get('content','')}" for m in transcript
    )[:8000]  # cap

    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=f"fluency-partb-{uuid.uuid4()}",
        system_message=(
            "You are a FAIR English-fluency evaluator for working professionals. You score a call "
            "transcript across 5 skills: listening (did the user understand and respond appropriately?), "
            "vocabulary (range & appropriateness for the context), sentence_formation (grammar of full "
            "sentences they produced), grammar (verb forms, tense, SVA in their lines), pronunciation "
            "(based on whether Whisper produced clean readable text — empty/garbled lines suggest unclear speech). "
            "Be balanced — not lenient, not harsh. Output JSON only."
        ),
    ).with_model(CHAT_MODEL_PROVIDER, CHAT_MODEL_NAME)

    prompt = json.dumps({
        "scenario": {
            "title": call_cfg["title"],
            "user_role": call_cfg["user_role"],
            "ai_role": call_cfg["ai_role"],
            "issue": call_cfg.get("issue"),
        },
        "transcript": convo_text,
        "user_line_count": len(user_lines),
        "duration_seconds": duration_seconds,
        "completed_full_call": completed,
        "instructions": (
            "Score the USER (not the AI) on each skill 0-100. Also return one 'overall_note' "
            "(1 sentence). Return EXACTLY this JSON: "
            "{\"listening\":int, \"vocabulary\":int, \"sentence_formation\":int, "
            "\"grammar\":int, \"pronunciation\":int, \"overall_note\":\"...\"}"
        ),
    })
    raw = await chat.send_message(UserMessage(text=prompt))
    cleaned = re.sub(r"^```(?:json)?\s*", "", raw.strip())
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        data = json.loads(cleaned)
    except Exception:
        logger.warning("Partb grade parse failed: %s", raw[:400])
        data = {"listening": 50, "vocabulary": 50, "sentence_formation": 50, "grammar": 50, "pronunciation": 50, "overall_note": ""}

    def _clip(v):
        try:
            return max(0, min(100, int(v)))
        except Exception:
            return 50

    skills = {
        "listening": _clip(data.get("listening", 50)),
        "vocabulary": _clip(data.get("vocabulary", 50)),
        "sentence_formation": _clip(data.get("sentence_formation", 50)),
        "grammar": _clip(data.get("grammar", 50)),
        "pronunciation": _clip(data.get("pronunciation", 50)),
    }
    avg = sum(skills.values()) / 5
    raw_score = round((avg / 100) * 20)
    # Incomplete-call deduction (per spec: 1 mark each)
    if not completed or duration_seconds < 300:  # < 5 min counts as incomplete
        raw_score = max(0, raw_score - 1)
        completed = False
    return {
        "score": raw_score,
        "max": 20,
        "completed": completed,
        "skills": skills,
        "overall_note": str(data.get("overall_note", ""))[:240],
        "user_line_count": len(user_lines),
        "duration_seconds": duration_seconds,
    }


# ---------------- Pydantic models for Phase 2 ----------------
class PronunciationIn(BaseModel):
    guest_id: str
    audio_b64: str
    audio_format: str = "webm"


class PartbSetupIn(BaseModel):
    guest_id: str


class PartbTurnIn(BaseModel):
    guest_id: str
    audio_b64: str
    audio_format: str = "webm"


class PartbEndIn(BaseModel):
    guest_id: str
    duration_seconds: int = 0
    completed: bool = True


class FinalizeIn(BaseModel):
    guest_id: str
    skip_part_b: bool = False


# ---------------- Endpoints ----------------
@api.get("/fluency/{assessment_id}/pronunciation/paragraphs")
async def fluency_pronunciation_paragraphs(assessment_id: str, guest_id: str):
    doc = await fluency_col.find_one({"id": assessment_id, "guest_id": guest_id}, {"_id": 0, "id": 1})
    if not doc:
        raise HTTPException(404, "Assessment not found")
    paragraphs = _pick_pronunciation_paragraphs(assessment_id)
    return {"paragraphs": paragraphs}


@api.post("/fluency/{assessment_id}/pronunciation/{q_idx}")
async def fluency_pronunciation_submit(assessment_id: str, q_idx: int, payload: PronunciationIn):
    if q_idx not in (0, 1):
        raise HTTPException(400, "q_idx must be 0 or 1")
    doc = await fluency_col.find_one({"id": assessment_id, "guest_id": payload.guest_id})
    if not doc:
        raise HTTPException(404, "Assessment not found")
    paragraphs = _pick_pronunciation_paragraphs(assessment_id)
    paragraph = paragraphs[q_idx]["text"]
    try:
        transcript = await transcribe_b64(payload.audio_b64, payload.audio_format)
    except Exception as e:
        logger.exception("Pronunciation STT failed")
        raise HTTPException(500, f"Speech-to-text failed: {e}")

    try:
        graded = await _grade_pronunciation(paragraph, transcript)
    except Exception:
        logger.exception("Pronunciation grading failed")
        graded = {"score": 1, "note": "Grader unavailable — partial credit awarded."}

    pron_doc = (doc.get("pronunciation") or {})
    pron_doc[f"q{q_idx}"] = {
        "paragraph": paragraph,
        "transcript": transcript,
        "score": graded["score"],
        "note": graded["note"],
        "submitted_at": _now().isoformat(),
    }
    await fluency_col.update_one({"id": assessment_id}, {"$set": {"pronunciation": pron_doc}})
    return {
        "q_idx": q_idx,
        "transcript": transcript,
        "score": graded["score"],
        "note": graded["note"],
    }


@api.post("/fluency/{assessment_id}/partb/setup")
async def fluency_partb_setup(assessment_id: str, payload: PartbSetupIn):
    doc = await fluency_col.find_one({"id": assessment_id, "guest_id": payload.guest_id})
    if not doc:
        raise HTTPException(404, "Assessment not found")
    existing = (doc.get("part_b") or {}).get("scenarios")
    if existing:
        return {"scenarios": existing, "calls": (doc.get("part_b") or {}).get("calls", [])}
    scenarios = _pick_partb_setup(assessment_id)
    part_b = {"scenarios": scenarios, "calls": [None, None, None]}
    await fluency_col.update_one({"id": assessment_id}, {"$set": {"part_b": part_b}})
    return {"scenarios": scenarios, "calls": [None, None, None]}


@api.post("/fluency/{assessment_id}/partb/{call_idx}/turn")
async def fluency_partb_turn(assessment_id: str, call_idx: int, payload: PartbTurnIn):
    if call_idx not in (0, 1, 2):
        raise HTTPException(400, "call_idx must be 0, 1, or 2")
    doc = await fluency_col.find_one({"id": assessment_id, "guest_id": payload.guest_id})
    if not doc:
        raise HTTPException(404, "Assessment not found")
    part_b = doc.get("part_b") or {}
    scenarios = part_b.get("scenarios") or _pick_partb_setup(assessment_id)
    call_cfg = scenarios[call_idx]

    # Transcribe user input
    try:
        user_text = await transcribe_b64(payload.audio_b64, payload.audio_format)
    except Exception as e:
        logger.exception("Partb STT failed")
        raise HTTPException(500, f"Speech-to-text failed: {e}")
    if not user_text.strip():
        raise HTTPException(400, "Could not understand audio. Please speak more clearly.")

    # Read or init call state
    calls = part_b.get("calls") or [None, None, None]
    while len(calls) < 3:
        calls.append(None)
    call_state = calls[call_idx] or {
        "scenario_id": call_cfg["id"],
        "transcript": [],
        "started_at": _now().isoformat(),
        "ended_at": None,
        "duration_seconds": 0,
        "completed": False,
        "evaluation": None,
    }

    # AI reply
    session_id = f"fluency-{assessment_id}-pb{call_idx}"
    try:
        ai_text = await _ai_reply_partb(call_cfg, session_id, call_state["transcript"], user_text)
    except Exception as e:
        logger.exception("Partb AI reply failed")
        raise HTTPException(500, f"AI reply failed: {e}")

    call_state["transcript"].append({"role": "user", "content": user_text, "at": _now().isoformat()})
    call_state["transcript"].append({"role": "assistant", "content": ai_text, "at": _now().isoformat()})
    calls[call_idx] = call_state
    part_b["scenarios"] = scenarios
    part_b["calls"] = calls
    await fluency_col.update_one({"id": assessment_id}, {"$set": {"part_b": part_b}})

    # TTS for AI reply
    try:
        ai_audio_b64 = await synth_tts_b64(ai_text)
    except Exception:
        ai_audio_b64 = ""

    return {
        "user_transcript": user_text,
        "ai_text": ai_text,
        "ai_audio_b64": ai_audio_b64,
        "turn_count": len([m for m in call_state["transcript"] if m["role"] == "user"]),
    }


@api.post("/fluency/{assessment_id}/partb/{call_idx}/end")
async def fluency_partb_end(assessment_id: str, call_idx: int, payload: PartbEndIn):
    if call_idx not in (0, 1, 2):
        raise HTTPException(400, "call_idx must be 0, 1, or 2")
    doc = await fluency_col.find_one({"id": assessment_id, "guest_id": payload.guest_id})
    if not doc:
        raise HTTPException(404, "Assessment not found")
    part_b = doc.get("part_b") or {}
    scenarios = part_b.get("scenarios") or _pick_partb_setup(assessment_id)
    calls = part_b.get("calls") or [None, None, None]
    while len(calls) < 3:
        calls.append(None)
    call_state = calls[call_idx]
    if not call_state:
        # User ended without speaking — still record an empty call so finalize works
        call_state = {
            "scenario_id": scenarios[call_idx]["id"],
            "transcript": [],
            "started_at": _now().isoformat(),
            "ended_at": None,
            "duration_seconds": payload.duration_seconds,
            "completed": False,
            "evaluation": None,
        }
    try:
        evaluation = await _grade_partb_call(
            scenarios[call_idx], call_state["transcript"],
            payload.duration_seconds, payload.completed,
        )
    except Exception:
        logger.exception("Partb grade failed")
        evaluation = {"score": 10, "max": 20, "completed": False, "skills": {"listening":50,"vocabulary":50,"sentence_formation":50,"grammar":50,"pronunciation":50}, "overall_note": "Grader unavailable."}

    call_state["ended_at"] = _now().isoformat()
    call_state["duration_seconds"] = payload.duration_seconds
    call_state["completed"] = evaluation.get("completed", payload.completed)
    call_state["evaluation"] = evaluation
    calls[call_idx] = call_state
    part_b["scenarios"] = scenarios
    part_b["calls"] = calls
    await fluency_col.update_one({"id": assessment_id}, {"$set": {"part_b": part_b}})
    return {
        "call_idx": call_idx,
        "score": evaluation["score"],
        "max": evaluation["max"],
        "completed": evaluation.get("completed"),
        "skills": evaluation.get("skills"),
        "note": evaluation.get("overall_note"),
    }


@api.post("/fluency/{assessment_id}/finalize")
async def fluency_finalize(assessment_id: str, payload: FinalizeIn):
    """Combine Part A + Part B (if present) into final /100 result."""
    doc = await fluency_col.find_one({"id": assessment_id, "guest_id": payload.guest_id})
    if not doc:
        raise HTTPException(404, "Assessment not found")
    part_a_result = doc.get("result") or {}
    if not part_a_result:
        raise HTTPException(400, "Submit Part A first.")

    # Pronunciation: if available, fold into Part A
    pron_doc = doc.get("pronunciation") or {}
    pron_q0 = pron_doc.get("q0")
    pron_q1 = pron_doc.get("q1")
    pron_raw = 0
    pron_n = 0
    if pron_q0:
        pron_raw += int(pron_q0.get("score", 0))
        pron_n += 1
    if pron_q1:
        pron_raw += int(pron_q1.get("score", 0))
        pron_n += 1
    pronunciation_pct: Optional[int] = None
    if pron_n > 0:
        pronunciation_pct = round((pron_raw / (pron_n * 2)) * 100)

    skill_scores = dict(part_a_result.get("skill_scores", {}))
    skill_scores["pronunciation"] = pronunciation_pct  # may be None if not done

    # Part A weighted total (with pronunciation if available)
    # Spec weights: L 30, V 25, SF 20, G 15, P 10 -> 100
    used_weight = SKILL_WEIGHTS["listening"] + SKILL_WEIGHTS["vocabulary"] + SKILL_WEIGHTS["sentence_formation"] + SKILL_WEIGHTS["grammar"]
    weighted = (
        skill_scores["listening"] * SKILL_WEIGHTS["listening"]
        + skill_scores["vocabulary"] * SKILL_WEIGHTS["vocabulary"]
        + skill_scores["sentence_formation"] * SKILL_WEIGHTS["sentence_formation"]
        + skill_scores["grammar"] * SKILL_WEIGHTS["grammar"]
    )
    if pronunciation_pct is not None:
        weighted += pronunciation_pct * SKILL_WEIGHTS["pronunciation"]
        used_weight += SKILL_WEIGHTS["pronunciation"]
    part_a_norm = round(weighted / used_weight)  # 0-100 normalised on Part A alone

    # Part B (if user did it): 3 calls × 20 marks = 60. Convert to /100 by ×100/60.
    part_b = doc.get("part_b") or {}
    calls = part_b.get("calls") or []
    part_b_score = None
    call_results = []
    part_b_skills_avg = None
    if any(c and c.get("evaluation") for c in calls):
        total_call_score = 0
        call_max = 0
        skill_buckets = {"listening": [], "vocabulary": [], "sentence_formation": [], "grammar": [], "pronunciation": []}
        for c in calls:
            if c and c.get("evaluation"):
                ev = c["evaluation"]
                total_call_score += int(ev.get("score", 0))
                call_max += int(ev.get("max", 20))
                for k in skill_buckets:
                    if ev.get("skills") and k in ev["skills"]:
                        skill_buckets[k].append(ev["skills"][k])
                call_results.append({
                    "scenario_id": c.get("scenario_id"),
                    "title": next((s["title"] for s in part_b.get("scenarios", []) if s["id"] == c.get("scenario_id")), c.get("scenario_id")),
                    "score": ev.get("score"),
                    "max": ev.get("max", 20),
                    "completed": c.get("completed", False),
                    "duration_seconds": c.get("duration_seconds", 0),
                    "skills": ev.get("skills"),
                    "note": ev.get("overall_note"),
                })
        if call_max > 0:
            part_b_score = total_call_score  # 0-60 raw
            part_b_skills_avg = {
                k: round(sum(v) / len(v)) if v else None for k, v in skill_buckets.items()
            }

    # Final 100-mark score
    # Per spec: Part A = 40 marks, Part B = 60 marks.
    # part_a_raw_40 = part_a_norm * 0.4
    # part_b_raw_60 = part_b_score  (already 0-60)
    if part_b_score is not None:
        final_score = round(part_a_norm * 0.4 + part_b_score)
        # Merge skill_scores with Part B's: weighted average for a more accurate skill view.
        if part_b_skills_avg:
            merged = {}
            for k in ["listening", "vocabulary", "sentence_formation", "grammar", "pronunciation"]:
                a = skill_scores.get(k)
                b = part_b_skills_avg.get(k)
                if a is None and b is None:
                    merged[k] = None
                elif a is None:
                    merged[k] = b
                elif b is None:
                    merged[k] = a
                else:
                    # Part A vs Part B blend: Part A weight ~0.4, Part B ~0.6 (matches scoring spec)
                    merged[k] = round(a * 0.4 + b * 0.6)
            skill_scores = merged
        phase = 2
        phase_note = "Full Fluency Assessment (Part A + Part B)."
    else:
        if payload.skip_part_b:
            # Final score is just Part A's /100 normalised (without Part B contribution)
            final_score = part_a_norm
            phase = 1
            phase_note = "Quick Fluency Check (Part A only — Part B skipped)."
        else:
            raise HTTPException(400, "Part B not completed yet. Pass skip_part_b=true to finalize without it.")

    final_score = max(0, min(100, final_score))
    level = _level_for_score(final_score)

    # Re-derive strengths/improvements with merged skills
    sk_pairs = [(k, v) for k, v in skill_scores.items() if v is not None]
    sk_pairs.sort(key=lambda x: x[1], reverse=True)
    label_map = {
        "listening": "Listening & Comprehension",
        "vocabulary": "Vocabulary",
        "sentence_formation": "Sentence Formation",
        "grammar": "Grammar",
        "pronunciation": "Pronunciation",
    }
    strengths = [label_map[s[0]] for s in sk_pairs[:2] if s[1] >= 60]
    improvements = [label_map[s[0]] for s in sk_pairs[-2:] if s[1] < 70]

    final_result = {
        "assessment_id": assessment_id,
        "total_score": final_score,
        "level": level,
        "skill_scores": skill_scores,
        "part_a_score_normalised": part_a_norm,
        "part_b_score": part_b_score,
        "calls": call_results,
        "strengths": strengths,
        "improvements": improvements,
        "pronunciation_notes": [pron_q0.get("note") if pron_q0 else None, pron_q1.get("note") if pron_q1 else None],
        "phase": phase,
        "phase_note": phase_note,
        "completed_at": _now().isoformat(),
    }

    await fluency_col.update_one(
        {"id": assessment_id},
        {"$set": {"status": "completed", "completed_at": final_result["completed_at"], "result": final_result}},
    )
    return final_result


# ---------------- Admin ----------------
@api.post("/admin/login")
async def admin_login(payload: Dict[str, str]):
    if payload.get("pin") != ADMIN_PIN:
        raise HTTPException(401, "Invalid PIN")
    return {"ok": True}


@api.get("/admin/sessions")
async def admin_sessions(x_admin_pin: Optional[str] = Header(None)):
    _require_admin(x_admin_pin)
    docs = await sessions_col.find({}, {"_id": 0}).sort("started_at", -1).to_list(200)
    return {"sessions": docs}


@api.get("/admin/reports")
async def admin_reports(x_admin_pin: Optional[str] = Header(None)):
    _require_admin(x_admin_pin)
    docs = await reports_col.find({}, {"_id": 0}).sort("created_at", -1).to_list(200)
    light = []
    for d in docs:
        light.append({
            "id": d["id"],
            "scenario_title": d.get("scenario_title"),
            "guest_id": d.get("guest_id"),
            "created_at": d.get("created_at"),
            "duration_sec": d.get("duration_sec", 0),
            "overall_score": d.get("overall_score", 0),
        })
    return {"reports": light}


# ---------------------------------------------------------------------------
# Wire up
# ---------------------------------------------------------------------------
app.include_router(api)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def on_startup():
    await _seed_scenarios_if_empty()


@app.on_event("shutdown")
async def on_shutdown():
    client.close()
