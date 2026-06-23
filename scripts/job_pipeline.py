#!/usr/bin/env python3
"""Collect and screen Industry 5.0 job postings.

Uses only Python's standard library for HTTP and parsing. Screening can use
keyword heuristics alone or an OpenAI-compatible chat completion API for LLM
classification (--classifier llm|mixed and OPENAI_API_KEY or INDUSTRY50_OPENAI_API_KEY).
"""

from __future__ import annotations

import argparse
import calendar
import csv
import datetime as dt
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from functools import lru_cache
from html.parser import HTMLParser
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
SEARCH_TERMS_CONFIG = REPO_ROOT / "config" / "search_terms.json"


def load_dotenv_files(paths: Sequence[Path]) -> None:
    """Set os.environ from VAR=value lines; skip keys already set in the environment.

    Minimal parser (no dependency on python-dotenv). Does not expand ${VAR}.
    """
    for path in paths:
        if not path.is_file():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if "=" not in line:
                continue
            key, _, val = line.partition("=")
            key = key.strip()
            if not key:
                continue
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
                val = val[1:-1]
            if key not in os.environ:
                os.environ[key] = val


def default_dotenv_paths() -> List[Path]:
    cwd = Path.cwd()
    repo_root = Path(__file__).resolve().parent.parent
    return [cwd / ".env", repo_root / ".env"]


FIELDNAMES = [
    "posting_id",
    "candidate_id",
    "collection_date",
    "source_type",
    "source_name",
    "source_record_id",
    "source_url",
    "canonical_url",
    "source_query",
    "job_title",
    "employer",
    "industry",
    "location",
    "country",
    "region_group",
    "posting_date",
    "employment_type",
    "seniority",
    "department",
    "stem_nonstem_label",
    "stem_nonstem_rationale",
    "classification_method",
    "raw_text_available",
    "raw_text_path",
    "job_summary",
    "responsibilities_text",
    "qualifications_text",
    "skills_text",
    "certifications_text",
    "posting_text",
    "human_centricity_score",
    "human_centricity_evidence",
    "sustainability_score",
    "sustainability_evidence",
    "resilience_score",
    "resilience_evidence",
    "technology_score",
    "technology_evidence",
    "industry_5_0_total_score",
    "industry_5_0_dimension_count",
    "include_exclude_decision",
    "inclusion_rationale",
    "duplicate_group_id",
    "review_status",
    "coder_1",
    "coder_2",
    "adjudication_notes",
]


DIMENSIONS = {
    "human_centricity": {
        "score_field": "human_centricity_score",
        "evidence_field": "human_centricity_evidence",
        "strong": [
            "human-centered",
            "human centred",
            "human-centric",
            "human centric",
            "responsible ai",
            "human-machine collaboration",
            "human robot interaction",
            "human-robot interaction",
            "worker well-being",
            "employee well-being",
            "employee experience",
            "workforce development",
            "learning experience",
            "accessibility",
            "inclusive design",
            "ergonomics",
            "safety culture",
        ],
        "weak": [
            "change management",
            "stakeholder engagement",
            "user research",
            "user experience",
            "training",
            "upskilling",
            "reskilling",
            "people strategy",
            "organizational development",
            "employee engagement",
            "diversity",
            "inclusion",
        ],
    },
    "sustainability": {
        "score_field": "sustainability_score",
        "evidence_field": "sustainability_evidence",
        "strong": [
            "sustainability",
            "sustainable manufacturing",
            "esg",
            "circular economy",
            "decarbonization",
            "decarbonisation",
            "carbon reduction",
            "net zero",
            "life cycle assessment",
            "lifecycle assessment",
            "responsible sourcing",
            "climate strategy",
            "environmental compliance",
        ],
        "weak": [
            "climate",
            "energy efficiency",
            "waste reduction",
            "renewable energy",
            "environmental impact",
            "emissions",
            "carbon",
            "sustainable",
            "resource efficiency",
        ],
    },
    "resilience": {
        "score_field": "resilience_score",
        "evidence_field": "resilience_evidence",
        "strong": [
            "operational resilience",
            "business continuity",
            "supply chain resilience",
            "crisis response",
            "scenario planning",
            "adaptive systems",
            "organizational adaptability",
            "incident response",
            "disaster recovery",
            "risk management",
        ],
        "weak": [
            "resilience",
            "resilient",
            "reliability",
            "redundancy",
            "operational risk",
            "risk mitigation",
            "fault tolerant",
            "fault-tolerant",
            "continuity",
            "adaptability",
            "uncertainty",
        ],
    },
    "technology": {
        "score_field": "technology_score",
        "evidence_field": "technology_evidence",
        "strong": [
            "artificial intelligence",
            "machine learning",
            "robotics",
            "cyber-physical",
            "digital twin",
            "smart manufacturing",
            "advanced analytics",
            "predictive maintenance",
            "industrial data",
            "human-robot interaction",
            "cybersecurity architecture",
            "data science",
        ],
        "weak": [
            "ai",
            "automation",
            "iot",
            "internet of things",
            "cloud platform",
            "cybersecurity",
            "data platform",
            "analytics",
            "software",
            "sensors",
            "autonomous",
            "algorithm",
            "modeling",
            "modelling",
        ],
    },
}


STEM_TERMS = [
    "engineer",
    "scientist",
    "architect",
    "developer",
    "software",
    "robotics",
    "automation",
    "machine learning",
    "data science",
    "data scientist",
    "data engineer",
    "cybersecurity",
    "security architect",
    "digital twin",
    "manufacturing engineer",
    "systems analyst",
    "technical product manager",
    "ai product manager",
    "research scientist",
    "cloud",
    "platform engineer",
]


NON_STEM_TERMS = [
    "program manager",
    "project manager",
    "director",
    "strategist",
    "consultant",
    "learning",
    "workforce",
    "training",
    "change management",
    "organizational",
    "organisation",
    "people",
    "human resources",
    "hr ",
    "esg",
    "sustainability manager",
    "sustainability program",
    "climate strategy",
    "business continuity",
    "policy",
    "governance",
    "operations manager",
]


LLM_USER_TEXT_MAX_CHARS = 12000

LLM_SYSTEM_PROMPT = """You classify job postings for an Industry 5.0 research dataset.

Respond with a single JSON object only (no markdown), using exactly these keys:
- "stem_nonstem_label": one of "STEM", "Non-STEM", "Review"
- "stem_nonstem_rationale": 1-3 sentences. STEM = primary work is technical, scientific, engineering, analytics, or building/governing technical systems. Non-STEM = primary work is strategy, programs, governance, training, change, workforce/ESG/sustainability program management without primary technical build responsibility. Review = borderline or insufficient text.
- "human_centricity_score", "sustainability_score", "resilience_score", "technology_score": integers 0, 1, or 2
- "human_centricity_evidence", "sustainability_evidence", "resilience_evidence", "technology_evidence": short evidence strings; use "" if the score is 0

Scoring each dimension: 0 = no meaningful evidence; 1 = mentioned but peripheral or generic; 2 = central to the role with concrete responsibilities, skills, systems, or outcomes.

Dimension meanings:
1) Human-centricity — worker wellbeing, responsible AI, human-machine collaboration, employee experience, learning, inclusion, safety, ergonomics, change/participation focused on people.
2) Sustainability — ESG, climate, circular economy, decarbonization, environmental compliance, sustainable manufacturing, resource/energy efficiency.
3) Resilience — operational resilience, business continuity, risk/adaptability, crisis response, supply chain resilience, reliability/redundancy.
4) Advanced technology — AI/ML, robotics, automation, digital twin, smart manufacturing, IoT, industrial data, advanced analytics, cyber-physical systems, technical cybersecurity architecture.

Base judgments only on the provided posting text; do not invent details."""


@dataclass
class ClassifierConfig:
    """How to score STEM/Non-STEM and Industry 5.0 dimensions (glossary, LLM, or mixed)."""

    mode: str
    api_key: str
    base_url: str = "https://api.openai.com/v1"
    model: str = "gpt-4o-mini"
    timeout: float = 120.0

    @staticmethod
    def from_env(api_key_env: str = "OPENAI_API_KEY") -> ClassifierConfig:
        key = (os.environ.get("INDUSTRY50_OPENAI_API_KEY") or os.environ.get(api_key_env, "")).strip()
        mode = (os.environ.get("INDUSTRY50_CLASSIFIER") or "").strip().lower()
        if mode not in ("glossary", "llm", "mixed"):
            mode = "llm" if key else "glossary"
        return ClassifierConfig(
            mode=mode,
            api_key=key,
            base_url=os.environ.get("INDUSTRY50_LLM_BASE_URL", "https://api.openai.com/v1").strip().rstrip("/"),
            model=os.environ.get("INDUSTRY50_LLM_MODEL", "gpt-4o-mini").strip() or "gpt-4o-mini",
            timeout=float(os.environ.get("INDUSTRY50_LLM_TIMEOUT", "120")),
        )


@dataclass(frozen=True)
class StudyWindowConfig:
    """How to enforce the paper-grade posting date window."""

    as_of_date: dt.date
    months_back: int = 12


