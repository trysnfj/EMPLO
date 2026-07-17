"""Adaptive intake question banks per employment problem type.
Each question: id, prompt, why (why we ask), type, options, optional condition (branching).
Condition is evaluated by the frontend against collected answers.
"""

PROBLEM_TYPES = {
    "redundancy": "I have been made redundant",
    "dismissal": "I have been dismissed",
    "discrimination": "I am experiencing discrimination or harassment",
    "unpaid": "I have not been paid correctly",
    "challenge": "I want to challenge a workplace decision",
    "claim_help": "I need help completing an employment claim",
    "settlement": "I am reviewing a settlement agreement",
    "unsure": "I am unsure what type of help I need",
}


def _q(qid, prompt, why, qtype="text", options=None, condition=None, placeholder=None):
    return {
        "id": qid, "prompt": prompt, "why": why, "type": qtype,
        "options": options or [], "condition": condition, "placeholder": placeholder,
    }


BASE = [
    _q("claimant_full_name", "What is the claimant's full name?",
       "The tribunal needs the full legal name of the person bringing the claim (the claimant).", "text",
       placeholder="e.g. Jane Marie Doe"),
    _q("claimant_email", "What is the best email address for the claimant?",
       "Used for correspondence about the matter. You can leave this blank for now.", "text",
       placeholder="name@example.com"),
    _q("claimant_phone", "What is a contact phone number for the claimant?",
       "An optional contact number for the claimant.", "text", placeholder="07…"),
    _q("claimant_address", "What is the claimant's address?",
       "The tribunal form requires the claimant's postal address. You can add this later.", "textarea",
       placeholder="House/flat, street, town, postcode"),
    _q("employment_status", "What is (or was) your employment status?",
       "Your legal rights depend heavily on whether you are an employee, worker or self-employed.",
       "single_select", ["Employee", "Worker", "Self-employed / contractor", "Agency worker", "Not sure"]),
    _q("employer_name", "What is the name of your employer (the respondent)?",
       "We need the correct legal name of the organisation the claim is against.", "text",
       placeholder="e.g. Acme Retail Ltd"),
    _q("respondent_address", "What is the employer's (respondent's) address?",
       "The tribunal form requires the respondent's address. You can add this later.", "textarea",
       placeholder="Registered office or workplace address"),
    _q("job_title", "What is (or was) your job title?",
       "This helps establish your role, duties and seniority.", "text", placeholder="e.g. Store Supervisor"),
    _q("start_date", "When did your employment start?",
       "Length of service affects certain rights — for example, most unfair dismissal claims need 2 years' continuous service.",
       "date"),
    _q("employment_status_now", "What is the current status of your employment?",
       "This tells us whether your employment has ended and when time limits may start running.",
       "single_select", ["Still employed", "Employment has ended", "On notice / garden leave", "Suspended"]),
    _q("end_date", "When did (or will) your employment end?",
       "Tribunal time limits usually run from the date employment ended. This date must be checked by your lawyer.",
       "date", condition={"field": "employment_status_now", "op": "ne", "value": "Still employed"}),
]

