"""Nightingale AI / ENGWISH AI — FastAPI backend for spoken-English roleplay."""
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
    """Call GPT-4o (or mini in fast mode) with full history for an in-character reply."""
    model = "gpt-4o-mini" if fast else CHAT_MODEL_NAME
    sys_msg = _system_prompt_for(scenario, role_choice)
    if fast:
        sys_msg += "\n\nIMPORTANT: This is HANDS-FREE mode. Keep replies to a MAX of 2 short sentences."
    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=session_id,
        system_message=sys_msg,
    ).with_model(CHAT_MODEL_PROVIDER, model)

    # Replay prior turns so the chat has context (LlmChat session is in-memory; we replay each call)
    for msg in history:
        if msg["role"] == "user":
            await chat.send_message(UserMessage(text=msg["content"]))
        # assistant messages are remembered by the library on its own from prior `send_message` returns,
        # but to be safe we only feed user turns and let the model regenerate consistently.
        # NOTE: emergentintegrations doesn't expose injecting assistant turns. We'll instead include
        # a transcript block inside the next user message for context.

    # Build the actual user turn with conversation transcript appended for grounding
    transcript_block = ""
    if history:
        lines = []
        for m in history[-12:]:
            speaker = "AGENT" if m["role"] == "user" else "YOU"
            lines.append(f"{speaker}: {m['content']}")
        transcript_block = "\n[Recent conversation so far]\n" + "\n".join(lines) + "\n[End of recap]\n"

    full = f"{transcript_block}AGENT just said: \"{user_text}\"\nReply now in character, 1-3 short sentences."
    reply = await chat.send_message(UserMessage(text=full))
    return (reply or "").strip()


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
        f"Give a SHORT plain-English meaning and 4 common synonyms for the word \"{word}\".\n"
        "Return JSON of shape: {\"meaning\": \"<1-line>\", \"synonyms\": [\"a\",\"b\",\"c\",\"d\"], \"example\": \"<1 short example sentence>\"}"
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

    try:
        audio_b64 = await synth_tts_b64(opening, voice=payload.voice or "nova")
    except Exception as exc:
        logger.exception("TTS failed on session start: %s", exc)
        audio_b64 = ""

    return {
        "session_id": session_id,
        "scenario": scenario,
        "company": company,
        "role_choice": role_choice,
        "ai_text": opening,
        "ai_audio_b64": audio_b64,
        "playbook": _generate_playbook(scenario, role_choice),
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

    # --- 4) TTS ---
    try:
        audio_b64 = await synth_tts_b64(ai_text, voice=payload.voice or session.get("voice", "nova"))
    except Exception as exc:
        logger.exception("TTS failed: %s", exc)
        audio_b64 = ""

    return {
        "session_id": session_id,
        "user_text": user_text,
        "ai_text": ai_text,
        "ai_audio_b64": audio_b64,
        "messages": messages,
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
