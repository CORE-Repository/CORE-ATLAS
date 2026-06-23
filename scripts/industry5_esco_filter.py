#!/usr/bin/env python3
"""Score ESCO occupations on Industry 5.0 relevance.

This module is still imported by the canonical `fully_mapped_graph` pipeline for
its keyword-dimension helpers. When run standalone, it now defaults to the live
paper-era data roots instead of the older snapshot-era processed/interim tree.

Two-stage pipeline:

  Stage 1 — keyword scoring (free, instant):
      Match occupation labels against the four Industry 5.0 dimensions defined
      in scripts/job_pipeline.py (DIMENSIONS): human-centricity, sustainability,
      resilience, technology. Score 0-2 per dimension. Total 0-8.
      Any occupation with a total >= --min-score is a candidate.

  Stage 2 — LLM refinement (optional, gated by OPENAI_API_KEY):
      For each candidate, ask the LLM whether it is Industry 5.0 relevant in
      free-text terms and return a normalized {label, primary_dimension,
      relevance: high|medium|low|none}. Cached in a SQLite table so re-runs are
      cheap.

Output: data/fully-mapped-graph/esco_industry5_occupations.csv with columns
    occupation_uri, occupation_label, keyword_score,
    human_centricity_score, sustainability_score, resilience_score, technology_score,
    llm_relevance (high|medium|low|none|skipped),
    llm_primary_dimension (human_centricity|sustainability|resilience|technology|""),
    llm_rationale,
    industry5_pass  (1 if keyword_score>=min or llm_relevance in {high, medium})

Usage:
    .venv/bin/python scripts/industry5_esco_filter.py
    .venv/bin/python scripts/industry5_esco_filter.py --no-llm
    .venv/bin/python scripts/industry5_esco_filter.py --max-llm-candidates 300
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import sqlite3
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.job_pipeline import (
    ClassifierConfig,
    default_dotenv_paths,
    load_dotenv_files,
    safe_error,
    score_dimension,
)

ESCO_ESSENTIAL_DEFAULT = REPO_ROOT / "data" / "origin-source-data" / "ESCO" / "esco_essential.csv"
OUT_CSV_DEFAULT = REPO_ROOT / "data" / "fully-mapped-graph" / "esco_industry5_occupations.csv"
CACHE_DEFAULT = REPO_ROOT / "data" / "fully-mapped-graph" / "industry5_esco_cache.sqlite"

# ESCO occupation labels are concrete job titles, not free-text postings. Job-pipeline
# DIMENSIONS keywords target posting prose; here we use an ESCO-flavored superset.
ESCO_I5_DIMENSIONS: Dict[str, Dict[str, Sequence[str]]] = {
    "human_centricity": {
        "strong": [
            "user experience",
            "ux ",
            "accessibility",
            "inclusive design",
            "ergonomics",
            "human factors",
            "human-centred",
            "human-centered",
            "responsible ai",
            "workforce development",
            "learning experience",
            "instructional design",
            "change management",
        ],
        "weak": [
            "training",
            "learning",
            "education",
            "workforce",
            "diversity",
            "people",
            "human resources",
            "talent",
            "coach",
            "instructor",
            "trainer",
            "facilitator",
        ],
    },
    "sustainability": {
        "strong": [
            "sustainability",
            "sustainable",
            "esg",
            "circular economy",
            "decarbonization",
            "decarbonisation",
            "renewable energy",
            "carbon",
            "net zero",
            "climate",
            "environmental impact",
            "green ",
            "biodiversity",
            "life cycle assessment",
        ],
        "weak": [
            "environmental",
            "energy",
            "ecology",
            "waste",
            "recycling",
            "emissions",
            "conservation",
            "agriculture",
            "horticulture",
            "forestry",
            "aquaculture",
        ],
    },
    "resilience": {
        "strong": [
            "business continuity",
            "operational resilience",
            "supply chain resilience",
            "crisis management",
            "disaster recovery",
            "incident response",
            "risk management",
            "operational risk",
            "supply chain manager",
            "supply chain analyst",
        ],
        "weak": [
            "risk",
            "supply chain",
            "logistics",
            "operations",
            "emergency",
            "safety",
            "compliance",
            "audit",
            "quality assurance",
            "reliability",
        ],
    },
    "technology": {
        "strong": [
            "artificial intelligence",
            "machine learning",
            "data scientist",
            "data engineer",
            "data analyst",
            "data warehouse",
            "knowledge engineer",
            "ict ",
            "ai ",
            "ml ",
            "robotics",
            "automation",
            "cyber",
            "cybersecurity",
            "information security",
            "blockchain",
            "iot ",
            "internet of things",
            "embedded systems",
            "digital twin",
            "smart manufacturing",
            "software developer",
            "software engineer",
            "software architect",
            "cloud",
            "devops",
            "platform engineer",
            "mobile application",
            "web developer",
            "front-end",
            "back-end",
            "full-stack",
            "computer network",
            "database",
            "data steward",
            "data governance",
            "industrial designer",
        ],
        "weak": [
            "software",
            "developer",
            "engineer",
            "analyst",
            "scientist",
            "digital",
            "network",
            "computer",
            "system",
            "programmer",
            "technician",
            "technology",
            "informatics",
            "telecommunications",
        ],
    },
}

DIM_KEYS = list(ESCO_I5_DIMENSIONS.keys())


def keyword_dimension_scores(label: str) -> Dict[str, int]:
    out: Dict[str, int] = {}
    for name, cfg in ESCO_I5_DIMENSIONS.items():
        score, _ = score_dimension(label, list(cfg["strong"]), list(cfg["weak"]))
        out[name] = score
    return out


def connect_cache(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    conn.execute(
        """CREATE TABLE IF NOT EXISTS industry5_llm_cache (
              occupation_uri TEXT PRIMARY KEY,
              occupation_label TEXT,
              relevance TEXT,
              primary_dimension TEXT,
              rationale TEXT,
              model TEXT,
              at_utc TEXT
           )"""
    )
    conn.commit()
    return conn


LLM_SYSTEM = """You classify ESCO occupations on their relevance to Industry 5.0.