PROCESS = [
    _q("grievance_raised", "Have you raised a formal grievance or complaint at work?",
       "Raising a grievance can affect the fairness of the process and any compensation.",
       "single_select", ["Yes", "No", "In progress"]),
    _q("grievance_outcome", "What was the outcome of your grievance?",
       "The employer's response is relevant to how the matter was handled.",
       "textarea", condition={"field": "grievance_raised", "op": "eq", "value": "Yes"}),
    _q("appeal_submitted", "Have you submitted an appeal against the decision?",
       "Failing to appeal, or the appeal outcome, can affect a claim and compensation.",
       "single_select", ["Yes", "No", "In progress", "Not applicable"]),
    _q("appeal_outcome", "What was the outcome of your appeal?",
       "The appeal outcome is a key part of the chronology.",
       "textarea", condition={"field": "appeal_submitted", "op": "eq", "value": "Yes"}),
    _q("acas", "Have you contacted ACAS about Early Conciliation?",
       "You normally must notify ACAS and get an Early Conciliation certificate before making a tribunal claim.",
       "single_select", ["Yes – I have a certificate", "Started but not finished", "No", "Not sure"]),
    _q("acas_date", "What is the date on your ACAS Early Conciliation certificate?",
       "This date affects the tribunal time limit. It must be verified by your lawyer.",
       "date", condition={"field": "acas", "op": "eq", "value": "Yes – I have a certificate"}),
    _q("documents_available", "Which documents do you have available?",
       "These documents help us understand your rights and build the case.",
       "multi_select", ["Employment contract", "Dismissal / redundancy letter", "Settlement agreement",
                        "Grievance documents", "Appeal outcome", "Workplace policies", "Payslips",
                        "Correspondence with employer", "None yet"]),
    _q("key_events", "Please describe the key events and their dates, in order.",
       "A clear timeline is essential. Include what happened, when, and who was involved.",
       "textarea", placeholder="e.g. 3 Jan – told role at risk; 20 Jan – consultation meeting; 5 Feb – dismissed"),
    _q("desired_outcome", "What outcome are you hoping for?",
       "This shapes the advice and any remedy sought.",
       "multi_select", ["Compensation", "Reinstatement / re-engagement", "A reference", "An apology",
                        "Just advice for now", "Not sure"]),
    _q("deadline_concern", "Are you aware of any approaching deadline?",
       "Employment tribunal time limits are strict (often 3 months less one day). Deadlines must be verified by your lawyer.",
       "single_select", ["Yes – I think it is urgent", "Not sure", "No"]),
]

ISSUE_SPECIFIC = {
    "redundancy": [
        _q("redundancy_reason", "What reason did your employer give for the redundancy?",
           "The genuineness of the redundancy and the reason given are central to fairness.", "textarea"),
        _q("consultation", "Was there any consultation before the redundancy?",
           "A fair redundancy usually requires meaningful consultation.",
           "single_select", ["Yes – individual consultation", "Yes – collective consultation", "No consultation", "Not sure"]),
        _q("selection", "How were you selected for redundancy?",
           "Unfair or unclear selection criteria can make a redundancy unfair.", "textarea",
           placeholder="e.g. selection matrix, last in first out, whole team closed"),
        _q("alternatives", "Were you offered any suitable alternative roles?",
           "Employers should consider suitable alternative employment.",
           "single_select", ["Yes", "No", "Not sure"]),
        _q("redundancy_pay", "Have you received or been offered redundancy pay?",
           "Statutory redundancy pay depends on age, service and weekly pay.",
           "single_select", ["Yes", "No", "Not sure"]),
        _q("others_affected", "Roughly how many other people were made redundant at the same time?",
           "20 or more redundancies can trigger collective consultation duties.",
           "single_select", ["Just me", "2–19", "20 or more", "Not sure"]),
    ],
    "dismissal": [
        _q("dismissal_reason", "What reason did your employer give for dismissing you?",
           "The reason given is the starting point for assessing fairness.", "textarea"),
        _q("dismissal_type", "How would you describe the reason for dismissal?",
           "Different fairness tests apply to different reasons.",
           "single_select", ["Conduct / misconduct", "Capability / performance", "Redundancy",
                            "Some other substantial reason", "No reason given", "Not sure"]),
        _q("warnings", "Were you given any prior warnings?",
           "A fair process usually involves warnings before dismissal for conduct or capability.",
           "single_select", ["Yes", "No", "Not sure"]),
        _q("disciplinary", "Was there a disciplinary hearing before you were dismissed?",
           "A fair procedure normally includes a hearing and the right to be accompanied.",
           "single_select", ["Yes", "No", "Not sure"]),
        _q("notice", "Were you given notice or paid in lieu of notice?",
           "Failure to give proper notice can be a separate breach.",
           "single_select", ["Yes – worked notice", "Yes – paid in lieu", "No", "Not sure"]),
    ],
    "discrimination": [
        _q("characteristics", "Which of these do you believe the treatment related to?",
           "Discrimination law protects specific 'protected characteristics'.",
           "multi_select", ["Age", "Disability", "Gender reassignment", "Marriage / civil partnership",
                          "Pregnancy / maternity", "Race", "Religion or belief", "Sex", "Sexual orientation", "Not sure"]),
        _q("what_happened", "Please describe what happened.",
           "Specific incidents, dates and people involved help establish the claim.", "textarea"),
        _q("comparator", "Was anyone in a similar situation treated more favourably?",
           "A 'comparator' can help show less favourable treatment.", "textarea"),
    ],
    "unpaid": [
        _q("pay_issue", "What kind of pay is affected?",
           "Different rules apply to wages, holiday pay and other payments.",
           "multi_select", ["Wages / salary", "Holiday pay", "Notice pay", "Overtime",
                          "Bonus / commission", "Redundancy pay", "Expenses", "Other"]),
        _q("amount_owed", "Roughly how much do you believe you are owed?",
           "This helps assess the value and route of the claim.", "text"),
        _q("pay_details", "Please describe the pay problem.",
           "Explain what should have been paid and what actually happened.", "textarea"),
    ],
    "challenge": [
        _q("decision", "What workplace decision do you want to challenge?",
           "Understanding the decision helps identify your options.", "textarea"),
        _q("decision_date", "When was the decision made or communicated?",
           "Timing affects deadlines and next steps.", "date"),
    ],
    "settlement": [
        _q("offered_amount", "What settlement amount has been offered?",
           "Helps assess whether the offer is reasonable.", "text"),
        _q("signed", "Have you signed the settlement agreement yet?",
           "A signed agreement usually waives your right to claim, so this is critical.",
           "single_select", ["Not yet", "Yes", "Not sure"]),
        _q("respond_by", "Is there a deadline to respond to the offer?",
           "Offers often have time limits.", "date"),
        _q("advice_taken", "Have you received independent legal advice on the agreement?",
           "A settlement agreement is only binding if you had independent advice.",
           "single_select", ["Yes", "No", "Not sure"]),
    ],
    "claim_help": [
        _q("claim_type", "What kind of claim are you preparing?",
           "This helps map your facts to the correct tribunal form.",
           "single_select", ["Unfair dismissal", "Redundancy", "Discrimination", "Unpaid wages", "Other", "Not sure"]),
        _q("claim_details", "Please describe your claim in your own words.",
           "We will use only what you tell us to prepare draft wording.", "textarea"),
    ],
    "unsure": [
        _q("situation", "In your own words, what has happened at work?",
           "Tell us what happened and we will help identify the type of help you may need.", "textarea"),
    ],
}


