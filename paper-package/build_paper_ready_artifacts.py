#!/usr/bin/env python3
"""Build the CORE-ATLAS paper package from the canonical fully mapped graph."""

from __future__ import annotations

import argparse
import csv
import json
import sqlite3
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Iterable


OUTPUT_DIR = Path(__file__).resolve().parent
REPO_ROOT = OUTPUT_DIR.parent
GRAPH_ROOT = REPO_ROOT / "data" / "fully-mapped-graph"
GRAPH_DB = GRAPH_ROOT / "graph.sqlite"
MANIFEST_JSON = GRAPH_ROOT / "run_manifest.json"
COVERAGE_JSON = GRAPH_ROOT / "mapping_coverage.json"
FRAMEWORK_SHORT_NAME = "CORE-ATLAS"
FRAMEWORK_TITLE = "An ESCO-linked Industry 5.0 skill and credential mapping framework"
FRAMEWORK_FAMILY = "Credential Outcome Recognition Ecosystem"

JOB_OUTPUT_CSV = OUTPUT_DIR / "job_postings_required_skills_esco.csv"
CREDENTIAL_OUTPUT_CSV = OUTPUT_DIR / "credentials_skills_esco.csv"
GRAPH_OUTPUT_JSON = OUTPUT_DIR / "insight_graph.json"
GRAPH_OUTPUT_SQLITE = OUTPUT_DIR / "paper_graph.sqlite"
SUMMARY_OUTPUT_JSON = OUTPUT_DIR / "paper_summary_stats.json"
LLM_OPS_OUTPUT_JSON = OUTPUT_DIR / "llm_operations_24h_snapshot.json"
RAW_JOB_SOURCE_FILES = {
    "public_ats": REPO_ROOT / "data" / "origin-source-data" / "job-postings" / "ats-scraper" / "ats_jobs_expanded_2026-05-24.csv",
    "job_search_api": REPO_ROOT / "data" / "origin-source-data" / "job-postings" / "serpAPI" / "serpapi_jobs_all_deduped_2026-05-24.csv",
    "linkedin": REPO_ROOT / "data" / "origin-source-data" / "job-postings" / "linkedin-jobs" / "LinkedIn_RDB_three.csv",
}

DEFAULT_LLM_SNAPSHOT = {
    "frameworkName": FRAMEWORK_SHORT_NAME,
    "frameworkTitle": FRAMEWORK_TITLE,
    "period": "24h",
    "snapshotDate": "2026-05-26",
    "totalTokens": 39_557_602,
    "totalRequests": 12_951,
    "responsesAndChatCompletions": 12_951,
    "spendUsd": 41.483154,
    "spendCapUsd": 50.00,
    "creditBalanceUsd": 21.67,
    "source": "OpenAI usage exports: paper-package/completions_usage_2026-05-22_2026-05-26.json and paper-package/cost_2026-05-22_2026-05-26.json",
}


def now_utc() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=True) + "\n", encoding="utf-8")


