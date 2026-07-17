"""Tests for GET /api/drafts/{draft_id}.pdf (new per-draft PDF download)."""
import os
import pytest
import requests

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE_URL}/api"
AI_TIMEOUT = 240
WS = "TEST_WS_draft_pdf"


@pytest.fixture(scope="module")
def session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json", "X-Workspace-Id": WS})
    return s


@pytest.fixture(scope="module")
def matter(session):
    r = session.post(f"{API}/matters", json={
        "problem_type": "redundancy", "client_name": "TEST_DraftPDFClient"
    })
    assert r.status_code == 200, r.text
    m = r.json()
    yield m
    session.delete(f"{API}/matters/{m['id']}")


def test_draft_pdf_404(session):
    r = session.get(f"{API}/drafts/does-not-exist-xyz.pdf")
    assert r.status_code == 404


def test_generate_and_download_draft_pdf(session, matter):
    mid = matter["id"]
    # Create a draft
    r = session.post(f"{API}/matters/{mid}/drafts",
                     json={"kind": "grievance_letter"}, timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    draft = r.json()
    assert "id" in draft
    did = draft["id"]

    # Download PDF (no workspace header required — matches design)
    plain = requests.Session()
    r = plain.get(f"{API}/drafts/{did}.pdf", timeout=60)
    assert r.status_code == 200
    assert r.headers.get("content-type", "").startswith("application/pdf")
    cd = r.headers.get("content-disposition", "").lower()
    assert "attachment" in cd and ".pdf" in cd
    body = r.content
    assert body[:4] == b"%PDF", f"invalid pdf header: {body[:8]}"
    assert len(body) > 1000, f"pdf too small: {len(body)}"


def test_full_bundle_export_still_works(session, matter):
    r = session.get(f"{API}/matters/{matter['id']}/export.pdf", timeout=60)
    assert r.status_code == 200
    assert r.headers.get("content-type", "").startswith("application/pdf")
    assert r.content[:4] == b"%PDF"