Industry 5.0 has four dimensions:
1) human_centricity — responsible AI, worker wellbeing, human-machine collaboration, accessibility, inclusive design, ergonomics
2) sustainability — ESG, circular economy, decarbonization, net-zero, environmental compliance, sustainable manufacturing
3) resilience — operational resilience, business continuity, supply-chain resilience, risk/adaptability, crisis response
4) technology — AI/ML, robotics, automation, digital twin, smart manufacturing, IoT, advanced cyber-physical systems

Respond with JSON only (no markdown):
{
  "relevance": "high" | "medium" | "low" | "none",
  "primary_dimension": "human_centricity" | "sustainability" | "resilience" | "technology" | "",
  "rationale": "one short sentence, max 25 words"
}

Be strict — generic clerical, hospitality, retail, agriculture roles are typically "none" or "low".
"""


def llm_score(label: str, cfg: ClassifierConfig) -> Optional[Dict[str, str]]:
    if not cfg.api_key:
        return None
    url = f"{cfg.base_url.rstrip('/')}/chat/completions"
    body = {
        "model": cfg.model,
        "messages": [
            {"role": "system", "content": LLM_SYSTEM},
            {"role": "user", "content": f"Occupation label: {label!r}"},
        ],
        "temperature": 0,
        "response_format": {"type": "json_object"},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {cfg.api_key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=cfg.timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 400:
            body.pop("response_format", None)
            req = urllib.request.Request(
                url,
                data=json.dumps(body).encode("utf-8"),
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {cfg.api_key}"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=cfg.timeout) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
            except Exception as exc2:
                print(f"LLM retry failed: {safe_error(exc2)}", file=sys.stderr)
                return None
        else:
            print(f"LLM HTTP {exc.code} for label={label!r}", file=sys.stderr)
            return None
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
        print(f"LLM error label={label!r}: {safe_error(exc)}", file=sys.stderr)
        return None
    try:
        content = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
    except Exception:
        return None
    raw = (content or "").strip()
    if raw.startswith("```"):
        raw = raw.strip("`").lstrip("json").strip()
    try:
        out = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if not isinstance(out, dict):
        return None
    rel = str(out.get("relevance") or "").lower()
    if rel not in ("high", "medium", "low", "none"):
        rel = "none"
    pd = str(out.get("primary_dimension") or "").lower()
    if pd not in {"human_centricity", "sustainability", "resilience", "technology", ""}:
        pd = ""
    return {
        "relevance": rel,
        "primary_dimension": pd,
        "rationale": (out.get("rationale") or "")[:200],
    }


def main(argv: Optional[Sequence[str]] = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--essential-csv", default=str(ESCO_ESSENTIAL_DEFAULT))
    ap.add_argument("--out", default=str(OUT_CSV_DEFAULT))
    ap.add_argument("--cache", default=str(CACHE_DEFAULT))
    ap.add_argument("--min-score", type=int, default=1, help="Min keyword score for stage-1 pass (default 1)")
    ap.add_argument("--no-llm", action="store_true", help="Skip stage-2 LLM scoring entirely")
    ap.add_argument(
        "--max-llm-candidates",
        type=int,
        default=400,
        help="Hard cap on LLM calls (after stage-1 filter). 0 = no cap.",
    )
    args = ap.parse_args(argv)

    load_dotenv_files(default_dotenv_paths())
    essential = Path(args.essential_csv)
    if not essential.is_file():
        print(f"Missing {essential} — run scripts/extract_esco_essential_table.py first.", file=sys.stderr)
        return 2

    # Distinct (uri, label)
    occupations: Dict[str, str] = {}
    with essential.open(newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            ou = r["occupation_uri"]
            if ou and ou not in occupations:
                occupations[ou] = r["occupation_label"] or ""
    print(f"Loaded {len(occupations):,} distinct ESCO occupations", file=sys.stderr)

    cfg = ClassifierConfig.from_env("OPENAI_API_KEY")
    use_llm = (not args.no_llm) and bool(cfg.api_key)
    cache_conn = connect_cache(Path(args.cache)) if use_llm else None
    if use_llm:
        print(f"LLM scoring enabled (model={cfg.model})", file=sys.stderr)

    rows: List[Dict[str, Any]] = []
    candidates: List[Tuple[str, str, int, Dict[str, int]]] = []  # (uri, label, score, scores)
    for ou, lbl in occupations.items():
        scores = keyword_dimension_scores(lbl)
        total = sum(scores.values())
        if total >= args.min_score:
            candidates.append((ou, lbl, total, scores))

    if args.max_llm_candidates and len(candidates) > args.max_llm_candidates:
        # Keep top-N by keyword score for LLM
        candidates.sort(key=lambda t: (-t[2], t[1]))
        capped = candidates[: args.max_llm_candidates]
    else:
        capped = candidates

    capped_uris = {t[0] for t in capped}

    # Run LLM scoring on capped set
    llm_results: Dict[str, Dict[str, str]] = {}
    if use_llm and cache_conn is not None:
        # Pre-load cache
        cached = {
            r[0]: {"relevance": r[1], "primary_dimension": r[2], "rationale": r[3]}
            for r in cache_conn.execute(
                "SELECT occupation_uri, relevance, primary_dimension, rationale FROM industry5_llm_cache"
            )
        }
        to_score = [t for t in capped if t[0] not in cached]
        print(
            f"Stage 1 filter: {len(candidates):,} candidates → {len(capped):,} for LLM "
            f"({len(cached):,} already cached, {len(to_score):,} new)",
            file=sys.stderr,
        )
        for i, (ou, lbl, _, _) in enumerate(to_score, 1):
            r = llm_score(lbl, cfg)
            if r is not None:
                cached[ou] = r
                cache_conn.execute(
                    """INSERT OR REPLACE INTO industry5_llm_cache
                       (occupation_uri, occupation_label, relevance, primary_dimension, rationale, model, at_utc)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (
                        ou,
                        lbl,
                        r["relevance"],
                        r["primary_dimension"],
                        r["rationale"],
                        cfg.model,
                        dt.datetime.now(dt.timezone.utc).isoformat(),
                    ),
                )
                if i % 25 == 0:
                    cache_conn.commit()
                    print(f"  scored {i:,}/{len(to_score):,}", file=sys.stderr)
        cache_conn.commit()
        llm_results = cached
    else:
        print(f"Stage 1 filter: {len(candidates):,} candidates (LLM disabled)", file=sys.stderr)

    # Build output rows
    pass_count = 0
    for ou, lbl in occupations.items():
        scores = keyword_dimension_scores(lbl)
        total = sum(scores.values())
        llm = llm_results.get(ou) if ou in capped_uris else None
        if llm is None:
            llm_relevance = "skipped" if use_llm else ""
            llm_pd = ""
            llm_r = ""
        else:
            llm_relevance = llm["relevance"]
            llm_pd = llm["primary_dimension"]
            llm_r = llm["rationale"]

        passes = (total >= args.min_score and llm_relevance != "none") or (llm_relevance in ("high", "medium"))
        if passes:
            pass_count += 1

        rows.append(
            {
                "occupation_uri": ou,
                "occupation_label": lbl,
                "keyword_score": total,
                "human_centricity_score": scores["human_centricity"],
                "sustainability_score": scores["sustainability"],
                "resilience_score": scores["resilience"],
                "technology_score": scores["technology"],
                "llm_relevance": llm_relevance,
                "llm_primary_dimension": llm_pd,
                "llm_rationale": llm_r,
                "industry5_pass": 1 if passes else 0,
            }
        )

    rows.sort(
        key=lambda r: (-int(r["industry5_pass"]), -int(r["keyword_score"]), r["occupation_label"])
    )
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fields = [
        "occupation_uri",
        "occupation_label",
        "keyword_score",
        "human_centricity_score",
        "sustainability_score",
        "resilience_score",
        "technology_score",
        "llm_relevance",
        "llm_primary_dimension",
        "llm_rationale",
        "industry5_pass",
    ]
    with out_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    print(
        f"Wrote {len(rows):,} rows; Industry 5.0 pass count: {pass_count:,} ({100*pass_count/len(rows):.1f}%) → {out_path}",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
