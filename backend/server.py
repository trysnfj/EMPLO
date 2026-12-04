from fastapi import FastAPI, APIRouter, HTTPException, UploadFile, File, Form, Query, Header
from fastapi.responses import Response
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import io
import logging
import uuid
import requests
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from datetime import datetime, timezone

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

from llm import llm_text, llm_json, SYSTEM_GUARDRAIL, OLLAMA_MODEL
import intake as intake_mod
import govforms
import et1form
import tribunal_ingest

mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

app = FastAPI(title="ClaimPath Employment")
api_router = APIRouter(prefix="/api")

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

# ---------------- Object storage ----------------
STORAGE_URL = "https://integrations.emergentagent.com/objstore/api/v1/storage"
EMERGENT_KEY = os.environ.get("EMERGENT_LLM_KEY")
APP_NAME = "claimpath"
storage_key = None
MIME_TYPES = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp",
              "pdf": "application/pdf", "txt": "text/plain", "doc": "application/msword",
              "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}


def init_storage():
    global storage_key
    if storage_key:
        return storage_key
    resp = requests.post(f"{STORAGE_URL}/init", json={"emergent_key": EMERGENT_KEY}, timeout=30)
    resp.raise_for_status()
    storage_key = resp.json()["storage_key"]
    return storage_key


def put_object(path, data, content_type):
    key = init_storage()
    resp = requests.put(f"{STORAGE_URL}/objects/{path}",
                        headers={"X-Storage-Key": key, "Content-Type": content_type},
                        data=data, timeout=120)
    resp.raise_for_status()
    return resp.json()


def get_object(path):
    key = init_storage()
    resp = requests.get(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key}, timeout=60)
    resp.raise_for_status()
    return resp.content, resp.headers.get("Content-Type", "application/octet-stream")


def extract_pdf_text(data):
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(data))
        return "\n".join((p.extract_text() or "") for p in reader.pages).strip()
    except Exception as e:
        logger.warning(f"pdf extract failed: {e}")
        return ""


# ---------------- helpers ----------------
def now_iso():
    return datetime.now(timezone.utc).isoformat()


WORKFLOW_LABELS = {
    "information_required": "Information required",
    "client_confirmation_required": "Client confirmation required",
    "legal_research_required": "Legal research required",
    "lawyer_review_required": "Lawyer review required",
    "approved_for_use": "Approved for use",
}


def clean(doc):
    doc.pop("_id", None)
    return doc


async def log_event(matter_id, event_type, metadata=None):
    await db.analytics.insert_one({
        "id": str(uuid.uuid4()), "matter_id": matter_id, "event_type": event_type,
        "metadata": metadata or {}, "created_at": now_iso(),
    })


async def get_matter_or_404(matter_id, workspace_id=None):
    query = {"id": matter_id}
    if workspace_id:
        query["workspace_id"] = workspace_id
    m = await db.matters.find_one(query, {"_id": 0})
    if not m:
        raise HTTPException(404, "Matter not found")
    return m


# ---------------- models ----------------
class MatterCreate(BaseModel):
    problem_type: str
    client_name: Optional[str] = "New client"
    title: Optional[str] = None
    party: Optional[str] = "claimant"


class MatterUpdate(BaseModel):
    title: Optional[str] = None
    client_name: Optional[str] = None
    status: Optional[str] = None
    intake_answers: Optional[Dict[str, Any]] = None
    intake_complete: Optional[bool] = None
    intake_progress: Optional[int] = None
    claim_form: Optional[Dict[str, Any]] = None


class ResearchReq(BaseModel):
    question: str


class CompareReq(BaseModel):
    doc_id_a: str
    doc_id_b: str


class CompatibilityReq(BaseModel):
    doc_id_a: str
    doc_id_b: str
    question: str


class DraftReq(BaseModel):
    kind: str


class DraftUpdate(BaseModel):
    content: Optional[str] = None
    status: Optional[str] = None
    title: Optional[str] = None


class FeedbackReq(BaseModel):
    helpful: Optional[bool] = None
    rating: Optional[int] = None
    time_saved: Optional[str] = None
    comment: Optional[str] = None


class ReportReq(BaseModel):
    target: str
    reason: str
    comment: Optional[str] = None


class DocTextReq(BaseModel):
    doc_type: str
    title: str
    text_content: str


# ---------------- meta ----------------
@api_router.get("/")
async def root():
    return {"app": "ClaimPath Employment", "model": OLLAMA_MODEL}


@api_router.get("/problem-types")
async def problem_types():
    return [{"key": k, "label": v} for k, v in intake_mod.PROBLEM_TYPES.items()]


@api_router.get("/gov-forms")
async def gov_forms():
    return {"forms": govforms.FORMS, "guidance": govforms.GUIDANCE, "acas": govforms.ACAS,
            "source": govforms.GOV_SOURCE, "last_checked": govforms.LAST_CHECKED}


# ---------------- matters ----------------
@api_router.post("/matters")
async def create_matter(body: MatterCreate, x_workspace_id: Optional[str] = Header(None)):
    if body.problem_type not in intake_mod.PROBLEM_TYPES:
        raise HTTPException(400, "Unknown problem type")
    label = intake_mod.PROBLEM_TYPES[body.problem_type]
    party = body.party or "claimant"
    m = {
        "id": str(uuid.uuid4()),
        "workspace_id": x_workspace_id or "public",
        "problem_type": body.problem_type,
        "problem_label": label,
        "party": party,
        "title": body.title or f"{body.client_name} – {label}",
        "client_name": body.client_name,
        "status": "information_required",
        "intake_answers": {},
        "intake_complete": False,
        "intake_progress": 0,
        "chronology": None,
        "issues": None,
        "claim_form": None,
        "created_at": now_iso(),
        "updated_at": now_iso(),
    }
    await db.matters.insert_one(dict(m))
    await log_event(m["id"], "matter_created", {"problem_type": body.problem_type, "party": party})
    return clean(m)


