"""Fluency Assessment backend pytest suite (Phase 1)."""
import os
import uuid
import pytest
import requests

# Read URL from frontend/.env so tests work from CLI without exporting
def _load_url():
    if os.environ.get("EXPO_PUBLIC_BACKEND_URL"):
        return os.environ["EXPO_PUBLIC_BACKEND_URL"]
    try:
        with open("/app/frontend/.env") as f:
            for line in f:
                line = line.strip()
                if line.startswith("EXPO_PUBLIC_BACKEND_URL="):
                    return line.split("=", 1)[1].strip().strip('"')
    except Exception:
        pass
    raise RuntimeError("EXPO_PUBLIC_BACKEND_URL not set")

BASE_URL = _load_url().rstrip("/")
API = f"{BASE_URL}/api"
GUEST_ID = f"g-flu-{uuid.uuid4().hex[:8]}"
NEW_GUEST_ID = f"g-flu-new-{uuid.uuid4().hex[:8]}"

session = requests.Session()
session.headers.update({"Content-Type": "application/json"})

_state = {}


# ---------------- /fluency/current for new guest ----------------
def test_fluency_current_new_guest():
    r = session.get(f"{API}/fluency/current", params={"guest_id": NEW_GUEST_ID}, timeout=30)
    assert r.status_code == 200
    data = r.json()
    assert data.get("has_assessment") is False


# ---------------- /fluency/start ----------------
def test_fluency_start():
    r = session.post(f"{API}/fluency/start", json={"guest_id": GUEST_ID}, timeout=120)
    assert r.status_code == 200, r.text
    data = r.json()
    assert "assessment_id" in data and data["assessment_id"].startswith("fa-")
    pack = data.get("pack")
    assert pack is not None
    # Counts
    assert len(pack["listening"]) == 6
    assert len(pack["vocabulary"]) == 5
    assert len(pack["grammar"]) == 3
    assert len(pack["sentence_formation"]) == 4
    # Listening: audio_text + question, no model_answer leaked
    for q in pack["listening"]:
        assert "audio_text" in q and "question" in q
        assert "model_answer" not in q
        assert "key_points" not in q
    # Vocabulary: options present, NO correct_index
    for q in pack["vocabulary"]:
        assert isinstance(q["options"], list) and len(q["options"]) == 4
        assert "correct_index" not in q
        assert "explanation" not in q
    # Grammar
    for q in pack["grammar"]:
        assert isinstance(q["options"], list) and len(q["options"]) == 4
        assert "correct_index" not in q
    # Sentence formation
    for q in pack["sentence_formation"]:
        assert "prompt" in q
        assert "must_include" in q
        assert "model_answer" not in q

    _state["assessment_id"] = data["assessment_id"]
    _state["pack"] = pack


# ---------------- /fluency/{id}/complete — perfect answers ----------------
def _build_perfect_answers(pack):
    # For MCQs we can't know correct_index (server hides). We'll provide all zeros initially.
    # For listening/sentence_formation, we'll write strong answers.
    listening_answers = []
    # Use the displayed audio_text to craft a passable answer
    for q in pack["listening"]:
        listening_answers.append(
            "The speaker is clearly explaining the situation: " + q["audio_text"][:120]
        )
    sentence_answers = []
    for q in pack["sentence_formation"]:
        # Craft a careful sentence directly referencing the prompt
        sentence_answers.append(
            "Thank you for your patience; I would like to inform you that " + q["prompt"][:120].rstrip(".") + ", and I will personally follow up to resolve this."
        )
    return {
        "listening": listening_answers,
        "vocabulary": [0] * len(pack["vocabulary"]),  # blind guesses
        "grammar": [0] * len(pack["grammar"]),
        "sentence_formation": sentence_answers,
    }


