"""Ollama Cloud LLM client (OpenAI-compatible endpoint)."""
import os
import json
import re
import logging
import httpx

logger = logging.getLogger(__name__)

OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "https://ollama.com/v1")
OLLAMA_API_KEY = os.environ.get("OLLAMA_API_KEY")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "gemma4:31b")

SYSTEM_GUARDRAIL = (
    "You are ClaimPath, a careful assistant supporting UK employment-law professionals. "
    "You support qualified lawyers and never replace professional judgement. "
    "Critical rules: (1) NEVER invent case names, citations, quotations, statutory sections, dates or facts. "
    "(2) Only use facts explicitly supplied to you. If information is missing, say it is missing. "
    "(3) Never present legal issues as certain outcomes; use cautious language such as 'may', 'could potentially'. "
    "(4) Clearly separate client-supplied facts from your own suggested wording. "
    "(5) Where you are unsure, state the uncertainty plainly. "
    "(6) Warn that limitation dates must be independently verified by the lawyer. "
    "You operate under UK (England, Wales & Scotland) employment law."
)


async def _chat(messages, temperature=0.3, max_tokens=2500):
    headers = {
        "Authorization": f"Bearer {OLLAMA_API_KEY}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": OLLAMA_MODEL,
        "messages": messages,
        "stream": False,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    async with httpx.AsyncClient(timeout=120) as client:
        resp = await client.post(f"{OLLAMA_BASE_URL}/chat/completions", headers=headers, json=payload)
        resp.raise_for_status()
        data = resp.json()
    return data["choices"][0]["message"]["content"]


async def llm_text(user_prompt, system=None, temperature=0.3, max_tokens=2500):
    messages = [
        {"role": "system", "content": (system or SYSTEM_GUARDRAIL)},
        {"role": "user", "content": user_prompt},
    ]
    return await _chat(messages, temperature, max_tokens)


def _extract_json(text):
    text = text.strip()
    # strip code fences
    text = re.sub(r"^```(?:json)?", "", text).strip()
    text = re.sub(r"```$", "", text).strip()
    # find first json object/array
    for opener, closer in (("{", "}"), ("[", "]")):
        start = text.find(opener)
        end = text.rfind(closer)
        if start != -1 and end != -1 and end > start:
            candidate = text[start:end + 1]
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                continue
    return json.loads(text)


async def llm_json(user_prompt, system=None, temperature=0.2, max_tokens=3000):
    full_system = (system or SYSTEM_GUARDRAIL) + (
        "\n\nRespond with ONLY valid minified JSON. No markdown, no code fences, no commentary."
    )
    messages = [
        {"role": "system", "content": full_system},
        {"role": "user", "content": user_prompt},
    ]
    last_err = None
    for attempt in range(2):
        raw = await _chat(messages, temperature, max_tokens)
        try:
            return _extract_json(raw)
        except Exception as e:
            last_err = e
            logger.warning(f"JSON parse failed (attempt {attempt+1}): {e}; raw={raw[:300]}")
    logger.error(f"JSON parse failed after retries: {last_err}")
    raise last_err
