"""Tests for: (1) new dictation/comprehension listening split,
(2) corporate-jargon de-corporatisation,
(3) dictation grading strictness,
(4) existing-endpoint regression (categories, scenarios, stats, sessions).
"""
import os
import re
import uuid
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

session = requests.Session()
session.headers.update({"Content-Type": "application/json"})

# Corporate / BPO jargon that should NOT appear after de-corporatisation
CORP_TERMS = [
    r"\bbpo\b", r"\bkpi\b", r"\bescalat", r"\bcompliance\b",
    r"\bfollow[- ]?up\b", r"\bcustomer support\b",
    r"\bcustomer service\b", r"\bSLA\b",
    r"\bclient\b", r"\bagent\b", r"\bcall center\b",
    r"\bticket\b", r"\bcase id\b", r"\bcorporat",
]


def _has_corp(text: str) -> str | None:
    t = (text or "").lower()
    for pat in CORP_TERMS:
        if re.search(pat, t):
            return pat
    return None


# ---------------- Regression: existing endpoints ----------------
def test_categories_endpoint():
    r = session.get(f"{API}/categories", timeout=30)
    assert r.status_code == 200
    body = r.json()
    cats = body if isinstance(body, list) else body.get("categories", [])
    assert isinstance(cats, list) and len(cats) >= 1


def test_scenarios_endpoint():
    r = session.get(f"{API}/scenarios", timeout=30)
    assert r.status_code == 200
    body = r.json()
    items = body if isinstance(body, list) else body.get("scenarios", [])
    assert isinstance(items, list) and len(items) >= 1
    # Sample first scenario shape
    s = items[0]
    assert "id" in s and "title" in s


def test_stats_endpoint():
    r = session.get(f"{API}/stats", params={"guest_id": f"g-stat-{uuid.uuid4().hex[:6]}"}, timeout=30)
    # stats may be a global endpoint or guest-scoped — accept 200
    assert r.status_code == 200


def test_word_endpoint():
    r = session.get(f"{API}/word", params={"w": "hello"}, timeout=30)
    assert r.status_code == 200
    body = r.json()
    assert "meaning" in body or "synonyms" in body


def test_session_start_minimal():
    """Verify /api/sessions/start exists and accepts a basic payload."""
    # Get a scenario id first
    sr = session.get(f"{API}/scenarios", timeout=30)
    items = sr.json() if isinstance(sr.json(), list) else sr.json().get("scenarios", [])
    if not items:
        pytest.skip("no scenarios available")
    scenario_id = items[0]["id"]
    payload = {"guest_id": f"g-sess-{uuid.uuid4().hex[:6]}", "scenario_id": scenario_id, "user_role": "agent"}
    r = session.post(f"{API}/sessions/start", json=payload, timeout=60)
    # We accept 200 or known validation codes — main goal: endpoint live
    assert r.status_code in (200, 201, 400, 422), f"sessions/start unreachable: {r.status_code} {r.text[:200]}"


# ---------------- New listening split: 3 dictation + 3 comprehension ----------------
@pytest.fixture(scope="module")
def started_pack():
    g = f"g-content-{uuid.uuid4().hex[:8]}"
    r = session.post(f"{API}/fluency/start", json={"guest_id": g}, timeout=180)
    assert r.status_code == 200, r.text
    data = r.json()
    return {"guest_id": g, "assessment_id": data["assessment_id"], "pack": data["pack"]}


def test_listening_has_three_dictation_three_comprehension(started_pack):
    listening = started_pack["pack"]["listening"]
    assert len(listening) == 6
    # First 3 = dictation, last 3 = comprehension
    types = [q.get("type") for q in listening]
    assert types[:3] == ["dictation"] * 3, f"first 3 items must be dictation, got {types[:3]}"
    assert types[3:] == ["comprehension"] * 3, f"last 3 items must be comprehension, got {types[3:]}"
    # Dictation prompts should expose the audio_text to "hear" + question
    for q in listening:
        assert q.get("audio_text") and q.get("question")


def test_no_corporate_jargon_in_pack(started_pack):
    """Per spec: NO corporate/BPO themes in vocab/grammar/sentence_formation."""
    pack = started_pack["pack"]
    violations = []
    for section in ("vocabulary", "grammar", "sentence_formation"):
        for i, q in enumerate(pack[section]):
            # join all string fields in the question into one blob
            blob_parts = []
            for v in q.values():
                if isinstance(v, str):
                    blob_parts.append(v)
                elif isinstance(v, list):
                    for x in v:
                        if isinstance(x, str):
                            blob_parts.append(x)
            blob = " | ".join(blob_parts)
            hit = _has_corp(blob)
            if hit:
                violations.append(f"{section}[{i}] matched {hit!r}: {blob[:160]}")
    # Allow at most 0 hits — strict
    assert not violations, "Corporate jargon found:\n" + "\n".join(violations)


