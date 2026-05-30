"""Fluency Assessment Phase 2 backend pytest suite.

Covers:
  - Pronunciation paragraphs (GET) + submit (POST) endpoints
  - Part B setup, turn, end endpoints
  - Finalize endpoint (combines Part A + Part B)
  - Status transition: /complete -> 'part_a_done', /finalize -> 'completed'
  - /current must NOT return part_a_done assessments
"""
import base64
import io
import os
import struct
import uuid
import wave

import pytest
import requests


def _load_url():
    if os.environ.get("EXPO_PUBLIC_BACKEND_URL"):
        return os.environ["EXPO_PUBLIC_BACKEND_URL"]
    with open("/app/frontend/.env") as f:
        for line in f:
            line = line.strip()
            if line.startswith("EXPO_PUBLIC_BACKEND_URL="):
                return line.split("=", 1)[1].strip().strip('"')
    raise RuntimeError("EXPO_PUBLIC_BACKEND_URL not set")


BASE_URL = _load_url().rstrip("/")
API = f"{BASE_URL}/api"
GUEST_ID = f"g-flu2-{uuid.uuid4().hex[:8]}"

session = requests.Session()
session.headers.update({"Content-Type": "application/json"})

# State shared across tests in this module
_state = {}


# ---------- Helpers ----------
def _make_silence_wav_b64(seconds: float = 1.0, rate: int = 16000) -> str:
    """Create a tiny valid mono PCM WAV (silence) and return base64."""
    n = int(seconds * rate)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)  # 16-bit
        wf.setframerate(rate)
        # write tiny non-zero samples so Whisper sees actual audio (still likely empty transcript)
        frames = struct.pack("<" + "h" * n, *([0] * n))
        wf.writeframes(frames)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _start_and_complete_part_a(guest_id: str):
    """Helper: start an assessment and run /complete (Part A) so we have a doc."""
    r = session.post(f"{API}/fluency/start", json={"guest_id": guest_id}, timeout=120)
    assert r.status_code == 200, r.text
    data = r.json()
    aid = data["assessment_id"]
    pack = data["pack"]
    answers = {
        "listening": [
            "The speaker explains: " + q["audio_text"][:100] for q in pack["listening"]
        ],
        "vocabulary": [0] * len(pack["vocabulary"]),
        "grammar": [0] * len(pack["grammar"]),
        "sentence_formation": [
            "Thank you for waiting; I will personally follow up on " + q["prompt"][:80]
            for q in pack["sentence_formation"]
        ],
    }
    r = session.post(
        f"{API}/fluency/{aid}/complete",
        json={"guest_id": guest_id, "answers": answers},
        timeout=180,
    )
    assert r.status_code == 200, r.text
    return aid


# ---------- /complete now sets status='part_a_done' ----------
def test_complete_sets_status_part_a_done():
    g = f"g-flu2-pa-{uuid.uuid4().hex[:8]}"
    aid = _start_and_complete_part_a(g)
    # GET /result/{id} should show status='part_a_done'
    r = session.get(f"{API}/fluency/result/{aid}", timeout=30)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["status"] == "part_a_done", f"unexpected status: {data['status']}"
    _state["aid_pa"] = aid
    _state["guest_pa"] = g


def test_current_excludes_part_a_done():
    """/current must only return finalised assessments — part_a_done should not count."""
    g = _state.get("guest_pa")
    if not g:
        pytest.skip("prereq failed")
    r = session.get(f"{API}/fluency/current", params={"guest_id": g}, timeout=30)
    assert r.status_code == 200
    data = r.json()
    assert data.get("has_assessment") is False, (
        f"current should not return part_a_done. Got: {data}"
    )


# ---------- Pronunciation paragraphs ----------
def test_pronunciation_paragraphs_returns_two():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    r = session.get(
        f"{API}/fluency/{aid}/pronunciation/paragraphs",
        params={"guest_id": g},
        timeout=30,
    )
    assert r.status_code == 200, r.text
    data = r.json()
    paragraphs = data.get("paragraphs", [])
    assert len(paragraphs) == 2, f"expected 2 paragraphs, got {len(paragraphs)}"
    for p in paragraphs:
        assert "id" in p and "text" in p
        assert isinstance(p["text"], str) and len(p["text"]) > 30
    _state["paragraphs"] = paragraphs


def test_pronunciation_paragraphs_deterministic():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    r = session.get(
        f"{API}/fluency/{aid}/pronunciation/paragraphs",
        params={"guest_id": g},
        timeout=30,
    )
    assert r.status_code == 200
    new = r.json()["paragraphs"]
    assert [p["text"] for p in new] == [p["text"] for p in _state["paragraphs"]]


