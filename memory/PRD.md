# ClaimPath Employment — PRD

## Original problem statement
Legal AI app helping UK employment lawyers assess, prepare and manage potential employment tribunal claims. Starts with "Have you recently experienced a problem at work?" and narrows into a supervised workflow. MVP focus: preparing a redundancy / unfair dismissal claim. Central hypothesis: lawyers save time and improve consistency if intake, issue identification, document review, legal research and form preparation are combined in one supervised workflow.

## User choices
- NO authentication/login. Public landing page → click into panel → start work.
- LLM: Ollama Cloud, model `gemma4:31b` (key in backend/.env).
- Integrate GOV.UK employment tribunal forms.
- Object storage (Emergent) for document uploads.

## Architecture
- Frontend: React (CRA/craco), Tailwind, shadcn/ui. Fonts: Cormorant Garamond (headings) + IBM Plex Sans.
- Backend: FastAPI (`/api` prefix), MongoDB (uuid string ids, `_id` excluded).
- AI: `llm.py` → Ollama Cloud OpenAI-compatible endpoint; strict no-fabrication guardrails; JSON with retry.
- Storage: Emergent object storage (EMERGENT_LLM_KEY); PDF/txt text extraction via pypdf.

## Personas
- Employment lawyer / legal adviser (primary — dashboard).
- Client / employee (plain-language intake wizard).

## Core requirements (static)
Guided adaptive intake, chronology, issue identification + signposting, ET1 claim-form wording, substantive document comparison, legal research with unverified-source warnings, drafting assistant, lawyer approval workflow, analytics/hypothesis validation, safety (uncertainty, limitation warnings, source separation, audit trail).

## Implemented (2026-06-15)
- Landing page with problem-based cards; creates matter → intake.
- Adaptive intake wizard (one question at a time, why-we-ask, conditional branching, progress).
- Lawyer dashboard: matters list + create.
- Matter workspace tabs: Overview (facts, quick actions, key dates, missing info, limitation warning, feedback), Chronology, Issues, Documents (upload + paste text), Compare (substantive report + compatibility Q), Claim form (editable ET1 sections), Research (sources marked unverified), Drafts (10 kinds, edit, approval statuses, source tags), Activity/audit.
- GOV.UK Forms library (ET1 = MVP focus) + ACAS.
- Analytics/insights dashboard; feedback + report-inaccuracy flows; matter export (.txt).
- Verified: 20/20 backend tests, full frontend happy path (testing agent iteration_1).

## Backlog
- P1: Rich export (PDF/docx via document-verification), Content-Disposition on downloads, cascade cleanup on matter delete.
- P2: Per-question LLM adaptive follow-ups, side-by-side document text viewer, shareable client intake link tokens, richer analytics (time-per-question, abandonment-per-question).

## Next tasks
- Await user feedback; consider PDF export of the approved matter summary + ET1 draft.

## Employment Tribunal decisions dataset (2026-12-04)
Source: GOV.UK finder `/employment-tribunal-decisions` (~136k decisions, England & Wales + Scotland, 2017+). OGL v3.0.
- `backend/tribunal_ingest.py`: resumable two-phase ingester into Mongo `tribunal_decisions` (state in `tribunal_ingest_state`).
  1. List: Search API `/api/search.json?filter_format=employment_tribunal_decision`, month windows on `public_timestamp`, 1000/page (API max), `order=public_timestamp`.
  2. Detail: Content API `/api/content/employment-tribunal-decisions/<slug>`. Full decision text comes from `details.metadata.hidden_indexable_content` (no PDF download needed); PDF links kept in `attachments`.
  - Derived fields: claimant, respondent, case_numbers (from title), judge (from text).
  - Incremental by default (re-lists from last seen timestamp minus 3 days; re-fetches republished items). 404/410 → `detail_status: gone`; errors → `detail_status: error`, retried next run.
  - Throttled: 8 concurrent, 10 req/s, exponential backoff on 429/5xx.
- CLI (from backend/): `python tribunal_ingest.py sync [--full] [--since YYYY-MM-DD] [--limit N] [--no-details]`, `stats`, `export --out file.jsonl`. A full first sync is ~137k requests ≈ 4 h at 10 req/s.
- API: `GET /api/tribunal-decisions?q=&category=a,b&country=&judge=&decided_from=&decided_to=&page=&page_size=` (q = full-text via Mongo text index, or an exact case number like `6006599/2025`), `GET /api/tribunal-decisions/{slug}`, `GET /api/tribunal-decisions/stats`, `POST /api/tribunal-decisions/sync?full=&since=&limit=` (background), `GET /api/tribunal-decisions/sync` (progress).
- Tests: `backend/tests/test_tribunal_ingest.py` (offline; needs `mongomock-motor`).
- Frontend (Case law): `/decisions` search page (full-text + case-number search, filters for jurisdiction, decision date, judge and claim type with counts, URL-synced state, pagination, GOV.UK sync panel with progress) and `/decisions/:slug` reader (parties header, metadata bento, find-in-decision with match navigation, auto contents, claim-type links, original PDF + GOV.UK links, copy citation, PDF-extraction caution). Text formatting heuristics in `frontend/src/lib/tribunal.js` (`formatDecision`). Nav item "Case law".

## Tribunal Outcome Predictor (2026-12-04)
- Free page at `/predictor` (also in the case-law-only build served by the `emplo-case-law` Worker).
- Form: claim type, annual salary, length of service, employer industry, job title.
- `frontend/src/lib/predictor.js` maps claim types to GOV.UK categories and industries to respondent types, then uses the dashboard model (`lib/insights.js`, trained in the browser from `/api/tribunal-decisions/analytics`). Representation is averaged over the mix seen for that claim type; England & Wales assumed.
- Shows: chance of winning at least in part if decided at a hearing, outcome mix for the claim type, award quartiles (and median in weeks of pay), a 2-year service note for unfair dismissal/redundancy, link to similar decisions.
- Job title and service length do not affect the estimate (not in the data).
- Update (2026-12-04): up to 4 claim types can be chosen (outcomes and awards from decisions that included all of them, via `an_combo`), and a table shows each head of loss (injury to feelings, psychiatric/personal injury, basic and compensatory award, notice, holiday pay, wages, interest, ACAS uplift, breach of contract...) from `facts.heads`.
- Extraction (`cloudflare/src/extract.js`): amounts are parsed in PDF-text forms ("£19, 402", "£6 609", "£12.346.95", "£. 200.47"); the old parser read about half of awards as a few pounds. Won claims stored before this are re-read by `headsStep` (sync.js), which also corrects their award.
