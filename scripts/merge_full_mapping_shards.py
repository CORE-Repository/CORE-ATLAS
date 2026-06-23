from __future__ import annotations

import argparse
from pathlib import Path
import sqlite3

from pipeline.fully_mapped_graph.core import (
    build_graph_command,
    default_config,
    export_dashboard_command,
)

MERGE_TABLES = (
    "profile_skill_map",
    "profile_occupation_map",
    "job_skill_map",
    "job_occupation_map",
    "course_skill_map",
    "llm_calls",
)


def merge_shard(master_db: Path, shard_db: Path) -> None:
    conn = sqlite3.connect(str(master_db))
    try:
        conn.execute("ATTACH DATABASE ? AS shard", (str(shard_db),))
        for table in MERGE_TABLES:
            columns = [
                row[1]
                for row in conn.execute(f"PRAGMA table_info({table})").fetchall()
            ]
            column_sql = ", ".join(columns)
            conn.execute(
                f"INSERT OR REPLACE INTO {table} ({column_sql}) "
                f"SELECT {column_sql} FROM shard.{table}"
            )
        conn.commit()
        conn.execute("DETACH DATABASE shard")
    finally:
        conn.close()


def prune_non_strict_job_mappings(master_db: Path) -> None:
    conn = sqlite3.connect(str(master_db))
    try:
        conn.execute(
            """
            DELETE FROM job_skill_map
            WHERE posting_id IN (
              SELECT posting_id
              FROM job_postings
              WHERE industry5_strict_pass != 1
            )
            """
        )
        conn.execute(
            """
            DELETE FROM job_occupation_map
            WHERE posting_id IN (
              SELECT posting_id
              FROM job_postings
              WHERE industry5_strict_pass != 1
            )
            """
        )
        conn.commit()
    finally:
        conn.close()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--graph-root",
        default="data/fully-mapped-graph",
        help="Canonical output root to merge shard results into",
    )
    parser.add_argument(
        "--shard-root",
        default="data/fully-mapped-graph-shards",
        help="Directory holding shard graph roots",
    )
    parser.add_argument(
        "--shard-pattern",
        default="*-i5-strict-*/graph.sqlite",
        help="Glob under shard-root for shard graph.sqlite files to merge",
    )
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[1]
    graph_root = (repo_root / args.graph_root).resolve()
    shard_root = (repo_root / args.shard_root).resolve()
    master_db = graph_root / "graph.sqlite"

    shard_dbs = sorted(shard_root.glob(args.shard_pattern))
    if not shard_dbs:
        raise SystemExit(
            f"No shard databases found under {shard_root} matching {args.shard_pattern}"
        )

    for shard_db in shard_dbs:
        print(f"[merge] {shard_db.relative_to(repo_root)}", flush=True)
        merge_shard(master_db, shard_db)

    prune_non_strict_job_mappings(master_db)
    config = default_config(graph_root=graph_root)
    build_graph_command(config)
    export_dashboard_command(config)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
