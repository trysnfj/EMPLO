"""Ingest Employment Tribunal decisions from GOV.UK into MongoDB.

Source: the GOV.UK finder at /employment-tribunal-decisions (England & Wales and
Scotland, 2017 onwards, ~136k decisions).

Two phases, both resumable:

1. **List**: the Search API (/api/search.json) is walked in month-sized
   windows of `public_timestamp`, up to 1,000 results per page. Each result
   is upserted into `tribunal_decisions` as a stub with `detail_fetched=False`.
   A decision whose `public_timestamp` changed since the last run is
   flagged for re-fetch.
2. **Detail**: every stub with `detail_fetched=False` is fetched from the
   Content API (/api/content/employment-tribunal-decisions/<slug>). The
   Content API response includes the full decision text in
   `details.metadata.hidden_indexable_content`, so the PDFs are not needed.

Usage (from backend/, with MONGO_URL and DB_NAME set):

    python tribunal_ingest.py sync               # incremental: new/changed since last run
    python tribunal_ingest.py sync --full        # everything since 2017
    python tribunal_ingest.py sync --since 2025-01-01 --limit 200
    python tribunal_ingest.py stats
    python tribunal_ingest.py export --out decisions.jsonl
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import random
import re
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, AsyncIterator, Callable, Dict, Iterable, List, Optional, Tuple

import httpx
from pymongo import ASCENDING, DESCENDING, TEXT, UpdateOne

logger = logging.getLogger("tribunal_ingest")

BASE_URL = "https://www.gov.uk"
SEARCH_PATH = "/api/search.json"
CONTENT_PREFIX = "/api/content"
FORMAT = "employment_tribunal_decision"
PATH_PREFIX = "/employment-tribunal-decisions/"
EARLIEST = date(2017, 1, 1)          # finder's first decisions were published Feb 2017
PAGE_SIZE = 1000                      # Search API maximum (count > 1000 returns an error)
WINDOW_CAP = 10_000                   # split a window further if it holds more than this
INCREMENTAL_OVERLAP_DAYS = 3          # re-list a few days back on incremental syncs

SEARCH_FIELDS = [
    "link", "title", "description", "public_timestamp",
    "tribunal_decision_categories", "tribunal_decision_sub_categories",
    "tribunal_decision_country", "tribunal_decision_decision_date",
]

COLLECTION = "tribunal_decisions"
STATE_COLLECTION = "tribunal_ingest_state"
STATE_ID = "govuk_et"

USER_AGENT = "ClaimPath-TribunalIngest/1.0"

CASE_NO_RE = re.compile(r"\b\d{4,7}\s*/\s*\d{4}\b")
JUDGE_RE = re.compile(r"Employment[ \t]+Judge[ \t]+([A-Z][A-Za-z'\-\.]*(?:[ \t]+[A-Z][A-Za-z'\-\.]*){0,3})")
JUDGE_STOP = {"Ms", "Mr", "Mrs", "Miss", "Dr", "Members", "Member", "Sitting", "Alone", "Date", "Dated", "Sent",
              "Signed", "On", "JUDGMENT", "REASONS", "Approved", "Employment"}


# --------------------------------------------------------------------------- utils
def utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def slug_from_link(link: str) -> str:
    return link[len(PATH_PREFIX):] if link.startswith(PATH_PREFIX) else link.rsplit("/", 1)[-1]


def parse_title(title: str) -> Dict[str, Any]:
    """'J Crampton v Dobson Building Contractors Ltd: 6006599/2025' ->
    claimant, respondent, case_numbers."""
    out: Dict[str, Any] = {"claimant": None, "respondent": None,
                           "case_numbers": [re.sub(r"\s+", "", m) for m in CASE_NO_RE.findall(title or "")]}
    parties = (title or "").rsplit(":", 1)[0] if ":" in (title or "") else (title or "")
    m = re.split(r"\s+v\.?\s+", parties, maxsplit=1)
    if len(m) == 2:
        out["claimant"], out["respondent"] = m[0].strip(), m[1].strip()
    return out


def parse_judge(text: str) -> Optional[str]:
    if not text:
        return None
    found = JUDGE_RE.findall(text)
    if not found:
        return None
    # the signature block ("Approved by: Employment Judge X") is usually last
    tokens = []
    for tok in found[-1].split():
        if tok.rstrip(".:,") in JUDGE_STOP:
            break
        tokens.append(tok)
    # a lone initial ("B") is not a name
    return " ".join(tokens) if tokens and len(tokens[-1].rstrip(".")) > 1 else None


def month_windows(start: date, end: date) -> List[Tuple[date, date]]:
    """Inclusive [from, to] calendar-month windows covering start..end."""
    out, cur = [], date(start.year, start.month, 1)
    while cur <= end:
        nxt = date(cur.year + (cur.month == 12), cur.month % 12 + 1, 1)
        out.append((max(cur, start), min(nxt - timedelta(days=1), end)))
        cur = nxt
    return out


def day_windows(start: date, end: date) -> List[Tuple[date, date]]:
    return [(start + timedelta(days=i),) * 2 for i in range((end - start).days + 1)]


# --------------------------------------------------------------------------- HTTP
class GovUkClient:
    """Small async client with concurrency cap, rate limit and retries."""

    def __init__(self, base_url: str = BASE_URL, concurrency: int = 8, rate_per_sec: float = 10.0,
                 max_retries: int = 6, timeout: float = 60.0, transport: Optional[httpx.AsyncBaseTransport] = None):
        self._client = httpx.AsyncClient(base_url=base_url, timeout=timeout, transport=transport,
                                         headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
                                         follow_redirects=True)
        self._sem = asyncio.Semaphore(concurrency)
        self._interval = 1.0 / rate_per_sec if rate_per_sec > 0 else 0.0
        self._next_slot = 0.0
        self._lock = asyncio.Lock()
        self._max_retries = max_retries

    async def close(self):
        await self._client.aclose()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        await self.close()

    async def _throttle(self):
        if not self._interval:
            return
        async with self._lock:
            now = time.monotonic()
            wait = self._next_slot - now
            self._next_slot = max(now, self._next_slot) + self._interval
        if wait > 0:
            await asyncio.sleep(wait)

    async def get_json(self, path: str, params: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
        """GET JSON. Returns None on 404/410. Retries 429/5xx/network errors."""
        attempt = 0
        while True:
            async with self._sem:
                await self._throttle()
                try:
                    r = await self._client.get(path, params=params)
                except (httpx.TransportError, httpx.TimeoutException) as e:
                    r, err = None, e
            if r is not None:
                if r.status_code in (404, 410):
                    return None
                if r.status_code < 400 and "json" in r.headers.get("content-type", ""):
                    return r.json()
                err = httpx.HTTPStatusError(f"HTTP {r.status_code} for {path}", request=r.request, response=r)
                retryable = r.status_code == 429 or r.status_code >= 500 or r.status_code < 400
                if not retryable:
                    raise err
            attempt += 1
            if attempt > self._max_retries:
                raise err
            delay = min(60.0, 2 ** attempt) + random.random()
            if r is not None and r.headers.get("retry-after", "").isdigit():
                delay = max(delay, float(r.headers["retry-after"]))
            logger.warning("retry %s/%s for %s in %.1fs (%s)", attempt, self._max_retries, path, delay, err)
            await asyncio.sleep(delay)

    # -- Search API
    async def search_page(self, window: Tuple[date, date], start: int = 0, count: int = PAGE_SIZE) -> Dict[str, Any]:
        params = {
            "filter_format": FORMAT,
            "filter_public_timestamp": f"from:{window[0].isoformat()},to:{window[1].isoformat()}",
            "order": "public_timestamp",
            "count": count,
            "start": start,
            "fields": ",".join(SEARCH_FIELDS),
        }
        data = await self.get_json(SEARCH_PATH, params)
        return data or {"results": [], "total": 0}

    async def search_total(self, window: Optional[Tuple[date, date]] = None) -> int:
        params: Dict[str, Any] = {"filter_format": FORMAT, "count": 0}
        if window:
            params["filter_public_timestamp"] = f"from:{window[0].isoformat()},to:{window[1].isoformat()}"
        data = await self.get_json(SEARCH_PATH, params)
        return int((data or {}).get("total", 0))

    async def iter_window(self, window: Tuple[date, date]) -> AsyncIterator[List[Dict[str, Any]]]:
        first = await self.search_page(window, 0)
        total = int(first.get("total", 0))
        if total > WINDOW_CAP and window[0] != window[1]:
            for sub in day_windows(*window):
                async for batch in self.iter_window(sub):
                    yield batch
            return
        if first.get("results"):
            yield first["results"]
        for start in range(PAGE_SIZE, total, PAGE_SIZE):
            page = await self.search_page(window, start)
            if not page.get("results"):
                break
            yield page["results"]

    # -- Content API
    async def content(self, slug: str) -> Optional[Dict[str, Any]]:
        return await self.get_json(f"{CONTENT_PREFIX}{PATH_PREFIX}{slug}")


# --------------------------------------------------------------------------- mapping
def listing_doc(r: Dict[str, Any]) -> Dict[str, Any]:
    link = r.get("link") or r.get("_id") or ""
    title = r.get("title") or ""
    d = {
        "slug": slug_from_link(link),
        "base_path": link,
        "url": BASE_URL + link,
        "title": title,
        "public_timestamp": r.get("public_timestamp"),
        "categories": r.get("tribunal_decision_categories") or [],
        "sub_categories": r.get("tribunal_decision_sub_categories") or [],
        "country": r.get("tribunal_decision_country"),
        "decision_date": r.get("tribunal_decision_decision_date"),
        "listed_at": utcnow_iso(),
    }
    d.update(parse_title(title))
    return d


def detail_fields(content: Dict[str, Any]) -> Dict[str, Any]:
    details = content.get("details") or {}
    meta = details.get("metadata") or {}
    text = (meta.get("hidden_indexable_content") or "").replace("\r\n", "\n").strip()
    out = {
        "content_id": content.get("content_id"),
        "title": content.get("title"),
        "first_published_at": content.get("first_published_at"),
        "public_updated_at": content.get("public_updated_at"),
        "categories": meta.get("tribunal_decision_categories") or [],
        "sub_categories": meta.get("tribunal_decision_sub_categories") or [],
        "country": meta.get("tribunal_decision_country"),
        "decision_date": meta.get("tribunal_decision_decision_date"),
        "text": text,
        "text_length": len(text),
        "judge": parse_judge(text),
        "body_html": details.get("body"),
        "attachments": [
            {"title": a.get("title"), "url": a.get("url"), "content_type": a.get("content_type")}
            for a in details.get("attachments") or []
        ],
        "change_history": details.get("change_history") or [],
        "withdrawn": bool(content.get("withdrawn_notice")),
        "detail_fetched": True,
        "detail_status": "ok",
        "fetched_at": utcnow_iso(),
    }
    out.update(parse_title(out["title"] or ""))
    return {k: v for k, v in out.items() if v is not None or k in ("judge", "decision_date", "country")}


# --------------------------------------------------------------------------- storage
async def ensure_indexes(db) -> None:
    c = db[COLLECTION]
    await c.create_index("slug", unique=True)
    await c.create_index([("decision_date", DESCENDING)])
    await c.create_index([("public_timestamp", DESCENDING)])
    await c.create_index("categories")
    await c.create_index("country")
    await c.create_index("detail_fetched")
    await c.create_index("case_numbers")
    try:
        await c.create_index([("title", TEXT), ("text", TEXT)], weights={"title": 10, "text": 1},
                             name="text_search", default_language="english")
    except Exception as e:  # e.g. mongomock; search falls back to regex
        logger.info("text index not created: %s", e)


async def get_state(db) -> Dict[str, Any]:
    return await db[STATE_COLLECTION].find_one({"_id": STATE_ID}) or {"_id": STATE_ID}


async def set_state(db, **fields) -> None:
    await db[STATE_COLLECTION].update_one({"_id": STATE_ID}, {"$set": fields}, upsert=True)


async def upsert_listing(db, results: Iterable[Dict[str, Any]]) -> Tuple[int, int]:
    """Upsert search results. Returns (new, changed)."""
    docs = [listing_doc(r) for r in results if r.get("link") or r.get("_id")]
    if not docs:
        return 0, 0
    c = db[COLLECTION]
    existing = {d["slug"]: d.get("public_timestamp") async for d in
                c.find({"slug": {"$in": [d["slug"] for d in docs]}}, {"slug": 1, "public_timestamp": 1})}
    ops, new, changed = [], 0, 0
    for d in docs:
        if d["slug"] not in existing:
            new += 1
            ops.append(UpdateOne({"slug": d["slug"]},
                                 {"$set": d, "$setOnInsert": {"detail_fetched": False, "first_seen_at": d["listed_at"]}},
                                 upsert=True))
        else:
            s = dict(d)
            if existing[d["slug"]] != d["public_timestamp"]:
                changed += 1
                s["detail_fetched"] = False
            ops.append(UpdateOne({"slug": d["slug"]}, {"$set": s}))
    await c.bulk_write(ops, ordered=False)
    return new, changed


# --------------------------------------------------------------------------- phases
ProgressFn = Callable[[Dict[str, Any]], None]


async def list_phase(db, api: GovUkClient, since: date, until: date, progress: Optional[ProgressFn] = None) -> Dict[str, int]:
    stats = {"listed": 0, "new": 0, "changed": 0, "windows": 0}
    latest_ts = None
    for window in month_windows(since, until):
        async for batch in api.iter_window(window):
            n, ch = await upsert_listing(db, batch)
            stats["listed"] += len(batch)
            stats["new"] += n
            stats["changed"] += ch
            ts = max((r.get("public_timestamp") or "" for r in batch), default="")
            latest_ts = max(latest_ts or "", ts)
        stats["windows"] += 1
        logger.info("listed %s..%s  total listed=%s new=%s changed=%s",
                    window[0], window[1], stats["listed"], stats["new"], stats["changed"])
        if progress:
            progress({"phase": "list", "window": f"{window[0]}..{window[1]}", **stats})
    if latest_ts:
        await set_state(db, last_listed_public_timestamp=latest_ts)
    return stats


async def detail_phase(db, api: GovUkClient, limit: Optional[int] = None, batch_size: int = 200,
                       progress: Optional[ProgressFn] = None) -> Dict[str, int]:
    c = db[COLLECTION]
    stats = {"fetched": 0, "gone": 0, "failed": 0}
    remaining = await c.count_documents({"detail_fetched": False})
    if limit is not None:
        remaining = min(remaining, limit)
    failed_slugs: set = set()

    async def one(slug: str):
        try:
            content = await api.content(slug)
        except Exception as e:
            logger.error("content fetch failed for %s: %s", slug, e)
            failed_slugs.add(slug)
            await c.update_one({"slug": slug}, {"$set": {"detail_status": "error", "detail_error": str(e)[:500]}})
            stats["failed"] += 1
            return
        if content is None:
            await c.update_one({"slug": slug}, {"$set": {"detail_fetched": True, "detail_status": "gone",
                                                         "fetched_at": utcnow_iso()}})
            stats["gone"] += 1
            return
        await c.update_one({"slug": slug}, {"$set": detail_fields(content)})
        stats["fetched"] += 1

    done = 0
    while limit is None or done < limit:
        take = batch_size if limit is None else min(batch_size, limit - done)
        slugs = [d["slug"] async for d in
                 c.find({"detail_fetched": False, "slug": {"$nin": list(failed_slugs)}}, {"slug": 1})
                 .sort("public_timestamp", DESCENDING).limit(take)]
        if not slugs:
            break
        await asyncio.gather(*(one(s) for s in slugs))
        done += len(slugs)
        logger.info("details %s/%s (gone=%s failed=%s)", done, remaining, stats["gone"], stats["failed"])
        if progress:
            progress({"phase": "detail", "done": done, "remaining": remaining, **stats})
    return stats


async def sync(db, full: bool = False, since: Optional[date] = None, until: Optional[date] = None,
               limit: Optional[int] = None, fetch_details: bool = True, api: Optional[GovUkClient] = None,
               progress: Optional[ProgressFn] = None) -> Dict[str, Any]:
    """Run a sync. Incremental by default: lists from the last listed timestamp
    (minus a small overlap), then fetches details for anything new or changed."""
    await ensure_indexes(db)
    state = await get_state(db)
    until = until or datetime.now(timezone.utc).date()
    if since is None:
        last = state.get("last_listed_public_timestamp")
        if full or not last:
            since = EARLIEST
        else:
            since = date.fromisoformat(last[:10]) - timedelta(days=INCREMENTAL_OVERLAP_DAYS)
    started = utcnow_iso()
    await set_state(db, last_run_started_at=started, running=True)
    own_api = api is None
    api = api or GovUkClient()
    try:
        list_stats = await list_phase(db, api, since, until, progress)
        detail_stats = await detail_phase(db, api, limit=limit, progress=progress) if fetch_details else {}
    finally:
        if own_api:
            await api.close()
        await set_state(db, running=False)
    result = {"since": since.isoformat(), "until": until.isoformat(), "started_at": started,
              "finished_at": utcnow_iso(), **list_stats, **detail_stats}
    await set_state(db, last_run=result)
    return result


async def stats(db) -> Dict[str, Any]:
    c = db[COLLECTION]
    total = await c.count_documents({})
    with_text = await c.count_documents({"detail_fetched": True, "detail_status": "ok"})
    pending = await c.count_documents({"detail_fetched": False})
    by_country = {d["_id"]: d["n"] async for d in c.aggregate(
        [{"$group": {"_id": "$country", "n": {"$sum": 1}}}, {"$sort": {"n": -1}}])}
    by_category = [{"category": d["_id"], "count": d["n"]} async for d in c.aggregate(
        [{"$unwind": "$categories"}, {"$group": {"_id": "$categories", "n": {"$sum": 1}}}, {"$sort": {"n": -1}}])]
    state = await get_state(db)
    state.pop("_id", None)
    return {"total": total, "with_text": with_text, "pending_details": pending,
            "by_country": by_country, "by_category": by_category, "state": state}


# --------------------------------------------------------------------------- CLI
def _db():
    from dotenv import load_dotenv
    from motor.motor_asyncio import AsyncIOMotorClient
    from pathlib import Path
    load_dotenv(Path(__file__).parent / ".env")
    client = AsyncIOMotorClient(os.environ["MONGO_URL"])
    return client, client[os.environ["DB_NAME"]]


async def _export(db, out: str) -> int:
    n = 0
    with open(out, "w", encoding="utf-8") as f:
        async for d in db[COLLECTION].find({}, {"_id": 0, "body_html": 0}).sort("public_timestamp", ASCENDING):
            f.write(json.dumps(d, ensure_ascii=False) + "\n")
            n += 1
    return n


def main(argv: Optional[List[str]] = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("sync", help="list + fetch decisions (incremental by default)")
    s.add_argument("--full", action="store_true", help="re-list everything since 2017")
    s.add_argument("--since", type=date.fromisoformat, help="list from this date (YYYY-MM-DD)")
    s.add_argument("--until", type=date.fromisoformat, help="list up to this date (YYYY-MM-DD)")
    s.add_argument("--limit", type=int, help="fetch at most N decision details this run")
    s.add_argument("--no-details", action="store_true", help="only run the listing phase")
    s.add_argument("--concurrency", type=int, default=8)
    s.add_argument("--rate", type=float, default=10.0, help="max requests per second")
    sub.add_parser("stats", help="print collection stats")
    e = sub.add_parser("export", help="dump decisions as JSON Lines")
    e.add_argument("--out", required=True)
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)

    async def run():
        client, db = _db()
        try:
            if args.cmd == "sync":
                async with GovUkClient(concurrency=args.concurrency, rate_per_sec=args.rate) as api:
                    res = await sync(db, full=args.full, since=args.since, until=args.until, limit=args.limit,
                                     fetch_details=not args.no_details, api=api)
                print(json.dumps(res, indent=2))
            elif args.cmd == "stats":
                print(json.dumps(await stats(db), indent=2, default=str))
            elif args.cmd == "export":
                print(f"wrote {await _export(db, args.out)} decisions to {args.out}")
        finally:
            client.close()

    asyncio.run(run())


if __name__ == "__main__":
    main()