@api_router.get("/matters")
async def list_matters(x_workspace_id: Optional[str] = Header(None)):
    items = await db.matters.find({"workspace_id": x_workspace_id or "public"}, {"_id": 0}).sort("created_at", -1).to_list(500)
    for it in items:
        it["doc_count"] = await db.documents.count_documents({"matter_id": it["id"], "is_deleted": False})
    return items


@api_router.get("/matters/{matter_id}")
async def get_matter(matter_id: str, x_workspace_id: Optional[str] = Header(None)):
    m = await get_matter_or_404(matter_id, x_workspace_id)
    m["documents"] = await db.documents.find({"matter_id": matter_id, "is_deleted": False}, {"_id": 0, "extracted_text": 0}).to_list(200)
    m["drafts"] = await db.drafts.find({"matter_id": matter_id}, {"_id": 0}).sort("created_at", -1).to_list(200)
    m["research"] = await db.research.find({"matter_id": matter_id}, {"_id": 0}).sort("created_at", -1).to_list(200)
    m["comparisons"] = await db.comparisons.find({"matter_id": matter_id}, {"_id": 0}).sort("created_at", -1).to_list(100)
    m["activity"] = await db.analytics.find({"matter_id": matter_id}, {"_id": 0}).sort("created_at", -1).to_list(200)
    m["questions"] = intake_mod.build_questions(m["problem_type"])
    return m


@api_router.patch("/matters/{matter_id}")
async def update_matter(matter_id: str, body: MatterUpdate, x_workspace_id: Optional[str] = Header(None)):
    m = await get_matter_or_404(matter_id, x_workspace_id)
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    updates["updated_at"] = now_iso()
    if body.intake_answers:
        name = (body.intake_answers.get("claimant_full_name") or body.intake_answers.get("respondent_org_name") or "").strip()
        if name:
            updates["client_name"] = name
            updates["title"] = f"{name} – {m['problem_label']}"
    await db.matters.update_one({"id": matter_id}, {"$set": updates})
    if body.intake_complete:
        await db.matters.update_one({"id": matter_id}, {"$set": {"status": "lawyer_review_required"}})
        await log_event(matter_id, "intake_completed", {})
    return await get_matter_or_404(matter_id, x_workspace_id)


@api_router.delete("/matters/{matter_id}")
async def delete_matter(matter_id: str, x_workspace_id: Optional[str] = Header(None)):
    await get_matter_or_404(matter_id, x_workspace_id)
    await db.matters.delete_one({"id": matter_id})
    for c in (db.documents, db.drafts, db.research, db.comparisons, db.analytics, db.feedback, db.reports, db.chats):
        await c.delete_many({"matter_id": matter_id})
    return {"deleted": True}


# ---------------- intake ----------------
@api_router.get("/matters/{matter_id}/questions")
async def get_questions(matter_id: str):
    m = await get_matter_or_404(matter_id)
    return {"questions": intake_mod.build_questions(m["problem_type"]),
            "answers": m.get("intake_answers", {})}


@api_router.post("/matters/{matter_id}/intake-event")
async def intake_event(matter_id: str, body: Dict[str, Any]):
    await log_event(matter_id, body.get("event_type", "intake_step"), body.get("metadata", {}))
    return {"ok": True}


# ---------------- AI generation ----------------
def _facts_block(m):
    qs = {q["id"]: q for q in intake_mod.build_questions(m["problem_type"])}
    lines = [f"Problem selected by client: {m['problem_label']}"]
    for k, v in (m.get("intake_answers") or {}).items():
        label = qs.get(k, {}).get("prompt", k)
        if isinstance(v, list):
            v = ", ".join(v)
        lines.append(f"- {label} -> {v}")
    return "\n".join(lines)


async def _docs_block(matter_id, limit_chars=4000):
    docs = await db.documents.find({"matter_id": matter_id, "is_deleted": False}, {"_id": 0}).to_list(50)
    out = []
    for d in docs:
        txt = (d.get("extracted_text") or "").strip()
        if txt:
            out.append(f"[{d['doc_type']}: {d['title']}]\n{txt[:limit_chars]}")
    return "\n\n".join(out) if out else "(No document text provided.)"


@api_router.post("/matters/{matter_id}/chronology")
async def gen_chronology(matter_id: str):
    m = await get_matter_or_404(matter_id)
    prompt = (
        "Using ONLY the client-supplied facts below, produce a structured chronology and case summary for a "
        "UK employment lawyer. The client may describe events in any order and with vague dates "
        "(e.g. 'early January', 'a few weeks later'). Your job is to arrange the events into a clear "
        "chronological timeline (earliest first). Normalise dates the client gives to YYYY-MM-DD where you can do so "
        "confidently; if a date is only approximate write your best estimate and set approximate=true; if a date is "
        "genuinely unknown use null and place undated events at the end. Never invent facts or exact dates that were "
        "not implied by the client.\n\n"
        f"FACTS:\n{_facts_block(m)}\n\nDOCUMENTS:\n{await _docs_block(matter_id)}\n\n"
        'Return JSON: {"summary": "2-4 sentence neutral case summary", '
        '"timeline": [{"date": "YYYY-MM-DD or null", "approximate": true|false, "event": "...", "source": "client|document"}], '
        '"parties": {"claimant": "...", "respondent": "..."}, '
        '"key_dates": [{"label": "...", "date": "YYYY-MM-DD or null", "note": "...", "is_limitation": true|false}]}. '
        "The timeline array MUST already be sorted in chronological order."
    )
    try:
        data = await llm_json(prompt)
    except Exception:
        raise HTTPException(502, "The AI model could not produce a chronology. Please try again.")
    data["generated_at"] = now_iso()
    await db.matters.update_one({"id": matter_id}, {"$set": {"chronology": data, "updated_at": now_iso()}})
    await log_event(matter_id, "chronology_generated", {})
    return data