def test_pronunciation_paragraphs_404_unknown():
    r = session.get(
        f"{API}/fluency/fa-doesnotexist/pronunciation/paragraphs",
        params={"guest_id": "g-nope"},
        timeout=30,
    )
    assert r.status_code == 404


# ---------- Pronunciation submit ----------
def test_pronunciation_submit_q0_and_q1():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    audio_b64 = _make_silence_wav_b64(1.0)
    for q_idx in (0, 1):
        r = session.post(
            f"{API}/fluency/{aid}/pronunciation/{q_idx}",
            json={"guest_id": g, "audio_b64": audio_b64, "audio_format": "wav"},
            timeout=120,
        )
        assert r.status_code == 200, f"q{q_idx} -> {r.status_code}: {r.text}"
        body = r.json()
        assert body["q_idx"] == q_idx
        assert "transcript" in body
        assert isinstance(body["score"], int) and 0 <= body["score"] <= 2
        assert "note" in body


def test_pronunciation_submit_bad_qidx():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    audio_b64 = _make_silence_wav_b64(0.5)
    r = session.post(
        f"{API}/fluency/{aid}/pronunciation/5",
        json={"guest_id": g, "audio_b64": audio_b64, "audio_format": "wav"},
        timeout=30,
    )
    assert r.status_code == 400


# ---------- Part B setup ----------
def test_partb_setup_returns_three_scenarios():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    r = session.post(
        f"{API}/fluency/{aid}/partb/setup",
        json={"guest_id": g},
        timeout=30,
    )
    assert r.status_code == 200, r.text
    data = r.json()
    scenarios = data.get("scenarios", [])
    assert len(scenarios) == 3
    required = {"idx", "id", "title", "user_role", "ai_role", "company", "issue", "issue_tag", "instructions"}
    for s in scenarios:
        missing = required - set(s.keys())
        assert not missing, f"scenario missing fields: {missing}"
    assert data.get("calls") == [None, None, None]
    _state["scenarios"] = scenarios


def test_partb_setup_idempotent():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    r = session.post(f"{API}/fluency/{aid}/partb/setup", json={"guest_id": g}, timeout=30)
    assert r.status_code == 200
    new_scenarios = r.json()["scenarios"]
    assert [s["id"] for s in new_scenarios] == [s["id"] for s in _state["scenarios"]]
    assert [s["issue"] for s in new_scenarios] == [s["issue"] for s in _state["scenarios"]]


def test_partb_setup_404_unknown():
    r = session.post(
        f"{API}/fluency/fa-doesnotexist/partb/setup",
        json={"guest_id": "g-nope"},
        timeout=30,
    )
    assert r.status_code == 404


# ---------- Part B turn (graceful failure expected w/ silence) ----------
def test_partb_turn_returns_400_for_empty_speech_or_succeeds():
    """Whisper on a silent WAV usually returns empty -> backend should 400.
    If Whisper hallucinates text, server should still return 200 with shape."""
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    audio_b64 = _make_silence_wav_b64(2.0)
    r = session.post(
        f"{API}/fluency/{aid}/partb/0/turn",
        json={"guest_id": g, "audio_b64": audio_b64, "audio_format": "wav"},
        timeout=120,
    )
    # Either 400 (no transcript) OR 200 (whisper hallucinated something).
    assert r.status_code in (200, 400), f"unexpected: {r.status_code} {r.text}"
    if r.status_code == 200:
        body = r.json()
        assert "user_transcript" in body
        assert "ai_text" in body
        assert "ai_audio_b64" in body


def test_partb_turn_bad_call_idx():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    audio_b64 = _make_silence_wav_b64(0.5)
    r = session.post(
        f"{API}/fluency/{aid}/partb/9/turn",
        json={"guest_id": g, "audio_b64": audio_b64, "audio_format": "wav"},
        timeout=60,
    )
    assert r.status_code == 400