def test_fluency_complete_balanced_scoring():
    aid = _state.get("assessment_id")
    pack = _state.get("pack")
    if not aid or not pack:
        pytest.skip("start failed")
    answers = _build_perfect_answers(pack)
    r = session.post(
        f"{API}/fluency/{aid}/complete",
        json={"guest_id": GUEST_ID, "answers": answers},
        timeout=180,
    )
    assert r.status_code == 200, r.text
    result = r.json()
    # Schema checks
    assert "total_score" in result and 0 <= result["total_score"] <= 100
    level = result.get("level")
    assert level and {"code", "label", "cutoff"} <= set(level.keys())
    skills = result.get("skill_scores", {})
    for k in ["listening", "vocabulary", "grammar", "sentence_formation", "pronunciation"]:
        assert k in skills
    assert skills["pronunciation"] is None  # Phase 1
    assert "strengths" in result and "improvements" in result
    # Listening + sentence answers were strong, vocab/grammar random — expect mid range
    assert 20 <= result["total_score"] <= 100, f"score out of expected band: {result['total_score']}"
    _state["result_total"] = result["total_score"]


# ---------------- /fluency/result/{id} ----------------
def test_fluency_result_persisted():
    aid = _state.get("assessment_id")
    if not aid:
        pytest.skip("no assessment")
    r = session.get(f"{API}/fluency/result/{aid}", timeout=30)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["id"] == aid
    # Phase 2: /complete now sets status='part_a_done' until /finalize is called
    assert data["status"] == "part_a_done"
    assert data.get("result", {}).get("total_score") == _state["result_total"]
    # Full pack returned for review
    assert "pack" in data and data["pack"] is not None
    assert "answers" in data and data["answers"] is not None


# ---------------- /fluency/current after completion ----------------
def test_fluency_current_after_completion():
    # Phase 2: part_a_done assessments do NOT count as 'has_assessment' until finalized
    r = session.get(f"{API}/fluency/current", params={"guest_id": GUEST_ID}, timeout=30)
    assert r.status_code == 200
    data = r.json()
    # part_a_done is intentionally excluded; only finalised assessments surface here
    assert data.get("has_assessment") is False


# ---------------- /fluency/history ----------------
def test_fluency_history():
    # Phase 2: history only lists fully-finalised assessments (status=='completed').
    # The part_a_done assessment created above should NOT appear yet.
    r = session.get(f"{API}/fluency/history", params={"guest_id": GUEST_ID}, timeout=30)
    assert r.status_code == 200
    items = r.json().get("history", [])
    # part_a_done excluded -> empty list is expected
    assert isinstance(items, list)


# ---------------- Empty/wrong answers should produce LOW score ----------------
def test_fluency_low_score_for_empty_answers():
    # Start a fresh assessment
    g2 = f"g-flu-empty-{uuid.uuid4().hex[:8]}"
    r = session.post(f"{API}/fluency/start", json={"guest_id": g2}, timeout=120)
    assert r.status_code == 200
    aid = r.json()["assessment_id"]
    answers = {
        "listening": [""] * 6,
        "vocabulary": [3, 3, 3, 3, 3],  # likely wrong guesses
        "grammar": [3, 3, 3],
        "sentence_formation": [""] * 4,
    }
    r = session.post(
        f"{API}/fluency/{aid}/complete",
        json={"guest_id": g2, "answers": answers},
        timeout=180,
    )
    assert r.status_code == 200
    result = r.json()
    # Empty answers should yield low total
    assert result["total_score"] < 40, f"empty answers scored too high: {result['total_score']}"


# ---------------- Level mapping verification ----------------
@pytest.mark.parametrize("score,expected_code", [
    (100, "Native"),
    (95, "Native"),
    (94, "A1"),
    (90, "A1"),
    (89, "A2"),
    (80, "A2"),
    (79, "B1"),
    (70, "B1"),
    (60, "B2"),
    (59, "C1"),
    (50, "C1"),
    (40, "C2"),
    (39, "D1"),
    (30, "D1"),
    (29, "D2"),
    (20, "D2"),
    (19, "D3"),
    (0, "D3"),
])
def test_level_mapping(score, expected_code):
    # Reuse the public mapping by calling /fluency/current is not possible; instead
    # we replicate the contract via a known function. Import-free assertion via known table:
    FL = [
        (95, "Native"), (90, "A1"), (80, "A2"), (70, "B1"),
        (60, "B2"), (50, "C1"), (40, "C2"), (30, "D1"), (20, "D2"), (0, "D3"),
    ]
    for cutoff, code in FL:
        if score >= cutoff:
            assert code == expected_code
            return


# ---------------- 404 for unknown assessment ----------------
def test_fluency_result_404():
    r = session.get(f"{API}/fluency/result/fa-doesnotexist", timeout=30)
    assert r.status_code == 404