@api_router.post("/matters/{matter_id}/issues")
async def gen_issues(matter_id: str):
    m = await get_matter_or_404(matter_id)
    prompt = (
        "Analyse the client-supplied facts below and identify POTENTIAL UK employment law issues. "
        "Do NOT present them as certain outcomes. Do NOT invent case names or citations. "
        "For legislation, only reference well-established UK statutes you are confident exist "
        "(e.g. Employment Rights Act 1996, Equality Act 2010) and mark them for lawyer verification.\n\n"
        f"FACTS:\n{_facts_block(m)}\n\n"
        'Return JSON: {"issues": [{"issue": "e.g. Potential unfair dismissal", '
        '"supporting_facts": ["..."], "missing_info": ["..."], "weaknesses": ["..."], '
        '"legislation": [{"name": "Employment Rights Act 1996", "reference": "s.94-98", "verify": true}], '
        '"next_step": "...", "signpost": "e.g. ACAS / Employment Tribunal / specialist counsel or null"}], '
        '"missing_information": ["overall missing items across the matter"]}'
    )
    try:
        data = await llm_json(prompt)
    except Exception:
        raise HTTPException(502, "The AI model could not analyse issues. Please try again.")
    data["generated_at"] = now_iso()
    await db.matters.update_one({"id": matter_id}, {"$set": {"issues": data, "updated_at": now_iso()}})
    await log_event(matter_id, "issues_generated", {})
    return data


@api_router.post("/matters/{matter_id}/claim-form")
async def gen_claim_form(matter_id: str):
    m = await get_matter_or_404(matter_id)
    if m.get("party") == "respondent":
        prompt = (
            "You are helping a UK employment lawyer prepare DRAFT wording for an Employment Tribunal RESPONSE form (ET3). "
            "Map the respondent-supplied facts to the relevant ET3 sections. Use ONLY supplied facts. "
            "Where a section cannot be completed, set content to '' and add it to missing. "
            "Suggested wording is AI-generated and must be reviewed. Do not fabricate anything.\n\n"
            f"FACTS:\n{_facts_block(m)}\n\n"
            'Return JSON: {"sections": [{"key": "respondent_details|claimant_and_acas|employment_dates|'
            'early_conciliation|do_you_resist_the_claim|grounds_of_resistance|other_information", "label": "...", '
            '"content": "draft wording or empty string", "needs_clarification": true|false, "note": "..."}], '
            '"inconsistencies": ["facts that appear inconsistent"], "missing": ["facts still required"]}'
        )
        form_ref = "ET3"
    else:
        prompt = (
            "You are helping a UK employment lawyer prepare DRAFT wording for an Employment Tribunal claim form (ET1). "
            "Map the client-supplied facts to the relevant ET1 sections. Use ONLY supplied facts. "
            "Where a section cannot be completed, set content to '' and add it to missing. "
            "Suggested wording is AI-generated and must be reviewed. Do not fabricate anything.\n\n"
            f"FACTS:\n{_facts_block(m)}\n\n"
            'Return JSON: {"sections": [{"key": "claimant_details|respondent_details|employment_details|'
            'acas_early_conciliation|claim_type|what_happened|remedy_sought", "label": "...", '
            '"content": "draft wording or empty string", "needs_clarification": true|false, "note": "..."}], '
            '"inconsistencies": ["facts that appear inconsistent"], "missing": ["facts still required"]}'
        )
        form_ref = "ET1"
    try:
        data = await llm_json(prompt, max_tokens=3500)
    except Exception:
        raise HTTPException(502, "The AI model could not draft the form. Please try again.")
    data["form_ref"] = form_ref
    data["generated_at"] = now_iso()
    await db.matters.update_one({"id": matter_id}, {"$set": {"claim_form": data, "updated_at": now_iso()}})
    await log_event(matter_id, "claim_form_generated", {"form": form_ref})
    return data


# ---------------- documents ----------------
@api_router.post("/matters/{matter_id}/documents/upload")
async def upload_document(matter_id: str, doc_type: str = Form(...), title: str = Form(...),
                          file: UploadFile = File(...)):
    await get_matter_or_404(matter_id)
    ext = file.filename.split(".")[-1].lower() if "." in file.filename else "bin"
    data = await file.read()
    ctype = file.content_type or MIME_TYPES.get(ext, "application/octet-stream")
    path = f"{APP_NAME}/uploads/{matter_id}/{uuid.uuid4()}.{ext}"
    try:
        result = put_object(path, data, ctype)
        stored_path = result["path"]
        size = result.get("size", len(data))
    except Exception as e:
        logger.error(f"upload failed: {e}")
        raise HTTPException(502, "File storage failed.")
    text = ""
    if ext == "pdf":
        text = extract_pdf_text(data)
    elif ext in ("txt", "csv"):
        text = data.decode("utf-8", errors="ignore")
    rec = {"id": str(uuid.uuid4()), "matter_id": matter_id, "doc_type": doc_type, "title": title,
           "original_filename": file.filename, "storage_path": stored_path, "content_type": ctype,
           "size": size, "extracted_text": text, "is_deleted": False, "created_at": now_iso()}
    await db.documents.insert_one(dict(rec))
    await log_event(matter_id, "document_uploaded", {"doc_type": doc_type})
    return clean(rec)


@api_router.post("/matters/{matter_id}/documents/text")
async def add_document_text(matter_id: str, body: DocTextReq):
    await get_matter_or_404(matter_id)
    rec = {"id": str(uuid.uuid4()), "matter_id": matter_id, "doc_type": body.doc_type, "title": body.title,
           "original_filename": None, "storage_path": None, "content_type": "text/plain",
           "size": len(body.text_content), "extracted_text": body.text_content, "is_deleted": False,
           "created_at": now_iso()}
    await db.documents.insert_one(dict(rec))
    await log_event(matter_id, "document_uploaded", {"doc_type": body.doc_type, "mode": "text"})
    return clean(rec)


