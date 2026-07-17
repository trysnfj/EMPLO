"""ClaimPath Employment backend tests.
Covers: matters CRUD, intake, AI (chronology/issues/claim-form), documents (text mode),
compare, compatibility, research, drafts, feedback, report, analytics, gov-forms.
"""
import os
import time
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://tribunal-prep-1.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

AI_TIMEOUT = 180  # AI endpoints can take up to 60s each


@pytest.fixture(scope="module")
def session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def matter(session):
    r = session.post(f"{API}/matters", json={"problem_type": "redundancy", "client_name": "TEST_Client"})
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["problem_type"] == "redundancy"
    assert "id" in m
    yield m
    session.delete(f"{API}/matters/{m['id']}")


# ---------- meta ----------
def test_root(session):
    r = session.get(f"{API}/")
    assert r.status_code == 200
    assert r.json().get("app") == "ClaimPath Employment"


def test_problem_types(session):
    r = session.get(f"{API}/problem-types")
    assert r.status_code == 200
    keys = [x["key"] for x in r.json()]
    assert "redundancy" in keys and "dismissal" in keys


def test_gov_forms(session):
    r = session.get(f"{API}/gov-forms")
    assert r.status_code == 200
    j = r.json()
    assert "forms" in j and isinstance(j["forms"], list) and len(j["forms"]) > 0


# ---------- matters ----------
def test_create_bad_problem(session):
    r = session.post(f"{API}/matters", json={"problem_type": "bogus"})
    assert r.status_code == 400


def test_get_matter_and_questions(session, matter):
    r = session.get(f"{API}/matters/{matter['id']}")
    assert r.status_code == 200
    m = r.json()
    assert "questions" in m and len(m["questions"]) > 5
    assert m["problem_type"] == "redundancy"


def test_patch_intake_answers(session, matter):
    answers = {
        "employment_status": "Employee",
        "employer_name": "TEST_Acme Ltd",
        "job_title": "Store Supervisor",
        "start_date": "2019-01-05",
        "employment_status_now": "Employment has ended",
        "end_date": "2025-11-01",
        "redundancy_reason": "Cost reduction",
        "consultation": "No consultation",
        "selection": "Whole team closed",
        "alternatives": "No",
        "redundancy_pay": "Yes",
        "others_affected": "2–19",
        "grievance_raised": "No",
        "appeal_submitted": "No",
        "acas": "Yes – I have a certificate",
        "acas_date": "2025-11-10",
        "documents_available": ["Employment contract", "Dismissal / redundancy letter"],
        "key_events": "3 Jan role at risk; 20 Jan consultation; 5 Feb dismissed",
        "desired_outcome": ["Compensation"],
        "deadline_concern": "Yes – I think it is urgent",
    }
    r = session.patch(f"{API}/matters/{matter['id']}",
                      json={"intake_answers": answers, "intake_complete": True, "intake_progress": 100})
    assert r.status_code == 200, r.text
    m = r.json()
    assert m["intake_complete"] is True
    assert m["intake_answers"]["employer_name"] == "TEST_Acme Ltd"
    assert m["status"] == "lawyer_review_required"


def test_list_matters(session, matter):
    r = session.get(f"{API}/matters")
    assert r.status_code == 200
    ids = [x["id"] for x in r.json()]
    assert matter["id"] in ids


# ---------- documents (text mode) ----------
@pytest.fixture(scope="module")
def two_docs(session, matter):
    docs = []
    for i, (dt, title, text) in enumerate([
        ("contract", "TEST_Contract v1",
         "Employment starts 2019-01-05. Notice period 1 month. Salary £30,000. Bonus discretionary."),
        ("contract", "TEST_Contract v2",
         "Employment starts 2019-01-05. Notice period 3 months. Salary £30,000. Bonus removed. Non-compete 12 months."),
    ]):
        r = session.post(f"{API}/matters/{matter['id']}/documents/text",
                         json={"doc_type": dt, "title": title, "text_content": text})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["title"] == title
        assert d["extracted_text"] == text
        docs.append(d)
    return docs


def test_docs_created(session, matter, two_docs):
    r = session.get(f"{API}/matters/{matter['id']}/documents")
    assert r.status_code == 200
    ids = [d["id"] for d in r.json()]
    for d in two_docs:
        assert d["id"] in ids


