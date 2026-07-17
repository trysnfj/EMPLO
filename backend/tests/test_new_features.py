"""Retest: PDF export + AI Assistant chat + light regression."""
import os
import pytest
import requests

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE_URL}/api"
MATTER_ID = "b1489f29-824d-4659-bf45-56edcdb9008b"
AI_TIMEOUT = 180


@pytest.fixture(scope="module")
def session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


def test_matter_exists(session):
    r = session.get(f"{API}/matters/{MATTER_ID}")
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["intake_complete"] is True


# ---- PDF export ----
def test_export_pdf(session):
    r = session.get(f"{API}/matters/{MATTER_ID}/export.pdf", timeout=60)
    assert r.status_code == 200
    assert r.headers.get("content-type", "").startswith("application/pdf")
    cd = r.headers.get("content-disposition", "")
    assert "attachment" in cd.lower()
    assert ".pdf" in cd.lower()
    body = r.content
    assert len(body) > 1000, f"pdf too small: {len(body)} bytes"
    assert body[:4] == b"%PDF", f"not a valid PDF header: {body[:8]}"


def test_export_pdf_404(session):
    r = session.get(f"{API}/matters/does-not-exist/export.pdf")
    assert r.status_code == 404


# ---- Chat ----
def test_get_chat_history(session):
    r = session.get(f"{API}/matters/{MATTER_ID}/chat")
    assert r.status_code == 200
    assert isinstance(r.json(), list)


def test_post_chat_grounded_reply(session):
    r = session.post(f"{API}/matters/{MATTER_ID}/chat",
                     json={"message": "In one sentence, what problem type is this matter?"},
                     timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    j = r.json()
    assert "user" in j and "assistant" in j
    assert j["user"]["role"] == "user"
    assert j["assistant"]["role"] == "assistant"
    reply = j["assistant"]["content"]
    assert isinstance(reply, str) and len(reply.strip()) > 10
    # persisted
    r2 = session.get(f"{API}/matters/{MATTER_ID}/chat")
    assert r2.status_code == 200
    hist = r2.json()
    ids = [m["id"] for m in hist]
    assert j["user"]["id"] in ids and j["assistant"]["id"] in ids


def test_chat_404(session):
    r = session.post(f"{API}/matters/does-not-exist/chat", json={"message": "hi"})
    assert r.status_code == 404


# ---- Regression ----
def test_regression_matter_get(session):
    r = session.get(f"{API}/matters/{MATTER_ID}")
    assert r.status_code == 200
    m = r.json()
    assert "questions" in m and "documents" in m
    assert m["problem_type"] == "redundancy"


def test_regression_analytics(session):
    r = session.get(f"{API}/analytics/summary")
    assert r.status_code == 200
    assert "total_matters" in r.json()