@api_router.get("/matters/{matter_id}/documents")
async def list_documents(matter_id: str):
    return await db.documents.find({"matter_id": matter_id, "is_deleted": False}, {"_id": 0}).to_list(200)


@api_router.delete("/documents/{doc_id}")
async def delete_document(doc_id: str):
    await db.documents.update_one({"id": doc_id}, {"$set": {"is_deleted": True}})
    return {"deleted": True}


@api_router.get("/files/{path:path}")
async def download_file(path: str):
    rec = await db.documents.find_one({"storage_path": path, "is_deleted": False}, {"_id": 0})
    if not rec:
        raise HTTPException(404, "File not found")
    data, ctype = get_object(path)
    return Response(content=data, media_type=rec.get("content_type", ctype))


# ---------------- comparison ----------------
async def _get_doc(doc_id):
    d = await db.documents.find_one({"id": doc_id, "is_deleted": False}, {"_id": 0})
    if not d:
        raise HTTPException(404, "Document not found")
    return d


@api_router.post("/matters/{matter_id}/compare")
async def compare_docs(matter_id: str, body: CompareReq):
    a = await _get_doc(body.doc_id_a)
    b = await _get_doc(body.doc_id_b)
    prompt = (
        "Compare the two UK employment documents below and produce a SUBSTANTIVE difference report for a lawyer. "
        "Do not merely list textual changes; explain the legal significance. Use only the text provided. "
        "If a document has no text, say so.\n\n"
        f"DOCUMENT A [{a['doc_type']}: {a['title']}]:\n{(a.get('extracted_text') or '')[:6000]}\n\n"
        f"DOCUMENT B [{b['doc_type']}: {b['title']}]:\n{(b.get('extracted_text') or '')[:6000]}\n\n"
        'Return JSON: {"summary": "...", '
        '"rights_changes": ["changes to legal rights or obligations"], '
        '"new_clauses": ["..."], "removed_clauses": ["..."], '
        '"inconsistencies": ["inconsistent dates, figures or definitions"], '
        '"conflicts": ["potential conflicts between the documents"], '
        '"claim_impact": ["provisions that may affect an employment claim"], '
        '"review_flags": ["clauses requiring lawyer review"], '
        '"client_questions": ["questions to raise with the client or employer"]}'
    )
    try:
        data = await llm_json(prompt, max_tokens=3500)
    except Exception:
        raise HTTPException(502, "The AI model could not compare the documents. Please try again.")
    rec = {"id": str(uuid.uuid4()), "matter_id": matter_id, "doc_a": {"id": a["id"], "title": a["title"], "doc_type": a["doc_type"]},
           "doc_b": {"id": b["id"], "title": b["title"], "doc_type": b["doc_type"]}, "report": data,
           "created_at": now_iso()}
    await db.comparisons.insert_one(dict(rec))
    await log_event(matter_id, "documents_compared", {})
    return clean(rec)


@api_router.post("/matters/{matter_id}/compatibility")
async def compatibility(matter_id: str, body: CompatibilityReq):
    a = await _get_doc(body.doc_id_a)
    b = await _get_doc(body.doc_id_b)
    prompt = (
        f"A lawyer asks: '{body.question}'. Consider whether the relevant provisions in these two documents are "
        "compatible. Use only the text provided. Be cautious and flag uncertainty.\n\n"
        f"DOCUMENT A [{a['title']}]:\n{(a.get('extracted_text') or '')[:5000]}\n\n"
        f"DOCUMENT B [{b['title']}]:\n{(b.get('extracted_text') or '')[:5000]}"
    )
    answer = await llm_text(prompt, max_tokens=1200)
    await log_event(matter_id, "compatibility_check", {})
    return {"question": body.question, "answer": answer}


# ---------------- research ----------------
@api_router.post("/matters/{matter_id}/research")
async def research(matter_id: str, body: ResearchReq):
    prompt = (
        "A UK employment lawyer asks the research question below. Provide a careful answer. "
        "You MUST NOT invent case names, citations, quotations or statutory provisions. "
        "Only cite authorities you are genuinely confident exist. For every source, set verified=false and add a "
        "warning that it has not been independently verified. Prefer well-established statutes "
        "(Employment Rights Act 1996, Equality Act 2010, TUPE 2006) and note that case law must be checked on "
        "Bailii/Westlaw/Lexis.\n\n"
        f"QUESTION: {body.question}\n\n"
        'Return JSON: {"answer": "cautious explanation", '
        '"sources": [{"source_name": "...", "citation": "...", "url": "official URL or null", '
        '"relevance": "why relevant", "verified": false, "warning": "Not independently verified.", '
        f'"date_checked": "{now_iso()[:10]}"}}], '
        '"disclaimer": "This is research support, not legal advice; verify all authorities."}'
    )
    try:
        data = await llm_json(prompt, max_tokens=3000)
    except Exception:
        raise HTTPException(502, "The AI model could not complete the research. Please try again.")
    rec = {"id": str(uuid.uuid4()), "matter_id": matter_id, "question": body.question, "result": data,
           "created_at": now_iso()}
    await db.research.insert_one(dict(rec))
    await log_event(matter_id, "research_run", {})
    return clean(rec)


# ---------------- drafts ----------------
DRAFT_KINDS = {
    "advice_summary": "a plain-English client advice summary",
    "chronology_doc": "a formatted chronology document",
    "grievance_letter": "a formal grievance letter from the client to the employer",
    "appeal_letter": "an appeal letter against the employer's decision",
    "information_request": "a request for further information from the client",
    "preliminary_claim_summary": "a preliminary claim summary for internal use",
    "tribunal_form_wording": "draft wording for the ET1 'what happened' narrative section",
    "document_review_report": "a document review report",
    "client_questions": "a list of clarifying questions for the client",
    "counsel_instructions": "instructions to counsel",
    "lawyer_review_report": "a lawyer review report summarising facts, issues, missing information and recommended actions",
}