# ---------- Part B end ----------
def test_partb_end_short_duration_deducts_mark_and_marks_incomplete():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    r = session.post(
        f"{API}/fluency/{aid}/partb/0/end",
        json={"guest_id": g, "duration_seconds": 30, "completed": True},
        timeout=120,
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["call_idx"] == 0
    assert body["max"] == 20
    assert 0 <= body["score"] <= 20
    # < 300s should flip completed -> false
    assert body["completed"] is False
    _state["call0_score"] = body["score"]


def test_partb_end_remaining_calls_full_duration():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    for idx in (1, 2):
        r = session.post(
            f"{API}/fluency/{aid}/partb/{idx}/end",
            json={"guest_id": g, "duration_seconds": 600, "completed": True},
            timeout=120,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["call_idx"] == idx
        assert body["max"] == 20
        assert 0 <= body["score"] <= 20


# ---------- Finalize ----------
def test_finalize_combines_partA_and_partB():
    aid = _state.get("aid_pa")
    g = _state.get("guest_pa")
    if not aid:
        pytest.skip("prereq failed")
    r = session.post(
        f"{API}/fluency/{aid}/finalize",
        json={"guest_id": g, "skip_part_b": False},
        timeout=120,
    )
    assert r.status_code == 200, r.text
    final = r.json()
    assert "total_score" in final and 0 <= final["total_score"] <= 100
    assert final.get("level") and {"code", "label", "cutoff"} <= set(final["level"].keys())
    assert "skill_scores" in final
    for k in ["listening", "vocabulary", "grammar", "sentence_formation", "pronunciation"]:
        assert k in final["skill_scores"], f"missing skill: {k}"
    # Pronunciation should be folded in (we submitted both q0 and q1)
    assert final["skill_scores"]["pronunciation"] is not None
    # Calls list returned
    assert "calls" in final and len(final["calls"]) == 3
    for c in final["calls"]:
        assert "score" in c and "max" in c and c["max"] == 20
    # part_a / part_b breakdown
    assert "part_a_score_normalised" in final
    assert "part_b_score" in final and 0 <= final["part_b_score"] <= 60
    assert final.get("phase") == 2
    _state["final_total"] = final["total_score"]


def test_finalize_sets_status_completed():
    aid = _state.get("aid_pa")
    if not aid:
        pytest.skip("prereq failed")
    r = session.get(f"{API}/fluency/result/{aid}", timeout=30)
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "completed"
    assert data.get("result", {}).get("total_score") == _state["final_total"]


def test_current_after_finalize_returns_assessment():
    g = _state.get("guest_pa")
    if not g:
        pytest.skip("prereq failed")
    r = session.get(f"{API}/fluency/current", params={"guest_id": g}, timeout=30)
    assert r.status_code == 200
    data = r.json()
    assert data.get("has_assessment") is True
    assert data.get("total_score") == _state["final_total"]


# ---------- Finalize requires Part A done ----------
def test_finalize_without_part_a_fails():
    g = f"g-flu2-nopa-{uuid.uuid4().hex[:8]}"
    r = session.post(f"{API}/fluency/start", json={"guest_id": g}, timeout=120)
    assert r.status_code == 200
    aid = r.json()["assessment_id"]
    # Don't call /complete — call finalize directly
    r = session.post(
        f"{API}/fluency/{aid}/finalize",
        json={"guest_id": g, "skip_part_b": True},
        timeout=30,
    )
    assert r.status_code == 400, f"expected 400, got {r.status_code}: {r.text}"


# ---------- Finalize with skip_part_b ----------
def test_finalize_skip_part_b_uses_only_part_a():
    g = f"g-flu2-skip-{uuid.uuid4().hex[:8]}"
    aid = _start_and_complete_part_a(g)
    # Skip Part B entirely
    r = session.post(
        f"{API}/fluency/{aid}/finalize",
        json={"guest_id": g, "skip_part_b": True},
        timeout=60,
    )
    assert r.status_code == 200, r.text
    final = r.json()
    assert final.get("phase") == 1
    assert final.get("part_b_score") is None
    # Pronunciation may be None since we didn't submit
    assert "pronunciation" in final["skill_scores"]
    assert 0 <= final["total_score"] <= 100


# ---------- Finalize without Part B should require explicit skip ----------
def test_finalize_without_part_b_without_skip_fails():
    g = f"g-flu2-noskip-{uuid.uuid4().hex[:8]}"
    aid = _start_and_complete_part_a(g)
    r = session.post(
        f"{API}/fluency/{aid}/finalize",
        json={"guest_id": g, "skip_part_b": False},
        timeout=30,
    )
    assert r.status_code == 400


# ---------- Build prompt: speech rules ----------
def test_partb_system_prompt_contains_speech_rules():
    """Statically import the helper and check the assembled prompt covers the spec rules."""
    import sys
    sys.path.insert(0, "/app/backend")
    from server import _build_partb_system_prompt  # noqa: E402

    cfg = {
        "id": "pb-customer",
        "title": "Test",
        "user_role": "Customer",
        "ai_role": "Agent",
        "company": "TestCo",
        "issue": "Refund issue",
    }
    prompt = _build_partb_system_prompt(cfg)
    lower = prompt.lower()
    # Slow speech
    assert "slow" in lower, "prompt missing slow-speech directive"
    # Neutral accent
    assert "neutral" in lower, "prompt missing neutral-accent directive"
    # Short sentences
    assert "short" in lower, "prompt missing short-sentence directive"
    # One question at a time
    assert "one question" in lower or "one at a time" in lower, "prompt missing one-Q-at-a-time directive"
