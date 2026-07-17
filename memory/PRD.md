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
