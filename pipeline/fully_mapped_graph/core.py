from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from scripts.industry5_esco_filter import keyword_dimension_scores
from scripts.job_pipeline import ClassifierConfig, score_record

csv.field_size_limit(50_000_000)

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE_ROOT = REPO_ROOT / "data" / "origin-source-data"
GRAPH_ROOT = REPO_ROOT / "data" / "fully-mapped-graph"

GRAPH_DB_NAME = "graph.sqlite"
GRAPH_JSON_NAME = "graph.json"
NODES_CSV_NAME = "nodes.csv"
EDGES_CSV_NAME = "edges.csv"
RUN_MANIFEST_NAME = "run_manifest.json"
MAPPING_COVERAGE_NAME = "mapping_coverage.json"
STRICT_JOB_INCLUDE_DECISION = "include_candidate"
STRICT_OCCUPATION_MIN_SCORE = 4

PROMPT_VERSION = "fully-mapped-graph-v1"
DEFAULT_MODEL = os.environ.get("INDUSTRY50_LLM_MODEL", "gpt-4o-mini").strip() or "gpt-4o-mini"
DEFAULT_BASE_URL = (
    os.environ.get("INDUSTRY50_LLM_BASE_URL", "https://api.openai.com/v1").strip().rstrip("/")
)
DEFAULT_TIMEOUT = float(os.environ.get("INDUSTRY50_LLM_TIMEOUT", "120"))

JOB_SOURCE_FILES = (
    ("ats", Path("job-postings/ats-scraper/ats_jobs_expanded_2026-05-24.csv")),
    ("serpapi", Path("job-postings/serpAPI/serpapi_jobs_all_deduped_2026-05-24.csv")),
    ("linkedin", Path("job-postings/linkedin-jobs/LinkedIn_RDB_three.csv")),
)

INPUT_FILES = {
    "esco_jsonld": Path("ESCO/esco-v1.2.1.json-ld"),
    "esco_essential": Path("ESCO/esco_essential.csv"),
    "coursera": Path("coursera-data-kaggle/courses_en.csv"),
    "profiles": Path("user_profiles/synthetic/profiles.jsonl"),
    "ats": JOB_SOURCE_FILES[0][1],
    "serpapi": JOB_SOURCE_FILES[1][1],
    "linkedin": JOB_SOURCE_FILES[2][1],
}

SKILL_PROMPTS = {
    "profile": """Extract 5-12 concrete skill phrases from the profile text.

Rules:
- Return only candidate-side skills, tools, methods, technologies, domain concepts, or certifications-adjacent technical competencies.
- Use short noun phrases.
- Do not invent skills not stated or strongly implied.
- Deduplicate aggressively.

Return strict JSON:
{"skill_phrases": ["...", "..."]}""",
    "job_posting": """Extract 6-18 concrete required skill phrases from the job posting.

Rules:
- Prefer technical, domain, tool, method, or standards phrases.
- Exclude generic soft skills, salary, location, benefits, and employer marketing.
- Use short noun phrases.

Return strict JSON:
{"skill_phrases": ["...", "..."]}""",
    "microcredential": """Extract 5-15 concrete taught skill phrases from the microcredential text.

Rules:
- Prefer teachable competencies, technologies, methods, and domain skills.
- Exclude marketing statements, outcomes fluff, and generic claims.
- Use short noun phrases.

Return strict JSON:
{"skill_phrases": ["...", "..."]}""",
}

OCCUPATION_PROMPT = """You map the source text to up to 3 ESCO occupations from the supplied candidates.

Rules:
- Choose only from the supplied candidate labels.
- Pick the closest adjacent ESCO occupation even if the source wording is newer or more specific.
- Use 0 only when no candidate is a plausible fit.
- Return at most 3 matches ranked best first.

Return strict JSON:
{"matches":[{"index":1,"confidence":"high","rationale":"..."},{"index":2,"confidence":"medium","rationale":"..."}]}"""

SKILL_MAPPING_PROMPT = """You map extracted skill phrases to ESCO skills using only the supplied candidates.

Rules:
- For each phrase, choose the best semantic ESCO match from its candidate list.
- Use index 0 when no candidate is a clear fit.
- Do not invent ESCO labels.
- Return one mapping per input phrase.

Return strict JSON:
{"mappings":[{"phrase":"...","index":1,"confidence":"high","rationale":"..."},{"phrase":"...","index":0,"confidence":"low","rationale":"..."}]}"""


@dataclass
class PipelineConfig:
    source_root: Path
    graph_root: Path
    graph_db: Path
    graph_json: Path
    nodes_csv: Path
    edges_csv: Path
    run_manifest: Path
    mapping_coverage: Path
    api_key: str
    model: str
    base_url: str
    timeout: float
    limit: int
    offset: int
    entity_type: str
    resume: bool


@dataclass
class CandidateEntry:
    uri: str
    label: str
    normalized: str
    tokens: Tuple[str, ...]


@dataclass
class CandidateIndex:
    entries: List[CandidateEntry]
    token_inv: Dict[str, List[int]]


def now_utc() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


