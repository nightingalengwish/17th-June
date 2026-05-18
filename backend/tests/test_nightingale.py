"""Nightingale AI backend pytest suite."""
import os
import uuid
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://ai-conversation-lab-8.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"
ADMIN_PIN = "4242"
GUEST_ID = f"g-test-{uuid.uuid4().hex[:8]}"

session = requests.Session()
session.headers.update({"Content-Type": "application/json"})


# ---- Health ----
def test_root():
    r = session.get(f"{API}/", timeout=30)
    assert r.status_code == 200
    data = r.json()
    assert "Nightingale" in data.get("app", "")


# ---- Categories ----
def test_categories():
    r = session.get(f"{API}/categories", timeout=30)
    assert r.status_code == 200
    cats = r.json().get("categories", [])
    assert len(cats) >= 10, f"expected >=10 categories, got {len(cats)}"
    assert all("key" in c and "label" in c for c in cats)


# ---- Scenarios ----
def test_scenarios_list():
    r = session.get(f"{API}/scenarios", timeout=30)
    assert r.status_code == 200
    scns = r.json().get("scenarios", [])
    assert len(scns) >= 20, f"expected >=20 scenarios, got {len(scns)}"
    required = ["title", "category", "difficulty", "duration_min", "user_role", "ai_role",
                "context", "objective", "customer_info", "opening_line", "ai_system_prompt"]
    for s in scns[:3]:
        for k in required:
            assert k in s, f"missing field {k} in scenario"


def test_scenarios_filter():
    r = session.get(f"{API}/scenarios", params={"category": "ecommerce"}, timeout=30)
    assert r.status_code == 200
    scns = r.json().get("scenarios", [])
    assert len(scns) >= 1
    assert all(s["category"] == "ecommerce" for s in scns)


def test_scenario_by_id():
    r = session.get(f"{API}/scenarios/scn-001", timeout=30)
    assert r.status_code == 200
    assert r.json()["id"] == "scn-001"


def test_scenario_404():
    r = session.get(f"{API}/scenarios/scn-doesnotexist", timeout=30)
    assert r.status_code == 404


# ---- Sessions flow ----
_session_state = {}


def test_start_session():
    r = session.post(f"{API}/sessions/start", json={"scenario_id": "scn-001", "guest_id": GUEST_ID}, timeout=90)
    assert r.status_code == 200, r.text
    data = r.json()
    assert "session_id" in data
    assert data.get("ai_text")
    assert data.get("ai_audio_b64"), "TTS audio empty"
    assert len(data["ai_audio_b64"]) > 100
    _session_state["sid"] = data["session_id"]


def test_session_turn_text():
    sid = _session_state.get("sid")
    if not sid:
        pytest.skip("no session id")
    payload = {"guest_id": GUEST_ID, "text": "Hello Priya, yes you've called the right place. How can I help you with the gown today?"}
    r = session.post(f"{API}/sessions/{sid}/turn", json=payload, timeout=120)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data.get("user_text")
    assert data.get("ai_text")
    assert isinstance(data.get("messages"), list) and len(data["messages"]) >= 3
    # AI should stay in character as Priya (customer asking) – heuristic: NOT addressing as 'how can I help you'
    ai_text_lc = data["ai_text"].lower()
    # at minimum non-empty
    assert len(ai_text_lc) > 5


def test_session_end_report():
    sid = _session_state.get("sid")
    if not sid:
        pytest.skip("no session id")
    r = session.post(f"{API}/sessions/{sid}/end", json={"guest_id": GUEST_ID}, timeout=120)
    assert r.status_code == 200, r.text
    rep = r.json()
    assert "overall_score" in rep and isinstance(rep["overall_score"], int)
    assert 0 <= rep["overall_score"] <= 100
    scores = rep.get("scores", {})
    for k in ["grammar", "fluency", "confidence", "communication", "professionalism", "listening"]:
        assert k in scores, f"missing score {k}"
    assert "summary" in rep
    assert "mistakes" in rep
    assert "recommendations" in rep
    assert "transcript" in rep
    _session_state["rid"] = rep["id"]


def test_reports_list():
    r = session.get(f"{API}/reports", params={"guest_id": GUEST_ID}, timeout=30)
    assert r.status_code == 200
    reports = r.json().get("reports", [])
    assert len(reports) >= 1


def test_report_by_id():
    rid = _session_state.get("rid")
    if not rid:
        pytest.skip("no report id")
    r = session.get(f"{API}/reports/{rid}", timeout=30)
    assert r.status_code == 200
    assert r.json()["id"] == rid


def test_stats():
    r = session.get(f"{API}/stats", params={"guest_id": GUEST_ID}, timeout=30)
    assert r.status_code == 200
    data = r.json()
    for k in ["total_sessions", "total_minutes", "today_minutes", "avg_score", "recent_reports"]:
        assert k in data
    assert data["total_sessions"] >= 1


# ---- Admin ----
def test_admin_login_ok():
    r = session.post(f"{API}/admin/login", json={"pin": ADMIN_PIN}, timeout=30)
    assert r.status_code == 200
    assert r.json().get("ok") is True


def test_admin_login_bad():
    r = session.post(f"{API}/admin/login", json={"pin": "0000"}, timeout=30)
    assert r.status_code == 401


def test_admin_sessions_requires_pin():
    r = requests.get(f"{API}/admin/sessions", timeout=30)
    assert r.status_code == 401


def test_admin_sessions_ok():
    r = requests.get(f"{API}/admin/sessions", headers={"X-Admin-Pin": ADMIN_PIN}, timeout=30)
    assert r.status_code == 200
    assert "sessions" in r.json()


def test_admin_reports_ok():
    r = requests.get(f"{API}/admin/reports", headers={"X-Admin-Pin": ADMIN_PIN}, timeout=30)
    assert r.status_code == 200
    assert "reports" in r.json()


def test_admin_scenario_crud():
    payload = {
        "title": "TEST_scenario",
        "category": "ecommerce",
        "difficulty": "Beginner",
        "duration_min": 3,
        "user_role": "Agent",
        "ai_role": "Customer",
        "context": "test",
        "objective": "test",
        "customer_info": {},
        "panel_type": "ecommerce",
        "opening_line": "Hi.",
        "ai_system_prompt": "You are a test customer.",
        "hidden_challenges": []
    }
    # create requires pin
    r = requests.post(f"{API}/scenarios", json=payload, timeout=30)
    assert r.status_code == 401
    r = requests.post(f"{API}/scenarios", json=payload, headers={"X-Admin-Pin": ADMIN_PIN}, timeout=30)
    assert r.status_code == 200, r.text
    sid = r.json()["id"]
    # delete
    r = requests.delete(f"{API}/scenarios/{sid}", headers={"X-Admin-Pin": ADMIN_PIN}, timeout=30)
    assert r.status_code == 200
    # verify gone
    r = requests.get(f"{API}/scenarios/{sid}", timeout=30)
    assert r.status_code == 404
