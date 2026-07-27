"""Structured ET1 (Employment Tribunal claim) form schema, AI-fill prompt and PDF renderer.
Mirrors the section structure of the official ET1 (HMCTS). Produces a clean populated
document for lawyer review — not the official form; the official ET1 must be completed on GOV.UK.
"""
import io
from datetime import datetime, timezone


def _f(fid, label, ftype="text", options=None, help=None):
    return {"id": fid, "label": label, "type": ftype, "options": options or [], "help": help}


ET1_SECTIONS = [
    {"id": "s1", "title": "1. Your details (claimant)", "fields": [
        _f("title", "Title", "select", ["Mr", "Mrs", "Miss", "Ms", "Mx", "Other"]),
        _f("first_names", "First name(s)"),
        _f("last_name", "Last name"),
        _f("dob", "Date of birth", "date"),
        _f("sex", "Sex", "select", ["Female", "Male", "Prefer not to say"]),
        _f("address", "Address", "textarea"),
        _f("postcode", "Postcode"),
        _f("phone", "Contact phone number"),
        _f("email", "Email address"),
        _f("contact_method", "How would you prefer to be contacted?", "select", ["Email", "Post"]),
    ]},
    {"id": "s2", "title": "2. Respondent's details (the employer)", "fields": [
        _f("r1_name", "Respondent name"),
        _f("r1_address", "Respondent address", "textarea"),
        _f("r1_postcode", "Respondent postcode"),
        _f("r1_acas", "Acas early conciliation certificate number"),
        _f("worked_at_address", "Did you work at this address?", "select", ["Yes", "No"]),
    ]},
    {"id": "s5", "title": "5. Employment details", "fields": [
        _f("job_title", "Job title"),
        _f("employment_start", "Employment start date", "date"),
        _f("employment_ongoing", "Is your employment continuing?", "select", ["Yes", "No", "Not sure"]),
        _f("employment_end", "Date employment ended (or will end)", "date"),
        _f("notice_period", "Notice period / notice given"),
    ]},
    {"id": "s6", "title": "6. Earnings and benefits", "fields": [
        _f("pay_before_tax", "Pay before tax"),
        _f("pay_period", "Pay period", "select", ["Weekly", "Monthly", "Annually"]),
        _f("take_home", "Normal take-home pay (after tax)"),
        _f("notice_pay_received", "Were you paid for your notice period?", "select", ["Yes", "No", "Not applicable"]),
        _f("benefits", "Pension and other benefits", "textarea"),
    ]},
    {"id": "s8", "title": "8. Type of claim & what happened", "fields": [
        _f("claim_types", "Type of claim", "multiselect",
           ["Unfair / constructive dismissal", "Discrimination", "Redundancy payment",
            "Other payments you are owed", "Other complaints"]),
        _f("what_happened", "Please set out the background and details of your claim", "textarea",
           help="A clear, factual narrative based only on the information provided."),
    ]},
    {"id": "s9", "title": "9. What do you want if your claim is successful", "fields": [
        _f("remedy", "Remedy sought", "multiselect",
           ["Compensation", "Reinstatement (get your old job back)", "Re-engagement (a new job)",
            "A recommendation"]),
        _f("remedy_details", "Details of the remedy / compensation you are seeking", "textarea"),
    ]},
    {"id": "s11", "title": "11. Your representative (if any)", "fields": [
        _f("rep_name", "Representative's name"),
        _f("rep_org", "Organisation"),
        _f("rep_address", "Representative's address", "textarea"),
        _f("rep_email", "Representative's email"),
    ]},
    {"id": "s15", "title": "15. Additional information", "fields": [
        _f("additional_info", "Anything else you want the tribunal to know", "textarea"),
    ]},
]


def _field_index():
    idx = {}
    for s in ET1_SECTIONS:
        for f in s["fields"]:
            idx[f["id"]] = f
    return idx