@api_router.post("/matters/{matter_id}/drafts")
async def create_draft(matter_id: str, body: DraftReq):
    m = await get_matter_or_404(matter_id)
    if body.kind not in DRAFT_KINDS:
        raise HTTPException(400, "Unknown draft kind")
    desc = DRAFT_KINDS[body.kind]
    prompt = (
        f"Draft {desc} for a UK employment matter, using ONLY the verified client-supplied facts below. "
        "Do not invent facts, names, dates or legal authorities. Where information is missing, insert a clearly "
        "marked placeholder like [TO CONFIRM: ...]. Keep it professional and editable. "
        "Write in British English.\n\n"
        f"FACTS:\n{_facts_block(m)}\n\nDOCUMENTS:\n{await _docs_block(matter_id, 2500)}"
    )
    content = await llm_text(prompt, max_tokens=2500)
    rec = {"id": str(uuid.uuid4()), "matter_id": matter_id, "kind": body.kind,
           "title": desc.capitalize(), "content": content, "source": "ai",
           "status": "lawyer_review_required", "created_at": now_iso(), "updated_at": now_iso()}
    await db.drafts.insert_one(dict(rec))
    await log_event(matter_id, "draft_created", {"kind": body.kind})
    return clean(rec)


@api_router.patch("/drafts/{draft_id}")
async def update_draft(draft_id: str, body: DraftUpdate):
    d = await db.drafts.find_one({"id": draft_id}, {"_id": 0})
    if not d:
        raise HTTPException(404, "Draft not found")
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    updates["updated_at"] = now_iso()
    if "content" in updates and updates["content"] != d["content"]:
        updates["source"] = "lawyer_edited"
        await log_event(d["matter_id"], "draft_edited", {"kind": d["kind"]})
    if updates.get("status") == "approved_for_use":
        await log_event(d["matter_id"], "draft_approved", {"kind": d["kind"]})
    await db.drafts.update_one({"id": draft_id}, {"$set": updates})
    return await db.drafts.find_one({"id": draft_id}, {"_id": 0})


@api_router.delete("/drafts/{draft_id}")
async def delete_draft(draft_id: str):
    await db.drafts.delete_one({"id": draft_id})
    return {"deleted": True}


@api_router.get("/draft-kinds")
async def draft_kinds():
    return [{"key": k, "label": v.capitalize()} for k, v in DRAFT_KINDS.items()]


# ---------------- feedback & reports ----------------
@api_router.post("/matters/{matter_id}/feedback")
async def feedback(matter_id: str, body: FeedbackReq):
    rec = {"id": str(uuid.uuid4()), "matter_id": matter_id, **body.model_dump(), "created_at": now_iso()}
    await db.feedback.insert_one(dict(rec))
    await log_event(matter_id, "feedback_submitted", {"helpful": body.helpful})
    return clean(rec)


@api_router.post("/matters/{matter_id}/report")
async def report(matter_id: str, body: ReportReq):
    rec = {"id": str(uuid.uuid4()), "matter_id": matter_id, **body.model_dump(), "created_at": now_iso()}
    await db.reports.insert_one(dict(rec))
    await log_event(matter_id, "output_reported", {"target": body.target})
    return clean(rec)


# ---------------- analytics ----------------
@api_router.get("/analytics/summary")
async def analytics_summary(x_workspace_id: Optional[str] = Header(None)):
    ws = x_workspace_id or "public"
    matters = await db.matters.find({"workspace_id": ws}, {"_id": 0}).to_list(1000)
    mids = [m["id"] for m in matters]
    total = len(matters)
    by_problem = {}
    completed = 0
    for m in matters:
        by_problem[m["problem_label"]] = by_problem.get(m["problem_label"], 0) + 1
        if m.get("intake_complete"):
            completed += 1
    mfilter = {"matter_id": {"$in": mids}}
    events = await db.analytics.find(mfilter, {"_id": 0}).to_list(5000)
    by_event = {}
    for e in events:
        by_event[e["event_type"]] = by_event.get(e["event_type"], 0) + 1
    fbs = await db.feedback.find(mfilter, {"_id": 0}).to_list(1000)
    helpful_yes = sum(1 for f in fbs if f.get("helpful") is True)
    reports = await db.reports.count_documents(mfilter)
    docs = await db.documents.find({"matter_id": {"$in": mids}, "is_deleted": False}, {"_id": 0}).to_list(2000)
    by_doc_type = {}
    for d in docs:
        by_doc_type[d["doc_type"]] = by_doc_type.get(d["doc_type"], 0) + 1
    return {
        "total_matters": total,
        "completed_intakes": completed,
        "abandonment_rate": round((total - completed) / total * 100, 1) if total else 0,
        "problem_distribution": by_problem,
        "event_counts": by_event,
        "feedback_total": len(fbs),
        "feedback_helpful": helpful_yes,
        "drafts_edited": by_event.get("draft_edited", 0),
        "drafts_created": by_event.get("draft_created", 0),
        "reported_outputs": reports,
        "document_types": by_doc_type,
    }


# ---------------- AI assistant chat ----------------
class ChatReq(BaseModel):
    message: str


def _matter_context(m):
    ctx = [f"Matter: {m['title']}", f"Problem type: {m['problem_label']}"]
    ctx.append("Client facts:\n" + _facts_block(m))
    if m.get("chronology"):
        ctx.append("Case summary: " + (m["chronology"].get("summary") or ""))
    if m.get("issues"):
        issues = m["issues"].get("issues", [])
        ctx.append("Potential issues identified: " + "; ".join(i.get("issue", "") for i in issues))
    return "\n\n".join(ctx)