# ---------- AI endpoints ----------
def test_chronology(session, matter):
    r = session.post(f"{API}/matters/{matter['id']}/chronology", timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    j = r.json()
    assert "summary" in j and isinstance(j["summary"], str) and len(j["summary"]) > 5
    assert "timeline" in j and isinstance(j["timeline"], list)


def test_issues(session, matter):
    r = session.post(f"{API}/matters/{matter['id']}/issues", timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    j = r.json()
    assert "issues" in j and isinstance(j["issues"], list)
    assert len(j["issues"]) >= 1
    first = j["issues"][0]
    for k in ("issue", "supporting_facts", "missing_info"):
        assert k in first


def test_claim_form(session, matter):
    r = session.post(f"{API}/matters/{matter['id']}/claim-form", timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    j = r.json()
    assert j.get("form_ref") == "ET1"
    assert "sections" in j and isinstance(j["sections"], list) and len(j["sections"]) >= 1


def test_patch_claim_form_persists(session, matter):
    # get current
    r = session.get(f"{API}/matters/{matter['id']}")
    m = r.json()
    cf = m.get("claim_form") or {"sections": []}
    if cf["sections"]:
        cf["sections"][0]["content"] = "TEST_EDITED_CONTENT"
    r2 = session.patch(f"{API}/matters/{matter['id']}", json={"claim_form": cf})
    assert r2.status_code == 200
    r3 = session.get(f"{API}/matters/{matter['id']}")
    got = r3.json().get("claim_form")
    if cf["sections"]:
        assert got["sections"][0]["content"] == "TEST_EDITED_CONTENT"


def test_compare(session, matter, two_docs):
    r = session.post(f"{API}/matters/{matter['id']}/compare",
                     json={"doc_id_a": two_docs[0]["id"], "doc_id_b": two_docs[1]["id"]},
                     timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    j = r.json()
    assert "report" in j
    rep = j["report"]
    assert "summary" in rep


def test_compatibility(session, matter, two_docs):
    r = session.post(f"{API}/matters/{matter['id']}/compatibility",
                     json={"doc_id_a": two_docs[0]["id"], "doc_id_b": two_docs[1]["id"],
                           "question": "Is the notice period consistent?"},
                     timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    j = r.json()
    assert isinstance(j.get("answer"), str) and len(j["answer"]) > 5


def test_research(session, matter):
    r = session.post(f"{API}/matters/{matter['id']}/research",
                     json={"question": "What is the qualifying period for unfair dismissal in the UK?"},
                     timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    j = r.json()
    assert "result" in j
    assert "answer" in j["result"]


def test_draft_create_and_edit(session, matter):
    r = session.post(f"{API}/matters/{matter['id']}/drafts",
                     json={"kind": "advice_summary"}, timeout=AI_TIMEOUT)
    assert r.status_code == 200, r.text[:500]
    d = r.json()
    assert d["kind"] == "advice_summary" and d["source"] == "ai"
    # edit
    r2 = session.patch(f"{API}/drafts/{d['id']}", json={"content": "TEST_LAWYER_EDIT"})
    assert r2.status_code == 200
    assert r2.json()["source"] == "lawyer_edited"
    # approve
    r3 = session.patch(f"{API}/drafts/{d['id']}", json={"status": "approved_for_use"})
    assert r3.status_code == 200
    assert r3.json()["status"] == "approved_for_use"


# ---------- feedback / report / analytics ----------
def test_feedback(session, matter):
    r = session.post(f"{API}/matters/{matter['id']}/feedback", json={"helpful": True, "comment": "TEST"})
    assert r.status_code == 200
    assert r.json()["helpful"] is True


def test_report_endpoint(session, matter):
    r = session.post(f"{API}/matters/{matter['id']}/report",
                     json={"target": "chronology", "reason": "inaccurate", "comment": "TEST"})
    assert r.status_code == 200
    assert r.json()["target"] == "chronology"


def test_analytics(session):
    r = session.get(f"{API}/analytics/summary")
    assert r.status_code == 200
    j = r.json()
    for k in ("total_matters", "completed_intakes", "event_counts", "feedback_total"):
        assert k in j
    assert j["total_matters"] >= 1


def test_delete_document(session, matter, two_docs):
    r = session.delete(f"{API}/documents/{two_docs[0]['id']}")
    assert r.status_code == 200
    r2 = session.get(f"{API}/matters/{matter['id']}/documents")
    ids = [d["id"] for d in r2.json()]
    assert two_docs[0]["id"] not in ids
