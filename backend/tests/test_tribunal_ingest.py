"""Offline tests for tribunal_ingest (mocked GOV.UK + in-memory Mongo).

Run: cd backend && pytest tests/test_tribunal_ingest.py
"""
import asyncio
import json
from datetime import date
from urllib.parse import parse_qs

import httpx
import pytest

mongomock_motor = pytest.importorskip("mongomock_motor")

import tribunal_ingest as ti  # noqa: E402


def make_result(i, ts, title=None):
    return {
        "link": f"/employment-tribunal-decisions/case-{i}",
        "title": title or f"Mr A{i} v Acme Ltd: {1400000 + i}/2024",
        "public_timestamp": ts,
        "tribunal_decision_categories": ["unfair-dismissal"],
        "tribunal_decision_country": "england-and-wales" if i % 2 else "scotland",
        "tribunal_decision_decision_date": ts[:10],
    }


def make_content(slug, updated="2024-01-10T10:00:00Z"):
    return {
        "content_id": f"cid-{slug}",
        "title": f"Mr X v Acme Ltd: 1400001/2024",
        "first_published_at": updated,
        "public_updated_at": updated,
        "details": {
            "body": "<p>Read the full decision</p>",
            "attachments": [{"title": "Judgment", "url": "https://assets.example/x.pdf",
                             "content_type": "application/pdf"}],
            "metadata": {
                "hidden_indexable_content": "JUDGMENT\r\nThe claim of unfair dismissal succeeds.\r\n"
                                            "Employment Judge Smith\r\nNorth East Region\r\n12 January 2024",
                "tribunal_decision_categories": ["unfair-dismissal", "redundancy"],
                "tribunal_decision_country": "england-and-wales",
                "tribunal_decision_decision_date": "2024-01-05",
            },
        },
    }


class FakeGovUk:
    """Serves the Search and Content APIs from an in-memory list."""

    def __init__(self, results, gone=(), flaky=()):
        self.results = results
        self.gone = set(gone)
        self.flaky = {s: 1 for s in flaky}  # one 503 before success
        self.content_calls = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == ti.SEARCH_PATH:
            q = {k: v[0] for k, v in parse_qs(request.url.query.decode()).items()}
            rows = self.results
            if "filter_public_timestamp" in q:
                parts = dict(p.split(":", 1) for p in q["filter_public_timestamp"].split(","))
                rows = [r for r in rows if parts.get("from", "0000") <= r["public_timestamp"][:10] <= parts.get("to", "9999")]
            rows = sorted(rows, key=lambda r: r["public_timestamp"])
            start, count = int(q.get("start", 0)), int(q.get("count", 10))
            assert count <= ti.PAGE_SIZE
            return httpx.Response(200, json={"results": rows[start:start + count], "total": len(rows)})
        slug = path.rsplit("/", 1)[-1]
        self.content_calls.append(slug)
        if slug in self.gone:
            return httpx.Response(404, json={})
        if self.flaky.get(slug):
            self.flaky[slug] -= 1
            return httpx.Response(503, text="busy")
        return httpx.Response(200, json=make_content(slug))


def run(coro):
    return asyncio.run(coro)


def client_for(fake):
    c = ti.GovUkClient(base_url="https://www.gov.uk", rate_per_sec=0, max_retries=2,
                       transport=httpx.MockTransport(fake.handler))
    return c


def fresh_db():
    return mongomock_motor.AsyncMongoMockClient()["test"]


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    async def fast(_):
        return None
    monkeypatch.setattr(ti.asyncio, "sleep", fast)


# ---------------------------------------------------------------- pure helpers
def test_parse_title():
    p = ti.parse_title("J Crampton v Dobson Building Contractors Ltd: 6006599/2025")
    assert p == {"claimant": "J Crampton", "respondent": "Dobson Building Contractors Ltd",
                 "case_numbers": ["6006599/2025"]}
    p = ti.parse_title("Mrs B v X Ltd and Y Ltd: 2400001/2023 and 2400002/2023")
    assert p["case_numbers"] == ["2400001/2023", "2400002/2023"]
    assert p["respondent"] == "X Ltd and Y Ltd"