def default_config(
    *,
    source_root: Path = SOURCE_ROOT,
    graph_root: Path = GRAPH_ROOT,
    limit: int = 0,
    offset: int = 0,
    entity_type: str = "all",
    resume: bool = True,
    model: str = DEFAULT_MODEL,
) -> PipelineConfig:
    load_dotenv_files([REPO_ROOT / ".env", Path.cwd() / ".env"])
    api_key = (
        os.environ.get("INDUSTRY50_OPENAI_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
        or ""
    ).strip()
    graph_root = graph_root.resolve()
    return PipelineConfig(
        source_root=source_root.resolve(),
        graph_root=graph_root,
        graph_db=graph_root / GRAPH_DB_NAME,
        graph_json=graph_root / GRAPH_JSON_NAME,
        nodes_csv=graph_root / NODES_CSV_NAME,
        edges_csv=graph_root / EDGES_CSV_NAME,
        run_manifest=graph_root / RUN_MANIFEST_NAME,
        mapping_coverage=graph_root / MAPPING_COVERAGE_NAME,
        api_key=api_key,
        model=model,
        base_url=DEFAULT_BASE_URL,
        timeout=DEFAULT_TIMEOUT,
        limit=limit,
        offset=offset,
        entity_type=entity_type,
        resume=resume,
    )


def load_dotenv_files(paths: Sequence[Path]) -> None:
    for path in paths:
        if not path or not path.is_file():
            continue
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if not key or key in os.environ:
                continue
            value = value.strip().strip("'").strip('"')
            os.environ[key] = value


def sha256_text(value: str) -> str:
    return hashlib.sha256((value or "").encode("utf-8")).hexdigest()


def sha256_file(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            hasher.update(chunk)
    return hasher.hexdigest()


def normalize_text(value: str) -> str:
    text = (value or "").strip().lower()
    text = re.sub(r"https?://\S+", " ", text)
    text = re.sub(r"[^\w\s]+", " ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def token_list(value: str) -> Tuple[str, ...]:
    return tuple(
        token
        for token in normalize_text(value).split()
        if len(token) >= 2 and token not in {"and", "for", "the", "with"}
    )


def shorten_text(value: str, limit: int) -> str:
    text = (value or "").strip()
    if len(text) <= limit:
        return text
    return text[: limit - 3].rstrip() + "..."


def stable_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def as_bool(value: Any) -> bool:
    return str(value).strip().lower() in {"1", "true", "yes", "y"}


def ensure_graph_root(config: PipelineConfig) -> None:
    config.graph_root.mkdir(parents=True, exist_ok=True)


def connect_db(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 30000")
    ensure_schema(conn)
    return conn


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS profiles (
          profile_id TEXT PRIMARY KEY,
          name TEXT,
          raw_text TEXT NOT NULL,
          stated_goal TEXT,
          llm_text TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          source_file TEXT NOT NULL,
          staged_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS job_postings (
          posting_id TEXT PRIMARY KEY,
          dedupe_key TEXT NOT NULL UNIQUE,
          source_type TEXT,
          canonical_url TEXT,
          title TEXT NOT NULL,
          employer TEXT,
          industry TEXT,
          location TEXT,
          country TEXT,
          region_group TEXT,
          posting_date TEXT,
          employment_type TEXT,
          seniority TEXT,
          department TEXT,
          llm_text TEXT NOT NULL,
          stem_nonstem_label TEXT,
          stem_nonstem_rationale TEXT,
          classification_method TEXT,
          human_centricity_score INTEGER NOT NULL DEFAULT 0,
          human_centricity_evidence TEXT,
          sustainability_score INTEGER NOT NULL DEFAULT 0,
          sustainability_evidence TEXT,
          resilience_score INTEGER NOT NULL DEFAULT 0,
          resilience_evidence TEXT,
          technology_score INTEGER NOT NULL DEFAULT 0,
          technology_evidence TEXT,
          industry_5_0_total_score INTEGER NOT NULL DEFAULT 0,
          industry_5_0_dimension_count INTEGER NOT NULL DEFAULT 0,
          include_exclude_decision TEXT NOT NULL DEFAULT '',
          inclusion_rationale TEXT,
          duplicate_group_id TEXT,
          review_status TEXT,
          industry5_strict_pass INTEGER NOT NULL DEFAULT 0,
          raw_source_json TEXT NOT NULL,
          sources_json TEXT NOT NULL,
          source_count INTEGER NOT NULL,
          content_hash TEXT NOT NULL,
          staged_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS microcredentials (
          microcredential_id TEXT PRIMARY KEY,
          source_url TEXT,
          name TEXT NOT NULL,
          category TEXT,
          what_you_learn TEXT,
          skills_text TEXT,
          language TEXT,
          instructors_json TEXT,
          content TEXT,
          llm_text TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          source_file TEXT NOT NULL,
          staged_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS esco_occupations (
          occupation_uri TEXT PRIMARY KEY,
          occupation_label TEXT NOT NULL,
          industry_5_0_total_score INTEGER NOT NULL DEFAULT 0,
          industry_5_0_dimension_count INTEGER NOT NULL DEFAULT 0,
          industry5_pass INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS esco_skills (
          skill_uri TEXT PRIMARY KEY,
          skill_label TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS occupation_skill_map (
          occupation_uri TEXT NOT NULL,
          skill_uri TEXT NOT NULL,
          occupation_label TEXT NOT NULL,
          skill_label TEXT NOT NULL,
          edge_type TEXT NOT NULL DEFAULT 'REQUIRES_ESSENTIAL_SKILL',
          PRIMARY KEY (occupation_uri, skill_uri)
        );

        CREATE TABLE IF NOT EXISTS profile_skill_map (
          profile_id TEXT NOT NULL,
          skill_phrase TEXT NOT NULL,
          matched_skill_uri TEXT,
          matched_skill_label TEXT,
          match_index INTEGER NOT NULL DEFAULT 0,
          confidence TEXT,
          rationale TEXT,
          candidate_labels_json TEXT NOT NULL,
          input_hash TEXT NOT NULL,
          prompt_version TEXT NOT NULL,
          model TEXT NOT NULL,
          PRIMARY KEY (profile_id, skill_phrase)
        );

        CREATE TABLE IF NOT EXISTS profile_occupation_map (
          profile_id TEXT NOT NULL,
          occupation_uri TEXT,
          occupation_label TEXT,
          rank INTEGER NOT NULL,
          is_primary INTEGER NOT NULL DEFAULT 0,
          confidence TEXT,
          rationale TEXT,
          candidate_labels_json TEXT NOT NULL,
          input_hash TEXT NOT NULL,
          prompt_version TEXT NOT NULL,
          model TEXT NOT NULL,
          PRIMARY KEY (profile_id, rank)
        );

        CREATE TABLE IF NOT EXISTS job_skill_map (
          posting_id TEXT NOT NULL,
          skill_phrase TEXT NOT NULL,
          matched_skill_uri TEXT,
          matched_skill_label TEXT,
          match_index INTEGER NOT NULL DEFAULT 0,
          confidence TEXT,
          rationale TEXT,
          candidate_labels_json TEXT NOT NULL,
          input_hash TEXT NOT NULL,
          prompt_version TEXT NOT NULL,
          model TEXT NOT NULL,
          PRIMARY KEY (posting_id, skill_phrase)
        );

        CREATE TABLE IF NOT EXISTS job_occupation_map (
          posting_id TEXT NOT NULL,
          occupation_uri TEXT,
          occupation_label TEXT,
          rank INTEGER NOT NULL,
          is_primary INTEGER NOT NULL DEFAULT 0,
          confidence TEXT,
          rationale TEXT,
          candidate_labels_json TEXT NOT NULL,
          input_hash TEXT NOT NULL,
          prompt_version TEXT NOT NULL,
          model TEXT NOT NULL,
          PRIMARY KEY (posting_id, rank)
        );

        CREATE TABLE IF NOT EXISTS course_skill_map (
          microcredential_id TEXT NOT NULL,
          skill_phrase TEXT NOT NULL,
          matched_skill_uri TEXT,
          matched_skill_label TEXT,
          match_index INTEGER NOT NULL DEFAULT 0,
          confidence TEXT,
          rationale TEXT,
          candidate_labels_json TEXT NOT NULL,
          input_hash TEXT NOT NULL,
          prompt_version TEXT NOT NULL,
          model TEXT NOT NULL,
          PRIMARY KEY (microcredential_id, skill_phrase)
        );

        CREATE TABLE IF NOT EXISTS llm_calls (
          call_id TEXT PRIMARY KEY,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          task_type TEXT NOT NULL,
          input_hash TEXT NOT NULL,
          prompt_version TEXT NOT NULL,
          model TEXT NOT NULL,
          request_json TEXT NOT NULL,
          response_json TEXT,
          response_status TEXT NOT NULL,
          error_text TEXT,
          created_at TEXT NOT NULL,
          UNIQUE (entity_type, entity_id, task_type, input_hash, prompt_version, model)
        );
        """
    )
    ensure_table_columns(
        conn,
        "job_postings",
        {
            "source_type": "TEXT",
            "industry": "TEXT",
            "country": "TEXT",
            "region_group": "TEXT",
            "posting_date": "TEXT",
            "employment_type": "TEXT",
            "seniority": "TEXT",
            "department": "TEXT",
            "stem_nonstem_label": "TEXT",
            "stem_nonstem_rationale": "TEXT",
            "classification_method": "TEXT",
            "human_centricity_score": "INTEGER NOT NULL DEFAULT 0",
            "human_centricity_evidence": "TEXT",
            "sustainability_score": "INTEGER NOT NULL DEFAULT 0",
            "sustainability_evidence": "TEXT",
            "resilience_score": "INTEGER NOT NULL DEFAULT 0",
            "resilience_evidence": "TEXT",
            "technology_score": "INTEGER NOT NULL DEFAULT 0",
            "technology_evidence": "TEXT",
            "industry_5_0_total_score": "INTEGER NOT NULL DEFAULT 0",
            "industry_5_0_dimension_count": "INTEGER NOT NULL DEFAULT 0",
            "include_exclude_decision": "TEXT NOT NULL DEFAULT ''",
            "inclusion_rationale": "TEXT",
            "duplicate_group_id": "TEXT",
            "review_status": "TEXT",
            "industry5_strict_pass": "INTEGER NOT NULL DEFAULT 0",
        },
    )
    ensure_table_columns(
        conn,
        "esco_occupations",
        {
            "industry_5_0_total_score": "INTEGER NOT NULL DEFAULT 0",
            "industry_5_0_dimension_count": "INTEGER NOT NULL DEFAULT 0",
            "industry5_pass": "INTEGER NOT NULL DEFAULT 0",
        },
    )
    rebuild_graph_views(conn)
    conn.commit()


def ensure_table_columns(
    conn: sqlite3.Connection,
    table_name: str,
    columns: Dict[str, str],
) -> None:
    existing = {
        str(row[1])
        for row in conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    }
    for column_name, definition in columns.items():
        if column_name in existing:
            continue
        conn.execute(
            f"ALTER TABLE {table_name} ADD COLUMN {column_name} {definition}"
        )


def rebuild_graph_views(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        DROP VIEW IF EXISTS graph_nodes;
        DROP VIEW IF EXISTS graph_edges;

        CREATE VIEW graph_nodes AS
        SELECT
          'profile:' || profile_id AS node_id,
          'profile' AS node_type,
          profile_id AS entity_id,
          NULL AS entity_uri,
          COALESCE(name, profile_id) AS label,
          COALESCE(stated_goal, '') AS subtitle,
          NULL AS industry5_pass,
          NULL AS industry5_strict_pass,
          NULL AS industry5_score,
          NULL AS include_exclude_decision
        FROM profiles
        UNION ALL
        SELECT
          'job_posting:' || posting_id AS node_id,
          'job_posting' AS node_type,
          posting_id AS entity_id,
          NULL AS entity_uri,
          title AS label,
          COALESCE(location, '') AS subtitle,
          NULL AS industry5_pass,
          industry5_strict_pass AS industry5_strict_pass,
          industry_5_0_total_score AS industry5_score,
          include_exclude_decision AS include_exclude_decision
        FROM job_postings
        WHERE industry5_strict_pass = 1
        UNION ALL
        SELECT
          'microcredential:' || microcredential_id AS node_id,
          'microcredential' AS node_type,
          microcredential_id AS entity_id,
          source_url AS entity_uri,
          name AS label,
          COALESCE(category, '') AS subtitle,
          NULL AS industry5_pass,
          NULL AS industry5_strict_pass,
          NULL AS industry5_score,
          NULL AS include_exclude_decision
        FROM microcredentials
        UNION ALL
        SELECT
          'esco_skill:' || skill_uri AS node_id,
          'esco_skill' AS node_type,
          skill_uri AS entity_id,
          skill_uri AS entity_uri,
          skill_label AS label,
          '' AS subtitle,
          NULL AS industry5_pass,
          NULL AS industry5_strict_pass,
          NULL AS industry5_score,
          NULL AS include_exclude_decision
        FROM esco_skills
        UNION ALL
        SELECT
          'esco_occupation:' || occupation_uri AS node_id,
          'esco_occupation' AS node_type,
          occupation_uri AS entity_id,
          occupation_uri AS entity_uri,
          occupation_label AS label,
          '' AS subtitle,
          CASE
            WHEN industry5_pass = 1 OR EXISTS (
              SELECT 1
              FROM job_occupation_map
              JOIN job_postings USING (posting_id)
              WHERE job_postings.industry5_strict_pass = 1
                AND job_occupation_map.occupation_uri = esco_occupations.occupation_uri
            ) THEN 1
            ELSE 0
          END AS industry5_pass,
          NULL AS industry5_strict_pass,
          industry_5_0_total_score AS industry5_score,
          NULL AS include_exclude_decision
        FROM esco_occupations;

        CREATE VIEW graph_edges AS
        SELECT
          'HAS_SKILL:' || profile_id || ':' || COALESCE(matched_skill_uri, skill_phrase) AS edge_id,
          'profile:' || profile_id AS source_node_id,
          'esco_skill:' || matched_skill_uri AS target_node_id,
          'HAS_SKILL' AS edge_type
        FROM profile_skill_map
        WHERE COALESCE(matched_skill_uri, '') <> ''
        UNION ALL
        SELECT
          'ALIGNS_TO_OCCUPATION:' || profile_id || ':' || COALESCE(occupation_uri, rank) AS edge_id,
          'profile:' || profile_id AS source_node_id,
          'esco_occupation:' || occupation_uri AS target_node_id,
          'ALIGNS_TO_OCCUPATION' AS edge_type
        FROM profile_occupation_map
        WHERE COALESCE(occupation_uri, '') <> ''
        UNION ALL
        SELECT
          'REQUIRES_SKILL:' || posting_id || ':' || COALESCE(matched_skill_uri, skill_phrase) AS edge_id,
          'job_posting:' || posting_id AS source_node_id,
          'esco_skill:' || matched_skill_uri AS target_node_id,
          'REQUIRES_SKILL' AS edge_type
        FROM job_skill_map
        JOIN job_postings USING (posting_id)
        WHERE COALESCE(matched_skill_uri, '') <> ''
          AND job_postings.industry5_strict_pass = 1
        UNION ALL
        SELECT
          'MAPS_TO_OCCUPATION:' || posting_id || ':' || COALESCE(occupation_uri, rank) AS edge_id,
          'job_posting:' || posting_id AS source_node_id,
          'esco_occupation:' || occupation_uri AS target_node_id,
          'MAPS_TO_OCCUPATION' AS edge_type
        FROM job_occupation_map
        JOIN job_postings USING (posting_id)
        WHERE COALESCE(occupation_uri, '') <> ''
          AND job_postings.industry5_strict_pass = 1
        UNION ALL
        SELECT
          'TEACHES_SKILL:' || microcredential_id || ':' || COALESCE(matched_skill_uri, skill_phrase) AS edge_id,
          'microcredential:' || microcredential_id AS source_node_id,
          'esco_skill:' || matched_skill_uri AS target_node_id,
          'TEACHES_SKILL' AS edge_type
        FROM course_skill_map
        WHERE COALESCE(matched_skill_uri, '') <> ''
        UNION ALL
        SELECT
          'REQUIRES_ESSENTIAL_SKILL:' || occupation_uri || ':' || skill_uri AS edge_id,
          'esco_occupation:' || occupation_uri AS source_node_id,
          'esco_skill:' || skill_uri AS target_node_id,
          'REQUIRES_ESSENTIAL_SKILL' AS edge_type
        FROM occupation_skill_map;
        """
    )


def build_candidate_index(rows: Iterable[Tuple[str, str]]) -> CandidateIndex:
    entries: List[CandidateEntry] = []
    token_inv: Dict[str, List[int]] = defaultdict(list)
    for uri, label in rows:
        normalized = normalize_text(label)
        if not normalized:
            continue
        tokens = token_list(normalized)
        entry = CandidateEntry(uri=uri, label=label, normalized=normalized, tokens=tokens)
        idx = len(entries)
        entries.append(entry)
        for token in set(tokens):
            token_inv[token].append(idx)
    return CandidateIndex(entries=entries, token_inv=dict(token_inv))


def retrieve_candidates(index: CandidateIndex, query: str, limit: int) -> List[CandidateEntry]:
    normalized = normalize_text(query)
    tokens = token_list(normalized)
    if not tokens and normalized:
        tokens = tuple(part for part in normalized.split() if part)
    scores: Dict[int, float] = defaultdict(float)
    for token in tokens:
        for idx in index.token_inv.get(token, []):
            scores[idx] += 3.0
    if normalized:
        for idx, entry in enumerate(index.entries):
            if normalized == entry.normalized:
                scores[idx] += 50.0
            elif normalized in entry.normalized or entry.normalized in normalized:
                scores[idx] += 10.0
    ranked = sorted(
        (
            (
                score + (len(set(tokens) & set(entry.tokens)) / max(len(tokens), 1)),
                entry.label.lower(),
                idx,
            )
            for idx, score in scores.items()
            for entry in [index.entries[idx]]
        ),
        reverse=True,
    )
    if not ranked:
        ranked = [
            (0.0, entry.label.lower(), idx)
            for idx, entry in enumerate(index.entries[:limit])
        ]
    chosen = [index.entries[idx] for _, _, idx in ranked[:limit]]
    if len(chosen) >= limit:
        return chosen
    seen = {entry.uri for entry in chosen}
    for entry in index.entries:
        if entry.uri in seen:
            continue
        chosen.append(entry)
        seen.add(entry.uri)
        if len(chosen) == limit:
            break
    return chosen


def canonical_input_path(config: PipelineConfig, key: str) -> Path:
    rel = INPUT_FILES[key]
    path = config.source_root / rel
    if not path.is_file():
        raise FileNotFoundError(f"Missing required input: {path}")
    return path


def stage_command(config: PipelineConfig) -> None:
    ensure_graph_root(config)
    with connect_db(config.graph_db) as conn:
        stage_esco(conn, config)
        stage_profiles(conn, config)
        stage_microcredentials(conn, config)
        stage_job_postings(conn, config)
        rebuild_graph_views(conn)
        conn.commit()


def stage_esco(conn: sqlite3.Connection, config: PipelineConfig) -> None:
    essential_path = canonical_input_path(config, "esco_essential")
    conn.execute("DELETE FROM occupation_skill_map")
    conn.execute("DELETE FROM esco_occupations")
    conn.execute("DELETE FROM esco_skills")

    occ_labels: Dict[str, Tuple[str, int, int, int]] = {}
    skill_labels: Dict[str, str] = {}
    edge_rows: List[Tuple[str, str, str, str]] = []
    with essential_path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            occupation_uri = (row.get("occupation_uri") or "").strip()
            skill_uri = (row.get("skill_uri") or "").strip()
            occupation_label = (row.get("occupation_label") or occupation_uri).strip()
            skill_label = (row.get("skill_label") or skill_uri).strip()
            if not occupation_uri or not skill_uri:
                continue
            if occupation_uri not in occ_labels:
                score_by_dimension = keyword_dimension_scores(occupation_label)
                total_score = sum(int(value or 0) for value in score_by_dimension.values())
                dimension_count = sum(1 for value in score_by_dimension.values() if int(value or 0) > 0)
                occ_labels[occupation_uri] = (
                    occupation_label,
                    total_score,
                    dimension_count,
                    1 if total_score >= STRICT_OCCUPATION_MIN_SCORE else 0,
                )
            skill_labels.setdefault(skill_uri, skill_label)
            edge_rows.append((occupation_uri, skill_uri, occupation_label, skill_label))

    conn.executemany(
        """
        INSERT INTO esco_occupations (
          occupation_uri, occupation_label, industry_5_0_total_score,
          industry_5_0_dimension_count, industry5_pass
        ) VALUES (?, ?, ?, ?, ?)
        """,
        sorted(
            (occupation_uri, *values)
            for occupation_uri, values in occ_labels.items()
        ),
    )
    conn.executemany(
        "INSERT INTO esco_skills (skill_uri, skill_label) VALUES (?, ?)",
        sorted(skill_labels.items()),
    )
    conn.executemany(
        """
        INSERT INTO occupation_skill_map (
          occupation_uri, skill_uri, occupation_label, skill_label
        ) VALUES (?, ?, ?, ?)
        """,
        edge_rows,
    )


def stage_profiles(conn: sqlite3.Connection, config: PipelineConfig) -> None:
    path = canonical_input_path(config, "profiles")
    conn.execute("DELETE FROM profiles")
    staged_at = now_utc()
    rows: List[Tuple[str, str, str, str, str, str, str]] = []
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if not line.strip():
                continue
            obj = json.loads(line)
            profile_id = str(obj.get("profile_id") or "").strip()
            raw_text = str(obj.get("raw_text") or "").strip()
            if not profile_id or not raw_text:
                continue
            name = str(obj.get("name") or "").strip()
            stated_goal = str(obj.get("stated_goal") or "").strip()
            llm_text = build_profile_llm_text(name=name, raw_text=raw_text, stated_goal=stated_goal)
            rows.append(
                (
                    profile_id,
                    name,
                    raw_text,
                    stated_goal,
                    llm_text,
                    sha256_text(llm_text),
                    to_repo_relative(path),
                    staged_at,
                )
            )
    conn.executemany(
        """
        INSERT INTO profiles (
          profile_id, name, raw_text, stated_goal, llm_text, content_hash, source_file, staged_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )


def stage_microcredentials(conn: sqlite3.Connection, config: PipelineConfig) -> None:
    path = canonical_input_path(config, "coursera")
    conn.execute("DELETE FROM microcredentials")
    staged_at = now_utc()
    rows: List[Tuple[str, str, str, str, str, str, str, str, str, str, str, str, str]] = []
    with path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            source_url = (row.get("url") or "").strip()
            name = (row.get("name") or "").strip()
            if not name:
                continue
            microcredential_id = stable_id("course", source_url or name)
            category = (row.get("category") or "").strip()
            what_you_learn = (row.get("what_you_learn") or "").strip()
            skills_text = (row.get("skills") or "").strip()
            language = (row.get("language") or "").strip()
            instructors = (row.get("instructors") or "").strip()
            content = (row.get("content") or "").strip()
            llm_text = build_course_llm_text(
                name=name,
                category=category,
                what_you_learn=what_you_learn,
                skills_text=skills_text,
                content=content,
            )
            rows.append(
                (
                    microcredential_id,
                    source_url,
                    name,
                    category,
                    what_you_learn,
                    skills_text,
                    language,
                    instructors,
                    content,
                    llm_text,
                    sha256_text(llm_text),
                    to_repo_relative(path),
                    staged_at,
                )
            )
    conn.executemany(
        """
        INSERT INTO microcredentials (
          microcredential_id, source_url, name, category, what_you_learn, skills_text, language,
          instructors_json, content, llm_text, content_hash, source_file, staged_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )


def stage_job_postings(conn: sqlite3.Connection, config: PipelineConfig) -> None:
    conn.execute("DELETE FROM job_postings")
    staged_at = now_utc()
    classifier = ClassifierConfig(
        mode="glossary",
        api_key="",
        base_url=config.base_url,
        model=config.model,
        timeout=config.timeout,
    )
    deduped: Dict[str, Dict[str, Any]] = {}
    for source_key, rel_path in JOB_SOURCE_FILES:
        path = config.source_root / rel_path
        if not path.is_file():
            raise FileNotFoundError(f"Missing required input: {path}")
        with path.open(newline="", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            for raw_row in reader:
                canonical = normalize_job_row(raw_row, source_key, classifier)
                if not canonical["title"] or not canonical["llm_text"]:
                    continue
                key = canonical["dedupe_key"]
                existing = deduped.get(key)
                source_note = {
                    "source_key": source_key,
                    "source_file": to_repo_relative(path),
                    "source_record_id": canonical["source_record_id"],
                    "source_url": canonical["source_url"],
                    "include_exclude_decision": canonical["include_exclude_decision"],
                    "industry5_strict_pass": canonical["industry5_strict_pass"],
                }
                if not existing:
                    deduped[key] = {
                        **canonical,
                        "sources": [source_note],
                    }
                    continue
                existing["sources"].append(source_note)
                merge_job_candidate(existing, canonical)

    rows: List[Tuple[Any, ...]] = []
    for item in deduped.values():
        posting_id = stable_id("job", item["dedupe_key"])
        sources_json = stable_json(item["sources"])
        raw_source_json = stable_json(
            {
                "source_type": item["source_type"],
                "title": item["title"],
                "canonical_url": item["canonical_url"],
                "source_url": item["source_url"],
                "source_record_id": item["source_record_id"],
                "posting_date": item["posting_date"],
                "include_exclude_decision": item["include_exclude_decision"],
            }
        )
        rows.append(
            (
                posting_id,
                item["dedupe_key"],
                item["source_type"],
                item["canonical_url"],
                item["title"],
                item["employer"],
                item["industry"],
                item["location"],
                item["country"],
                item["region_group"],
                item["posting_date"],
                item["employment_type"],
                item["seniority"],
                item["department"],
                item["llm_text"],
                item["stem_nonstem_label"],
                item["stem_nonstem_rationale"],
                item["classification_method"],
                safe_int(item["human_centricity_score"]),
                item["human_centricity_evidence"],
                safe_int(item["sustainability_score"]),
                item["sustainability_evidence"],
                safe_int(item["resilience_score"]),
                item["resilience_evidence"],
                safe_int(item["technology_score"]),
                item["technology_evidence"],
                safe_int(item["industry_5_0_total_score"]),
                safe_int(item["industry_5_0_dimension_count"]),
                item["include_exclude_decision"],
                item["inclusion_rationale"],
                item["duplicate_group_id"],
                item["review_status"],
                safe_int(item["industry5_strict_pass"]),
                raw_source_json,
                sources_json,
                len(item["sources"]),
                sha256_text(item["llm_text"]),
                staged_at,
            )
        )
    conn.executemany(
        """
        INSERT INTO job_postings (
          posting_id, dedupe_key, source_type, canonical_url, title, employer, industry, location,
          country, region_group, posting_date, employment_type, seniority, department, llm_text,
          stem_nonstem_label, stem_nonstem_rationale, classification_method,
          human_centricity_score, human_centricity_evidence,
          sustainability_score, sustainability_evidence,
          resilience_score, resilience_evidence,
          technology_score, technology_evidence,
          industry_5_0_total_score, industry_5_0_dimension_count,
          include_exclude_decision, inclusion_rationale, duplicate_group_id, review_status,
          industry5_strict_pass, raw_source_json, sources_json, source_count, content_hash, staged_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )


def normalize_job_row(
    row: Dict[str, str],
    source_key: str,
    classifier: Optional[ClassifierConfig] = None,
) -> Dict[str, Any]:
    classifier = classifier or ClassifierConfig(
        mode="glossary",
        api_key="",
        base_url=DEFAULT_BASE_URL,
        model=DEFAULT_MODEL,
        timeout=DEFAULT_TIMEOUT,
    )
    if source_key == "linkedin":
        title = (row.get("title") or "").strip()
        employer = (row.get("company_id") or "").strip()
        location = (row.get("job_location") or "").strip()
        canonical_url = ""
        source_url = ""
        source_record_id = (row.get("job_id") or "").strip()
        description = (row.get("description") or "").strip()
        industry = ""
        country = ""
        region_group = ""
        posting_date = ""
        employment_type = (row.get("work_type") or "").strip()
        seniority = (row.get("level") or "").strip()
        department = (row.get("job_domain") or "").strip()
        llm_text = build_job_llm_text(
            title=title,
            employer=employer,
            location=location,
            summary="",
            responsibilities="",
            qualifications="",
            skills_text="",
            posting_text=description,
        )
        screen_source = {
            "job_title": title,
            "employer": employer,
            "industry": industry,
            "location": location,
            "country": country,
            "region_group": region_group,
            "posting_date": posting_date,
            "employment_type": employment_type,
            "seniority": seniority,
            "department": department,
            "job_summary": "",
            "responsibilities_text": "",
            "qualifications_text": "",
            "skills_text": "",
            "certifications_text": "",
            "posting_text": description,
        }
    else:
        title = (row.get("job_title") or "").strip()
        employer = (row.get("employer") or "").strip()
        industry = (row.get("industry") or "").strip()
        location = (row.get("location") or "").strip()
        country = (row.get("country") or "").strip()
        region_group = (row.get("region_group") or "").strip()
        posting_date = (row.get("posting_date") or "").strip()
        employment_type = (row.get("employment_type") or "").strip()
        seniority = (row.get("seniority") or "").strip()
        department = (row.get("department") or "").strip()
        canonical_url = (row.get("canonical_url") or "").strip()
        source_url = (row.get("source_url") or "").strip()
        source_record_id = (row.get("source_record_id") or row.get("candidate_id") or "").strip()
        job_summary = (row.get("job_summary") or "").strip()
        responsibilities = (row.get("responsibilities_text") or "").strip()
        qualifications = (row.get("qualifications_text") or "").strip()
        skills_text = (row.get("skills_text") or "").strip()
        posting_text = (row.get("posting_text") or "").strip()
        llm_text = build_job_llm_text(
            title=title,
            employer=employer,
            location=location,
            summary=job_summary,
            responsibilities=responsibilities,
            qualifications=qualifications,
            skills_text=skills_text,
            posting_text=posting_text,
        )
        screen_source = {
            "job_title": title,
            "employer": employer,
            "industry": industry,
            "location": location,
            "country": country,
            "region_group": region_group,
            "posting_date": posting_date,
            "employment_type": employment_type,
            "seniority": seniority,
            "department": department,
            "job_summary": job_summary,
            "responsibilities_text": responsibilities,
            "qualifications_text": qualifications,
            "skills_text": skills_text,
            "certifications_text": (row.get("certifications_text") or "").strip(),
            "posting_text": posting_text,
            "stem_nonstem_label": (row.get("stem_nonstem_label") or "").strip(),
            "stem_nonstem_rationale": (row.get("stem_nonstem_rationale") or "").strip(),
            "classification_method": (row.get("classification_method") or "").strip(),
            "human_centricity_score": row.get("human_centricity_score") or 0,
            "human_centricity_evidence": (row.get("human_centricity_evidence") or "").strip(),
            "sustainability_score": row.get("sustainability_score") or 0,
            "sustainability_evidence": (row.get("sustainability_evidence") or "").strip(),
            "resilience_score": row.get("resilience_score") or 0,
            "resilience_evidence": (row.get("resilience_evidence") or "").strip(),
            "technology_score": row.get("technology_score") or 0,
            "technology_evidence": (row.get("technology_evidence") or "").strip(),
            "industry_5_0_total_score": row.get("industry_5_0_total_score") or 0,
            "industry_5_0_dimension_count": row.get("industry_5_0_dimension_count") or 0,
            "include_exclude_decision": (row.get("include_exclude_decision") or "").strip(),
            "inclusion_rationale": (row.get("inclusion_rationale") or "").strip(),
            "duplicate_group_id": (row.get("duplicate_group_id") or "").strip(),
            "review_status": (row.get("review_status") or "").strip(),
        }

    screened = screen_job_row(screen_source, classifier)

    dedupe_key = build_job_dedupe_key(
        canonical_url=canonical_url,
        title=title,
        employer=employer,
        location=location,
        llm_text=llm_text,
    )
    return {
        "source_type": row.get("source_type", source_key) or source_key,
        "title": title,
        "employer": employer,
        "industry": industry,
        "location": location,
        "country": country,
        "region_group": screened.get("region_group", region_group) or region_group,
        "posting_date": screened.get("posting_date", posting_date) or posting_date,
        "employment_type": employment_type,
        "seniority": seniority,
        "department": department,
        "canonical_url": canonical_url,
        "source_url": source_url,
        "source_record_id": source_record_id,
        "llm_text": llm_text,
        "dedupe_key": dedupe_key,
        "stem_nonstem_label": (screened.get("stem_nonstem_label") or "").strip(),
        "stem_nonstem_rationale": (screened.get("stem_nonstem_rationale") or "").strip(),
        "classification_method": (screened.get("classification_method") or "").strip(),
        "human_centricity_score": safe_int(screened.get("human_centricity_score")),
        "human_centricity_evidence": (screened.get("human_centricity_evidence") or "").strip(),
        "sustainability_score": safe_int(screened.get("sustainability_score")),
        "sustainability_evidence": (screened.get("sustainability_evidence") or "").strip(),
        "resilience_score": safe_int(screened.get("resilience_score")),
        "resilience_evidence": (screened.get("resilience_evidence") or "").strip(),
        "technology_score": safe_int(screened.get("technology_score")),
        "technology_evidence": (screened.get("technology_evidence") or "").strip(),
        "industry_5_0_total_score": safe_int(screened.get("industry_5_0_total_score")),
        "industry_5_0_dimension_count": safe_int(screened.get("industry_5_0_dimension_count")),
        "include_exclude_decision": (screened.get("include_exclude_decision") or "").strip(),
        "inclusion_rationale": (screened.get("inclusion_rationale") or "").strip(),
        "duplicate_group_id": (screened.get("duplicate_group_id") or "").strip(),
        "review_status": (screened.get("review_status") or "").strip(),
        "industry5_strict_pass": 1
        if (screened.get("include_exclude_decision") or "").strip() == STRICT_JOB_INCLUDE_DECISION
        else 0,
    }


def screen_job_row(
    row: Dict[str, Any],
    classifier: ClassifierConfig,
) -> Dict[str, Any]:
    existing_decision = str(row.get("include_exclude_decision") or "").strip()
    existing_total = str(row.get("industry_5_0_total_score") or "").strip()
    existing_dimension_count = str(row.get("industry_5_0_dimension_count") or "").strip()
    if existing_decision and existing_total and existing_dimension_count:
        scored = dict(row)
        scored["industry_5_0_total_score"] = safe_int(scored.get("industry_5_0_total_score"))
        scored["industry_5_0_dimension_count"] = safe_int(scored.get("industry_5_0_dimension_count"))
        return scored
    return score_record(dict(row), classifier=classifier)


def merge_job_candidate(existing: Dict[str, Any], incoming: Dict[str, Any]) -> None:
    incoming_better = job_candidate_preference(incoming) > job_candidate_preference(existing)
    for field, value in incoming.items():
        if field == "sources":
            continue
        if field == "llm_text":
            if len(str(value or "")) > len(str(existing.get(field) or "")):
                existing[field] = value
            continue
        if incoming_better or not existing.get(field):
            existing[field] = value


def job_candidate_preference(row: Dict[str, Any]) -> Tuple[int, int, int, int]:
    return (
        safe_int(row.get("industry5_strict_pass")),
        safe_int(row.get("industry_5_0_total_score")),
        1 if str(row.get("posting_date") or "").strip() else 0,
        len(str(row.get("llm_text") or "")),
    )


def build_profile_llm_text(*, name: str, raw_text: str, stated_goal: str) -> str:
    parts = []
    if name:
        parts.append(f"Name:\n{name}")
    if stated_goal:
        parts.append(f"Stated goal:\n{stated_goal}")
    parts.append(f"Profile text:\n{raw_text}")
    return "\n\n".join(parts)


def build_course_llm_text(
    *,
    name: str,
    category: str,
    what_you_learn: str,
    skills_text: str,
    content: str,
) -> str:
    parts = [f"Course title:\n{name}"]
    if category:
        parts.append(f"Category:\n{category}")
    if what_you_learn:
        parts.append(f"What you learn:\n{what_you_learn}")
    if skills_text:
        parts.append(f"Declared skills:\n{skills_text}")
    if content:
        parts.append(f"Course content:\n{shorten_text(content, 6000)}")
    return "\n\n".join(parts)


def build_job_llm_text(
    *,
    title: str,
    employer: str,
    location: str,
    summary: str,
    responsibilities: str,
    qualifications: str,
    skills_text: str,
    posting_text: str,
) -> str:
    parts = [f"Job title:\n{title}"]
    if employer:
        parts.append(f"Employer:\n{employer}")
    if location:
        parts.append(f"Location:\n{location}")
    if summary:
        parts.append(f"Summary:\n{shorten_text(summary, 1500)}")
    if responsibilities:
        parts.append(f"Responsibilities:\n{shorten_text(responsibilities, 1800)}")
    if qualifications:
        parts.append(f"Qualifications:\n{shorten_text(qualifications, 1800)}")
    if skills_text:
        parts.append(f"Skills text:\n{shorten_text(skills_text, 1500)}")
    if posting_text and not any((summary, responsibilities, qualifications, skills_text)):
        parts.append(f"Posting text:\n{shorten_text(posting_text, 6000)}")
    return "\n\n".join(part for part in parts if part.strip())


def build_job_dedupe_key(
    *,
    canonical_url: str,
    title: str,
    employer: str,
    location: str,
    llm_text: str,
) -> str:
    if canonical_url:
        return f"url:{canonical_url.strip().lower()}"
    body_hash = sha256_text(normalize_text(llm_text))
    return "|".join(
        [
            "text",
            normalize_text(title),
            normalize_text(employer),
            normalize_text(location),
            body_hash,
        ]
    )


def stable_id(prefix: str, raw: str) -> str:
    return f"{prefix}-{hashlib.sha1((raw or '').encode('utf-8')).hexdigest()[:16]}"


def selected_entities(config: PipelineConfig) -> Tuple[bool, bool, bool]:
    entity = config.entity_type
    if entity == "all":
        return True, True, True
    return entity == "profiles", entity == "jobs", entity == "courses"


def map_command(config: PipelineConfig) -> None:
    if not config.api_key:
        raise RuntimeError("OPENAI_API_KEY or INDUSTRY50_OPENAI_API_KEY is required for map/run")
    with connect_db(config.graph_db) as conn:
        occupation_index, skill_index = load_candidate_indices(conn)
        do_profiles, do_jobs, do_courses = selected_entities(config)
        if do_profiles:
            map_profiles(conn, config, occupation_index, skill_index)
        if do_jobs:
            map_jobs(conn, config, occupation_index, skill_index)
        if do_courses:
            map_courses(conn, config, skill_index)
        rebuild_graph_views(conn)
        conn.commit()


def load_candidate_indices(conn: sqlite3.Connection) -> Tuple[CandidateIndex, CandidateIndex]:
    occupation_rows = conn.execute(
        "SELECT occupation_uri, occupation_label FROM esco_occupations ORDER BY occupation_label"
    ).fetchall()
    skill_rows = conn.execute(
        "SELECT skill_uri, skill_label FROM esco_skills ORDER BY skill_label"
    ).fetchall()
    return (
        build_candidate_index((row["occupation_uri"], row["occupation_label"]) for row in occupation_rows),
        build_candidate_index((row["skill_uri"], row["skill_label"]) for row in skill_rows),
    )


def map_profiles(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    occupation_index: CandidateIndex,
    skill_index: CandidateIndex,
) -> None:
    rows = conn.execute(
        "SELECT * FROM profiles ORDER BY profile_id LIMIT ? OFFSET ?",
        (-1 if config.limit <= 0 else config.limit, max(0, config.offset)),
    ).fetchall()
    total = len(rows)
    print(f"[map] profiles: processing {total} rows", flush=True)
    for idx, row in enumerate(rows, start=1):
        entity_id = row["profile_id"]
        try:
            extracted = extract_skill_phrases(
                conn=conn,
                config=config,
                entity_type="profile",
                entity_id=entity_id,
                task_type="extract_skills",
                prompt=SKILL_PROMPTS["profile"],
                source_text=row["llm_text"],
            )
            conn.commit()
        except Exception as exc:
            conn.rollback()
            handle_mapping_stage_error("profiles", entity_id, "extract_skills", exc)
            continue
        try:
            write_profile_skill_map(conn, config, entity_id, extracted, skill_index)
            conn.commit()
        except Exception as exc:
            conn.rollback()
            handle_mapping_stage_error("profiles", entity_id, "map_skills", exc)
            continue
        try:
            write_profile_occupation_map(
                conn,
                config,
                entity_id,
                row["llm_text"],
                occupation_index,
            )
            conn.commit()
        except Exception as exc:
            conn.rollback()
            handle_mapping_stage_error("profiles", entity_id, "map_occupations", exc)
            continue
        log_mapping_progress("profiles", idx, total, entity_id)


def map_jobs(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    occupation_index: CandidateIndex,
    skill_index: CandidateIndex,
) -> None:
    rows = conn.execute(
        """
        SELECT *
        FROM job_postings
        WHERE industry5_strict_pass = 1
        ORDER BY posting_id
        LIMIT ? OFFSET ?
        """,
        (-1 if config.limit <= 0 else config.limit, max(0, config.offset)),
    ).fetchall()
    total = len(rows)
    print(f"[map] job postings: processing {total} rows", flush=True)
    for idx, row in enumerate(rows, start=1):
        entity_id = row["posting_id"]
        try:
            extracted = extract_skill_phrases(
                conn=conn,
                config=config,
                entity_type="job_posting",
                entity_id=entity_id,
                task_type="extract_skills",
                prompt=SKILL_PROMPTS["job_posting"],
                source_text=row["llm_text"],
            )
            conn.commit()
        except Exception as exc:
            conn.rollback()
            handle_mapping_stage_error("job postings", entity_id, "extract_skills", exc)
            continue
        try:
            write_job_skill_map(conn, config, entity_id, extracted, skill_index)
            conn.commit()
        except Exception as exc:
            conn.rollback()
            handle_mapping_stage_error("job postings", entity_id, "map_skills", exc)
            continue
        try:
            write_job_occupation_map(
                conn,
                config,
                entity_id,
                row["llm_text"],
                occupation_index,
            )
            conn.commit()
        except Exception as exc:
            conn.rollback()
            handle_mapping_stage_error("job postings", entity_id, "map_occupations", exc)
            continue
        log_mapping_progress("job postings", idx, total, entity_id)


def map_courses(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    skill_index: CandidateIndex,
) -> None:
    rows = conn.execute(
        "SELECT * FROM microcredentials ORDER BY microcredential_id LIMIT ? OFFSET ?",
        (-1 if config.limit <= 0 else config.limit, max(0, config.offset)),
    ).fetchall()
    total = len(rows)
    print(f"[map] microcredentials: processing {total} rows", flush=True)
    for idx, row in enumerate(rows, start=1):
        entity_id = row["microcredential_id"]
        try:
            extracted = extract_skill_phrases(
                conn=conn,
                config=config,
                entity_type="microcredential",
                entity_id=entity_id,
                task_type="extract_skills",
                prompt=SKILL_PROMPTS["microcredential"],
                source_text=row["llm_text"],
            )
            conn.commit()
        except Exception as exc:
            conn.rollback()
            handle_mapping_stage_error(
                "microcredentials",
                entity_id,
                "extract_skills",
                exc,
            )
            continue
        try:
            write_course_skill_map(conn, config, entity_id, extracted, skill_index)
            conn.commit()
        except Exception as exc:
            conn.rollback()
            handle_mapping_stage_error(
                "microcredentials",
                entity_id,
                "map_skills",
                exc,
            )
            continue
        log_mapping_progress("microcredentials", idx, total, entity_id)


def extract_skill_phrases(
    *,
    conn: sqlite3.Connection,
    config: PipelineConfig,
    entity_type: str,
    entity_id: str,
    task_type: str,
    prompt: str,
    source_text: str,
) -> List[str]:
    payload = llm_json_call(
        conn=conn,
        config=config,
        entity_type=entity_type,
        entity_id=entity_id,
        task_type=task_type,
        system_prompt=prompt,
        user_payload=source_text,
    )
    values = payload.get("skill_phrases") or []
    if not isinstance(values, list):
        return []
    phrases: List[str] = []
    seen = set()
    for item in values:
        phrase = " ".join(str(item).strip().split())
        if not phrase or phrase.lower() in seen:
            continue
        seen.add(phrase.lower())
        phrases.append(phrase)
    return phrases


def write_profile_skill_map(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    profile_id: str,
    skill_phrases: List[str],
    skill_index: CandidateIndex,
) -> None:
    mappings = map_skill_phrases(
        conn=conn,
        config=config,
        entity_type="profile",
        entity_id=profile_id,
        skill_phrases=skill_phrases,
        skill_index=skill_index,
    )
    conn.execute("DELETE FROM profile_skill_map WHERE profile_id = ?", (profile_id,))
    conn.executemany(
        """
        INSERT INTO profile_skill_map (
          profile_id, skill_phrase, matched_skill_uri, matched_skill_label, match_index,
          confidence, rationale, candidate_labels_json, input_hash, prompt_version, model
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                profile_id,
                item["skill_phrase"],
                item["matched_skill_uri"],
                item["matched_skill_label"],
                item["match_index"],
                item["confidence"],
                item["rationale"],
                stable_json(item["candidate_labels"]),
                item["input_hash"],
                PROMPT_VERSION,
                config.model,
            )
            for item in mappings
        ],
    )


def write_job_skill_map(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    posting_id: str,
    skill_phrases: List[str],
    skill_index: CandidateIndex,
) -> None:
    mappings = map_skill_phrases(
        conn=conn,
        config=config,
        entity_type="job_posting",
        entity_id=posting_id,
        skill_phrases=skill_phrases,
        skill_index=skill_index,
    )
    conn.execute("DELETE FROM job_skill_map WHERE posting_id = ?", (posting_id,))
    conn.executemany(
        """
        INSERT INTO job_skill_map (
          posting_id, skill_phrase, matched_skill_uri, matched_skill_label, match_index,
          confidence, rationale, candidate_labels_json, input_hash, prompt_version, model
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                posting_id,
                item["skill_phrase"],
                item["matched_skill_uri"],
                item["matched_skill_label"],
                item["match_index"],
                item["confidence"],
                item["rationale"],
                stable_json(item["candidate_labels"]),
                item["input_hash"],
                PROMPT_VERSION,
                config.model,
            )
            for item in mappings
        ],
    )


def write_course_skill_map(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    microcredential_id: str,
    skill_phrases: List[str],
    skill_index: CandidateIndex,
) -> None:
    mappings = map_skill_phrases(
        conn=conn,
        config=config,
        entity_type="microcredential",
        entity_id=microcredential_id,
        skill_phrases=skill_phrases,
        skill_index=skill_index,
    )
    conn.execute("DELETE FROM course_skill_map WHERE microcredential_id = ?", (microcredential_id,))
    conn.executemany(
        """
        INSERT INTO course_skill_map (
          microcredential_id, skill_phrase, matched_skill_uri, matched_skill_label, match_index,
          confidence, rationale, candidate_labels_json, input_hash, prompt_version, model
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                microcredential_id,
                item["skill_phrase"],
                item["matched_skill_uri"],
                item["matched_skill_label"],
                item["match_index"],
                item["confidence"],
                item["rationale"],
                stable_json(item["candidate_labels"]),
                item["input_hash"],
                PROMPT_VERSION,
                config.model,
            )
            for item in mappings
        ],
    )


def write_profile_occupation_map(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    profile_id: str,
    source_text: str,
    occupation_index: CandidateIndex,
) -> None:
    matches = map_occupations(
        conn=conn,
        config=config,
        entity_type="profile",
        entity_id=profile_id,
        source_text=source_text,
        occupation_index=occupation_index,
    )
    conn.execute("DELETE FROM profile_occupation_map WHERE profile_id = ?", (profile_id,))
    conn.executemany(
        """
        INSERT INTO profile_occupation_map (
          profile_id, occupation_uri, occupation_label, rank, is_primary, confidence,
          rationale, candidate_labels_json, input_hash, prompt_version, model
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                profile_id,
                item["occupation_uri"],
                item["occupation_label"],
                item["rank"],
                1 if item["rank"] == 1 else 0,
                item["confidence"],
                item["rationale"],
                stable_json(item["candidate_labels"]),
                item["input_hash"],
                PROMPT_VERSION,
                config.model,
            )
            for item in matches
        ],
    )


def write_job_occupation_map(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    posting_id: str,
    source_text: str,
    occupation_index: CandidateIndex,
) -> None:
    matches = map_occupations(
        conn=conn,
        config=config,
        entity_type="job_posting",
        entity_id=posting_id,
        source_text=source_text,
        occupation_index=occupation_index,
    )
    conn.execute("DELETE FROM job_occupation_map WHERE posting_id = ?", (posting_id,))
    conn.executemany(
        """
        INSERT INTO job_occupation_map (
          posting_id, occupation_uri, occupation_label, rank, is_primary, confidence,
          rationale, candidate_labels_json, input_hash, prompt_version, model
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                posting_id,
                item["occupation_uri"],
                item["occupation_label"],
                item["rank"],
                1 if item["rank"] == 1 else 0,
                item["confidence"],
                item["rationale"],
                stable_json(item["candidate_labels"]),
                item["input_hash"],
                PROMPT_VERSION,
                config.model,
            )
            for item in matches
        ],
    )


def map_occupations(
    *,
    conn: sqlite3.Connection,
    config: PipelineConfig,
    entity_type: str,
    entity_id: str,
    source_text: str,
    occupation_index: CandidateIndex,
) -> List[Dict[str, Any]]:
    candidates = retrieve_candidates(occupation_index, source_text, 10)
    candidate_labels = [candidate.label for candidate in candidates]
    user_payload = {
        "source_text": shorten_text(source_text, 8000),
        "candidates": [
            {"index": idx + 1, "label": candidate.label, "uri": candidate.uri}
            for idx, candidate in enumerate(candidates)
        ],
    }
    payload = llm_json_call(
        conn=conn,
        config=config,
        entity_type=entity_type,
        entity_id=entity_id,
        task_type="map_occupations",
        system_prompt=OCCUPATION_PROMPT,
        user_payload=stable_json(user_payload),
    )
    output: List[Dict[str, Any]] = []
    seen_uris = set()
    for rank, item in enumerate(payload.get("matches") or [], start=1):
        if not isinstance(item, dict):
            continue
        idx = safe_int(item.get("index"))
        if idx <= 0 or idx > len(candidates):
            continue
        candidate = candidates[idx - 1]
        if candidate.uri in seen_uris:
            continue
        seen_uris.add(candidate.uri)
        output.append(
            {
                "occupation_uri": candidate.uri,
                "occupation_label": candidate.label,
                "rank": rank,
                "confidence": safe_choice(item.get("confidence"), {"high", "medium", "low"}),
                "rationale": str(item.get("rationale") or "").strip(),
                "candidate_labels": candidate_labels,
                "input_hash": sha256_text(stable_json(user_payload)),
            }
        )
        if len(output) == 3:
            break
    return output


def map_skill_phrases(
    *,
    conn: sqlite3.Connection,
    config: PipelineConfig,
    entity_type: str,
    entity_id: str,
    skill_phrases: List[str],
    skill_index: CandidateIndex,
) -> List[Dict[str, Any]]:
    candidate_bundle = []
    phrase_candidates: Dict[str, List[CandidateEntry]] = {}
    for phrase in skill_phrases:
        candidates = retrieve_candidates(skill_index, phrase, 8)
        phrase_candidates[phrase] = candidates
        candidate_bundle.append(
            {
                "phrase": phrase,
                "candidates": [
                    {"index": idx + 1, "label": candidate.label, "uri": candidate.uri}
                    for idx, candidate in enumerate(candidates)
                ],
            }
        )
    user_payload = {"phrases": candidate_bundle}
    payload = llm_json_call(
        conn=conn,
        config=config,
        entity_type=entity_type,
        entity_id=entity_id,
        task_type="map_skills",
        system_prompt=SKILL_MAPPING_PROMPT,
        user_payload=stable_json(user_payload),
    )
    mapped_by_phrase: Dict[str, Dict[str, Any]] = {}
    for item in payload.get("mappings") or []:
        if not isinstance(item, dict):
            continue
        phrase = str(item.get("phrase") or "").strip()
        if not phrase or phrase not in phrase_candidates:
            continue
        idx = safe_int(item.get("index"))
        candidate_labels = [candidate.label for candidate in phrase_candidates[phrase]]
        candidate = None
        if 1 <= idx <= len(phrase_candidates[phrase]):
            candidate = phrase_candidates[phrase][idx - 1]
        mapped_by_phrase[phrase] = {
            "skill_phrase": phrase,
            "matched_skill_uri": candidate.uri if candidate else "",
            "matched_skill_label": candidate.label if candidate else "",
            "match_index": idx if candidate else 0,
            "confidence": safe_choice(item.get("confidence"), {"high", "medium", "low"}),
            "rationale": str(item.get("rationale") or "").strip(),
            "candidate_labels": candidate_labels,
            "input_hash": sha256_text(stable_json(user_payload)),
        }
    output = []
    for phrase in skill_phrases:
        if phrase in mapped_by_phrase:
            output.append(mapped_by_phrase[phrase])
            continue
        output.append(
            {
                "skill_phrase": phrase,
                "matched_skill_uri": "",
                "matched_skill_label": "",
                "match_index": 0,
                "confidence": "low",
                "rationale": "No mapping returned",
                "candidate_labels": [candidate.label for candidate in phrase_candidates[phrase]],
                "input_hash": sha256_text(stable_json(user_payload)),
            }
        )
    return output


def llm_json_call(
    *,
    conn: sqlite3.Connection,
    config: PipelineConfig,
    entity_type: str,
    entity_id: str,
    task_type: str,
    system_prompt: str,
    user_payload: str,
) -> Dict[str, Any]:
    request_payload = {
        "model": config.model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_payload},
        ],
        "temperature": 0,
        "response_format": {"type": "json_object"},
    }
    input_hash = sha256_text(stable_json(request_payload))
    existing = conn.execute(
        """
        SELECT response_json, response_status
        FROM llm_calls
        WHERE entity_type = ? AND entity_id = ? AND task_type = ? AND input_hash = ?
          AND prompt_version = ? AND model = ?
        """,
        (entity_type, entity_id, task_type, input_hash, PROMPT_VERSION, config.model),
    ).fetchone()
    if config.resume and existing and existing["response_status"] == "success":
        cached = json.loads(existing["response_json"] or "{}")
        if isinstance(cached, dict):
            return cached

    if not config.api_key:
        raise RuntimeError("Missing OpenAI-compatible API key")

    response_json: Optional[Dict[str, Any]] = None
    error_text = ""
    try:
        response_json = call_openai_json(config, request_payload)
        response_status = "success"
    except Exception as exc:  # pragma: no cover - failure path depends on network/API
        response_status = "error"
        error_text = safe_error(exc)
        response_json = None

    created_at = now_utc()
    conn.execute(
        """
        INSERT INTO llm_calls (
          call_id, entity_type, entity_id, task_type, input_hash, prompt_version, model,
          request_json, response_json, response_status, error_text, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(entity_type, entity_id, task_type, input_hash, prompt_version, model)
        DO UPDATE SET
          request_json = excluded.request_json,
          response_json = excluded.response_json,
          response_status = excluded.response_status,
          error_text = excluded.error_text,
          created_at = excluded.created_at
        """,
        (
            stable_id(
                "llm",
                f"{entity_type}|{entity_id}|{task_type}|{input_hash}|{config.model}",
            ),
            entity_type,
            entity_id,
            task_type,
            input_hash,
            PROMPT_VERSION,
            config.model,
            stable_json(request_payload),
            stable_json(response_json or {}),
            response_status,
            error_text,
            created_at,
        ),
    )
    if response_status != "success" or not isinstance(response_json, dict):
        raise RuntimeError(f"LLM call failed for {entity_type}:{entity_id}:{task_type}: {error_text}")
    return response_json


def call_openai_json(config: PipelineConfig, request_payload: Dict[str, Any]) -> Dict[str, Any]:
    url = f"{config.base_url}/chat/completions"

    def do_request(body: Dict[str, Any]) -> Dict[str, Any]:
        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {config.api_key}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=config.timeout) as response:
            return json.loads(response.read().decode("utf-8"))

    def parse_response(response: Dict[str, Any]) -> Dict[str, Any]:
        raw = (
            ((response.get("choices") or [{}])[0].get("message") or {}).get("content")
            or ""
        ).strip()
        if raw.startswith("```"):
            raw = raw.strip("`").lstrip("json").strip()
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise ValueError("LLM did not return a JSON object")
        return parsed

    payload = dict(request_payload)
    max_attempts = 12
    for attempt in range(1, max_attempts + 1):
        try:
            return parse_response(do_request(payload))
        except urllib.error.HTTPError as exc:
            if exc.code == 400 and "response_format" in payload:
                payload = dict(payload)
                payload.pop("response_format", None)
                continue
            if exc.code not in {408, 429, 500, 502, 503, 504} or attempt == max_attempts:
                raise
            retry_after = exc.headers.get("Retry-After") if exc.headers else None
            if retry_after:
                try:
                    delay = max(1, int(float(retry_after)))
                except ValueError:
                    delay = min(300, max(5, 2 ** attempt))
            elif exc.code == 429:
                delay = min(300, max(15, 2 ** attempt))
            else:
                delay = min(120, max(2, 2 ** (attempt - 1)))
            print(
                f"[llm] HTTP {exc.code}; retrying in {delay}s (attempt {attempt}/{max_attempts})",
                flush=True,
            )
            time.sleep(delay)
            continue
        except (
            TimeoutError,
            urllib.error.URLError,
            json.JSONDecodeError,
            ValueError,
        ):
            if attempt == max_attempts:
                raise
        delay = min(120, max(2, 2 ** (attempt - 1)))
        print(
            f"[llm] transient error; retrying in {delay}s (attempt {attempt}/{max_attempts})",
            flush=True,
        )
        time.sleep(delay)

    raise RuntimeError("OpenAI request retry loop exhausted")


def build_graph_command(config: PipelineConfig) -> None:
    with connect_db(config.graph_db) as conn:
        rebuild_graph_views(conn)
        conn.commit()


def export_dashboard_command(config: PipelineConfig) -> None:
    ensure_graph_root(config)
    with connect_db(config.graph_db) as conn:
        rebuild_graph_views(conn)
        node_rows = query_all(conn, "SELECT * FROM graph_nodes ORDER BY node_type, label")
        edge_rows = query_all(conn, "SELECT * FROM graph_edges ORDER BY edge_type, source_node_id, target_node_id")
        node_degree = compute_degree(edge_rows)

        graph_nodes = [
            {
                "id": row["node_id"],
                "nodeType": row["node_type"],
                "entityId": row["entity_id"],
                "entityUri": row["entity_uri"],
                "label": row["label"],
                "subtitle": row["subtitle"],
                "degree": node_degree.get(row["node_id"], 0),
                "industry5Pass": bool(safe_int(row.get("industry5_pass"))),
                "industry5StrictPass": bool(safe_int(row.get("industry5_strict_pass"))),
                "industry5Score": safe_int(row.get("industry5_score")),
                "includeExcludeDecision": str(row.get("include_exclude_decision") or ""),
            }
            for row in node_rows
        ]
        graph_edges = [
            {
                "id": row["edge_id"],
                "source": row["source_node_id"],
                "target": row["target_node_id"],
                "edgeType": row["edge_type"],
            }
            for row in edge_rows
        ]

        graph_payload = {
            "generatedAt": now_utc(),
            "nodeCount": len(graph_nodes),
            "edgeCount": len(graph_edges),
            "nodes": graph_nodes,
            "edges": graph_edges,
        }
        config.graph_json.write_text(
            json.dumps(graph_payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        export_rows_csv(config.nodes_csv, graph_nodes)
        export_rows_csv(config.edges_csv, graph_edges)

        coverage = build_mapping_coverage(conn, graph_payload)
        config.mapping_coverage.write_text(
            json.dumps(coverage, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        manifest = build_run_manifest(conn, config, graph_payload)
        config.run_manifest.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )


def query_all(conn: sqlite3.Connection, sql: str, params: Sequence[Any] = ()) -> List[Dict[str, Any]]:
    return [dict(row) for row in conn.execute(sql, params).fetchall()]


def compute_degree(edges: List[Dict[str, Any]]) -> Dict[str, int]:
    degree: Dict[str, int] = defaultdict(int)
    for edge in edges:
        degree[edge["source_node_id"]] += 1
        degree[edge["target_node_id"]] += 1
    return dict(degree)


def export_rows_csv(path: Path, rows: List[Dict[str, Any]]) -> None:
    if not rows:
        path.write_text("", encoding="utf-8")
        return
    fieldnames = list(rows[0].keys())
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def build_mapping_coverage(
    conn: sqlite3.Connection,
    graph_payload: Dict[str, Any],
) -> Dict[str, Any]:
    profile_total = scalar(conn, "SELECT COUNT(*) FROM profiles")
    job_total = scalar(conn, "SELECT COUNT(*) FROM job_postings")
    strict_job_total = scalar(
        conn,
        "SELECT COUNT(*) FROM job_postings WHERE industry5_strict_pass = 1",
    )
    course_total = scalar(conn, "SELECT COUNT(*) FROM microcredentials")
    esco_occupation_total = scalar(conn, "SELECT COUNT(*) FROM esco_occupations")
    esco_industry5_total = scalar(
        conn,
        """
        SELECT COUNT(*)
        FROM esco_occupations
        WHERE industry5_pass = 1
           OR EXISTS (
             SELECT 1
             FROM job_occupation_map
             JOIN job_postings USING (posting_id)
             WHERE job_postings.industry5_strict_pass = 1
               AND job_occupation_map.occupation_uri = esco_occupations.occupation_uri
           )
        """,
    )
    esco_skill_total = scalar(conn, "SELECT COUNT(*) FROM esco_skills")
    essential_edge_total = scalar(conn, "SELECT COUNT(*) FROM occupation_skill_map")
    profile_processed = scalar(conn, "SELECT COUNT(DISTINCT entity_id) FROM llm_calls WHERE entity_type = 'profile' AND task_type = 'extract_skills' AND response_status = 'success'")
    job_processed = scalar(
        conn,
        """
        SELECT COUNT(DISTINCT llm_calls.entity_id)
        FROM llm_calls
        JOIN job_postings ON job_postings.posting_id = llm_calls.entity_id
        WHERE llm_calls.entity_type = 'job_posting'
          AND llm_calls.task_type = 'extract_skills'
          AND llm_calls.response_status = 'success'
          AND job_postings.industry5_strict_pass = 1
        """,
    )
    course_processed = scalar(conn, "SELECT COUNT(DISTINCT entity_id) FROM llm_calls WHERE entity_type = 'microcredential' AND task_type = 'extract_skills' AND response_status = 'success'")
    profile_occ = scalar(conn, "SELECT COUNT(DISTINCT profile_id) FROM profile_occupation_map WHERE COALESCE(occupation_uri, '') <> ''")
    job_occ = scalar(
        conn,
        """
        SELECT COUNT(DISTINCT job_occupation_map.posting_id)
        FROM job_occupation_map
        JOIN job_postings USING (posting_id)
        WHERE COALESCE(job_occupation_map.occupation_uri, '') <> ''
          AND job_postings.industry5_strict_pass = 1
        """,
    )
    profile_skill_total = scalar(conn, "SELECT COUNT(*) FROM profile_skill_map")
    profile_skill_mapped = scalar(conn, "SELECT COUNT(*) FROM profile_skill_map WHERE COALESCE(matched_skill_uri, '') <> ''")
    profile_skill_entities = scalar(conn, "SELECT COUNT(DISTINCT profile_id) FROM profile_skill_map WHERE COALESCE(matched_skill_uri, '') <> ''")
    job_skill_total = scalar(
        conn,
        """
        SELECT COUNT(*)
        FROM job_skill_map
        JOIN job_postings USING (posting_id)
        WHERE job_postings.industry5_strict_pass = 1
        """,
    )
    job_skill_mapped = scalar(
        conn,
        """
        SELECT COUNT(*)
        FROM job_skill_map
        JOIN job_postings USING (posting_id)
        WHERE COALESCE(job_skill_map.matched_skill_uri, '') <> ''
          AND job_postings.industry5_strict_pass = 1
        """,
    )
    job_skill_entities = scalar(
        conn,
        """
        SELECT COUNT(DISTINCT job_skill_map.posting_id)
        FROM job_skill_map
        JOIN job_postings USING (posting_id)
        WHERE COALESCE(job_skill_map.matched_skill_uri, '') <> ''
          AND job_postings.industry5_strict_pass = 1
        """,
    )
    course_skill_total = scalar(conn, "SELECT COUNT(*) FROM course_skill_map")
    course_skill_mapped = scalar(conn, "SELECT COUNT(*) FROM course_skill_map WHERE COALESCE(matched_skill_uri, '') <> ''")
    course_skill_entities = scalar(conn, "SELECT COUNT(DISTINCT microcredential_id) FROM course_skill_map WHERE COALESCE(matched_skill_uri, '') <> ''")
    return {
        "generatedAt": now_utc(),
        "profiles": {
            "total": profile_total,
            "processedEntities": profile_processed,
            "mappedOccupationEntities": profile_occ,
            "occupationMatchedEntities": profile_occ,
            "skillMatchedEntities": profile_skill_entities,
            "skillPhrases": profile_skill_total,
            "mappedSkillPhrases": profile_skill_mapped,
        },
        "job_postings": {
            "total": job_total,
            "eligibleEntities": strict_job_total,
            "processedEntities": job_processed,
            "mappedOccupationEntities": job_occ,
            "occupationMatchedEntities": job_occ,
            "skillMatchedEntities": job_skill_entities,
            "skillPhrases": job_skill_total,
            "mappedSkillPhrases": job_skill_mapped,
        },
        "microcredentials": {
            "total": course_total,
            "processedEntities": course_processed,
            "skillMatchedEntities": course_skill_entities,
            "skillPhrases": course_skill_total,
            "mappedSkillPhrases": course_skill_mapped,
        },
        "esco": {
            "occupations": esco_occupation_total,
            "industry5Occupations": esco_industry5_total,
            "skills": esco_skill_total,
            "essentialEdges": essential_edge_total,
        },
        "graph": {
            "nodes": graph_payload["nodeCount"],
            "edges": graph_payload["edgeCount"],
        },
    }


def build_run_manifest(
    conn: sqlite3.Connection,
    config: PipelineConfig,
    graph_payload: Dict[str, Any],
) -> Dict[str, Any]:
    input_files = []
    for key, rel_path in INPUT_FILES.items():
        path = config.source_root / rel_path
        input_files.append(
            {
                "key": key,
                "path": to_repo_relative(path),
                "sha256": sha256_file(path),
                "bytes": path.stat().st_size,
            }
        )
    return {
        "generatedAt": now_utc(),
        "sourceRoot": to_repo_relative(config.source_root),
        "graphRoot": to_repo_relative(config.graph_root),
        "model": config.model,
        "promptVersion": PROMPT_VERSION,
        "inputs": input_files,
        "counts": {
            "profiles": scalar(conn, "SELECT COUNT(*) FROM profiles"),
            "jobPostings": scalar(conn, "SELECT COUNT(*) FROM job_postings"),
            "strictJobPostings": scalar(
                conn,
                "SELECT COUNT(*) FROM job_postings WHERE industry5_strict_pass = 1",
            ),
            "microcredentials": scalar(conn, "SELECT COUNT(*) FROM microcredentials"),
            "escoOccupations": scalar(conn, "SELECT COUNT(*) FROM esco_occupations"),
            "industry5Occupations": scalar(
                conn,
                """
                SELECT COUNT(*)
                FROM esco_occupations
                WHERE industry5_pass = 1
                   OR EXISTS (
                     SELECT 1
                     FROM job_occupation_map
                     JOIN job_postings USING (posting_id)
                     WHERE job_postings.industry5_strict_pass = 1
                       AND job_occupation_map.occupation_uri = esco_occupations.occupation_uri
                   )
                """,
            ),
            "escoSkills": scalar(conn, "SELECT COUNT(*) FROM esco_skills"),
            "graphNodes": graph_payload["nodeCount"],
            "graphEdges": graph_payload["edgeCount"],
        },
    }


def scalar(conn: sqlite3.Connection, sql: str, params: Sequence[Any] = ()) -> int:
    row = conn.execute(sql, params).fetchone()
    return int(row[0] if row and row[0] is not None else 0)


def safe_int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def safe_choice(value: Any, allowed: set[str]) -> str:
    text = str(value or "").strip().lower()
    return text if text in allowed else "low"


def safe_error(exc: Exception) -> str:
    return f"{type(exc).__name__}: {exc}"


def log_mapping_progress(label: str, index: int, total: int, entity_id: str) -> None:
    if total <= 0:
        return
    if index == 1 or index == total or index % 25 == 0:
        pct = (index / total) * 100
        print(
            f"[map] {label}: {index}/{total} ({pct:.1f}%) · {entity_id}",
            flush=True,
        )


def handle_mapping_stage_error(
    label: str,
    entity_id: str,
    stage: str,
    exc: Exception,
) -> None:
    message = safe_error(exc)
    print(
        f"[map] {label}: stage {stage} failed for {entity_id}: {message}",
        flush=True,
    )
    if "429" in message or "rate limit" in message.lower():
        delay = 90
        print(
            f"[map] {label}: backing off {delay}s after rate limit",
            flush=True,
        )
        time.sleep(delay)


def to_repo_relative(path: Path) -> str:
    resolved = path.resolve()
    try:
        return resolved.relative_to(REPO_ROOT).as_posix()
    except ValueError:
        return resolved.as_posix()


def run_command(config: PipelineConfig) -> None:
    stage_command(config)
    map_command(config)
    build_graph_command(config)
    export_dashboard_command(config)


def add_common_args(ap: argparse.ArgumentParser) -> None:
    ap.add_argument(
        "--source-root",
        default=str(SOURCE_ROOT),
        help="Authoritative source-data root",
    )
    ap.add_argument(
        "--graph-root",
        default=str(GRAPH_ROOT),
        help="Canonical output root",
    )
    ap.add_argument(
        "--limit",
        type=int,
        default=0,
        help="Optional per-entity-family cap for map/run. 0 = all.",
    )
    ap.add_argument(
        "--offset",
        type=int,
        default=0,
        help="Optional per-entity-family row offset for sharded map/run execution.",
    )
    ap.add_argument(
        "--entity-type",
        choices=("all", "profiles", "jobs", "courses"),
        default="all",
        help="Entity family to map during map/run.",
    )
    ap.add_argument(
        "--model",
        default=DEFAULT_MODEL,
        help="OpenAI-compatible chat model name.",
    )
    resume_group = ap.add_mutually_exclusive_group()
    resume_group.add_argument(
        "--resume",
        dest="resume",
        action="store_true",
        default=True,
        help="Reuse cached LLM calls when present (default).",
    )
    resume_group.add_argument(
        "--no-resume",
        dest="resume",
        action="store_false",
        help="Ignore cached LLM calls and recompute mappings.",
    )


def parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        description="Build the paper-simple GPT-mapped ESCO graph.",
    )
    add_common_args(ap)
    sub = ap.add_subparsers(dest="command", required=True)
    for command in ("stage", "map", "build-graph", "export-dashboard", "run"):
        add_common_args(sub.add_parser(command))
    return ap


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = parser().parse_args(argv)
    config = default_config(
        source_root=Path(args.source_root),
        graph_root=Path(args.graph_root),
        limit=args.limit,
        offset=args.offset,
        entity_type=args.entity_type,
        resume=args.resume,
        model=args.model,
    )
    if args.command == "stage":
        stage_command(config)
    elif args.command == "map":
        map_command(config)
    elif args.command == "build-graph":
        build_graph_command(config)
    elif args.command == "export-dashboard":
        export_dashboard_command(config)
    elif args.command == "run":
        run_command(config)
    else:  # pragma: no cover - argparse guards this
        raise ValueError(args.command)
    return 0