@api_router.get("/matters/{matter_id}/chat")
async def get_chat(matter_id: str):
    return await db.chats.find({"matter_id": matter_id}, {"_id": 0}).sort("created_at", 1).to_list(200)


@api_router.post("/matters/{matter_id}/chat")
async def post_chat(matter_id: str, body: ChatReq):
    m = await get_matter_or_404(matter_id)
    history = await db.chats.find({"matter_id": matter_id}, {"_id": 0}).sort("created_at", 1).to_list(20)
    user_msg = {"id": str(uuid.uuid4()), "matter_id": matter_id, "role": "user",
                "content": body.message, "created_at": now_iso()}
    await db.chats.insert_one(dict(user_msg))
    system = (
        SYSTEM_GUARDRAIL +
        "\n\nYou are the assistant inside a specific employment-law matter workspace. "
        "Answer the lawyer's questions using ONLY the matter context below. "
        "If something is not in the context, say the information is not available and suggest what to collect. "
        "Be concise and practical. Use British English.\n\n=== MATTER CONTEXT ===\n" + _matter_context(m)
    )
    convo = "\n".join(f"{h['role'].upper()}: {h['content']}" for h in history[-8:])
    prompt = (convo + "\n\n" if convo else "") + f"USER: {body.message}"
    try:
        reply = await llm_text(prompt, system=system, max_tokens=1500)
    except Exception:
        raise HTTPException(502, "The assistant could not respond. Please try again.")
    ai_msg = {"id": str(uuid.uuid4()), "matter_id": matter_id, "role": "assistant",
              "content": reply, "created_at": now_iso()}
    await db.chats.insert_one(dict(ai_msg))
    await log_event(matter_id, "assistant_message", {})
    return {"user": clean(user_msg), "assistant": clean(ai_msg)}