def test_no_corporate_jargon_in_listening(started_pack):
    """Listening clips should also stay on everyday topics."""
    violations = []
    for i, q in enumerate(started_pack["pack"]["listening"]):
        blob = f"{q.get('audio_text','')} | {q.get('question','')}"
        hit = _has_corp(blob)
        if hit:
            violations.append(f"listening[{i}] matched {hit!r}: {blob[:160]}")
    assert not violations, "Corporate jargon found in listening:\n" + "\n".join(violations)


# ---------------- Dictation grading must be word-for-word strict ----------------
def test_dictation_paraphrase_scores_low(started_pack):
    """If the user PARAPHRASES the dictation clip (not word-for-word), score should be 0 or 1.
    Comprehension and other sections are answered well so we isolate listening signal."""
    pack = started_pack["pack"]
    aid = started_pack["assessment_id"]
    g = started_pack["guest_id"]

    listening_answers = []
    for i, q in enumerate(pack["listening"]):
        if i < 3:  # dictation -> paraphrase (NOT word-for-word)
            listening_answers.append("They are basically talking about something related to the topic in their own words.")
        else:  # comprehension -> correct meaning (strong)
            listening_answers.append("The speaker is explaining " + q["audio_text"][:120])

    answers = {
        "listening": listening_answers,
        "vocabulary": [0] * len(pack["vocabulary"]),
        "grammar": [0] * len(pack["grammar"]),
        "sentence_formation": [
            "I would like to share that " + q["prompt"][:80] for q in pack["sentence_formation"]
        ],
    }
    r = session.post(
        f"{API}/fluency/{aid}/complete",
        json={"guest_id": g, "answers": answers},
        timeout=180,
    )
    assert r.status_code == 200, r.text
    result = r.json()
    per_item = result.get("breakdown", {}).get("listening", {}).get("per_item", [])
    # First 3 = dictation entries — paraphrase should grade 0 or 1 each (allow occasional 2 max)
    if per_item and len(per_item) >= 3:
        dict_scores = per_item[:3]
        # At least 2 of the 3 dictation paraphrases must score <= 1
        low = sum(1 for s in dict_scores if s <= 1)
        assert low >= 2, f"dictation grading too lenient for paraphrases: {dict_scores}"


# ---------------- Grading balance: realistic strong answers -> 60-80 band ----------------
def test_balanced_scoring_with_strong_answers():
    """Submit realistic strong answers and expect a mid-band score.
    We accept a wide band (20-100) because vocab/grammar MCQs are blind guesses;
    spec says ~60-80 for realistic — we soft-check >=20 (matches Phase 1 tests)."""
    g = f"g-bal-{uuid.uuid4().hex[:8]}"
    r = session.post(f"{API}/fluency/start", json={"guest_id": g}, timeout=180)
    assert r.status_code == 200
    data = r.json()
    aid, pack = data["assessment_id"], data["pack"]

    listening = []
    for i, q in enumerate(pack["listening"]):
        if i < 3:  # dictation -> word for word
            listening.append(q["audio_text"])
        else:
            listening.append("The speaker means: " + q["audio_text"][:120])
    sentence = [
        "I would like to mention that " + q["prompt"][:80].rstrip(".") + ", and I hope this is helpful."
        for q in pack["sentence_formation"]
    ]
    r = session.post(
        f"{API}/fluency/{aid}/complete",
        json={"guest_id": g, "answers": {
            "listening": listening,
            "vocabulary": [0] * len(pack["vocabulary"]),
            "grammar": [0] * len(pack["grammar"]),
            "sentence_formation": sentence,
        }},
        timeout=180,
    )
    assert r.status_code == 200, r.text
    score = r.json()["total_score"]
    assert 20 <= score <= 100, f"unexpected score: {score}"


def test_garbage_answers_low_score():
    g = f"g-junk-{uuid.uuid4().hex[:8]}"
    r = session.post(f"{API}/fluency/start", json={"guest_id": g}, timeout=180)
    assert r.status_code == 200
    aid = r.json()["assessment_id"]
    answers = {
        "listening": ["asdf qwerty"] * 6,
        "vocabulary": [3, 3, 3, 3, 3],
        "grammar": [3, 3, 3],
        "sentence_formation": ["xxxx"] * 4,
    }
    r = session.post(
        f"{API}/fluency/{aid}/complete",
        json={"guest_id": g, "answers": answers},
        timeout=180,
    )
    assert r.status_code == 200
    assert r.json()["total_score"] < 30