def test_parse_judge_stops_at_line_end():
    assert ti.parse_judge("Approved by:\nEmployment Judge James\nNorth East Region") == "James"
    assert ti.parse_judge("Before: Employment Judge A Smith\n...\nEmployment Judge KJ Palmer\n12 May") == "KJ Palmer"
    assert ti.parse_judge("no judge here") is None
    assert ti.parse_judge("Employment Judge B Campbell Ms N Smith Care Ltd") == "B Campbell"
    assert ti.parse_judge("Employment Judge A Smith Date: 1 May 2026") == "A Smith"


def test_month_windows_cover_range_inclusively():
    w = ti.month_windows(date(2023, 12, 15), date(2024, 2, 10))
    assert w == [(date(2023, 12, 15), date(2023, 12, 31)), (date(2024, 1, 1), date(2024, 1, 31)),
                 (date(2024, 2, 1), date(2024, 2, 10))]


# ---------------------------------------------------------------- sync
def test_full_sync_lists_pages_and_fetches_details():
    # 2,500 results in one month -> three Search pages of <=1000
    results = [make_result(i, f"2024-01-{1 + i % 28:02d}T10:00:00Z") for i in range(2500)]
    fake = FakeGovUk(results, gone={"case-7"}, flaky={"case-8"})
    db = fresh_db()

    async def go():
        async with client_for(fake) as api:
            return await ti.sync(db, since=date(2024, 1, 1), until=date(2024, 1, 31), api=api)

    res = run(go())
    assert res["listed"] == 2500 and res["new"] == 2500
    assert res["fetched"] == 2499 and res["gone"] == 1 and res["failed"] == 0
    coll = db[ti.COLLECTION]
    assert run(coll.count_documents({})) == 2500
    d = run(coll.find_one({"slug": "case-8"}))
    assert d["detail_status"] == "ok"
    assert "unfair dismissal succeeds" in d["text"]
    assert d["judge"] == "Smith"
    assert d["categories"] == ["unfair-dismissal", "redundancy"]
    assert d["attachments"][0]["url"].endswith(".pdf")
    assert run(coll.find_one({"slug": "case-7"}))["detail_status"] == "gone"
    st = run(ti.get_state(db))
    assert st["last_listed_public_timestamp"].startswith("2024-01-28")


def test_incremental_sync_only_refetches_new_or_changed():
    results = [make_result(i, "2024-01-10T10:00:00Z") for i in range(5)]
    fake = FakeGovUk(results)
    db = fresh_db()

    async def go(**kw):
        async with client_for(fake) as api:
            return await ti.sync(db, api=api, until=date(2024, 3, 1), **kw)

    run(go(since=date(2024, 1, 1)))
    fake.content_calls.clear()
    # one new decision, one republished decision
    results.append(make_result(99, "2024-02-02T09:00:00Z"))
    results[0]["public_timestamp"] = "2024-02-01T09:00:00Z"
    res = run(go())  # incremental: starts from last timestamp minus overlap
    assert res["since"] == "2024-01-07"
    assert res["new"] == 1 and res["changed"] == 1
    assert sorted(fake.content_calls) == ["case-0", "case-99"]


def test_limit_and_list_only():
    results = [make_result(i, "2024-05-10T10:00:00Z") for i in range(10)]
    fake = FakeGovUk(results)
    db = fresh_db()

    async def go(**kw):
        async with client_for(fake) as api:
            return await ti.sync(db, api=api, since=date(2024, 5, 1), until=date(2024, 5, 31), **kw)

    res = run(go(fetch_details=False))
    assert res["listed"] == 10 and "fetched" not in res
    res = run(go(limit=4))
    assert res["fetched"] == 4
    assert run(db[ti.COLLECTION].count_documents({"detail_fetched": False})) == 6


def test_persistent_failures_are_recorded_not_looped():
    results = [make_result(1, "2024-05-10T10:00:00Z")]
    fake = FakeGovUk(results)
    fake.handler_orig = fake.handler

    def always_500(req):
        if req.url.path.startswith(ti.CONTENT_PREFIX):
            return httpx.Response(500, text="err")
        return fake.handler_orig(req)

    db = fresh_db()

    async def go():
        api = ti.GovUkClient(rate_per_sec=0, max_retries=1, transport=httpx.MockTransport(always_500))
        async with api:
            return await ti.sync(db, api=api, since=date(2024, 5, 1), until=date(2024, 5, 31))

    res = run(go())
    assert res["failed"] == 1
    d = run(db[ti.COLLECTION].find_one({"slug": "case-1"}))
    assert d["detail_fetched"] is False and d["detail_status"] == "error"