# ---------------- PDF export ----------------
@api_router.get("/matters/{matter_id}/export.pdf")
async def export_pdf(matter_id: str):
    m = await get_matter_or_404(matter_id)
    m["drafts"] = await db.drafts.find({"matter_id": matter_id}, {"_id": 0}).to_list(200)
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.lib import colors
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, HRFlowable

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, topMargin=18 * mm, bottomMargin=18 * mm,
                            leftMargin=18 * mm, rightMargin=18 * mm, title=m["title"])
    ss = getSampleStyleSheet()
    green = colors.HexColor("#166534")
    slate = colors.HexColor("#334155")
    h1 = ParagraphStyle("h1", parent=ss["Title"], fontSize=22, textColor=green, spaceAfter=4)
    sub = ParagraphStyle("sub", parent=ss["Normal"], fontSize=9, textColor=slate)
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], fontSize=13, textColor=green, spaceBefore=14, spaceAfter=6)
    body = ParagraphStyle("body", parent=ss["Normal"], fontSize=10, leading=14, textColor=colors.HexColor("#0f172a"))
    small = ParagraphStyle("small", parent=ss["Normal"], fontSize=8, textColor=slate)

    def esc(t):
        return (str(t or "")).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    el = [Paragraph("ClaimPath Employment — Matter Bundle", h1),
          Paragraph(f"{esc(m['title'])} &nbsp;·&nbsp; {esc(m['problem_label'])} &nbsp;·&nbsp; Status: {esc(WORKFLOW_LABELS.get(m['status'], m['status']))}", sub),
          Paragraph(f"Generated {datetime.now(timezone.utc).strftime('%d %b %Y %H:%M UTC')}", sub),
          Spacer(1, 6), HRFlowable(width="100%", color=colors.HexColor("#e2e8f0")), Spacer(1, 4)]

    qmap = {q["id"]: q for q in intake_mod.build_questions(m["problem_type"])}
    answers = m.get("intake_answers") or {}

    def facts_table(section):
        rows = []
        for k, v in answers.items():
            if qmap.get(k, {}).get("section", "case") != section:
                continue
            val = ", ".join(v) if isinstance(v, list) else v
            rows.append([Paragraph(esc(qmap.get(k, {}).get("prompt", k)), small), Paragraph(esc(val), body)])
        if not rows:
            return None
        t = Table(rows, colWidths=[70 * mm, 100 * mm])
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                               ("LINEBELOW", (0, 0), (-1, -1), 0.3, colors.HexColor("#eef2f7")),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 5), ("TOPPADDING", (0, 0), (-1, -1), 5)]))
        return t

    for sec_key, sec_label in (("claimant", "Claimant"), ("respondent", "Respondent"), ("case", "The claim & events")):
        tbl = facts_table(sec_key)
        if tbl is not None:
            el.append(Paragraph(sec_label, h2))
            el.append(tbl)

    if m.get("chronology"):
        c = m["chronology"]
        el.append(Paragraph("Case summary", h2))
        el.append(Paragraph(esc(c.get("summary")), body))
        if c.get("timeline"):
            el.append(Paragraph("Chronology", h2))
            for tl in c["timeline"]:
                el.append(Paragraph(f"<b>{esc(tl.get('date') or 'undated')}</b> — {esc(tl.get('event'))} <font color='#64748b'>({esc(tl.get('source'))})</font>", body))

    if m.get("issues"):
        el.append(Paragraph("Potential legal issues", h2))
        for iss in m["issues"].get("issues", []):
            el.append(Paragraph(f"<b>{esc(iss.get('issue'))}</b>", body))
            if iss.get("next_step"):
                el.append(Paragraph(f"Next step: {esc(iss.get('next_step'))}", small))
            el.append(Spacer(1, 4))

    if m.get("claim_form"):
        el.append(Paragraph("Draft ET1 wording (for lawyer review — not for automatic submission)", h2))
        for s in m["claim_form"].get("sections", []):
            el.append(Paragraph(f"<b>{esc(s.get('label'))}</b>", body))
            el.append(Paragraph(esc(s.get("content") or "[to be completed]"), body))
            el.append(Spacer(1, 4))

    approved = [d for d in m.get("drafts", []) if d.get("status") == "approved_for_use"]
    if approved:
        el.append(Paragraph("Approved drafts", h2))
        for d in approved:
            el.append(Paragraph(f"<b>{esc(d.get('title'))}</b>", body))
            for para in (d.get("content") or "").split("\n"):
                if para.strip():
                    el.append(Paragraph(esc(para), body))
            el.append(Spacer(1, 6))

    el.append(Spacer(1, 10))
    el.append(HRFlowable(width="100%", color=colors.HexColor("#e2e8f0")))
    el.append(Paragraph("AI-assisted document. ClaimPath supports legal professionals and does not replace professional judgement. "
                        "Verify all facts, dates, limitation periods and legal authorities independently before use.", small))

    doc.build(el)
    buf.seek(0)
    import re as _re
    fname = _re.sub(r"[^A-Za-z0-9_.-]", "_", m["title"].replace(" ", "_")) + ".pdf"
    return Response(content=buf.read(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{fname}"'})


@api_router.get("/matters/{matter_id}/claim-form.pdf")
async def export_claim_form_pdf(matter_id: str):
    m = await get_matter_or_404(matter_id)
    cf = m.get("claim_form")
    if not cf:
        raise HTTPException(404, "No draft form has been generated yet.")
    form_ref = cf.get("form_ref") or ("ET3" if m.get("party") == "respondent" else "ET1")
    is_resp = m.get("party") == "respondent"
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.lib import colors
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, HRFlowable

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, topMargin=18 * mm, bottomMargin=18 * mm,
                            leftMargin=18 * mm, rightMargin=18 * mm, title=f"{form_ref} draft")
    ss = getSampleStyleSheet()
    green = colors.HexColor("#166534")
    h1 = ParagraphStyle("h1", parent=ss["Title"], fontSize=22, textColor=green, spaceAfter=4)
    sub = ParagraphStyle("sub", parent=ss["Normal"], fontSize=9, textColor=colors.HexColor("#334155"))
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], fontSize=12, textColor=green, spaceBefore=12, spaceAfter=4)
    body = ParagraphStyle("body", parent=ss["Normal"], fontSize=10, leading=14)
    small = ParagraphStyle("small", parent=ss["Normal"], fontSize=8, textColor=colors.HexColor("#334155"))
    warn = ParagraphStyle("warn", parent=ss["Normal"], fontSize=9, textColor=colors.HexColor("#92400e"))

    def esc(t):
        return (str(t or "")).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    kind = "Response" if is_resp else "Claim"
    el = [Paragraph(f"Draft {form_ref} {kind} Form Wording", h1),
          Paragraph(f"{esc(m['title'])} &nbsp;·&nbsp; {esc(m['problem_label'])}", sub),
          Paragraph(f"Generated {datetime.now(timezone.utc).strftime('%d %b %Y %H:%M UTC')}", sub),
          Spacer(1, 6),
          Paragraph("DRAFT — for lawyer review only. This is not the official form and must not be submitted automatically. "
                    f"Obtain and complete the current {form_ref} on GOV.UK.", warn),
          Spacer(1, 4), HRFlowable(width="100%", color=colors.HexColor("#e2e8f0")), Spacer(1, 4)]

    for s in cf.get("sections", []):
        el.append(Paragraph(esc(s.get("label")) + (" — needs clarification" if s.get("needs_clarification") else ""), h2))
        content = s.get("content") or "[to be completed]"
        for para in content.split("\n"):
            if para.strip():
                el.append(Paragraph(esc(para), body))
        if s.get("note"):
            el.append(Paragraph(esc(s.get("note")), small))

    if cf.get("inconsistencies"):
        el.append(Paragraph("Facts requiring clarification", h2))
        for x in cf["inconsistencies"]:
            el.append(Paragraph("• " + esc(x), body))
    if cf.get("missing"):
        el.append(Paragraph("Missing / unanswered", h2))
        for x in cf["missing"]:
            el.append(Paragraph("• " + esc(x), body))

    el.append(Spacer(1, 10))
    el.append(HRFlowable(width="100%", color=colors.HexColor("#e2e8f0")))
    el.append(Paragraph("AI-assisted draft. Verify all facts, dates and legal authorities independently before use.", small))
    doc.build(el)
    buf.seek(0)
    import re as _re
    fname = _re.sub(r"[^A-Za-z0-9_.-]", "_", f"{form_ref}_draft_{m['title']}") + ".pdf"
    return Response(content=buf.read(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{fname}"'})

app.include_router(api_router)
async def export_draft_pdf(draft_id: str):
    d = await db.drafts.find_one({"id": draft_id}, {"_id": 0})
    if not d:
        raise HTTPException(404, "Draft not found")
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.lib import colors
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, HRFlowable

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, topMargin=18 * mm, bottomMargin=18 * mm,
                            leftMargin=20 * mm, rightMargin=20 * mm, title=d.get("title", "Draft"))
    ss = getSampleStyleSheet()
    green = colors.HexColor("#166534")
    h1 = ParagraphStyle("h1", parent=ss["Title"], fontSize=20, textColor=green, spaceAfter=4)
    sub = ParagraphStyle("sub", parent=ss["Normal"], fontSize=9, textColor=colors.HexColor("#334155"))
    body = ParagraphStyle("body", parent=ss["Normal"], fontSize=10.5, leading=15)
    small = ParagraphStyle("small", parent=ss["Normal"], fontSize=8, textColor=colors.HexColor("#334155"))

    def esc(t):
        return (str(t or "")).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    src = {"ai": "Drafted by AI", "lawyer_edited": "Edited by lawyer", "client": "From client"}.get(d.get("source"), "Drafted by AI")
    el = [Paragraph(esc(d.get("title", "Draft")), h1),
          Paragraph(f"{src} · Status: {WORKFLOW_LABELS.get(d.get('status'), d.get('status'))} · "
                    f"{datetime.now(timezone.utc).strftime('%d %b %Y %H:%M UTC')}", sub),
          Spacer(1, 6), HRFlowable(width="100%", color=colors.HexColor("#e2e8f0")), Spacer(1, 6)]
    for para in (d.get("content") or "").split("\n"):
        if para.strip():
            el.append(Paragraph(esc(para), body))
        else:
            el.append(Spacer(1, 6))
    el.append(Spacer(1, 10))
    el.append(HRFlowable(width="100%", color=colors.HexColor("#e2e8f0")))
    el.append(Paragraph("AI-assisted draft. Verify all facts, dates and legal authorities independently before use.", small))
    doc.build(el)
    buf.seek(0)
    import re as _re
    fname = _re.sub(r"[^A-Za-z0-9_.-]", "_", d.get("title", "draft")) + ".pdf"
    return Response(content=buf.read(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{fname}"'})



# ---------------- employment tribunal decisions (GOV.UK) ----------------
_tribunal_sync: Dict[str, Any] = {"task": None, "progress": None, "result": None, "error": None}
TRIBUNAL_LIST_PROJECTION = {"_id": 0, "text": 0, "body_html": 0, "change_history": 0}


def _snippet(text: str, q: Optional[str], width: int = 280) -> str:
    text = " ".join((text or "").split())
    if not text:
        return ""
    i = -1
    for term in (q or "").split():
        i = text.lower().find(term.strip('"').lower())
        if i >= 0:
            break
    start = max(0, i - width // 3) if i >= 0 else 0
    return ("…" if start else "") + text[start:start + width] + ("…" if start + width < len(text) else "")


@api_router.get("/tribunal-decisions")
async def list_tribunal_decisions(q: Optional[str] = None, category: Optional[str] = None,
                                  country: Optional[str] = None, judge: Optional[str] = None,
                                  decided_from: Optional[str] = None, decided_to: Optional[str] = None,
                                  page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100)):
    """Search ingested decisions. `q` is full-text (title + decision text), or an exact
    case number like 6006599/2025. `category` is a comma-separated list (all must match)."""
    import re as _re
    coll = db[tribunal_ingest.COLLECTION]
    filt: Dict[str, Any] = {}
    if category:
        filt["categories"] = {"$all": [c for c in category.split(",") if c]}
    if country:
        filt["country"] = country
    if judge:
        filt["judge"] = {"$regex": _re.escape(judge), "$options": "i"}
    if decided_from or decided_to:
        filt["decision_date"] = {k: v for k, v in (("$gte", decided_from), ("$lte", decided_to)) if v}
    proj: Dict[str, Any] = dict(TRIBUNAL_LIST_PROJECTION)
    sort: Any = [("decision_date", -1)]
    if q and q.strip():
        if _re.fullmatch(r"\s*\d{4,7}\s*/\s*\d{4}\s*", q):
            filt["case_numbers"] = _re.sub(r"\s+", "", q)
        else:
            filt["$text"] = {"$search": q}
            proj = {"_id": 0, "body_html": 0, "change_history": 0, "score": {"$meta": "textScore"}}
            sort = [("score", {"$meta": "textScore"})]
    total = await coll.count_documents(filt)
    items = await coll.find(filt, proj).sort(sort).skip((page - 1) * page_size).limit(page_size).to_list(page_size)
    for it in items:
        if "text" in it:
            it["snippet"] = _snippet(it.pop("text"), q)
        it.pop("score", None)
    return {"total": total, "page": page, "page_size": page_size, "items": items,
            "source": "GOV.UK Employment Tribunal decisions. Contains public sector information licensed under the Open Government Licence v3.0."}


@api_router.get("/tribunal-decisions/stats")
async def tribunal_decision_stats():
    return await tribunal_ingest.stats(db)


@api_router.post("/tribunal-decisions/sync")
async def start_tribunal_sync(full: bool = False, since: Optional[str] = None, limit: Optional[int] = None):
    """Start a background sync from GOV.UK (incremental unless full=true)."""
    import asyncio
    from datetime import date as _date
    task = _tribunal_sync["task"]
    if task and not task.done():
        raise HTTPException(409, "A sync is already running.")
    try:
        since_d = _date.fromisoformat(since) if since else None
    except ValueError:
        raise HTTPException(422, "since must be YYYY-MM-DD")

    async def run():
        _tribunal_sync.update(progress=None, result=None, error=None)
        try:
            _tribunal_sync["result"] = await tribunal_ingest.sync(
                db, full=full, since=since_d, limit=limit,
                progress=lambda p: _tribunal_sync.__setitem__("progress", p))
        except Exception as e:
            logger.exception("tribunal sync failed")
            _tribunal_sync["error"] = str(e)

    _tribunal_sync["task"] = asyncio.create_task(run())
    return {"started": True, "full": full, "since": since, "limit": limit}


@api_router.get("/tribunal-decisions/sync")
async def tribunal_sync_status():
    task = _tribunal_sync["task"]
    return {"running": bool(task and not task.done()), "progress": _tribunal_sync["progress"],
            "result": _tribunal_sync["result"], "error": _tribunal_sync["error"]}


@api_router.get("/tribunal-decisions/{slug}")
async def get_tribunal_decision(slug: str):
    d = await db[tribunal_ingest.COLLECTION].find_one({"slug": slug}, {"_id": 0})
    if not d:
        raise HTTPException(404, "Decision not found")
    return d



app.include_router(api_router)





app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def startup():
    try:
        await tribunal_ingest.ensure_indexes(db)
    except Exception as e:
        logger.error(f"Tribunal index setup failed: {e}")
    try:
        init_storage()
        logger.info("Storage initialized")
    except Exception as e:
        logger.error(f"Storage init failed: {e}")


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