def write_csv(path: Path, rows: list[dict[str, Any]], fieldnames: list[str]) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def write_paper_graph_sqlite(path: Path, graph: dict[str, Any]) -> None:
    if path.exists():
        path.unlink()
    with sqlite3.connect(path) as conn:
        conn.execute(
            """
            CREATE TABLE metadata (
              key TEXT PRIMARY KEY,
              value TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE nodes (
              node_id TEXT PRIMARY KEY,
              node_type TEXT NOT NULL,
              label TEXT NOT NULL,
              payload_json TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE links (
              link_id INTEGER PRIMARY KEY AUTOINCREMENT,
              source_node_id TEXT NOT NULL,
              target_node_id TEXT NOT NULL,
              link_type TEXT NOT NULL,
              payload_json TEXT NOT NULL
            )
            """
        )
        conn.executemany(
            "INSERT INTO metadata (key, value) VALUES (?, ?)",
            [
                (str(key), json.dumps(value, ensure_ascii=True))
                for key, value in sorted((graph.get("metadata") or {}).items())
            ],
        )
        conn.executemany(
            """
            INSERT INTO nodes (node_id, node_type, label, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            [
                (
                    clean_text(node.get("id")),
                    clean_text(node.get("type")),
                    clean_text(node.get("label")),
                    json.dumps(node, ensure_ascii=True, sort_keys=True),
                )
                for node in graph.get("nodes", [])
            ],
        )
        conn.executemany(
            """
            INSERT INTO links (source_node_id, target_node_id, link_type, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            [
                (
                    clean_text(link.get("source")),
                    clean_text(link.get("target")),
                    clean_text(link.get("type")),
                    json.dumps(link, ensure_ascii=True, sort_keys=True),
                )
                for link in graph.get("links", [])
            ],
        )


def count_csv_rows(path: Path) -> int:
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return sum(1 for _ in csv.DictReader(handle))


def fetch_all(conn: sqlite3.Connection, sql: str, params: Iterable[Any] = ()) -> list[dict[str, Any]]:
    return [dict(row) for row in conn.execute(sql, tuple(params)).fetchall()]


def scalar(conn: sqlite3.Connection, sql: str, params: Iterable[Any] = ()) -> int:
    row = conn.execute(sql, tuple(params)).fetchone()
    value = row[0] if row else 0
    return int(value or 0)


def placeholders(count: int) -> str:
    return ",".join("?" for _ in range(count))


def clean_text(value: Any) -> str:
    return str(value or "").strip()


def percent(numerator: int, denominator: int) -> float:
    if denominator <= 0:
        return 0.0
    return round((numerator / denominator) * 100.0, 1)


def round_float(value: float, digits: int = 1) -> float:
    return round(float(value), digits)


def build_job_rows(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = fetch_all(
        conn,
        """
        WITH primary_occ AS (
          SELECT
            posting_id,
            occupation_uri AS primary_occupation_uri,
            occupation_label AS primary_occupation_label,
            confidence AS primary_occupation_confidence
          FROM job_occupation_map
          WHERE rank = 1
        )
        SELECT
          j.posting_id,
          j.title,
          j.employer,
          j.location,
          j.region_group,
          j.source_type,
          j.source_count,
          j.posting_date,
          j.stem_nonstem_label,
          j.industry5_strict_pass,
          j.industry_5_0_total_score,
          j.industry_5_0_dimension_count,
          j.human_centricity_score,
          j.sustainability_score,
          j.resilience_score,
          j.technology_score,
          j.include_exclude_decision,
          j.inclusion_rationale,
          j.canonical_url,
          p.primary_occupation_uri,
          p.primary_occupation_label,
          p.primary_occupation_confidence,
          m.skill_phrase,
          m.matched_skill_uri,
          m.matched_skill_label,
          m.confidence AS skill_match_confidence,
          m.rationale AS skill_match_rationale,
          m.candidate_labels_json,
          m.prompt_version,
          m.model
        FROM job_postings j
        LEFT JOIN primary_occ p
          ON p.posting_id = j.posting_id
        LEFT JOIN job_skill_map m
          ON m.posting_id = j.posting_id
        WHERE j.industry5_strict_pass = 1
        ORDER BY
          j.posting_id,
          CASE WHEN m.skill_phrase IS NULL THEN 1 ELSE 0 END,
          m.skill_phrase
        """,
    )
    output: list[dict[str, Any]] = []
    for row in rows:
        skill_phrase = clean_text(row["skill_phrase"])
        matched_skill_uri = clean_text(row["matched_skill_uri"])
        if not skill_phrase:
            match_status = "no_skill_rows"
        elif matched_skill_uri:
            match_status = "mapped"
        else:
            match_status = "unmapped"
        output.append(
            {
                "posting_id": clean_text(row["posting_id"]),
                "job_title": clean_text(row["title"]),
                "employer": clean_text(row["employer"]),
                "location": clean_text(row["location"]),
                "region_group": clean_text(row["region_group"]),
                "source_type": clean_text(row["source_type"]),
                "source_count": int(row["source_count"] or 0),
                "posting_date": clean_text(row["posting_date"]),
                "stem_nonstem_label": clean_text(row["stem_nonstem_label"]),
                "industry5_strict_pass": int(row["industry5_strict_pass"] or 0),
                "industry_5_0_total_score": int(row["industry_5_0_total_score"] or 0),
                "industry_5_0_dimension_count": int(row["industry_5_0_dimension_count"] or 0),
                "human_centricity_score": int(row["human_centricity_score"] or 0),
                "sustainability_score": int(row["sustainability_score"] or 0),
                "resilience_score": int(row["resilience_score"] or 0),
                "technology_score": int(row["technology_score"] or 0),
                "include_exclude_decision": clean_text(row["include_exclude_decision"]),
                "inclusion_rationale": clean_text(row["inclusion_rationale"]),
                "canonical_url": clean_text(row["canonical_url"]),
                "primary_esco_occupation_label": clean_text(row["primary_occupation_label"]),
                "primary_esco_occupation_uri": clean_text(row["primary_occupation_uri"]),
                "primary_esco_occupation_confidence": clean_text(
                    row["primary_occupation_confidence"]
                ),
                "raw_skill_text": skill_phrase,
                "esco_skill_label": clean_text(row["matched_skill_label"]),
                "esco_skill_uri": matched_skill_uri,
                "skill_match_confidence": clean_text(row["skill_match_confidence"]),
                "skill_match_rationale": clean_text(row["skill_match_rationale"]),
                "skill_match_status": match_status,
                "candidate_labels_json": clean_text(row["candidate_labels_json"]),
                "prompt_version": clean_text(row["prompt_version"]),
                "model": clean_text(row["model"]),
            }
        )
    return output


def build_credential_rows(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = fetch_all(
        conn,
        """
        SELECT
          c.microcredential_id,
          c.name,
          c.category,
          c.source_url,
          c.language,
          c.what_you_learn,
          c.skills_text,
          c.content,
          c.llm_text,
          m.skill_phrase,
          m.matched_skill_uri,
          m.matched_skill_label,
          m.confidence AS skill_match_confidence,
          m.rationale AS skill_match_rationale,
          m.candidate_labels_json,
          m.prompt_version,
          m.model
        FROM microcredentials c
        LEFT JOIN course_skill_map m
          ON m.microcredential_id = c.microcredential_id
        ORDER BY
          c.microcredential_id,
          CASE WHEN m.skill_phrase IS NULL THEN 1 ELSE 0 END,
          m.skill_phrase
        """,
    )
    output: list[dict[str, Any]] = []
    for row in rows:
        skill_phrase = clean_text(row["skill_phrase"])
        matched_skill_uri = clean_text(row["matched_skill_uri"])
        if not skill_phrase:
            match_status = "no_skill_rows"
        elif matched_skill_uri:
            match_status = "mapped"
        else:
            match_status = "unmapped"
        output.append(
            {
                "microcredential_id": clean_text(row["microcredential_id"]),
                "credential_name": clean_text(row["name"]),
                "category": clean_text(row["category"]),
                "source_url": clean_text(row["source_url"]),
                "language": clean_text(row["language"]),
                "what_you_learn_present": int(bool(clean_text(row["what_you_learn"]))),
                "skills_text_present": int(bool(clean_text(row["skills_text"]))),
                "content_length": len(clean_text(row["content"])),
                "llm_text_length": len(clean_text(row["llm_text"])),
                "raw_skill_text": skill_phrase,
                "esco_skill_label": clean_text(row["matched_skill_label"]),
                "esco_skill_uri": matched_skill_uri,
                "skill_match_confidence": clean_text(row["skill_match_confidence"]),
                "skill_match_rationale": clean_text(row["skill_match_rationale"]),
                "skill_match_status": match_status,
                "candidate_labels_json": clean_text(row["candidate_labels_json"]),
                "prompt_version": clean_text(row["prompt_version"]),
                "model": clean_text(row["model"]),
            }
        )
    return output


def build_insight_graph(conn: sqlite3.Connection) -> dict[str, Any]:
    demanded_skill_rows = fetch_all(
        conn,
        """
        SELECT
          jsm.matched_skill_uri AS skill_uri,
          jsm.matched_skill_label AS skill_label,
          COUNT(*) AS demand_phrase_count,
          COUNT(DISTINCT jsm.posting_id) AS demand_posting_count
        FROM job_skill_map jsm
        JOIN job_postings jp
          ON jp.posting_id = jsm.posting_id
        WHERE jp.industry5_strict_pass = 1
          AND COALESCE(jsm.matched_skill_uri, '') <> ''
        GROUP BY jsm.matched_skill_uri, jsm.matched_skill_label
        ORDER BY demand_posting_count DESC, skill_label
        """,
    )
    demanded_skill_uris = {clean_text(row["skill_uri"]) for row in demanded_skill_rows}

    supplied_skill_rows = fetch_all(
        conn,
        """
        SELECT
          matched_skill_uri AS skill_uri,
          matched_skill_label AS skill_label,
          COUNT(*) AS supply_phrase_count,
          COUNT(DISTINCT microcredential_id) AS supply_credential_count
        FROM course_skill_map
        WHERE COALESCE(matched_skill_uri, '') <> ''
        GROUP BY matched_skill_uri, matched_skill_label
        ORDER BY supply_credential_count DESC, skill_label
        """,
    )
    supply_by_skill = {
        clean_text(row["skill_uri"]): {
            "skill_label": clean_text(row["skill_label"]),
            "supply_phrase_count": int(row["supply_phrase_count"] or 0),
            "supply_credential_count": int(row["supply_credential_count"] or 0),
        }
        for row in supplied_skill_rows
    }

    overlap_skill_uris = {
        skill_uri for skill_uri in demanded_skill_uris if skill_uri in supply_by_skill
    }

    occupation_any_rows = fetch_all(
        conn,
        """
        SELECT
          occupation_uri,
          occupation_label,
          COUNT(DISTINCT posting_id) AS mapped_job_count
        FROM job_occupation_map
        WHERE COALESCE(occupation_uri, '') <> ''
        GROUP BY occupation_uri, occupation_label
        ORDER BY mapped_job_count DESC, occupation_label
        """,
    )
    occupation_primary_rows = fetch_all(
        conn,
        """
        SELECT
          occupation_uri,
          COUNT(DISTINCT posting_id) AS primary_job_count
        FROM job_occupation_map
        WHERE rank = 1
          AND COALESCE(occupation_uri, '') <> ''
        GROUP BY occupation_uri
        """
    )
    primary_by_occupation = {
        clean_text(row["occupation_uri"]): int(row["primary_job_count"] or 0)
        for row in occupation_primary_rows
    }
    reached_occupation_uris = {
        clean_text(row["occupation_uri"]) for row in occupation_any_rows
    }

    credential_rows = fetch_all(
        conn,
        f"""
        SELECT
          csm.microcredential_id,
          mc.name,
          mc.category,
          COUNT(DISTINCT csm.matched_skill_uri) AS overlap_skill_count,
          COUNT(*) AS overlap_phrase_count
        FROM course_skill_map csm
        JOIN microcredentials mc
          ON mc.microcredential_id = csm.microcredential_id
        WHERE COALESCE(csm.matched_skill_uri, '') <> ''
          AND csm.matched_skill_uri IN ({placeholders(len(overlap_skill_uris))})
        GROUP BY csm.microcredential_id, mc.name, mc.category
        ORDER BY overlap_skill_count DESC, overlap_phrase_count DESC, mc.name
        """,
        sorted(overlap_skill_uris),
    ) if overlap_skill_uris else []

    credential_ids = {clean_text(row["microcredential_id"]) for row in credential_rows}

    nodes: list[dict[str, Any]] = []
    links: list[dict[str, Any]] = []

    for row in occupation_any_rows:
        occupation_uri = clean_text(row["occupation_uri"])
        nodes.append(
            {
                "id": f"occupation::{occupation_uri}",
                "type": "esco_occupation",
                "label": clean_text(row["occupation_label"]),
                "occupation_uri": occupation_uri,
                "mapped_job_count": int(row["mapped_job_count"] or 0),
                "primary_job_count": primary_by_occupation.get(occupation_uri, 0),
                "industry5_reached": True,
            }
        )

    for row in demanded_skill_rows:
        skill_uri = clean_text(row["skill_uri"])
        supply = supply_by_skill.get(skill_uri, {})
        nodes.append(
            {
                "id": f"skill::{skill_uri}",
                "type": "esco_skill",
                "label": clean_text(row["skill_label"]),
                "skill_uri": skill_uri,
                "demand_posting_count": int(row["demand_posting_count"] or 0),
                "demand_phrase_count": int(row["demand_phrase_count"] or 0),
                "supply_credential_count": int(supply.get("supply_credential_count", 0)),
                "supply_phrase_count": int(supply.get("supply_phrase_count", 0)),
                "coverage_status": "overlap" if skill_uri in overlap_skill_uris else "demand_only",
            }
        )

    for row in credential_rows:
        credential_id = clean_text(row["microcredential_id"])
        nodes.append(
            {
                "id": f"credential::{credential_id}",
                "type": "microcredential",
                "label": clean_text(row["name"]),
                "microcredential_id": credential_id,
                "category": clean_text(row["category"]),
                "overlap_skill_count": int(row["overlap_skill_count"] or 0),
                "overlap_phrase_count": int(row["overlap_phrase_count"] or 0),
            }
        )

    occupation_skill_rows = fetch_all(
        conn,
        """
        SELECT occupation_uri, occupation_label, skill_uri, skill_label
        FROM occupation_skill_map
        """
    )
    for row in occupation_skill_rows:
        occupation_uri = clean_text(row["occupation_uri"])
        skill_uri = clean_text(row["skill_uri"])
        if occupation_uri not in reached_occupation_uris or skill_uri not in demanded_skill_uris:
            continue
        links.append(
            {
                "source": f"occupation::{occupation_uri}",
                "target": f"skill::{skill_uri}",
                "type": "REQUIRES_ESSENTIAL_SKILL",
            }
        )

    if overlap_skill_uris and credential_ids:
        credential_skill_rows = fetch_all(
            conn,
            f"""
            SELECT
              microcredential_id,
              matched_skill_uri,
              matched_skill_label,
              COUNT(*) AS raw_phrase_count
            FROM course_skill_map
            WHERE COALESCE(matched_skill_uri, '') <> ''
              AND matched_skill_uri IN ({placeholders(len(overlap_skill_uris))})
            GROUP BY microcredential_id, matched_skill_uri, matched_skill_label
            ORDER BY microcredential_id, matched_skill_label
            """,
            sorted(overlap_skill_uris),
        )
        for row in credential_skill_rows:
            credential_id = clean_text(row["microcredential_id"])
            skill_uri = clean_text(row["matched_skill_uri"])
            if credential_id not in credential_ids:
                continue
            links.append(
                {
                    "source": f"credential::{credential_id}",
                    "target": f"skill::{skill_uri}",
                    "type": "TEACHES_SKILL",
                    "raw_phrase_count": int(row["raw_phrase_count"] or 0),
                }
            )

    return {
        "metadata": {
            "frameworkName": FRAMEWORK_SHORT_NAME,
            "frameworkTitle": FRAMEWORK_TITLE,
            "generatedAt": now_utc(),
            "sourceGraphRoot": str(GRAPH_ROOT),
            "occupationNodeCount": sum(1 for node in nodes if node["type"] == "esco_occupation"),
            "skillNodeCount": sum(1 for node in nodes if node["type"] == "esco_skill"),
            "credentialNodeCount": sum(1 for node in nodes if node["type"] == "microcredential"),
            "nodeCount": len(nodes),
            "linkCount": len(links),
            "distinctDemandSkills": len(demanded_skill_uris),
            "distinctOverlapSkills": len(overlap_skill_uris),
            "distinctOverlapCredentials": len(credential_ids),
            "coverageNote": "Focused overlap graph derived from strict Industry 5.0 jobs, ESCO occupations/skills, and overlapping microcredentials.",
        },
        "nodes": nodes,
        "links": links,
    }


def build_summary(
    conn: sqlite3.Connection,
    manifest: dict[str, Any],
    coverage: dict[str, Any],
    llm_snapshot: dict[str, Any],
) -> dict[str, Any]:
    job_total = scalar(conn, "SELECT COUNT(*) FROM job_postings")
    strict_job_total = scalar(
        conn, "SELECT COUNT(*) FROM job_postings WHERE industry5_strict_pass = 1"
    )
    broad_job_total = scalar(
        conn,
        """
        SELECT COUNT(*)
        FROM job_postings
        WHERE industry_5_0_total_score >= 4
          AND industry_5_0_dimension_count >= 2
        """,
    )
    job_total_occurrences = scalar(conn, "SELECT COALESCE(SUM(source_count), 0) FROM job_postings")
    strict_job_occurrences = scalar(
        conn,
        "SELECT COALESCE(SUM(source_count), 0) FROM job_postings WHERE industry5_strict_pass = 1",
    )
    raw_job_source_rows = {
        source_type: count_csv_rows(path) for source_type, path in RAW_JOB_SOURCE_FILES.items()
    }

    stem_rows = fetch_all(
        conn,
        """
        SELECT
          COALESCE(stem_nonstem_label, '') AS label,
          COUNT(*) AS unique_count,
          COALESCE(SUM(source_count), 0) AS occurrence_count
        FROM job_postings
        WHERE industry5_strict_pass = 1
        GROUP BY COALESCE(stem_nonstem_label, '')
        ORDER BY unique_count DESC, label
        """,
    )
    strict_stem_mix = {
        (clean_text(row["label"]) or "Review"): {
            "uniqueCount": int(row["unique_count"] or 0),
            "occurrenceCount": int(row["occurrence_count"] or 0),
            "sharePct": percent(int(row["unique_count"] or 0), strict_job_total),
        }
        for row in stem_rows
    }

    source_rows = fetch_all(
        conn,
        """
        SELECT source_type, COUNT(*) AS unique_count, COALESCE(SUM(source_count), 0) AS occurrence_count
        FROM job_postings
        WHERE industry5_strict_pass = 1
        GROUP BY source_type
        ORDER BY unique_count DESC, source_type
        """,
    )
    strict_source_mix = [
        {
            "sourceType": clean_text(row["source_type"]),
            "uniqueCount": int(row["unique_count"] or 0),
            "occurrenceCount": int(row["occurrence_count"] or 0),
        }
        for row in source_rows
    ]

    broad_source_rows = fetch_all(
        conn,
        """
        SELECT
          source_type,
          COUNT(*) AS broad_thematic_count,
          SUM(CASE WHEN include_exclude_decision = 'include_candidate' THEN 1 ELSE 0 END) AS strict_count,
          SUM(CASE WHEN include_exclude_decision = 'exclude_date_window' THEN 1 ELSE 0 END) AS date_excluded_count,
          SUM(CASE WHEN include_exclude_decision = 'exclude_screen' THEN 1 ELSE 0 END) AS screen_excluded_count
        FROM job_postings
        WHERE industry_5_0_total_score >= 4
          AND industry_5_0_dimension_count >= 2
        GROUP BY source_type
        ORDER BY broad_thematic_count DESC, source_type
        """,
    )
    broad_source_mix = [
        {
            "sourceType": clean_text(row["source_type"]),
            "broadThematicCount": int(row["broad_thematic_count"] or 0),
            "strictCount": int(row["strict_count"] or 0),
            "dateExcludedCount": int(row["date_excluded_count"] or 0),
            "screenExcludedCount": int(row["screen_excluded_count"] or 0),
        }
        for row in broad_source_rows
    ]

    date_exclusion_rows = fetch_all(
        conn,
        """
        SELECT
          source_type,
          COUNT(*) AS date_excluded_count,
          SUM(
            CASE
              WHEN include_exclude_decision = 'exclude_date_window'
               AND inclusion_rationale LIKE 'missing or unusable posting date%'
              THEN 1 ELSE 0
            END
          ) AS missing_or_unusable_date_count,
          SUM(
            CASE
              WHEN include_exclude_decision = 'exclude_date_window'
               AND inclusion_rationale LIKE 'posting date % is after study as-of %'
              THEN 1 ELSE 0
            END
          ) AS after_as_of_count
        FROM job_postings
        WHERE include_exclude_decision = 'exclude_date_window'
        GROUP BY source_type
        ORDER BY date_excluded_count DESC, source_type
        """,
    )
    date_exclusion_breakdown = [
        {
            "sourceType": clean_text(row["source_type"]),
            "dateExcludedCount": int(row["date_excluded_count"] or 0),
            "missingOrUnusableDateCount": int(row["missing_or_unusable_date_count"] or 0),
            "afterAsOfCount": int(row["after_as_of_count"] or 0),
        }
        for row in date_exclusion_rows
    ]

    posting_date_completeness_rows = fetch_all(
        conn,
        """
        SELECT
          source_type,
          COUNT(*) AS total_rows,
          SUM(CASE WHEN COALESCE(posting_date, '') = '' THEN 1 ELSE 0 END) AS missing_date_count
        FROM job_postings
        GROUP BY source_type
        ORDER BY total_rows DESC, source_type
        """,
    )
    posting_date_completeness = [
        {
            "sourceType": clean_text(row["source_type"]),
            "totalRows": int(row["total_rows"] or 0),
            "missingDateCount": int(row["missing_date_count"] or 0),
            "missingDateSharePct": percent(
                int(row["missing_date_count"] or 0), int(row["total_rows"] or 0)
            ),
        }
        for row in posting_date_completeness_rows
    ]

    region_rows = fetch_all(
        conn,
        """
        SELECT region_group, COUNT(*) AS unique_count
        FROM job_postings
        WHERE industry5_strict_pass = 1
        GROUP BY region_group
        ORDER BY unique_count DESC, region_group
        """,
    )
    strict_region_mix = [
        {
            "regionGroup": clean_text(row["region_group"]),
            "uniqueCount": int(row["unique_count"] or 0),
        }
        for row in region_rows
    ]

    final_by_source_rows = fetch_all(
        conn,
        """
        SELECT
          jp.source_type,
          COUNT(DISTINCT CASE WHEN jp.industry5_strict_pass = 1 THEN jp.posting_id END) AS strict_jobs,
          COUNT(DISTINCT CASE WHEN jp.industry5_strict_pass = 1 AND COALESCE(jo.occupation_uri, '') <> '' THEN jp.posting_id END) AS strict_occ_mapped_jobs,
          COUNT(DISTINCT CASE WHEN jp.industry5_strict_pass = 1 AND COALESCE(js.matched_skill_uri, '') <> '' THEN jp.posting_id END) AS strict_skill_mapped_jobs,
          COUNT(DISTINCT CASE WHEN jp.industry5_strict_pass = 1 AND COALESCE(jo.occupation_uri, '') <> '' THEN jo.occupation_uri END) AS occupations_reached_all_ranks,
          COUNT(DISTINCT CASE WHEN jp.industry5_strict_pass = 1 AND jo.rank = 1 AND COALESCE(jo.occupation_uri, '') <> '' THEN jo.occupation_uri END) AS occupations_reached_rank1
        FROM job_postings jp
        LEFT JOIN job_occupation_map jo
          ON jo.posting_id = jp.posting_id
        LEFT JOIN job_skill_map js
          ON js.posting_id = jp.posting_id
        GROUP BY jp.source_type
        ORDER BY strict_jobs DESC, jp.source_type
        """,
    )
    final_mapped_by_source = [
        {
            "sourceType": clean_text(row["source_type"]),
            "strictJobs": int(row["strict_jobs"] or 0),
            "strictOccupationMappedJobs": int(row["strict_occ_mapped_jobs"] or 0),
            "strictSkillMappedJobs": int(row["strict_skill_mapped_jobs"] or 0),
            "occupationsReachedAllRanks": int(row["occupations_reached_all_ranks"] or 0),
            "occupationsReachedRank1": int(row["occupations_reached_rank1"] or 0),
        }
        for row in final_by_source_rows
    ]

    demanded_skill_rows = fetch_all(
        conn,
        """
        SELECT
          jsm.matched_skill_uri AS skill_uri,
          jsm.matched_skill_label AS skill_label,
          COUNT(*) AS phrase_count,
          COUNT(DISTINCT jsm.posting_id) AS posting_count
        FROM job_skill_map jsm
        JOIN job_postings jp
          ON jp.posting_id = jsm.posting_id
        WHERE jp.industry5_strict_pass = 1
          AND COALESCE(jsm.matched_skill_uri, '') <> ''
        GROUP BY jsm.matched_skill_uri, jsm.matched_skill_label
        ORDER BY posting_count DESC, skill_label
        """
    )
    demanded_skill_uris = {clean_text(row["skill_uri"]) for row in demanded_skill_rows}

    supplied_skill_rows = fetch_all(
        conn,
        """
        SELECT
          matched_skill_uri AS skill_uri,
          matched_skill_label AS skill_label,
          COUNT(*) AS phrase_count,
          COUNT(DISTINCT microcredential_id) AS credential_count
        FROM course_skill_map
        WHERE COALESCE(matched_skill_uri, '') <> ''
        GROUP BY matched_skill_uri, matched_skill_label
        ORDER BY credential_count DESC, skill_label
        """
    )
    supplied_skill_uris = {clean_text(row["skill_uri"]) for row in supplied_skill_rows}
    overlap_skill_uris = demanded_skill_uris & supplied_skill_uris

    stem_demanded_skill_rows = fetch_all(
        conn,
        """
        SELECT
          jsm.matched_skill_uri AS skill_uri,
          jsm.matched_skill_label AS skill_label,
          COUNT(*) AS phrase_count,
          COUNT(DISTINCT jsm.posting_id) AS posting_count
        FROM job_skill_map jsm
        JOIN job_postings jp
          ON jp.posting_id = jsm.posting_id
        WHERE jp.industry5_strict_pass = 1
          AND jp.stem_nonstem_label = 'STEM'
          AND COALESCE(jsm.matched_skill_uri, '') <> ''
        GROUP BY jsm.matched_skill_uri, jsm.matched_skill_label
        ORDER BY posting_count DESC, skill_label
        """
    )
    stem_demanded_skill_uris = {clean_text(row["skill_uri"]) for row in stem_demanded_skill_rows}
    stem_overlap_skill_uris = stem_demanded_skill_uris & supplied_skill_uris
    stem_skill_phrase_total = sum(int(row["phrase_count"] or 0) for row in stem_demanded_skill_rows) + scalar(
        conn,
        """
        SELECT COUNT(*)
        FROM job_skill_map jsm
        JOIN job_postings jp
          ON jp.posting_id = jsm.posting_id
        WHERE jp.industry5_strict_pass = 1
          AND jp.stem_nonstem_label = 'STEM'
          AND COALESCE(jsm.matched_skill_uri, '') = ''
        """,
    )

    credential_overlap_entities = 0
    if overlap_skill_uris:
        credential_overlap_entities = scalar(
            conn,
            f"""
            SELECT COUNT(DISTINCT microcredential_id)
            FROM course_skill_map
            WHERE COALESCE(matched_skill_uri, '') <> ''
              AND matched_skill_uri IN ({placeholders(len(overlap_skill_uris))})
            """,
            sorted(overlap_skill_uris),
        )

    job_occ_rank1 = scalar(
        conn,
        """
        SELECT COUNT(DISTINCT occupation_uri)
        FROM job_occupation_map
        WHERE rank = 1
          AND COALESCE(occupation_uri, '') <> ''
        """,
    )
    job_occ_supported3 = scalar(
        conn,
        """
        SELECT COUNT(*)
        FROM (
          SELECT occupation_uri
          FROM job_occupation_map
          WHERE rank = 1
            AND COALESCE(occupation_uri, '') <> ''
          GROUP BY occupation_uri
          HAVING COUNT(*) >= 3
        )
        """,
    )
    job_occ_supported5 = scalar(
        conn,
        """
        SELECT COUNT(*)
        FROM (
          SELECT occupation_uri
          FROM job_occupation_map
          WHERE rank = 1
            AND COALESCE(occupation_uri, '') <> ''
          GROUP BY occupation_uri
          HAVING COUNT(*) >= 5
        )
        """,
    )

    top_rank1_occupations = fetch_all(
        conn,
        """
        SELECT occupation_label, COUNT(*) AS job_count
        FROM job_occupation_map
        WHERE rank = 1
          AND COALESCE(occupation_uri, '') <> ''
        GROUP BY occupation_uri, occupation_label
        ORDER BY job_count DESC, occupation_label
        LIMIT 15
        """,
    )
    top_demanded_skills = fetch_all(
        conn,
        """
        SELECT matched_skill_label, COUNT(*) AS phrase_count
        FROM job_skill_map
        JOIN job_postings USING (posting_id)
        WHERE job_postings.industry5_strict_pass = 1
          AND COALESCE(job_skill_map.matched_skill_uri, '') <> ''
        GROUP BY matched_skill_uri, matched_skill_label
        ORDER BY phrase_count DESC, matched_skill_label
        LIMIT 20
        """,
    )
    top_unmapped_job_skills = fetch_all(
        conn,
        """
        SELECT skill_phrase, COUNT(*) AS phrase_count
        FROM job_skill_map
        WHERE COALESCE(matched_skill_uri, '') = ''
        GROUP BY skill_phrase
        ORDER BY phrase_count DESC, skill_phrase
        LIMIT 20
        """,
    )
    top_unmapped_course_skills = fetch_all(
        conn,
        """
        SELECT skill_phrase, COUNT(*) AS phrase_count
        FROM course_skill_map
        WHERE COALESCE(matched_skill_uri, '') = ''
        GROUP BY skill_phrase
        ORDER BY phrase_count DESC, skill_phrase
        LIMIT 20
        """,
    )
    top_overlap_skills = fetch_all(
        conn,
        f"""
        SELECT matched_skill_label, COUNT(DISTINCT microcredential_id) AS credential_count
        FROM course_skill_map
        WHERE COALESCE(matched_skill_uri, '') <> ''
          AND matched_skill_uri IN ({placeholders(len(overlap_skill_uris))})
        GROUP BY matched_skill_uri, matched_skill_label
        ORDER BY credential_count DESC, matched_skill_label
        LIMIT 20
        """,
        sorted(overlap_skill_uris),
    ) if overlap_skill_uris else []

    category_phrase_rows = fetch_all(
        conn,
        """
        SELECT
          mc.category,
          COUNT(*) AS phrase_count,
          SUM(CASE WHEN COALESCE(csm.matched_skill_uri, '') <> '' THEN 1 ELSE 0 END) AS mapped_phrase_count
        FROM course_skill_map csm
        JOIN microcredentials mc
          ON mc.microcredential_id = csm.microcredential_id
        GROUP BY mc.category
        HAVING COUNT(*) >= 200
        ORDER BY mapped_phrase_count * 1.0 / COUNT(*) DESC, phrase_count DESC
        """,
    )
    category_coverage = [
        {
            "category": clean_text(row["category"]),
            "phraseCount": int(row["phrase_count"] or 0),
            "mappedPhraseCount": int(row["mapped_phrase_count"] or 0),
            "mappingRatePct": percent(
                int(row["mapped_phrase_count"] or 0), int(row["phrase_count"] or 0)
            ),
        }
        for row in category_phrase_rows
    ]

    zero_mapped_by_category = fetch_all(
        conn,
        """
        SELECT
          category,
          COUNT(*) AS zero_mapped_courses
        FROM microcredentials
        WHERE microcredential_id NOT IN (
          SELECT DISTINCT microcredential_id
          FROM course_skill_map
          WHERE COALESCE(matched_skill_uri, '') <> ''
        )
        GROUP BY category
        ORDER BY zero_mapped_courses DESC, category
        """,
    )

    job_occ_conf_rows = fetch_all(
        conn,
        """
        SELECT COALESCE(confidence, '') AS confidence, COUNT(*) AS item_count
        FROM job_occupation_map
        WHERE rank = 1
        GROUP BY COALESCE(confidence, '')
        ORDER BY item_count DESC, confidence
        """,
    )
    job_skill_conf_rows = fetch_all(
        conn,
        """
        SELECT COALESCE(confidence, '') AS confidence, COUNT(*) AS item_count
        FROM job_skill_map
        WHERE COALESCE(matched_skill_uri, '') <> ''
        GROUP BY COALESCE(confidence, '')
        ORDER BY item_count DESC, confidence
        """,
    )
    course_skill_conf_rows = fetch_all(
        conn,
        """
        SELECT COALESCE(confidence, '') AS confidence, COUNT(*) AS item_count
        FROM course_skill_map
        WHERE COALESCE(matched_skill_uri, '') <> ''
        GROUP BY COALESCE(confidence, '')
        ORDER BY item_count DESC, confidence
        """,
    )

    llm_call_rows = fetch_all(
        conn,
        """
        SELECT
          entity_type,
          task_type,
          response_status,
          COUNT(*) AS call_count,
          COUNT(DISTINCT entity_id) AS distinct_entity_count
        FROM llm_calls
        GROUP BY entity_type, task_type, response_status
        ORDER BY entity_type, task_type, response_status
        """
    )

    successful_pipeline_calls = sum(
        int(row["call_count"] or 0)
        for row in llm_call_rows
        if clean_text(row["response_status"]) == "success"
    )
    processed_entity_denominator = (
        int(coverage["profiles"]["total"])
        + int(coverage["job_postings"]["eligibleEntities"])
        + int(coverage["microcredentials"]["total"])
    )

    llm_snapshot = {
        **llm_snapshot,
        "derived": {
            "avgTokensPerRequest": round_float(
                llm_snapshot["totalTokens"] / llm_snapshot["totalRequests"], 1
            ),
            "avgCostPerRequestUsd": round_float(
                llm_snapshot["spendUsd"] / llm_snapshot["totalRequests"], 6
            ),
            "avgCostPerMillionTokensUsd": round_float(
                (llm_snapshot["spendUsd"] / llm_snapshot["totalTokens"]) * 1_000_000, 2
            ),
            "successfulPipelineCallsInFinalDb": successful_pipeline_calls,
            "requestToSuccessfulCallRatio": round_float(
                llm_snapshot["totalRequests"] / successful_pipeline_calls, 2
            )
            if successful_pipeline_calls
            else 0.0,
            "avgCostPerProcessedEntityUsd": round_float(
                llm_snapshot["spendUsd"] / processed_entity_denominator, 4
            )
            if processed_entity_denominator
            else 0.0,
        },
    }

    summary = {
        "frameworkName": FRAMEWORK_SHORT_NAME,
        "frameworkTitle": FRAMEWORK_TITLE,
        "frameworkFamily": FRAMEWORK_FAMILY,
        "generatedAt": now_utc(),
            "sourceGraphRoot": str(GRAPH_ROOT),
        "manifest": manifest,
        "coverage": coverage,
        "counts": {
            "jobs": {
                "uniqueCanonical": job_total,
                "sourceOccurrences": job_total_occurrences,
                "broadThematicIndustry5Unique": broad_job_total,
                "broadThematicIndustry5SharePct": percent(broad_job_total, job_total),
                "strictIndustry5Unique": strict_job_total,
                "strictIndustry5Occurrences": strict_job_occurrences,
                "strictIndustry5SharePct": percent(strict_job_total, job_total),
                "rawSourceRows": raw_job_source_rows,
                "strictStemMix": strict_stem_mix,
                "strictSourceMix": strict_source_mix,
                "broadSourceMix": broad_source_mix,
                "strictRegionMix": strict_region_mix,
                "dateExclusionBreakdown": date_exclusion_breakdown,
                "postingDateCompleteness": posting_date_completeness,
                "finalMappedBySource": final_mapped_by_source,
                "strictOccupationMatchedEntities": int(
                    coverage["job_postings"]["occupationMatchedEntities"]
                ),
                "strictSkillMatchedEntities": int(
                    coverage["job_postings"]["skillMatchedEntities"]
                ),
                "strictSkillPhraseTotal": int(coverage["job_postings"]["skillPhrases"]),
                "strictMappedSkillPhraseTotal": int(
                    coverage["job_postings"]["mappedSkillPhrases"]
                ),
                "strictOccupationReachAnyRank": int(
                    coverage["esco"]["industry5Occupations"]
                ),
                "strictOccupationReachPrimaryRank1": job_occ_rank1,
                "strictPrimaryOccupationsSupportedByAtLeast3Jobs": job_occ_supported3,
                "strictPrimaryOccupationsSupportedByAtLeast5Jobs": job_occ_supported5,
            },
            "microcredentials": {
                "total": int(coverage["microcredentials"]["total"]),
                "coursesWithSkillRows": scalar(
                    conn, "SELECT COUNT(DISTINCT microcredential_id) FROM course_skill_map"
                ),
                "coursesWithMappedSkill": int(
                    coverage["microcredentials"]["skillMatchedEntities"]
                ),
                "coursesWithoutSkillRows": scalar(
                    conn,
                    """
                    SELECT COUNT(*)
                    FROM microcredentials
                    WHERE microcredential_id NOT IN (
                      SELECT DISTINCT microcredential_id
                      FROM course_skill_map
                    )
                    """,
                ),
                "skillPhraseTotal": int(coverage["microcredentials"]["skillPhrases"]),
                "mappedSkillPhraseTotal": int(
                    coverage["microcredentials"]["mappedSkillPhrases"]
                ),
                "averageLlmTextLength": round_float(
                    conn.execute(
                        "SELECT AVG(LENGTH(llm_text)) FROM microcredentials"
                    ).fetchone()[0]
                    or 0.0,
                    1,
                ),
                "averageMappedSkillsPerCourse": round_float(
                    conn.execute(
                        """
                        SELECT AVG(mapped_count)
                        FROM (
                          SELECT COUNT(*) AS mapped_count
                          FROM course_skill_map
                          WHERE COALESCE(matched_skill_uri, '') <> ''
                          GROUP BY microcredential_id
                        )
                        """
                    ).fetchone()[0]
                    or 0.0,
                    2,
                ),
            },
            "esco": {
                "occupationsTotal": int(coverage["esco"]["occupations"]),
                "skillsTotal": int(coverage["esco"]["skills"]),
                "essentialEdges": int(coverage["esco"]["essentialEdges"]),
            },
            "overlap": {
                "demandedSkillsDistinct": len(demanded_skill_uris),
                "suppliedSkillsDistinct": len(supplied_skill_uris),
                "overlapSkillsDistinct": len(overlap_skill_uris),
                "demandOnlySkillsDistinct": len(demanded_skill_uris - supplied_skill_uris),
                "credentialEntitiesTouchingDemand": credential_overlap_entities,
            },
            "graph": {
                "canonicalNodeCount": int(coverage["graph"]["nodes"]),
                "canonicalEdgeCount": int(coverage["graph"]["edges"]),
            },
            "paperStemAnalysis": {
                "postingCount": strict_stem_mix.get("STEM", {}).get("uniqueCount", 0),
                "skillPhraseTotal": stem_skill_phrase_total,
                "mappedSkillPhraseTotal": sum(
                    int(row["phrase_count"] or 0) for row in stem_demanded_skill_rows
                ),
                "demandedSkillsDistinct": len(stem_demanded_skill_uris),
                "coveredDemandedSkillsDistinct": len(stem_overlap_skill_uris),
                "gapSkillsDistinct": len(stem_demanded_skill_uris - supplied_skill_uris),
                "coveragePct": percent(len(stem_overlap_skill_uris), len(stem_demanded_skill_uris)),
            },
        },
        "quality": {
            "jobRank1OccupationConfidence": {
                clean_text(row["confidence"]) or "unspecified": {
                    "count": int(row["item_count"] or 0),
                    "sharePct": percent(int(row["item_count"] or 0), 583),
                }
                for row in job_occ_conf_rows
            },
            "jobSkillConfidence": {
                clean_text(row["confidence"]) or "unspecified": {
                    "count": int(row["item_count"] or 0),
                    "sharePct": percent(
                        int(row["item_count"] or 0),
                        int(coverage["job_postings"]["mappedSkillPhrases"]),
                    ),
                }
                for row in job_skill_conf_rows
            },
            "courseSkillConfidence": {
                clean_text(row["confidence"]) or "unspecified": {
                    "count": int(row["item_count"] or 0),
                    "sharePct": percent(
                        int(row["item_count"] or 0),
                        int(coverage["microcredentials"]["mappedSkillPhrases"]),
                    ),
                }
                for row in course_skill_conf_rows
            },
            "microcredentialCategoryPhraseCoverage": category_coverage,
            "zeroMappedCoursesByCategory": [
                {
                    "category": clean_text(row["category"]),
                    "zeroMappedCourses": int(row["zero_mapped_courses"] or 0),
                }
                for row in zero_mapped_by_category
            ],
            "orphanReferenceCounts": {
                "jobSkill": scalar(
                    conn,
                    """
                    SELECT COUNT(*)
                    FROM job_skill_map m
                    LEFT JOIN esco_skills s
                      ON s.skill_uri = m.matched_skill_uri
                    WHERE COALESCE(m.matched_skill_uri, '') <> ''
                      AND s.skill_uri IS NULL
                    """,
                ),
                "jobOccupation": scalar(
                    conn,
                    """
                    SELECT COUNT(*)
                    FROM job_occupation_map m
                    LEFT JOIN esco_occupations o
                      ON o.occupation_uri = m.occupation_uri
                    WHERE COALESCE(m.occupation_uri, '') <> ''
                      AND o.occupation_uri IS NULL
                    """,
                ),
                "courseSkill": scalar(
                    conn,
                    """
                    SELECT COUNT(*)
                    FROM course_skill_map m
                    LEFT JOIN esco_skills s
                      ON s.skill_uri = m.matched_skill_uri
                    WHERE COALESCE(m.matched_skill_uri, '') <> ''
                      AND s.skill_uri IS NULL
                    """,
                ),
            },
        },
        "rankings": {
            "topPrimaryOccupations": [
                {
                    "occupationLabel": clean_text(row["occupation_label"]),
                    "jobCount": int(row["job_count"] or 0),
                }
                for row in top_rank1_occupations
            ],
            "topDemandedSkills": [
                {
                    "skillLabel": clean_text(row["matched_skill_label"]),
                    "phraseCount": int(row["phrase_count"] or 0),
                }
                for row in top_demanded_skills
            ],
            "topOverlapSkillsByCredentialSupport": [
                {
                    "skillLabel": clean_text(row["matched_skill_label"]),
                    "credentialCount": int(row["credential_count"] or 0),
                }
                for row in top_overlap_skills
            ],
            "topUnmappedJobSkillPhrases": [
                {
                    "skillPhrase": clean_text(row["skill_phrase"]),
                    "phraseCount": int(row["phrase_count"] or 0),
                }
                for row in top_unmapped_job_skills
            ],
            "topUnmappedCourseSkillPhrases": [
                {
                    "skillPhrase": clean_text(row["skill_phrase"]),
                    "phraseCount": int(row["phrase_count"] or 0),
                }
                for row in top_unmapped_course_skills
            ],
        },
        "llmOperations24h": llm_snapshot,
        "llmCallAudit": llm_call_rows,
        "insights": [
            "Strict Industry 5.0 filtering reduced the canonical job universe from 16,022 unique postings to 695 analyzable roles before ESCO mapping.",
            "Thematically relevant Industry 5.0 jobs are materially broader than the strict paper subset: 1,666 jobs meet the score-and-dimension threshold, but the frozen date protocol and missing dates reduce the final strict set to 695.",
            "The final canonical graph is structurally clean with zero orphan ESCO references across job, profile, and course mapping tables.",
            "Occupation reach is narrower than job relevance: 695 strict Industry 5.0 jobs map to 264 ESCO occupations across all ranks and 156 primary occupations at rank 1.",
            "Microcredential mapping is structurally complete but semantically weaker in technical domains; Data Science, Computer Science, Information Technology, and Math And Logic all map worse than business- and social-science-heavy categories.",
            "Operationally, request volume exceeded successful final-db call volume because retries, shard resumes, and reruns amplified API traffic during full-corpus processing.",
        ],
    }
    return summary


def build_readme(summary: dict[str, Any], graph: dict[str, Any]) -> str:
    jobs = summary["counts"]["jobs"]
    micro = summary["counts"]["microcredentials"]
    overlap = summary["counts"]["overlap"]
    paper_stem = summary["counts"]["paperStemAnalysis"]
    llm_ops = summary["llmOperations24h"]
    framework_name = summary["frameworkName"]
    framework_title = summary["frameworkTitle"]
    framework_family = summary["frameworkFamily"]
    return f"""# Paper Package

**{framework_name}: {framework_title}**

This package reflects the current paper-facing state of {framework_name}, the ESCO-linked mapping layer within the broader **{framework_family} (CORE)** application family.

This folder was rebuilt against the current canonical graph at `data/fully-mapped-graph` and aligned to the current manuscript structure.

## Current state snapshot

- Canonical job postings: {jobs['uniqueCanonical']:,} unique rows from {jobs['sourceOccurrences']:,} source occurrences
- Broad thematic Industry 5.0 jobs: {jobs['broadThematicIndustry5Unique']:,} postings ({jobs['broadThematicIndustry5SharePct']:.1f}% of canonical jobs)
- Strict Industry 5.0 job subset before STEM filtering: {jobs['strictIndustry5Unique']:,} postings ({jobs['strictIndustry5SharePct']:.1f}% of canonical jobs)
- Strict I5 STEM / Non-STEM / Review: {jobs['strictStemMix'].get('STEM', {}).get('uniqueCount', 0):,} / {jobs['strictStemMix'].get('Non-STEM', {}).get('uniqueCount', 0):,} / {jobs['strictStemMix'].get('Review', {}).get('uniqueCount', 0):,}
- Strict I5 jobs with ESCO occupation match: {jobs['strictOccupationMatchedEntities']:,}
- Strict I5 jobs with at least one ESCO skill match: {jobs['strictSkillMatchedEntities']:,}
- Final paper STEM analytic subset: {paper_stem['postingCount']:,} postings
- STEM job-skill phrases: {paper_stem['skillPhraseTotal']:,} extracted / {paper_stem['mappedSkillPhraseTotal']:,} ESCO-mapped
- STEM demanded ESCO skills: {paper_stem['demandedSkillsDistinct']:,}
- STEM demanded skills with credential coverage: {paper_stem['coveredDemandedSkillsDistinct']:,} ({paper_stem['coveragePct']:.1f}%)
- STEM gap skills without credential coverage: {paper_stem['gapSkillsDistinct']:,}
- Broader strict-set demanded ESCO skills: {overlap['demandedSkillsDistinct']:,}
- Broader strict-set demanded skills with visible credential overlap: {overlap['overlapSkillsDistinct']:,}
- Microcredentials with at least one mapped ESCO skill: {micro['coursesWithMappedSkill']:,} of {micro['total']:,}
- Canonical graph size: {summary['counts']['graph']['canonicalNodeCount']:,} nodes / {summary['counts']['graph']['canonicalEdgeCount']:,} edges
- Paper overlap graph size: {graph['metadata']['nodeCount']:,} nodes / {graph['metadata']['linkCount']:,} links

## 24-hour LLM operations snapshot

- Total requests: {llm_ops['totalRequests']:,}
- Total tokens: {llm_ops['totalTokens']:,}
- Spend: ${llm_ops['spendUsd']:.2f} of ${llm_ops['spendCapUsd']:.2f}
- Credit balance at capture: ${llm_ops['creditBalanceUsd']:.2f}
- Average tokens per request: {llm_ops['derived']['avgTokensPerRequest']:,}
- Average cost per processed entity: ${llm_ops['derived']['avgCostPerProcessedEntityUsd']:.4f}

## Important caveat

The SerpAPI and ATS collections were recall-first. The broad thematic Industry 5.0 pool is therefore larger than the strict dated subset, and the submitted paper's final analytic subset is the STEM portion of that strict set. Jobs only enter the strict subset if they meet the score-and-dimension threshold and also survive the frozen 12-month study window with a usable posting date. The final paper subset (`{paper_stem['postingCount']:,}` STEM postings) is therefore materially smaller than both the broad thematic pool (`{jobs['broadThematicIndustry5Unique']:,}`) and the full strict dated subset (`{jobs['strictIndustry5Unique']:,}`).

## Source composition

- Public ATS raw rows: {jobs['rawSourceRows'].get('public_ats', 0):,} -> broad thematic I5: {next((row['broadThematicCount'] for row in jobs['broadSourceMix'] if row['sourceType'] == 'public_ats'), 0):,} -> strict subset: {next((row['strictCount'] for row in jobs['broadSourceMix'] if row['sourceType'] == 'public_ats'), 0):,}
- SerpAPI raw rows: {jobs['rawSourceRows'].get('job_search_api', 0):,} -> broad thematic I5: {next((row['broadThematicCount'] for row in jobs['broadSourceMix'] if row['sourceType'] == 'job_search_api'), 0):,} -> strict subset: {next((row['strictCount'] for row in jobs['broadSourceMix'] if row['sourceType'] == 'job_search_api'), 0):,}
- LinkedIn raw rows: {jobs['rawSourceRows'].get('linkedin', 0):,} -> broad thematic I5: {next((row['broadThematicCount'] for row in jobs['broadSourceMix'] if row['sourceType'] == 'linkedin'), 0):,} -> strict subset: {next((row['strictCount'] for row in jobs['broadSourceMix'] if row['sourceType'] == 'linkedin'), 0):,}

## Files

- `paper_summary_stats.json`: machine-readable current-state counts, quality metrics, rankings, and insights
- `llm_operations_24h_snapshot.json`: user-supplied operational cost/request snapshot plus derived metrics
- `job_postings_required_skills_esco.csv`: strict Industry 5.0 jobs flattened to posting + primary occupation + skill mapping rows
- `credentials_skills_esco.csv`: microcredentials flattened to course + skill mapping rows
- `insight_graph.json`: paper-focused occupation-skill-credential overlap graph derived from the canonical store
- `paper_graph.sqlite`: SQLite form of `insight_graph.json` for reviewers who prefer tabular graph inspection
- `build_paper_ready_artifacts.py`: rebuild script for all generated artifacts in this directory
"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Build the CORE-ATLAS paper package from data/fully-mapped-graph."
    )
    parser.add_argument("--graph-root", default=str(GRAPH_ROOT))
    parser.add_argument("--output-dir", default=str(OUTPUT_DIR))
    parser.add_argument("--llm-24h-total-tokens", type=int, default=DEFAULT_LLM_SNAPSHOT["totalTokens"])
    parser.add_argument("--llm-24h-requests", type=int, default=DEFAULT_LLM_SNAPSHOT["totalRequests"])
    parser.add_argument(
        "--llm-24h-responses",
        type=int,
        default=DEFAULT_LLM_SNAPSHOT["responsesAndChatCompletions"],
    )
    parser.add_argument("--llm-24h-spend-usd", type=float, default=DEFAULT_LLM_SNAPSHOT["spendUsd"])
    parser.add_argument(
        "--llm-24h-spend-cap-usd",
        type=float,
        default=DEFAULT_LLM_SNAPSHOT["spendCapUsd"],
    )
    parser.add_argument(
        "--llm-24h-credit-balance-usd",
        type=float,
        default=DEFAULT_LLM_SNAPSHOT["creditBalanceUsd"],
    )
    parser.add_argument("--llm-snapshot-date", default=DEFAULT_LLM_SNAPSHOT["snapshotDate"])
    return parser


def main(argv: list[str] | None = None) -> None:
    args = build_parser().parse_args(argv)
    graph_root = Path(args.graph_root).resolve()
    output_dir = Path(args.output_dir).resolve()
    graph_db = graph_root / "graph.sqlite"
    manifest_json = graph_root / "run_manifest.json"
    coverage_json = graph_root / "mapping_coverage.json"

    output_dir.mkdir(parents=True, exist_ok=True)

    manifest = load_json(manifest_json)
    coverage = load_json(coverage_json)
    llm_snapshot = {
        "frameworkName": FRAMEWORK_SHORT_NAME,
        "frameworkTitle": FRAMEWORK_TITLE,
        "period": "24h",
        "snapshotDate": args.llm_snapshot_date,
        "totalTokens": args.llm_24h_total_tokens,
        "totalRequests": args.llm_24h_requests,
        "responsesAndChatCompletions": args.llm_24h_responses,
        "spendUsd": args.llm_24h_spend_usd,
        "spendCapUsd": args.llm_24h_spend_cap_usd,
        "creditBalanceUsd": args.llm_24h_credit_balance_usd,
        "source": DEFAULT_LLM_SNAPSHOT["source"],
    }

    with sqlite3.connect(graph_db) as conn:
        conn.row_factory = sqlite3.Row
        job_rows = build_job_rows(conn)
        credential_rows = build_credential_rows(conn)
        graph = build_insight_graph(conn)
        summary = build_summary(conn, manifest, coverage, llm_snapshot)

    summary["counts"]["graph"]["paperOverlapNodeCount"] = int(graph["metadata"]["nodeCount"])
    summary["counts"]["graph"]["paperOverlapLinkCount"] = int(graph["metadata"]["linkCount"])

    readme_path = output_dir / "README.md"
    readme_path.write_text(build_readme(summary, graph), encoding="utf-8")

    write_csv(
        output_dir / JOB_OUTPUT_CSV.name,
        job_rows,
        [
            "posting_id",
            "job_title",
            "employer",
            "location",
            "region_group",
            "source_type",
            "source_count",
            "posting_date",
            "stem_nonstem_label",
            "industry5_strict_pass",
            "industry_5_0_total_score",
            "industry_5_0_dimension_count",
            "human_centricity_score",
            "sustainability_score",
            "resilience_score",
            "technology_score",
            "include_exclude_decision",
            "inclusion_rationale",
            "canonical_url",
            "primary_esco_occupation_label",
            "primary_esco_occupation_uri",
            "primary_esco_occupation_confidence",
            "raw_skill_text",
            "esco_skill_label",
            "esco_skill_uri",
            "skill_match_confidence",
            "skill_match_rationale",
            "skill_match_status",
            "candidate_labels_json",
            "prompt_version",
            "model",
        ],
    )
    write_csv(
        output_dir / CREDENTIAL_OUTPUT_CSV.name,
        credential_rows,
        [
            "microcredential_id",
            "credential_name",
            "category",
            "source_url",
            "language",
            "what_you_learn_present",
            "skills_text_present",
            "content_length",
            "llm_text_length",
            "raw_skill_text",
            "esco_skill_label",
            "esco_skill_uri",
            "skill_match_confidence",
            "skill_match_rationale",
            "skill_match_status",
            "candidate_labels_json",
            "prompt_version",
            "model",
        ],
    )
    write_json(output_dir / GRAPH_OUTPUT_JSON.name, graph)
    write_paper_graph_sqlite(output_dir / GRAPH_OUTPUT_SQLITE.name, graph)
    write_json(output_dir / SUMMARY_OUTPUT_JSON.name, summary)
    write_json(output_dir / LLM_OPS_OUTPUT_JSON.name, llm_snapshot)

    print(f"Wrote {readme_path}")
    print(f"Wrote {output_dir / JOB_OUTPUT_CSV.name}")
    print(f"Wrote {output_dir / CREDENTIAL_OUTPUT_CSV.name}")
    print(f"Wrote {output_dir / GRAPH_OUTPUT_JSON.name}")
    print(f"Wrote {output_dir / GRAPH_OUTPUT_SQLITE.name}")
    print(f"Wrote {output_dir / SUMMARY_OUTPUT_JSON.name}")
    print(f"Wrote {output_dir / LLM_OPS_OUTPUT_JSON.name}")


if __name__ == "__main__":
    main()