def ai_fill_prompt(facts_block):
    lines = ["You are helping a UK employment lawyer complete a DRAFT Employment Tribunal claim form (ET1).",
             "Fill the fields below using ONLY the client-supplied facts. Do NOT invent names, dates, figures, "
             "addresses or any details that are not present. If a field cannot be filled from the facts, return an "
             "empty string \"\" (or empty list for multiselect). Normalise dates to YYYY-MM-DD. For the "
             "'what_happened' narrative, write a clear, neutral, factual account based strictly on the supplied facts.",
             "", "CLIENT FACTS:", facts_block, "", "FIELDS (id | label | type | options):"]
    for fid, f in _field_index().items():
        opt = f"; options: {', '.join(f['options'])}" if f["options"] else ""
        lines.append(f"- {fid} | {f['label']} | {f['type']}{opt}")
    lines.append("")
    lines.append('Return JSON: {"values": { "<field_id>": "value or [\"opt\",...] for multiselect", ... }}. '
                 "Only include fields you can fill from the facts.")
    return "\n".join(lines)


def render_et1_pdf(matter, values):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.lib import colors
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, HRFlowable

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, topMargin=16 * mm, bottomMargin=16 * mm,
                            leftMargin=18 * mm, rightMargin=18 * mm, title="ET1 draft")
    ss = getSampleStyleSheet()
    green = colors.HexColor("#166534")
    h1 = ParagraphStyle("h1", parent=ss["Title"], fontSize=20, textColor=green, spaceAfter=2)
    sub = ParagraphStyle("sub", parent=ss["Normal"], fontSize=9, textColor=colors.HexColor("#334155"))
    warn = ParagraphStyle("warn", parent=ss["Normal"], fontSize=9, textColor=colors.HexColor("#92400e"))
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], fontSize=12.5, textColor=green, spaceBefore=12, spaceAfter=4)
    lab = ParagraphStyle("lab", parent=ss["Normal"], fontSize=9, textColor=colors.HexColor("#475569"))
    val = ParagraphStyle("val", parent=ss["Normal"], fontSize=10.5, leading=14)
    small = ParagraphStyle("small", parent=ss["Normal"], fontSize=8, textColor=colors.HexColor("#334155"))

    def esc(t):
        return (str(t or "")).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    el = [Paragraph("Employment Tribunal Claim — ET1 (Draft)", h1),
          Paragraph(f"{esc(matter.get('title'))}", sub),
          Paragraph(f"Generated {datetime.now(timezone.utc).strftime('%d %b %Y %H:%M UTC')}", sub),
          Spacer(1, 6),
          Paragraph("DRAFT for lawyer review — not the official form and must not be submitted automatically. "
                    "Complete and submit the current ET1 on GOV.UK. Verify every entry.", warn),
          Spacer(1, 4), HRFlowable(width="100%", color=colors.HexColor("#e2e8f0"))]

    for s in ET1_SECTIONS:
        el.append(Paragraph(esc(s["title"]), h2))
        rows = []
        for f in s["fields"]:
            v = values.get(f["id"], "")
            if isinstance(v, list):
                v = ", ".join(v)
            if f["type"] == "textarea" and v:
                el.append(Paragraph(esc(f["label"]), lab))
                for para in str(v).split("\n"):
                    if para.strip():
                        el.append(Paragraph(esc(para), val))
                el.append(Spacer(1, 3))
            else:
                rows.append([Paragraph(esc(f["label"]), lab),
                             Paragraph(esc(v) if v else "<font color='#94a3b8'>—</font>", val)])
        if rows:
            t = Table(rows, colWidths=[62 * mm, 108 * mm])
            t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                                   ("LINEBELOW", (0, 0), (-1, -1), 0.3, colors.HexColor("#eef2f7")),
                                   ("BOTTOMPADDING", (0, 0), (-1, -1), 4), ("TOPPADDING", (0, 0), (-1, -1), 4)]))
            el.append(t)

    el.append(Spacer(1, 10))
    el.append(HRFlowable(width="100%", color=colors.HexColor("#e2e8f0")))
    el.append(Paragraph("AI-assisted draft. Fields marked — are not yet completed. Verify all facts, dates, figures "
                        "and legal points independently before use.", small))
    doc.build(el)
    buf.seek(0)
    return buf.read()
