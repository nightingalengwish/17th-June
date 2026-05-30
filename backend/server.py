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
            "You are an English fluency assessment designer for working professionals "
            "(BPO / customer-support / corporate context). You write fair, realistic "
            "questions in a NEUTRAL international English. Output ONLY valid JSON. "
            "No markdown fences, no commentary."
        ),
    ).with_model(CHAT_MODEL_PROVIDER, CHAT_MODEL_NAME)

    instruction = """
Generate ONE fresh English-fluency assessment pack for a working adult (customer-support / corporate context).
Use a NEUTRAL international English style. Avoid heavy slang, idioms, or academic vocabulary.
Difficulty MUST gradually increase within each section (easy → harder).

Return JSON matching EXACTLY this schema:

{
  "listening": [
    {
      "audio_text": "<a short 1-3 sentence workplace or daily-life clip the user will HEAR; written naturally as someone would speak it on the phone>",
      "question": "<short comprehension question about the clip>",
      "model_answer": "<ideal short answer (1 sentence)>",
      "key_points": ["<keyword/phrase>", "<keyword/phrase>"]
    }
    // EXACTLY 6 items, increasing difficulty
  ],
  "vocabulary": [
    {
      "stem": "<a sentence using a corporate/customer-service word with a blank or a 'what does X mean' style question>",
      "options": ["<a>", "<b>", "<c>", "<d>"],
      "correct_index": 0,
      "explanation": "<one-line why>"
    }
    // EXACTLY 5 items. Use words like: escalate, resolution, follow-up, compliance,
    // feedback, deadline, schedule, courteous, prioritise, draft, attend to, on hold, etc.
  ],
  "grammar": [
    {
      "stem": "<short MCQ testing PRACTICAL spoken grammar (tense / SVA / question form / helping verb)>",
      "options": ["<a>", "<b>", "<c>", "<d>"],
      "correct_index": 0,
      "explanation": "<one-line why>"
    }
    // EXACTLY 3 items
  ],
  "sentence_formation": [
    {
      "prompt": "<situation the user must respond to in 1 full sentence — e.g. 'Tell a customer politely that their order will be delayed by 2 days.'>",
      "must_include": ["<grammar element they should use, e.g. 'future tense'>", "<key noun/idea>"],
      "model_answer": "<an ideal example sentence>"
    }
    // EXACTLY 4 items, free text
  ]
}

Rules:
- Make audio_text sound like spoken English (contractions allowed, conversational).
- Make MCQ options plausible — don't make wrong options obviously silly.
- IMPORTANT: For vocabulary AND grammar MCQs, VARY the position of the correct answer across questions
  (don't always put the correct option at index 0). Spread correct_index across 0, 1, 2, 3.
- Sentence-formation prompts should reflect real call-centre / office scenarios.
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
            "You are a FAIR, BALANCED English-fluency grader for adult learners "
            "(BPO / customer-support / corporate). You are neither lenient nor harsh.\n"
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
            "LISTENING grading: Check if the user's answer captures the KEY meaning of the clip. "
            "Award 2 if the user clearly understood, even if worded differently from the ideal. "
            "Award 1 if they got the gist but missed a detail. Award 0 only if clearly wrong or empty.\n\n"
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
            {"index": i, "audio_text": q["audio_text"], "question": q["question"]}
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
            "status": "completed",
            "completed_at": result["completed_at"],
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
    if not doc:
        return {"has_assessment": False}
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
        "completed_at": doc.get("completed_at"),
        "trend": trend,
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