@dataclass
class SerpAPIRateConfig:
    """How to pace SerpAPI requests to avoid avoidable 429s."""

    request_sleep: float = 8.0
    rate_limit_pause: float = 90.0
    max_rate_limit_retries: int = 3
    max_searches: int = 0


@dataclass
class SerpAPIUsage:
    """Mutable counters for SerpAPI request accounting."""

    requests_made: int = 0


@lru_cache(maxsize=1)
def default_study_window_config() -> StudyWindowConfig:
    months_back = 12
    as_of_text = ""
    if SEARCH_TERMS_CONFIG.is_file():
        try:
            payload = json.loads(SEARCH_TERMS_CONFIG.read_text(encoding="utf-8"))
            study = payload.get("study_window") or {}
            months_back = int(study.get("default_months_back", months_back) or months_back)
            as_of_text = str(study.get("as_of_date", "") or "").strip()
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            pass
    as_of_date = parse_iso_date(as_of_text) or dt.datetime.now(dt.timezone.utc).date()
    return StudyWindowConfig(as_of_date=as_of_date, months_back=max(1, months_back))


def classification_config_from_args(args: argparse.Namespace) -> ClassifierConfig:
    env_name = getattr(args, "openai_api_key_env", "OPENAI_API_KEY") or "OPENAI_API_KEY"
    cfg = ClassifierConfig.from_env(env_name)
    if getattr(args, "classifier", None):
        cfg.mode = args.classifier
    return cfg


def serpapi_rate_config_from_args(args: argparse.Namespace) -> SerpAPIRateConfig:
    return SerpAPIRateConfig(
        request_sleep=max(0.0, float(getattr(args, "request_sleep", 8.0) or 0.0)),
        rate_limit_pause=max(1.0, float(getattr(args, "rate_limit_pause", 90.0) or 90.0)),
        max_rate_limit_retries=max(0, int(getattr(args, "max_rate_limit_retries", 3) or 0)),
        max_searches=max(0, int(getattr(args, "max_searches", 0) or 0)),
    )


def study_window_config_from_args(args: argparse.Namespace) -> StudyWindowConfig:
    default_cfg = default_study_window_config()
    months_back = int(getattr(args, "months_back", 0) or default_cfg.months_back)
    as_of_text = str(getattr(args, "as_of_date", "") or "").strip()
    as_of_date = parse_iso_date(as_of_text) or default_cfg.as_of_date
    return StudyWindowConfig(as_of_date=as_of_date, months_back=max(1, months_back))


def _strip_json_fence(text: str) -> str:
    t = text.strip()
    if t.startswith("```"):
        lines = t.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        t = "\n".join(lines).strip()
    return t


def _clamp_score(value: Any) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return 0
    return max(0, min(2, n))


def parse_llm_classification_payload(content: str) -> Optional[Dict[str, Any]]:
    raw = _strip_json_fence(content)
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    label = str(data.get("stem_nonstem_label", "")).strip()
    if label not in ("STEM", "Non-STEM", "Review"):
        return None
    out: Dict[str, Any] = {
        "stem_nonstem_label": label,
        "stem_nonstem_rationale": str(data.get("stem_nonstem_rationale", "")).strip(),
    }
    for cfg in DIMENSIONS.values():
        sf = cfg["score_field"]
        ef = cfg["evidence_field"]
        out[sf] = _clamp_score(data.get(sf))
        ev = data.get(ef)
        out[ef] = str(ev).strip() if ev is not None else ""
    return out


def safe_error(exc: BaseException) -> str:
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTPError status={exc.code}"
    if isinstance(exc, urllib.error.URLError):
        return f"URLError reason={exc.reason}"
    return f"{type(exc).__name__}: {exc}"


def _openai_assistant_text(resp_body: Any) -> Optional[str]:
    try:
        choice = (resp_body.get("choices") or [{}])[0]
        content = (choice.get("message") or {}).get("content", "")
    except (TypeError, IndexError, KeyError, AttributeError):
        return None
    if not content:
        return None
    return str(content)


def openai_chat_completion_dict(
    system_prompt: str,
    user_message: str,
    config: ClassifierConfig,
    *,
    use_json_object_format: bool = True,
) -> Optional[Dict[str, Any]]:
    if not config.api_key:
        return None
    url = f"{config.base_url.rstrip('/')}/chat/completions"
    body: Dict[str, Any] = {
        "model": config.model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_message},
        ],
        "temperature": 0,
    }
    if use_json_object_format:
        body["response_format"] = {"type": "json_object"}
    payload = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {config.api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=config.timeout) as resp:
            resp_body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        try:
            detail = exc.read().decode("utf-8", errors="replace")[:500]
        except Exception:
            detail = ""
        print(
            f"LLM HTTP {exc.code}: {detail or exc.reason}; retrying without response_format if applicable",
            file=sys.stderr,
        )
        if use_json_object_format and exc.code == 400:
            return openai_chat_completion_dict(system_prompt, user_message, config, use_json_object_format=False)
        return None
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        print(f"LLM request failed: {safe_error(exc)}", file=sys.stderr)
        return None

    text = _openai_assistant_text(resp_body)
    if not text:
        return None
    raw = _strip_json_fence(text)
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def openai_chat_completion_json(
    system_prompt: str,
    user_message: str,
    config: ClassifierConfig,
    *,
    use_json_object_format: bool = True,
) -> Optional[Dict[str, Any]]:
    raw = openai_chat_completion_dict(
        system_prompt,
        user_message,
        config,
        use_json_object_format=use_json_object_format,
    )
    if not raw:
        return None
    return parse_llm_classification_payload(json.dumps(raw))


def classify_posting_llm(
    job_title: str,
    employer: str,
    location: str,
    text: str,
    config: ClassifierConfig,
) -> Optional[Dict[str, Any]]:
    snippet = (text or "")[:LLM_USER_TEXT_MAX_CHARS]
    user_msg = (
        f"Employer: {employer or '(unknown)'}\n"
        f"Location: {location or '(unknown)'}\n"
        f"Title: {job_title or '(unknown)'}\n\n"
        f"Posting text:\n{snippet}"
    )
    return openai_chat_completion_json(LLM_SYSTEM_PROMPT, user_msg, config)


REGION_HINTS = {
    "North America": [
        "united states",
        "usa",
        "u.s.",
        "us ",
        "canada",
        "mexico",
        "new york",
        "san francisco",
        "california",
        "texas",
        "washington",
        "toronto",
        "vancouver",
        "remote - us",
        "remote us",
    ],
    "EU/UK": [
        "united kingdom",
        "uk",
        "england",
        "london",
        "germany",
        "france",
        "netherlands",
        "spain",
        "sweden",
        "denmark",
        "finland",
        "italy",
        "ireland",
        "poland",
        "belgium",
        "austria",
        "europe",
        "eu",
    ],
    "Asia-Pacific": [
        "australia",
        "new zealand",
        "singapore",
        "india",
        "japan",
        "south korea",
        "korea",
        "china",
        "hong kong",
        "taiwan",
        "malaysia",
        "thailand",
        "indonesia",
        "philippines",
        "apac",
        "asia",
    ],
}


class TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: List[str] = []

    def handle_data(self, data: str) -> None:
        if data.strip():
            self.parts.append(data.strip())

    def get_text(self) -> str:
        return " ".join(self.parts)


def strip_html(value: Any) -> str:
    if value is None:
        return ""
    parser = TextExtractor()
    parser.feed(str(value))
    text = parser.get_text()
    return normalize_space(html.unescape(text))


def normalize_space(value: str) -> str:
    return re.sub(r"\s+", " ", value or "").strip()


def normalize_for_match(value: str) -> str:
    value = html.unescape(value or "").lower()
    value = value.replace("\u2010", "-").replace("\u2011", "-").replace("\u2013", "-")
    return normalize_space(value)


def stable_hash(value: str, length: int = 16) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:length]


def utc_today() -> str:
    return dt.datetime.now(dt.timezone.utc).date().isoformat()


def parse_iso_date(value: str) -> Optional[dt.date]:
    text = (value or "").strip()
    if not text:
        return None
    match = re.search(r"\d{4}-\d{2}-\d{2}", text)
    if not match:
        return None
    try:
        return dt.date.fromisoformat(match.group(0))
    except ValueError:
        return None


def subtract_months(value: dt.date, months: int) -> dt.date:
    year = value.year
    month = value.month - months
    while month <= 0:
        month += 12
        year -= 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return dt.date(year, month, day)


def evaluate_study_window(posting_date_text: Any, config: StudyWindowConfig) -> Tuple[bool, str]:
    parsed = parse_iso_date(str(posting_date_text or ""))
    if not parsed:
        return False, "missing or unusable posting date; excluded by 12-month study window"
    if parsed > config.as_of_date:
        return False, f"posting date {parsed.isoformat()} is after study as-of {config.as_of_date.isoformat()}"
    cutoff = subtract_months(config.as_of_date, config.months_back)
    if parsed < cutoff:
        return (
            False,
            f"posting date {parsed.isoformat()} is older than {config.months_back}-month window ending {config.as_of_date.isoformat()}",
        )
    return True, ""