SECTION_MAP = {
    # Claimant (the employee bringing the claim)
    "claimant_full_name": "claimant", "claimant_email": "claimant", "claimant_phone": "claimant",
    "claimant_address": "claimant", "employment_status": "claimant", "job_title": "claimant",
    "start_date": "claimant", "employment_status_now": "claimant", "end_date": "claimant",
    "desired_outcome": "claimant", "key_events": "claimant", "situation": "claimant",
    "what_happened": "claimant", "characteristics": "claimant", "claim_type": "claimant", "claim_details": "claimant",
    # Respondent (the employer)
    "employer_name": "respondent", "respondent_address": "respondent", "redundancy_reason": "respondent",
    "consultation": "respondent", "selection": "respondent", "alternatives": "respondent",
    "redundancy_pay": "respondent", "others_affected": "respondent", "dismissal_reason": "respondent",
    "dismissal_type": "respondent", "warnings": "respondent", "disciplinary": "respondent",
    "notice": "respondent", "comparator": "respondent", "decision": "respondent", "decision_date": "respondent",
}

OPTIONAL_IDS = {"claimant_email", "claimant_phone", "claimant_address", "respondent_address"}


def build_questions(problem_type):
    issue = ISSUE_SPECIFIC.get(problem_type, [])
    if problem_type in ("settlement", "unsure"):
        light_ids = {"claimant_full_name", "claimant_email", "claimant_phone", "claimant_address",
                     "employment_status", "employer_name", "respondent_address", "job_title"}
        base = [q for q in BASE if q["id"] in light_ids]
        qs = base + issue + [PROCESS[6]]
    else:
        qs = BASE + issue + PROCESS
    out = []
    for q in qs:
        q = dict(q)
        q["section"] = SECTION_MAP.get(q["id"], "case")
        q["optional"] = q["id"] in OPTIONAL_IDS
        out.append(q)
    return out
