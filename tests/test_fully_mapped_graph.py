import csv
import json
import tempfile
import unittest
from pathlib import Path

from pipeline.fully_mapped_graph.core import (
    PipelineConfig,
    build_candidate_index,
    build_graph_command,
    build_job_dedupe_key,
    connect_db,
    export_dashboard_command,
    normalize_job_row,
    retrieve_candidates,
    stage_command,
)


def write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


class FullyMappedGraphTests(unittest.TestCase):
    def make_config(self, root: Path) -> PipelineConfig:
        return PipelineConfig(
            source_root=root / "data" / "origin-source-data",
            graph_root=root / "data" / "fully-mapped-graph",
            graph_db=root / "data" / "fully-mapped-graph" / "graph.sqlite",
            graph_json=root / "data" / "fully-mapped-graph" / "graph.json",
            nodes_csv=root / "data" / "fully-mapped-graph" / "nodes.csv",
            edges_csv=root / "data" / "fully-mapped-graph" / "edges.csv",
            run_manifest=root / "data" / "fully-mapped-graph" / "run_manifest.json",
            mapping_coverage=root / "data" / "fully-mapped-graph" / "mapping_coverage.json",
            api_key="test-key",
            model="gpt-4o-mini",
            base_url="https://api.openai.com/v1",
            timeout=30.0,
            limit=0,
            offset=0,
            entity_type="all",
            resume=True,
        )

    def seed_sources(self, root: Path) -> None:
        source_root = root / "data" / "origin-source-data"
        write_csv(
            source_root / "ESCO" / "esco_essential.csv",
            ["occupation_uri", "occupation_label", "skill_uri", "skill_label"],
            [
                {
                    "occupation_uri": "occ:ml-engineer",
                    "occupation_label": "machine learning engineer",
                    "skill_uri": "skill:python",
                    "skill_label": "python",
                },
                {
                    "occupation_uri": "occ:ml-engineer",
                    "occupation_label": "machine learning engineer",
                    "skill_uri": "skill:model-deploy",
                    "skill_label": "deploy machine learning models",
                },
                {
                    "occupation_uri": "occ:data-analyst",
                    "occupation_label": "data analyst",
                    "skill_uri": "skill:sql",
                    "skill_label": "sql",
                },
            ],
        )
        (source_root / "ESCO" / "esco-v1.2.1.json-ld").write_text(
            json.dumps({"@graph": []}),
            encoding="utf-8",
        )
        write_csv(
            source_root / "coursera-data-kaggle" / "courses_en.csv",
            [
                "url",
                "name",
                "category",
                "what_you_learn",
                "skills",
                "language",
                "instructors",
                "content",
            ],
            [
                {
                    "url": "https://example.com/course-1",
                    "name": "Applied ML",
                    "category": "Data",
                    "what_you_learn": "Deploy models",
                    "skills": "Python, SQL",
                    "language": "English",
                    "instructors": "[]",
                    "content": "Build and deploy machine learning models",
                }
            ],
        )
        (source_root / "user_profiles" / "synthetic").mkdir(parents=True, exist_ok=True)
        (source_root / "user_profiles" / "synthetic" / "profiles.jsonl").write_text(
            json.dumps(
                {
                    "profile_id": "p1",
                    "name": "ML learner",
                    "raw_text": "Built Python dashboards and deployed ML models.",
                    "stated_goal": "machine learning engineer role",
                }
            )
            + "\n",
            encoding="utf-8",
        )
        write_csv(
            source_root / "job-postings" / "ats-scraper" / "ats_jobs_expanded_2026-05-24.csv",
            [
                "candidate_id",
                "source_record_id",
                "source_url",
                "canonical_url",
                "job_title",
                "employer",
                "location",
                "posting_date",
                "job_summary",
                "responsibilities_text",
                "qualifications_text",
                "skills_text",
                "posting_text",
                "stem_nonstem_label",
                "stem_nonstem_rationale",
                "classification_method",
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
            ],
            [
                {
                    "candidate_id": "ats-1",
                    "source_record_id": "ats-1",
                    "source_url": "https://example.com/job-1",
                    "canonical_url": "https://example.com/job-1",
                    "job_title": "Machine Learning Engineer",
                    "employer": "Acme",
                    "location": "Remote",
                    "posting_date": "2026-05-20",
                    "job_summary": "Build ML systems",
                    "responsibilities_text": "Deploy models",
                    "qualifications_text": "Python and SQL",
                    "skills_text": "Python, SQL",
                    "posting_text": "Deploy models with Python and SQL",
                    "stem_nonstem_label": "STEM",
                    "stem_nonstem_rationale": "technical title evidence",
                    "classification_method": "glossary",
                    "human_centricity_score": "1",
                    "human_centricity_evidence": "worker training",
                    "sustainability_score": "0",
                    "sustainability_evidence": "",
                    "resilience_score": "1",
                    "resilience_evidence": "reliable systems",
                    "technology_score": "2",
                    "technology_evidence": "ML systems",
                    "industry_5_0_total_score": "4",
                    "industry_5_0_dimension_count": "3",
                    "include_exclude_decision": "include_candidate",
                    "inclusion_rationale": "score 4 across 3 dimensions",
                    "duplicate_group_id": "url:job-1",
                    "review_status": "machine_screened",
                }
            ],
        )
        write_csv(
            source_root / "job-postings" / "serpAPI" / "serpapi_jobs_all_deduped_2026-05-24.csv",
            [
                "candidate_id",
                "source_record_id",
                "source_url",
                "canonical_url",
                "job_title",
                "employer",
                "location",
                "posting_date",
                "job_summary",
                "responsibilities_text",
                "qualifications_text",
                "skills_text",
                "posting_text",
                "stem_nonstem_label",
                "stem_nonstem_rationale",
                "classification_method",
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
            ],
            [
                {
                    "candidate_id": "serp-1",
                    "source_record_id": "serp-1",
                    "source_url": "https://example.com/job-1?dup=true",
                    "canonical_url": "https://example.com/job-1",
                    "job_title": "Machine Learning Engineer",
                    "employer": "Acme",
                    "location": "Remote",
                    "posting_date": "2026-05-20",
                    "job_summary": "Build ML systems",
                    "responsibilities_text": "",
                    "qualifications_text": "Python and SQL",
                    "skills_text": "Python, SQL",
                    "posting_text": "Deploy models with Python and SQL",
                    "stem_nonstem_label": "STEM",
                    "stem_nonstem_rationale": "technical title evidence",
                    "classification_method": "glossary",
                    "human_centricity_score": "1",
                    "human_centricity_evidence": "worker training",
                    "sustainability_score": "0",
                    "sustainability_evidence": "",
                    "resilience_score": "1",
                    "resilience_evidence": "reliable systems",
                    "technology_score": "2",
                    "technology_evidence": "ML systems",
                    "industry_5_0_total_score": "4",
                    "industry_5_0_dimension_count": "3",
                    "include_exclude_decision": "include_candidate",
                    "inclusion_rationale": "score 4 across 3 dimensions",
                    "duplicate_group_id": "url:job-1",
                    "review_status": "machine_screened",
                }
            ],
        )
        write_csv(
            source_root / "job-postings" / "linkedin-jobs" / "LinkedIn_RDB_three.csv",
            [
                "job_id",
                "title",
                "description",
                "job_location",
                "company_id",
            ],
            [
                {
                    "job_id": "ln-1",
                    "title": "Data Analyst",
                    "description": "Analyze data with SQL",
                    "job_location": "New York, NY",
                    "company_id": "co-2",
                }
            ],
        )

    def test_retrieve_candidates_prefers_exact_and_overlap(self):
        index = build_candidate_index(
            [
                ("skill:python", "python"),
                ("skill:sql", "sql"),
                ("skill:models", "deploy machine learning models"),
            ]
        )
        found = retrieve_candidates(index, "deploy machine learning models", 2)
        self.assertEqual(found[0].uri, "skill:models")
        self.assertEqual(found[1].uri, "skill:python")

    def test_stage_dedupes_duplicate_job_urls(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self.seed_sources(root)
            config = self.make_config(root)
            stage_command(config)
            with connect_db(config.graph_db) as conn:
                count = conn.execute("SELECT COUNT(*) FROM job_postings").fetchone()[0]
                self.assertEqual(count, 2)
                source_count = conn.execute(
                    "SELECT source_count FROM job_postings WHERE canonical_url = ?",
                    ("https://example.com/job-1",),
                ).fetchone()[0]
                self.assertEqual(source_count, 2)

    def test_graph_export_matches_views(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self.seed_sources(root)
            config = self.make_config(root)
            stage_command(config)
            with connect_db(config.graph_db) as conn:
                conn.execute(
                    """
                    INSERT INTO profile_skill_map (
                      profile_id, skill_phrase, matched_skill_uri, matched_skill_label, match_index,
                      confidence, rationale, candidate_labels_json, input_hash, prompt_version, model
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        "p1",
                        "Python",
                        "skill:python",
                        "python",
                        1,
                        "high",
                        "exact",
                        json.dumps(["python"]),
                        "h1",
                        "fully-mapped-graph-v1",
                        "gpt-4o-mini",
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO profile_occupation_map (
                      profile_id, occupation_uri, occupation_label, rank, is_primary, confidence,
                      rationale, candidate_labels_json, input_hash, prompt_version, model
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        "p1",
                        "occ:ml-engineer",
                        "machine learning engineer",
                        1,
                        1,
                        "high",
                        "best fit",
                        json.dumps(["machine learning engineer"]),
                        "h2",
                        "fully-mapped-graph-v1",
                        "gpt-4o-mini",
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO job_skill_map (
                      posting_id, skill_phrase, matched_skill_uri, matched_skill_label, match_index,
                      confidence, rationale, candidate_labels_json, input_hash, prompt_version, model
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        conn.execute("SELECT posting_id FROM job_postings ORDER BY posting_id LIMIT 1").fetchone()[0],
                        "Python",
                        "skill:python",
                        "python",
                        1,
                        "high",
                        "best fit",
                        json.dumps(["python"]),
                        "h3",
                        "fully-mapped-graph-v1",
                        "gpt-4o-mini",
                    ),
                )
                conn.commit()
            build_graph_command(config)
            export_dashboard_command(config)
            payload = json.loads(config.graph_json.read_text(encoding="utf-8"))
            self.assertGreater(payload["nodeCount"], 0)
            self.assertGreater(payload["edgeCount"], 0)
            coverage = json.loads(config.mapping_coverage.read_text(encoding="utf-8"))
            self.assertIn("processedEntities", coverage["profiles"])
            self.assertIn("occupationMatchedEntities", coverage["profiles"])
            self.assertIn("skillMatchedEntities", coverage["profiles"])
            self.assertEqual(coverage["profiles"]["mappedOccupationEntities"], 1)
            self.assertEqual(coverage["job_postings"]["eligibleEntities"], 1)
            strict_jobs = [
                node for node in payload["nodes"] if node["nodeType"] == "job_posting"
            ]
            self.assertTrue(strict_jobs)
            self.assertTrue(strict_jobs[0]["industry5StrictPass"])
            self.assertTrue(config.nodes_csv.is_file())
            self.assertTrue(config.edges_csv.is_file())

    def test_build_job_dedupe_key_falls_back_to_text_hash(self):
        row = normalize_job_row(
            {
                "job_id": "1",
                "title": "Data Analyst",
                "description": "Analyze data with SQL",
                "job_location": "Remote",
                "company_id": "Acme",
            },
            "linkedin",
        )
        key1 = build_job_dedupe_key(
            canonical_url="",
            title="Data Analyst",
            employer="Acme",
            location="Remote",
            llm_text=row["llm_text"],
        )
        self.assertEqual(key1, row["dedupe_key"])


if __name__ == "__main__":
    unittest.main()