def row_is_final_eligible(row: Dict[str, Any], config: StudyWindowConfig) -> bool:
    if row.get("include_exclude_decision") != "include_candidate":
        return False
    if row.get("stem_nonstem_label") not in {"STEM", "Non-STEM"}:
        return False
    ok, _ = evaluate_study_window(row.get("posting_date", ""), config)
    return ok


def read_csv(path: Path) -> List[Dict[str, str]]:
    with path.open("r", newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def write_csv(path: Path, rows: Sequence[Dict[str, Any]], fieldnames: Sequence[str] = FIELDNAMES) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow({name: row.get(name, "") for name in fieldnames})


def request_json(url: str, timeout: int = 30) -> Any:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Industry5ResearchCollector/0.1 (+research data collection)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return json.loads(response.read().decode(charset))


def request_json_with_params(base_url: str, params: Dict[str, Any], timeout: int = 30) -> Any:
    encoded = urllib.parse.urlencode({key: value for key, value in params.items() if value not in (None, "")})
    return request_json(f"{base_url}?{encoded}", timeout=timeout)


def request_serpapi_json_with_params(
    base_url: str,
    params: Dict[str, Any],
    *,
    rate_cfg: SerpAPIRateConfig,
    usage: SerpAPIUsage,
    query_label: str,
    page_index: int,
    timeout: int = 30,
) -> Any:
    retries = 0
    while True:
        if rate_cfg.max_searches and usage.requests_made >= rate_cfg.max_searches:
            raise RuntimeError(
                f"SerpAPI request cap reached ({usage.requests_made}/{rate_cfg.max_searches}) before {query_label} page {page_index}"
            )
        if usage.requests_made > 0 and rate_cfg.request_sleep > 0:
            time.sleep(rate_cfg.request_sleep)
        usage.requests_made += 1
        try:
            return request_json_with_params(base_url, params, timeout=timeout)
        except urllib.error.HTTPError as exc:
            if exc.code != 429 or retries >= rate_cfg.max_rate_limit_retries:
                raise
            retries += 1
            print(
                f"  rate limited on {query_label} page {page_index}; sleeping {rate_cfg.rate_limit_pause:.1f}s before retry {retries}/{rate_cfg.max_rate_limit_retries}",
                file=sys.stderr,
            )
            time.sleep(rate_cfg.rate_limit_pause)


def write_raw_payload(raw_dir: Path, stem: str, payload: Any, text: str) -> str:
    raw_dir.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", str(stem))[:120] or stable_hash(text)
    base = raw_dir / safe
    json_path = base.with_suffix(".json")
    text_path = base.with_suffix(".txt")
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    text_path.write_text(text, encoding="utf-8")
    return str(text_path)


def write_raw(raw_dir: Path, platform: str, board_token: str, job_id: str, payload: Any, text: str) -> str:
    return write_raw_payload(raw_dir, f"{platform}_{board_token}_{job_id}", payload, text)


def join_text(parts: Iterable[Any]) -> str:
    return normalize_space(" ".join(strip_html(part) for part in parts if part))


def greenhouse_records(source: Dict[str, Any], raw_dir: Path, collection_date: str) -> List[Dict[str, Any]]:
    token = source["board_token"]
    url = f"https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true"
    payload = request_json(url)
    records = []
    for job in payload.get("jobs", []):
        job_id = str(job.get("id", ""))
        location = normalize_space((job.get("location") or {}).get("name", ""))
        title = normalize_space(job.get("title", ""))
        content = strip_html(job.get("content", ""))
        departments = ", ".join(
            normalize_space(d.get("name", "")) for d in job.get("departments", []) if d.get("name")
        )
        offices = ", ".join(normalize_space(o.get("name", "")) for o in job.get("offices", []) if o.get("name"))
        posting_text = join_text([title, location, departments, offices, content])
        raw_path = write_raw(raw_dir, "greenhouse", token, job_id, job, posting_text)
        source_url = job.get("absolute_url", "")
        record = empty_record()
        record.update(
            {
                "candidate_id": f"greenhouse:{token}:{job_id}",
                "collection_date": collection_date,
                "source_type": "public_ats",
                "source_name": f"Greenhouse - {source.get('employer', token)}",
                "source_record_id": job_id,
                "source_url": source_url,
                "canonical_url": source_url,
                "source_query": url,
                "job_title": title,
                "employer": source.get("employer", token),
                "industry": source.get("industry", ""),
                "location": location,
                "region_group": guess_region(location, source.get("default_region_group", "")),
                "posting_date": normalize_date(job.get("updated_at", "")),
                "department": departments,
                "raw_text_available": "yes",
                "raw_text_path": raw_path,
                "job_summary": posting_text[:900],
                "posting_text": posting_text,
                "review_status": "machine_screened",
            }
        )
        records.append(record)
    return records


def lever_records(source: Dict[str, Any], raw_dir: Path, collection_date: str) -> List[Dict[str, Any]]:
    token = source["board_token"]
    url = f"https://api.lever.co/v0/postings/{token}?mode=json"
    payload = request_json(url)
    records = []
    for job in payload:
        job_id = str(job.get("id", ""))
        categories = job.get("categories") or {}
        lists = job.get("lists") or []
        list_text = join_text(item.get("content", "") for item in lists)
        description = strip_html(job.get("descriptionPlain") or job.get("description", ""))
        additional = strip_html(job.get("additionalPlain") or job.get("additional", ""))
        title = normalize_space(job.get("text", ""))
        location = normalize_space(categories.get("location", ""))
        department = normalize_space(categories.get("department", "") or categories.get("team", ""))
        commitment = normalize_space(categories.get("commitment", ""))
        posting_text = join_text([title, location, department, commitment, description, additional, list_text])
        raw_path = write_raw(raw_dir, "lever", token, job_id, job, posting_text)
        created_at = job.get("createdAt")
        record = empty_record()
        record.update(
            {
                "candidate_id": f"lever:{token}:{job_id}",
                "collection_date": collection_date,
                "source_type": "public_ats",
                "source_name": f"Lever - {source.get('employer', token)}",
                "source_record_id": job_id,
                "source_url": job.get("hostedUrl", ""),
                "canonical_url": job.get("hostedUrl", ""),
                "source_query": url,
                "job_title": title,
                "employer": source.get("employer", token),
                "industry": source.get("industry", ""),
                "location": location,
                "region_group": guess_region(location, source.get("default_region_group", "")),
                "posting_date": millis_to_date(created_at),
                "employment_type": commitment,
                "department": department,
                "raw_text_available": "yes",
                "raw_text_path": raw_path,
                "job_summary": posting_text[:900],
                "responsibilities_text": description,
                "qualifications_text": list_text,
                "posting_text": posting_text,
                "review_status": "machine_screened",
            }
        )
        records.append(record)
    return records


def serpapi_records(
    query_config: Dict[str, Any],
    raw_dir: Path,
    collection_date: str,
    api_key: str,
    rate_cfg: Optional[SerpAPIRateConfig] = None,
    usage: Optional[SerpAPIUsage] = None,
) -> List[Dict[str, Any]]:
    records = []
    applied_rate_cfg = rate_cfg or SerpAPIRateConfig()
    applied_usage = usage or SerpAPIUsage()
    pages = int(query_config.get("pages", 1) or 1)
    query = query_config["query"]
    location = query_config.get("location", "")
    label = query_config.get("label", stable_hash(query, 10))
    next_page_token = ""
    for page in range(pages):
        params = {
            "engine": "google_jobs",
            "q": query,
            "location": location,
            "hl": query_config.get("hl", "en"),
            "gl": query_config.get("gl", ""),
            "google_domain": query_config.get("google_domain", ""),
            "api_key": api_key,
        }
        if next_page_token:
            params["next_page_token"] = next_page_token
        payload = request_serpapi_json_with_params(
            "https://serpapi.com/search.json",
            params,
            rate_cfg=applied_rate_cfg,
            usage=applied_usage,
            query_label=label,
            page_index=page,
        )
        jobs = payload.get("jobs_results", [])
        for job in jobs:
            job_id = str(job.get("job_id") or stable_hash(json.dumps(job, sort_keys=True)))
            title = normalize_space(job.get("title", ""))
            employer = normalize_space(job.get("company_name", ""))
            detected_location = normalize_space(job.get("location", ""))
            description = strip_html(job.get("description", ""))
            highlights = job.get("job_highlights") or []
            highlight_text = []
            for group in highlights:
                title_part = group.get("title", "")
                items = group.get("items") or []
                highlight_text.append(join_text([title_part, " ".join(str(item) for item in items)]))
            related_links = job.get("related_links") or []
            apply_options = job.get("apply_options") or []
            source_url = ""
            if apply_options:
                source_url = apply_options[0].get("link", "")
            elif related_links:
                source_url = related_links[0].get("link", "")
            via = normalize_space(job.get("via", ""))
            extensions = job.get("extensions") or []
            detected_extensions = job.get("detected_extensions") or {}
            detected_at = extract_date_from_extensions(extensions, detected_extensions)
            posting_text = join_text([title, employer, detected_location, description, " ".join(highlight_text)])
            raw_path = write_raw_payload(raw_dir, f"serpapi_{label}_{page}_{job_id}", job, posting_text)
            record = empty_record()
            record.update(
                {
                    "candidate_id": f"serpapi:{label}:{job_id}",
                    "collection_date": collection_date,
                    "source_type": "job_search_api",
                    "source_name": "SerpAPI Google Jobs",
                    "source_record_id": job_id,
                    "source_url": source_url,
                    "canonical_url": source_url or job_id,
                    "source_query": query,
                    "job_title": title,
                    "employer": employer,
                    "industry": query_config.get("industry", ""),
                    "location": detected_location or location,
                    "region_group": guess_region(detected_location or location, query_config.get("region_group", "")),
                    "posting_date": detected_at,
                    "employment_type": extract_employment_type(extensions),
                    "raw_text_available": "yes" if posting_text else "no",
                    "raw_text_path": raw_path,
                    "job_summary": description[:900],
                    "responsibilities_text": highlight_section(highlights, "responsibilities"),
                    "qualifications_text": highlight_section(highlights, "qualifications"),
                    "skills_text": highlight_section(highlights, "skills"),
                    "posting_text": posting_text,
                    "stem_nonstem_label": query_config.get("target_label", ""),
                    "stem_nonstem_rationale": f"seed query target label: {query_config.get('target_label', '')}".strip(),
                    "review_status": "machine_screened",
                    "adjudication_notes": f"via={via}",
                }
            )
            records.append(record)
        next_page_token = (payload.get("serpapi_pagination") or {}).get("next_page_token", "")
        if not next_page_token:
            break
    return records


def highlight_section(highlights: Sequence[Dict[str, Any]], wanted: str) -> str:
    parts = []
    wanted_norm = wanted.lower()
    for group in highlights:
        title = str(group.get("title", "")).lower()
        if wanted_norm in title:
            parts.extend(str(item) for item in group.get("items") or [])
    return join_text(parts)


def extract_employment_type(extensions: Sequence[Any]) -> str:
    known = {
        "full-time",
        "part-time",
        "contractor",
        "contract",
        "temporary",
        "internship",
        "volunteer",
    }
    for item in extensions:
        text = normalize_for_match(str(item))
        if text in known:
            return str(item)
    return ""


def extract_date_from_extensions(extensions: Sequence[Any], detected_extensions: Optional[Dict[str, Any]] = None) -> str:
    today = dt.date.today()
    if detected_extensions:
        posted_at = detected_extensions.get("posted_at")
        parsed = parse_relative_date(str(posted_at), today) if posted_at else ""
        if parsed:
            return parsed
    for item in extensions:
        parsed = parse_relative_date(str(item), today)
        if parsed:
            return parsed
    return ""


def parse_relative_date(value: str, today: dt.date) -> str:
    text = normalize_for_match(value)
    if not text:
        return ""
    if "today" in text:
        return today.isoformat()
    if "yesterday" in text:
        return (today - dt.timedelta(days=1)).isoformat()
    match = re.search(r"(\d+)\s+(hour|hours|day|days|week|weeks|month|months)\s+ago", text)
    if not match:
        return ""
    count = int(match.group(1))
    unit = match.group(2)
    if unit.startswith("hour"):
        delta = dt.timedelta(days=0)
    elif unit.startswith("day"):
        delta = dt.timedelta(days=count)
    elif unit.startswith("week"):
        delta = dt.timedelta(weeks=count)
    else:
        delta = dt.timedelta(days=30 * count)
    return (today - delta).isoformat()


def empty_record() -> Dict[str, Any]:
    return {name: "" for name in FIELDNAMES}


LINKEDIN_AUDIT_FIELDS = [
    "posting_id",
    "candidate_id",
    "job_id",
    "company_id",
    "pay_period",
    "work_type",
    "job_location",
    "applies",
    "remote_allowed",
    "views",
    "level",
    "sponsored",
    "compensation",
    "job_domain",
    "ben_pack_id",
]


def millis_to_date(value: Any) -> str:
    if value in (None, ""):
        return ""
    try:
        return dt.datetime.fromtimestamp(int(value) / 1000, tz=dt.timezone.utc).date().isoformat()
    except (TypeError, ValueError, OSError):
        return ""


def normalize_date(value: Any) -> str:
    if not value:
        return ""
    text = str(value)
    match = re.search(r"\d{4}-\d{2}-\d{2}", text)
    if match:
        return match.group(0)
    return text[:10]


def guess_region(location: str, default: str = "") -> str:
    location_norm = f" {normalize_for_match(location)} "
    for region, hints in REGION_HINTS.items():
        if any(hint in location_norm for hint in hints):
            return region
    return default or ""


def score_dimension(text: str, strong_terms: Sequence[str], weak_terms: Sequence[str]) -> Tuple[int, str]:
    normalized = normalize_for_match(text)
    strong_hits = find_terms(normalized, strong_terms)
    weak_hits = find_terms(normalized, weak_terms)
    hit_count = len(set(strong_hits + weak_hits))
    if not hit_count:
        return 0, ""
    if len(set(strong_hits)) >= 2 or (len(set(strong_hits)) >= 1 and hit_count >= 3) or hit_count >= 5:
        score = 2
    else:
        score = 1
    snippets = snippets_for_terms(text, list(dict.fromkeys(strong_hits + weak_hits)))
    return score, " | ".join(snippets[:3])


def find_terms(normalized_text: str, terms: Sequence[str]) -> List[str]:
    hits = []
    padded = f" {normalized_text} "
    for term in terms:
        normalized_term = normalize_for_match(term)
        if not normalized_term:
            continue
        if re.search(r"(?<![a-z0-9])" + re.escape(normalized_term) + r"(?![a-z0-9])", padded):
            hits.append(term)
    return hits


def snippets_for_terms(text: str, terms: Sequence[str], width: int = 100) -> List[str]:
    snippets = []
    lower_text = normalize_for_match(text)
    for term in terms:
        normalized_term = normalize_for_match(term)
        idx = lower_text.find(normalized_term)
        if idx == -1:
            continue
        start = max(0, idx - width // 2)
        end = min(len(text), idx + len(term) + width // 2)
        snippet = normalize_space(text[start:end])
        if snippet and snippet not in snippets:
            snippets.append(snippet)
    return snippets


def classify_stem(title: str, text: str) -> Tuple[str, str]:
    title_norm = normalize_for_match(title)
    text_norm = normalize_for_match(f"{title} {text[:2500]}")
    stem_hits = find_terms(text_norm, STEM_TERMS)
    non_hits = find_terms(text_norm, NON_STEM_TERMS)
    title_stem_hits = find_terms(title_norm, STEM_TERMS)
    title_non_hits = find_terms(title_norm, NON_STEM_TERMS)

    if title_stem_hits and not title_non_hits:
        return "STEM", f"technical title evidence: {', '.join(title_stem_hits[:3])}"
    if title_non_hits and not title_stem_hits:
        return "Non-STEM", f"non-technical title evidence: {', '.join(title_non_hits[:3])}"
    if len(stem_hits) > len(non_hits):
        return "STEM", f"more technical role evidence: {', '.join(stem_hits[:4])}"
    if non_hits:
        return "Non-STEM", f"more strategy/program role evidence: {', '.join(non_hits[:4])}"
    if stem_hits:
        return "STEM", f"technical role evidence: {', '.join(stem_hits[:4])}"
    return "Review", "insufficient automatic evidence for STEM/non-STEM label"


def dimension_score_totals(fields: Dict[str, Any]) -> Tuple[int, int]:
    total = 0
    nonempty = 0
    for cfg in DIMENSIONS.values():
        s = int(fields.get(cfg["score_field"], 0) or 0)
        total += s
        if s > 0:
            nonempty += 1
    return total, nonempty


def glossary_dimension_updates(text: str) -> Tuple[Dict[str, Any], int, int]:
    updates: Dict[str, Any] = {}
    for cfg in DIMENSIONS.values():
        score, evidence = score_dimension(text, cfg["strong"], cfg["weak"])
        updates[cfg["score_field"]] = score
        updates[cfg["evidence_field"]] = evidence
    total, dimension_count = dimension_score_totals(updates)
    return updates, total, dimension_count


def merge_llm_and_glossary(
    glossary_stem_label: str,
    glossary_stem_rationale: str,
    glossary_dims: Dict[str, Any],
    glossary_total: int,
    glossary_dimension_count: int,
    llm: Optional[Dict[str, Any]],
    mode: str,
) -> Tuple[str, str, Dict[str, Any], int, int, str]:
    if mode == "glossary" or llm is None:
        return (
            glossary_stem_label,
            glossary_stem_rationale,
            dict(glossary_dims),
            glossary_total,
            glossary_dimension_count,
            "glossary" if mode == "glossary" else "glossary_llm_unavailable",
        )

    merged_dims = {k: llm[k] for k in glossary_dims if k in llm}
    total, dimension_count = dimension_score_totals(merged_dims)

    llm_stem = llm["stem_nonstem_label"]
    llm_rat = llm.get("stem_nonstem_rationale", "")

    if mode == "llm":
        return llm_stem, llm_rat, merged_dims, total, dimension_count, "llm"

    decisive = {"STEM", "Non-STEM"}
    if glossary_stem_label in decisive and llm_stem in decisive and glossary_stem_label != llm_stem:
        rationale = (
            f"LLM ({llm_stem}): {llm_rat} | glossary ({glossary_stem_label}): {glossary_stem_rationale}"
        )
        return "Review", rationale, merged_dims, total, dimension_count, "mixed_stem_disagreement"

    return llm_stem, llm_rat, merged_dims, total, dimension_count, "mixed"


def duplicate_group(row: Dict[str, Any]) -> str:
    canonical = normalize_for_match(str(row.get("canonical_url") or row.get("source_url") or ""))
    if canonical:
        return "url:" + stable_hash(canonical)
    parts = [
        row.get("employer", ""),
        row.get("job_title", ""),
        row.get("location", ""),
        row.get("posting_date", ""),
    ]
    return "role:" + stable_hash("|".join(normalize_for_match(str(part)) for part in parts))


_ROW_TEXT_FIELDS = (
    "job_title",
    "job_summary",
    "responsibilities_text",
    "qualifications_text",
    "skills_text",
    "certifications_text",
    "posting_text",
)


def _posting_corpus_from_row(row: Dict[str, Any]) -> str:
    return join_text(row.get(k, "") for k in _ROW_TEXT_FIELDS)


def _maybe_llm_classification(
    cfg: ClassifierConfig, row: Dict[str, Any], text: str
) -> Optional[Dict[str, Any]]:
    if cfg.mode not in ("llm", "mixed"):
        return None
    if not cfg.api_key:
        print(
            "classifier mode is llm/mixed but no API key set; using glossary only",
            file=sys.stderr,
        )
        return None
    return classify_posting_llm(
        str(row.get("job_title", "")),
        str(row.get("employer", "")),
        str(row.get("location", "")),
        text,
        cfg,
    )


def score_record(
    row: Dict[str, Any],
    classifier: Optional[ClassifierConfig] = None,
    study_window: Optional[StudyWindowConfig] = None,
) -> Dict[str, Any]:
    scored = empty_record()
    scored.update(row)
    cfg = classifier or ClassifierConfig.from_env()
    window_cfg = study_window or default_study_window_config()
    text = _posting_corpus_from_row(row)
    if not scored.get("region_group"):
        scored["region_group"] = guess_region(scored.get("location", ""))
    if not scored.get("raw_text_available"):
        scored["raw_text_available"] = "yes" if text else "no"

    glossary_stem_label, glossary_stem_rationale = classify_stem(scored.get("job_title", ""), text)
    glossary_dims, glossary_total, glossary_dim_count = glossary_dimension_updates(text)

    llm_result = _maybe_llm_classification(cfg, scored, text)

    stem_label, stem_rationale, dim_updates, total, dimension_count, method = merge_llm_and_glossary(
        glossary_stem_label,
        glossary_stem_rationale,
        glossary_dims,
        glossary_total,
        glossary_dim_count,
        llm_result,
        cfg.mode,
    )

    prior_label = (scored.get("stem_nonstem_label") or "").strip()
    prior_rationale = (scored.get("stem_nonstem_rationale") or "").strip()
    if cfg.mode == "glossary":
        scored["stem_nonstem_label"] = prior_label or stem_label
        scored["stem_nonstem_rationale"] = prior_rationale or stem_rationale
    else:
        if prior_label and prior_label != stem_label:
            stem_rationale = (
                f"reclassified from prior label {prior_label}"
                + (f" ({prior_rationale})" if prior_rationale else "")
                + f"; {stem_rationale}"
            )
        scored["stem_nonstem_label"] = stem_label
        scored["stem_nonstem_rationale"] = stem_rationale
    scored["classification_method"] = method
    for key, val in dim_updates.items():
        scored[key] = val
    scored["industry_5_0_total_score"] = total
    scored["industry_5_0_dimension_count"] = dimension_count
    scored["duplicate_group_id"] = duplicate_group(scored)
    date_ok, date_reason = evaluate_study_window(scored.get("posting_date", ""), window_cfg)
    if total >= 4 and dimension_count >= 2 and date_ok:
        scored["include_exclude_decision"] = "include_candidate"
        scored["inclusion_rationale"] = f"score {total} across {dimension_count} dimensions"
    elif total >= 4 and dimension_count >= 2 and not date_ok:
        scored["include_exclude_decision"] = "exclude_date_window"
        scored["inclusion_rationale"] = date_reason
    else:
        scored["include_exclude_decision"] = "exclude_screen"
        scored["inclusion_rationale"] = f"score {total} across {dimension_count} dimensions; below threshold"
    scored["review_status"] = scored.get("review_status") or "machine_screened"
    return scored


def collect_ats(args: argparse.Namespace) -> int:
    config = json.loads(Path(args.config).read_text(encoding="utf-8"))
    sources = config.get("sources", [])
    if args.limit_sources:
        sources = sources[: args.limit_sources]
    collection_date = utc_today()
    rows: List[Dict[str, Any]] = []
    failures = 0
    for idx, source in enumerate(sources, start=1):
        platform = source.get("platform", "").lower()
        label = f"{platform}:{source.get('board_token', '')}"
        print(f"[{idx}/{len(sources)}] collecting {label}", file=sys.stderr)
        try:
            if platform == "greenhouse":
                source_rows = greenhouse_records(source, Path(args.raw_dir), collection_date)
            elif platform == "lever":
                source_rows = lever_records(source, Path(args.raw_dir), collection_date)
            else:
                raise ValueError(f"unsupported platform: {platform}")
            rows.extend(source_rows)
            print(f"  collected {len(source_rows)} records", file=sys.stderr)
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, json.JSONDecodeError) as exc:
            failures += 1
            print(f"  failed: {safe_error(exc)}", file=sys.stderr)
        if args.sleep and idx < len(sources):
            time.sleep(args.sleep)
    write_csv(Path(args.out), rows)
    print(f"wrote {len(rows)} records to {args.out}; failures={failures}", file=sys.stderr)
    return 0 if rows else 2


def collect_serpapi(args: argparse.Namespace) -> int:
    api_key = os.environ.get(args.api_key_env)
    if not api_key:
        print(f"missing API key: set {args.api_key_env}", file=sys.stderr)
        return 2
    config = json.loads(Path(args.config).read_text(encoding="utf-8"))
    queries = expanded_serpapi_queries(config)
    rate_cfg = serpapi_rate_config_from_args(args)
    usage = SerpAPIUsage()
    if args.skip_queries:
        queries = queries[args.skip_queries :]
    if args.limit_queries:
        queries = queries[: args.limit_queries]
    collection_date = utc_today()
    rows: List[Dict[str, Any]] = []
    failures = 0
    for idx, query_config in enumerate(queries, start=1):
        label = query_config.get("label", query_config.get("query", "query"))
        print(f"[{idx}/{len(queries)}] collecting SerpAPI query {label}", file=sys.stderr)
        try:
            query_rows = serpapi_records(
                query_config,
                Path(args.raw_dir),
                collection_date,
                api_key,
                rate_cfg,
                usage,
            )
            rows.extend(query_rows)
            print(f"  collected {len(query_rows)} records", file=sys.stderr)
        except urllib.error.HTTPError as exc:
            failures += 1
            print(f"  failed: {safe_error(exc)}", file=sys.stderr)
            if exc.code == 429 and args.stop_on_rate_limit:
                print("  stopping on rate limit; rerun later with --skip-queries to resume", file=sys.stderr)
                break
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, json.JSONDecodeError) as exc:
            failures += 1
            print(f"  failed: {safe_error(exc)}", file=sys.stderr)
        except RuntimeError as exc:
            failures += 1
            print(f"  failed: {exc}", file=sys.stderr)
            break
        if args.sleep and idx < len(queries):
            time.sleep(args.sleep)
    write_csv(Path(args.out), rows)
    print(
        f"wrote {len(rows)} records to {args.out}; failures={failures}; serpapi_requests={usage.requests_made}",
        file=sys.stderr,
    )
    return 0 if rows else 2


def expanded_serpapi_queries(config: Dict[str, Any]) -> List[Dict[str, Any]]:
    if config.get("queries"):
        return list(config["queries"])
    matrix = config.get("query_matrix") or {}
    roles = matrix.get("roles") or []
    locations = matrix.get("locations") or []
    pages = matrix.get("pages", 1)
    hl = matrix.get("hl", "en")
    quote_role_default = bool(matrix.get("quote_role", True))
    include_keywords_default = bool(matrix.get("include_keywords", True))
    queries: List[Dict[str, Any]] = []
    for role in roles:
        role_text = role["role"]
        keywords = role.get("keywords", "")
        quote_role = bool(role.get("quote_role", quote_role_default))
        include_keywords = bool(role.get("include_keywords", include_keywords_default))
        role_query = f'"{role_text}"' if quote_role else role_text
        query = " ".join(
            part for part in (role_query, keywords if include_keywords else "") if part
        ).strip()
        for location in locations:
            label = "_".join(
                [
                    normalize_for_label(role_text),
                    normalize_for_label(role.get("keywords", "")),
                    normalize_for_label(location.get("location", "")),
                ]
            )
            queries.append(
                {
                    "query": query,
                    "label": label,
                    "target_label": role.get("target_label", ""),
                    "region_group": location.get("region_group", ""),
                    "location": location.get("location", ""),
                    "gl": location.get("gl", ""),
                    "google_domain": location.get("google_domain", ""),
                    "hl": role.get("hl", hl),
                    "industry": role.get("industry", ""),
                    "pages": role.get("pages", pages),
                }
            )
    return queries


SERPAPI_QUERY_PLANNER_SYSTEM = """You design broad Google Jobs search phrases for Industry 5.0 workforce collection.

Return strict JSON with this shape:
{
  "roles": [
    {
      "role": "short realistic job-title phrase",
      "target_label": "STEM" | "Non-STEM",
      "keywords": "optional supporting Industry 5.0 signal words",
      "priority": "high" | "medium",
      "why": "short explanation"
    }
  ]
}

Rules:
- Focus on realistic job-title search phrases employers actually use.
- Prefer broad, recall-friendly phrasing over narrow buzzword stacks.
- Do not repeat or lightly reword provided existing phrases.
- Favor adjacent titles that can still surface Industry 5.0 demand after downstream screening.
- When the request says non-STEM is underrepresented, bias strongly toward non-STEM and hybrid roles.
- Every suggested phrase should plausibly connect to at least two Industry 5.0 dimensions: human-centricity, sustainability, resilience, or advanced technology adoption.
- Prefer phrases tied to workforce transformation, responsible AI governance, digital change, operational resilience, sustainability delivery, industrial transformation, supply chain adaptation, learning transformation, and human-centered innovation.
- Avoid overly generic titles such as broad sales, generic marketing, generic customer success, or untargeted business development unless the phrase itself clearly signals Industry 5.0 relevance.
- Keep each role phrase to 2-5 words.
- Keep keywords short and optional; do not rely on long AND-style keyword chains.
"""


def load_json_file(path: Path) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def collect_existing_serpapi_roles(paths: Sequence[Path]) -> List[Dict[str, str]]:
    seen: set[tuple[str, str]] = set()
    roles: List[Dict[str, str]] = []
    for path in paths:
        if not path.is_file():
            continue
        payload = load_json_file(path)
        role_rows = list((payload.get("query_matrix") or {}).get("roles") or [])
        if not role_rows:
            role_rows = list(payload.get("queries") or [])
        for role in role_rows:
            role_text = str(role.get("role", "")).strip()
            if not role_text:
                role_text = str(role.get("query", "")).strip()
            target = str(role.get("target_label", "")).strip()
            key = (role_text.lower(), target.lower())
            if not role_text or key in seen:
                continue
            seen.add(key)
            roles.append({"role": role_text, "target_label": target})
    return roles


def planner_locations_from_config(path: Path) -> List[Dict[str, Any]]:
    payload = load_json_file(path)
    locations = list(((payload.get("query_matrix") or {}).get("locations") or []))
    if locations:
        return locations
    seen: set[tuple[str, str]] = set()
    for row in payload.get("queries") or []:
        location = normalize_space(str(row.get("location", "")))
        region_group = normalize_space(str(row.get("region_group", "")))
        key = (location, region_group)
        if not location or key in seen:
            continue
        seen.add(key)
        locations.append({"location": location, "region_group": region_group})
    return locations


def summarize_current_search_gap() -> str:
    points = [
        "The current strict ATS rerun produced 570 final-eligible postings: 419 STEM and 151 Non-STEM.",
        "The refreshed SerpAPI pass A produced 72 final-eligible postings and all of them were STEM.",
        "The next search expansion should therefore bias strongly toward Non-STEM and hybrid Industry 5.0 roles.",
    ]
    return " ".join(points)


def build_serpapi_query_planner_prompt(
    *,
    focus: str,
    count: int,
    existing_roles: Sequence[Dict[str, str]],
    canonical_terms: Dict[str, Any],
    prompt_note: str = "",
) -> str:
    existing_lines = [
        f"- {item['role']} [{item['target_label']}]"
        for item in existing_roles
    ]
    stem_terms = canonical_terms.get("stem_role_terms") or []
    non_stem_terms = canonical_terms.get("non_stem_role_terms") or []
    requested_mix = {
        "nonstem": "At least 80% of the suggested roles should be Non-STEM.",
        "stem": "At least 80% of the suggested roles should be STEM.",
        "balanced": "Return a balanced mix, but still help recover underrepresented non-STEM roles.",
    }.get(focus, "Return a balanced mix.")
    extra = f"\n\nAdditional generation guidance:\n{prompt_note.strip()}" if prompt_note.strip() else ""
    return (
        f"Generate {count} additional Industry 5.0 Google Jobs role phrases.\n"
        f"{requested_mix}\n\n"
        "Current collection gap:\n"
        f"{summarize_current_search_gap()}\n\n"
        "Canonical seed STEM roles:\n"
        + "\n".join(f"- {term}" for term in stem_terms)
        + "\n\nCanonical seed Non-STEM roles:\n"
        + "\n".join(f"- {term}" for term in non_stem_terms)
        + "\n\nExisting SerpAPI role phrases to avoid duplicating:\n"
        + ("\n".join(existing_lines) if existing_lines else "- none")
        + extra
    )


def plan_serpapi_queries_llm(args: argparse.Namespace) -> int:
    cfg = classification_config_from_args(args)
    if not cfg.api_key:
        print("missing API key for LLM query planning", file=sys.stderr)
        return 2
    canonical_terms = load_json_file(SEARCH_TERMS_CONFIG)
    existing_roles = collect_existing_serpapi_roles(
        [
            REPO_ROOT / "config" / "serpapi_queries.json",
            Path(args.seed_config) if getattr(args, "seed_config", "") else Path(),
        ]
    )
    user_message = build_serpapi_query_planner_prompt(
        focus=args.focus,
        count=args.count,
        existing_roles=existing_roles,
        canonical_terms=canonical_terms,
        prompt_note=str(getattr(args, "prompt_note", "") or ""),
    )
    payload = openai_chat_completion_dict(SERPAPI_QUERY_PLANNER_SYSTEM, user_message, cfg)
    if not payload:
        print("LLM query planner returned no payload", file=sys.stderr)
        return 2
    roles_in = payload.get("roles") or []
    if not isinstance(roles_in, list):
        print("LLM query planner payload missing roles array", file=sys.stderr)
        return 2
    locations = planner_locations_from_config(Path(args.locations_config))
    roles_out: List[Dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    existing_keys = {(item["role"].lower(), item["target_label"].lower()) for item in existing_roles}
    for item in roles_in:
        if not isinstance(item, dict):
            continue
        role_text = normalize_space(str(item.get("role", "")))
        target = normalize_space(str(item.get("target_label", "")))
        keywords = normalize_space(str(item.get("keywords", "")))
        priority = normalize_space(str(item.get("priority", ""))).lower()
        why = normalize_space(str(item.get("why", "")))
        if not role_text or target not in {"STEM", "Non-STEM"}:
            continue
        key = (role_text.lower(), target.lower())
        if key in seen or key in existing_keys:
            continue
        seen.add(key)
        role_row: Dict[str, Any] = {
            "role": role_text,
            "target_label": target,
            "keywords": keywords,
            "why": why,
        }
        if priority == "high":
            role_row["pages"] = max(int(args.pages), 4)
        elif int(args.pages) > 0:
            role_row["pages"] = int(args.pages)
        roles_out.append(role_row)
    out_payload = {
        "notes": [
            "LLM-expanded Industry 5.0 SerpAPI query matrix.",
            f"Generated on {utc_today()} with model {cfg.model}.",
            "Roles are recall-first and should be screened downstream by the Industry 5.0 classifier.",
        ],
        "query_matrix": {
            "pages": int(args.pages),
            "hl": "en",
            "quote_role": False,
            "include_keywords": False,
            "roles": roles_out[: args.count],
            "locations": locations,
        },
    }
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out_payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {len(out_payload['query_matrix']['roles'])} LLM-generated roles to {out_path}", file=sys.stderr)
    return 0


def normalize_for_label(value: str) -> str:
    value = normalize_for_match(value)
    value = re.sub(r"[^a-z0-9]+", "_", value)
    return value.strip("_")[:60] or "query"


def screen(args: argparse.Namespace) -> int:
    rows = read_csv(Path(args.input))
    cl_cfg = classification_config_from_args(args)
    window_cfg = study_window_config_from_args(args)
    scored_rows = [score_record(row, cl_cfg, window_cfg) for row in rows]
    seen_groups = set()
    deduped = []
    for row in scored_rows:
        group = row.get("duplicate_group_id", "")
        if group in seen_groups:
            row["include_exclude_decision"] = "exclude_duplicate"
            row["inclusion_rationale"] = "duplicate candidate based on canonical URL or role fingerprint"
        else:
            seen_groups.add(group)
            deduped.append(row)

    write_csv(Path(args.screened_out), scored_rows)
    if args.final_out:
        selected = select_quota(deduped, args.target_stem, args.target_nonstem, window_cfg)
        for idx, row in enumerate(selected, start=1):
            row["posting_id"] = f"I5-{idx:04d}"
            row["review_status"] = "awaiting_human_validation"
        write_csv(Path(args.final_out), selected)
        print(f"selected {len(selected)} quota candidates to {args.final_out}", file=sys.stderr)
    print(f"screened {len(scored_rows)} records to {args.screened_out}", file=sys.stderr)
    return 0


def merge(args: argparse.Namespace) -> int:
    rows: List[Dict[str, Any]] = []
    cl_cfg = classification_config_from_args(args)
    window_cfg = study_window_config_from_args(args)
    for input_path in args.inputs:
        rows.extend(read_csv(Path(input_path)))
    seen_groups = set()
    output_rows = []
    for row in rows:
        if not row.get("duplicate_group_id"):
            row = score_record(row, cl_cfg, window_cfg)
        group = row.get("duplicate_group_id", "")
        if group in seen_groups:
            row["include_exclude_decision"] = "exclude_duplicate"
            row["inclusion_rationale"] = "duplicate candidate across merged sources"
        else:
            seen_groups.add(group)
        output_rows.append(row)
    write_csv(Path(args.out), output_rows)
    print(f"merged {len(output_rows)} records to {args.out}", file=sys.stderr)
    return 0


def select(args: argparse.Namespace) -> int:
    rows = read_csv(Path(args.input))
    window_cfg = study_window_config_from_args(args)
    selected = select_quota(rows, args.target_stem, args.target_nonstem, window_cfg)
    for idx, row in enumerate(selected, start=1):
        row["posting_id"] = f"I5-{idx:04d}"
        row["review_status"] = "awaiting_human_validation"
    write_csv(Path(args.final_out), selected)
    counts = count_by(selected, "stem_nonstem_label")
    regions = count_by(selected, "region_group")
    print(
        "selected "
        f"{len(selected)} records to {args.final_out}; "
        f"STEM={counts.get('STEM', 0)}, Non-STEM={counts.get('Non-STEM', 0)}",
        file=sys.stderr,
    )
    print("regions: " + ", ".join(f"{key}={value}" for key, value in sorted(regions.items())), file=sys.stderr)
    return 0


def select_quota(
    rows: Sequence[Dict[str, Any]],
    target_stem: int,
    target_nonstem: int,
    study_window: Optional[StudyWindowConfig] = None,
) -> List[Dict[str, Any]]:
    window_cfg = study_window or default_study_window_config()
    eligible = [
        row
        for row in rows
        if row_is_final_eligible(row, window_cfg)
    ]
    eligible.sort(
        key=lambda row: (
            int(row.get("industry_5_0_total_score") or 0),
            int(row.get("industry_5_0_dimension_count") or 0),
            row.get("posting_date", ""),
        ),
        reverse=True,
    )
    selected: List[Dict[str, Any]] = []
    counts = {"STEM": 0, "Non-STEM": 0}
    targets = {"STEM": target_stem, "Non-STEM": target_nonstem}
    for row in eligible:
        label = row.get("stem_nonstem_label")
        if counts[label] >= targets[label]:
            continue
        selected.append(row)
        counts[label] += 1
        if counts["STEM"] >= target_stem and counts["Non-STEM"] >= target_nonstem:
            break
    return selected


def import_csv(args: argparse.Namespace) -> int:
    source_rows = read_csv(Path(args.input))
    mapping_config = json.loads(Path(args.mapping).read_text(encoding="utf-8"))
    mapping = mapping_config.get("mapping", {})
    defaults = mapping_config.get("defaults", {})
    collection_date = utc_today()
    output_rows = []
    for idx, source_row in enumerate(source_rows, start=1):
        row = empty_record()
        row.update(defaults)
        row["collection_date"] = collection_date
        for target_field, source_field in mapping.items():
            row[target_field] = source_row.get(source_field, "")
        row["candidate_id"] = row.get("source_record_id") or f"import:{idx}:{stable_hash(json.dumps(source_row, sort_keys=True))}"
        if not row.get("posting_text"):
            row["posting_text"] = join_text(
                [
                    row.get("job_summary", ""),
                    row.get("responsibilities_text", ""),
                    row.get("qualifications_text", ""),
                    row.get("skills_text", ""),
                    row.get("certifications_text", ""),
                ]
            )
        row["raw_text_available"] = "yes" if row.get("posting_text") else "no"
        output_rows.append(row)
    write_csv(Path(args.out), output_rows)
    print(f"imported {len(output_rows)} records to {args.out}", file=sys.stderr)
    return 0


def linkedin_candidate_id(job_id: str, fallback_seed: str = "") -> str:
    job_id = normalize_space(job_id)
    return f"linkedin:{job_id}" if job_id else f"linkedin:missing:{stable_hash(fallback_seed or 'missing')}"


def linkedin_audit_row(source_row: Dict[str, str]) -> Dict[str, str]:
    posting_id = linkedin_candidate_id(
        source_row.get("job_id", ""),
        fallback_seed=json.dumps(source_row, sort_keys=True),
    )
    row = {
        "posting_id": posting_id,
        "candidate_id": posting_id,
        "job_id": source_row.get("job_id", ""),
        "company_id": source_row.get("company_id", ""),
        "pay_period": source_row.get("pay_period", ""),
        "work_type": source_row.get("work_type", ""),
        "job_location": source_row.get("job_location", ""),
        "applies": source_row.get("applies", ""),
        "remote_allowed": source_row.get("remote_allowed", ""),
        "views": source_row.get("views", ""),
        "level": source_row.get("level", ""),
        "sponsored": source_row.get("sponsored", ""),
        "compensation": source_row.get("compensation", ""),
        "job_domain": source_row.get("job_domain", ""),
        "ben_pack_id": source_row.get("ben_pack_id", ""),
    }
    return row


def normalize_linkedin_row(source_row: Dict[str, str], collection_date: str) -> Dict[str, Any]:
    job_id = normalize_space(source_row.get("job_id", ""))
    posting_id = linkedin_candidate_id(job_id, fallback_seed=json.dumps(source_row, sort_keys=True))
    description = strip_html(source_row.get("description", ""))
    title = normalize_space(source_row.get("title", ""))
    location = normalize_space(source_row.get("job_location", ""))
    employment_type = normalize_space(source_row.get("work_type", ""))
    seniority = normalize_space(source_row.get("level", ""))
    industry = normalize_space(source_row.get("job_domain", ""))
    record = empty_record()
    record.update(
        {
            "posting_id": posting_id,
            "candidate_id": posting_id,
            "collection_date": collection_date,
            "source_type": "linkedin_csv",
            "source_name": "linkedin-kaggle",
            "source_record_id": job_id,
            "job_title": title,
            "employer": "",
            "industry": industry,
            "location": location,
            "region_group": guess_region(location, ""),
            "employment_type": employment_type,
            "seniority": seniority,
            "raw_text_available": "yes" if description else "no",
            "job_summary": description[:900],
            "responsibilities_text": "",
            "qualifications_text": "",
            "skills_text": "",
            "posting_text": description,
            "review_status": "machine_screened",
        }
    )
    return record


def write_simple_csv(path: Path, rows: Sequence[Dict[str, Any]], fieldnames: Sequence[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            writer.writerow({name: row.get(name, "") for name in fieldnames})


def import_linkedin(args: argparse.Namespace) -> int:
    source_rows = read_csv(Path(args.input))
    collection_date = args.collection_date or utc_today()
    output_rows = [normalize_linkedin_row(row, collection_date) for row in source_rows]
    audit_rows = [linkedin_audit_row(row) for row in source_rows]
    write_csv(Path(args.out), output_rows)
    write_simple_csv(Path(args.audit_out), audit_rows, LINKEDIN_AUDIT_FIELDS)
    print(
        f"imported {len(output_rows)} LinkedIn rows to {args.out} and wrote audit sidecar to {args.audit_out}",
        file=sys.stderr,
    )

    if not args.screened_out and not args.final_out:
        return 0

    cl_cfg = classification_config_from_args(args)
    window_cfg = study_window_config_from_args(args)
    scored_rows = [score_record(row, cl_cfg, window_cfg) for row in output_rows]
    seen_groups = set()
    deduped_rows: List[Dict[str, Any]] = []
    for row in scored_rows:
        group = row.get("duplicate_group_id", "")
        if group in seen_groups:
            row["include_exclude_decision"] = "exclude_duplicate"
            row["inclusion_rationale"] = "duplicate candidate based on canonical URL or role fingerprint"
        else:
            seen_groups.add(group)
            deduped_rows.append(row)
    if args.screened_out:
        write_csv(Path(args.screened_out), scored_rows)
        print(f"screened {len(scored_rows)} LinkedIn rows to {args.screened_out}", file=sys.stderr)

    if args.final_out:
        selected = select_quota(deduped_rows, args.target_stem, args.target_nonstem, window_cfg)
        for idx, row in enumerate(selected, start=1):
            row["posting_id"] = f"I5-{idx:04d}"
            row["review_status"] = "awaiting_human_validation"
        write_csv(Path(args.final_out), selected)
        print(f"selected {len(selected)} LinkedIn rows to {args.final_out}", file=sys.stderr)
    return 0


def report(args: argparse.Namespace) -> int:
    rows = read_csv(Path(args.input))
    window_cfg = study_window_config_from_args(args)
    final_eligible = [row for row in rows if row_is_final_eligible(row, window_cfg)]
    missing_or_bad_dates = sum(1 for row in rows if parse_iso_date(str(row.get("posting_date", "") or "")) is None)
    print(f"records: {len(rows)}")
    print(f"final_eligible: {len(final_eligible)}")
    print(f"missing_or_bad_dates: {missing_or_bad_dates}")
    print_counts(rows, "include_exclude_decision")
    print_counts(rows, "stem_nonstem_label")
    print_counts(rows, "classification_method")
    print_counts(rows, "region_group")
    print_counts(rows, "source_name", limit=20)
    if final_eligible:
        print("\nfinal_eligible_stem_nonstem_label:")
        for key, count in sorted(count_by(final_eligible, "stem_nonstem_label").items()):
            print(f"  {key}: {count}")
    return 0


def print_counts(rows: Sequence[Dict[str, Any]], field: str, limit: int = 10) -> None:
    counts = count_by(rows, field, blank_label="(blank)")
    print(f"\n{field}:")
    for key, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:limit]:
        print(f"  {key}: {count}")


def count_by(rows: Sequence[Dict[str, Any]], field: str, blank_label: str = "") -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for row in rows:
        key = row.get(field) or blank_label
        counts[key] = counts.get(key, 0) + 1
    return counts


_CLASSIFIER_ARG_HELP = (
    "glossary=keywords only; llm=LLM first with glossary fallback; "
    "mixed=glossary vs LLM STEM cross-check (disagreement→Review). "
    "Uses INDUSTRY50_CLASSIFIER when omitted; default llm if API key set else glossary."
)


def _add_classifier_cli_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--classifier", choices=("glossary", "llm", "mixed"), help=_CLASSIFIER_ARG_HELP)
    parser.add_argument(
        "--openai-api-key-env",
        default="OPENAI_API_KEY",
        help="Environment variable name for the OpenAI-compatible API key.",
    )


def _add_study_window_cli_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--as-of-date",
        default="",
        help="Paper study-window anchor date in YYYY-MM-DD. Defaults to config/search_terms.json.",
    )
    parser.add_argument(
        "--months-back",
        type=int,
        default=0,
        help="How many months back to include from --as-of-date. Defaults to config/search_terms.json.",
    )


def _add_serpapi_rate_cli_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--request-sleep",
        type=float,
        default=8.0,
        help="Seconds to wait between individual SerpAPI requests/pages. Use this to spread quota and avoid avoidable 429s.",
    )
    parser.add_argument(
        "--rate-limit-pause",
        type=float,
        default=90.0,
        help="Seconds to wait before retrying after a SerpAPI 429.",
    )
    parser.add_argument(
        "--max-rate-limit-retries",
        type=int,
        default=3,
        help="How many times to retry the same SerpAPI request after a 429.",
    )
    parser.add_argument(
        "--max-searches",
        type=int,
        default=0,
        help="Optional cap on total SerpAPI API calls for this run. 0 means no explicit cap.",
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Industry 5.0 job posting collection pipeline")
    subparsers = parser.add_subparsers(dest="command", required=True)

    collect = subparsers.add_parser("collect-ats", help="collect public Greenhouse/Lever postings")
    collect.add_argument("--config", required=True)
    collect.add_argument("--out", required=True)
    collect.add_argument("--raw-dir", required=True)
    collect.add_argument("--limit-sources", type=int, default=0)
    collect.add_argument("--sleep", type=float, default=0.4)
    collect.set_defaults(func=collect_ats)

    serpapi = subparsers.add_parser("collect-serpapi", help="collect Google Jobs postings through SerpAPI")
    serpapi.add_argument("--config", required=True)
    serpapi.add_argument("--out", required=True)
    serpapi.add_argument("--raw-dir", required=True)
    serpapi.add_argument("--api-key-env", default="SERPAPI_KEY")
    serpapi.add_argument("--limit-queries", type=int, default=0)
    serpapi.add_argument("--skip-queries", type=int, default=0)
    serpapi.add_argument("--sleep", type=float, default=1.0)
    serpapi.add_argument("--stop-on-rate-limit", action=argparse.BooleanOptionalAction, default=True)
    _add_serpapi_rate_cli_args(serpapi)
    serpapi.set_defaults(func=collect_serpapi)

    plan_serpapi = subparsers.add_parser(
        "plan-serpapi-queries-llm",
        help="use the LLM to generate additional Industry 5.0 SerpAPI role phrases",
    )
    plan_serpapi.add_argument("--out", required=True)
    plan_serpapi.add_argument("--focus", choices=("nonstem", "balanced", "stem"), default="nonstem")
    plan_serpapi.add_argument("--count", type=int, default=24)
    plan_serpapi.add_argument("--pages", type=int, default=3)
    plan_serpapi.add_argument(
        "--prompt-note",
        default="",
        help="Extra instructions for the LLM query planner, such as role families or workstreams to emphasize.",
    )
    plan_serpapi.add_argument(
        "--locations-config",
        default=str(REPO_ROOT / "config" / "serpapi_queries.json"),
        help="Config file whose location list should be copied into the generated matrix.",
    )
    plan_serpapi.add_argument(
        "--seed-config",
        default="",
        help="Optional additional config whose role phrases should be treated as already used.",
    )
    _add_classifier_cli_args(plan_serpapi)
    plan_serpapi.set_defaults(func=plan_serpapi_queries_llm)

    import_cmd = subparsers.add_parser("import-csv", help="normalize a licensed/exported CSV")
    import_cmd.add_argument("--input", required=True)
    import_cmd.add_argument("--mapping", required=True)
    import_cmd.add_argument("--out", required=True)
    import_cmd.set_defaults(func=import_csv)

    linkedin_cmd = subparsers.add_parser("import-linkedin", help="normalize LinkedIn Kaggle CSV into canonical job rows")
    linkedin_cmd.add_argument("--input", default=str(REPO_ROOT / "data" / "linkedin-jobs" / "LinkedIn_RDB_three.csv"))
    linkedin_cmd.add_argument("--out", required=True)
    linkedin_cmd.add_argument("--audit-out", required=True)
    linkedin_cmd.add_argument("--screened-out")
    linkedin_cmd.add_argument("--final-out")
    linkedin_cmd.add_argument("--target-stem", type=int, default=500)
    linkedin_cmd.add_argument("--target-nonstem", type=int, default=500)
    linkedin_cmd.add_argument("--collection-date", default="")
    _add_classifier_cli_args(linkedin_cmd)
    _add_study_window_cli_args(linkedin_cmd)
    linkedin_cmd.set_defaults(func=import_linkedin)

    screen_cmd = subparsers.add_parser("screen", help="score, dedupe, and select quota candidates")
    screen_cmd.add_argument("--input", required=True)
    screen_cmd.add_argument("--screened-out", required=True)
    screen_cmd.add_argument("--final-out")
    screen_cmd.add_argument("--target-stem", type=int, default=500)
    screen_cmd.add_argument("--target-nonstem", type=int, default=500)
    _add_classifier_cli_args(screen_cmd)
    _add_study_window_cli_args(screen_cmd)
    screen_cmd.set_defaults(func=screen)

    merge_cmd = subparsers.add_parser("merge", help="merge and cross-source dedupe screened CSVs")
    merge_cmd.add_argument("--inputs", nargs="+", required=True)
    merge_cmd.add_argument("--out", required=True)
    _add_classifier_cli_args(merge_cmd)
    _add_study_window_cli_args(merge_cmd)
    merge_cmd.set_defaults(func=merge)

    select_cmd = subparsers.add_parser("select", help="select final quota candidates from a screened CSV")
    select_cmd.add_argument("--input", required=True)
    select_cmd.add_argument("--final-out", required=True)
    select_cmd.add_argument("--target-stem", type=int, default=500)
    select_cmd.add_argument("--target-nonstem", type=int, default=500)
    _add_study_window_cli_args(select_cmd)
    select_cmd.set_defaults(func=select)

    report_cmd = subparsers.add_parser("report", help="summarize a candidate or screened dataset")
    report_cmd.add_argument("--input", required=True)
    _add_study_window_cli_args(report_cmd)
    report_cmd.set_defaults(func=report)

    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    load_dotenv_files(default_dotenv_paths())
    parser = build_parser()
    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
