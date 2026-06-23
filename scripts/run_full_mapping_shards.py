from __future__ import annotations

import argparse
import shlex
import shutil
import sqlite3
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]


def run_command(command: list[str]) -> tuple[str, int]:
    text = shlex.join(command)
    print(f"[runner] start {text}", flush=True)
    result = subprocess.run(command, cwd=ROOT_DIR, check=False)
    print(f"[runner] done ({result.returncode}) {text}", flush=True)
    return text, result.returncode


def run_setup(command: list[str]) -> None:
    text = shlex.join(command)
    print(f"[setup] {text}", flush=True)
    result = subprocess.run(command, cwd=ROOT_DIR, check=False)
    if result.returncode != 0:
        raise SystemExit(result.returncode)


def scalar(db_path: Path, sql: str) -> int:
    conn = sqlite3.connect(str(db_path))
    try:
        row = conn.execute(sql).fetchone()
        return int(row[0] if row and row[0] is not None else 0)
    finally:
        conn.close()


def shard_ranges(total: int, shard_count: int) -> list[tuple[int, int, int]]:
    if total <= 0:
        return []
    shard_count = max(1, min(shard_count, total))
    base, extra = divmod(total, shard_count)
    offset = 0
    ranges: list[tuple[int, int, int]] = []
    for index in range(shard_count):
        size = base + (1 if index < extra else 0)
        if size <= 0:
            continue
        ranges.append((index, offset, size))
        offset += size
    return ranges


def ensure_shard_db(master_db: Path, shard_root: Path, refresh: bool) -> Path:
    shard_root.mkdir(parents=True, exist_ok=True)
    shard_db = shard_root / "graph.sqlite"
    if refresh and shard_db.exists():
        shard_db.unlink()
    if not shard_db.exists():
        shutil.copy2(master_db, shard_db)
    return shard_db


def build_map_command(
    *,
    source_root: str,
    graph_root: str,
    entity_type: str,
    offset: int,
    limit: int,
    model: str,
) -> list[str]:
    return [
        "python3",
        "-m",
        "pipeline.fully_mapped_graph",
        "map",
        "--source-root",
        source_root,
        "--graph-root",
        graph_root,
        "--entity-type",
        entity_type,
        "--offset",
        str(offset),
        "--limit",
        str(limit),
        "--model",
        model,
        "--resume",
    ]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-root", default="data/origin-source-data")
    parser.add_argument("--graph-root", default="data/fully-mapped-graph")
    parser.add_argument("--shard-root", default="data/fully-mapped-graph-shards")
    parser.add_argument("--concurrency", type=int, default=4, help="Maximum concurrent shard workers")
    parser.add_argument("--job-shards", type=int, default=8, help="How many strict Industry 5.0 job shards to create")
    parser.add_argument("--course-shards", type=int, default=4, help="How many course shards to create")
    parser.add_argument("--model", default="gpt-5.4-mini", help="OpenAI-compatible chat model name")
    parser.add_argument(
        "--refresh-shards",
        action="store_true",
        help="Recopy the staged master graph.sqlite into strict shard roots before mapping",
    )
    args = parser.parse_args()

    graph_root = (ROOT_DIR / args.graph_root).resolve()
    shard_root = (ROOT_DIR / args.shard_root).resolve()
    master_db = graph_root / "graph.sqlite"

    run_setup(
        [
            "python3",
            "-m",
            "pipeline.fully_mapped_graph",
            "stage",
            "--source-root",
            args.source_root,
            "--graph-root",
            args.graph_root,
            "--model",
            args.model,
        ]
    )
    run_setup(
        [
            "python3",
            "-m",
            "pipeline.fully_mapped_graph",
            "map",
            "--source-root",
            args.source_root,
            "--graph-root",
            args.graph_root,
            "--entity-type",
            "profiles",
            "--model",
            args.model,
            "--resume",
        ]
    )

    strict_job_total = scalar(
        master_db,
        "SELECT COUNT(*) FROM job_postings WHERE industry5_strict_pass = 1",
    )
    course_total = scalar(master_db, "SELECT COUNT(*) FROM microcredentials")
    print(
        f"[setup] strict Industry 5.0 job pool={strict_job_total} | courses={course_total}",
        flush=True,
    )

    commands: list[list[str]] = []
    for index, offset, limit in shard_ranges(strict_job_total, args.job_shards):
        shard_name = f"jobs-i5-strict-{index:02d}"
        shard_db = ensure_shard_db(master_db, shard_root / shard_name, args.refresh_shards)
        print(
            f"[setup] shard {shard_name}: offset={offset} limit={limit} db={shard_db.relative_to(ROOT_DIR)}",
            flush=True,
        )
        commands.append(
            build_map_command(
                source_root=args.source_root,
                graph_root=str((shard_root / shard_name).relative_to(ROOT_DIR)),
                entity_type="jobs",
                offset=offset,
                limit=limit,
                model=args.model,
            )
        )

    for index, offset, limit in shard_ranges(course_total, args.course_shards):
        shard_name = f"courses-i5-strict-{index:02d}"
        shard_db = ensure_shard_db(master_db, shard_root / shard_name, args.refresh_shards)
        print(
            f"[setup] shard {shard_name}: offset={offset} limit={limit} db={shard_db.relative_to(ROOT_DIR)}",
            flush=True,
        )
        commands.append(
            build_map_command(
                source_root=args.source_root,
                graph_root=str((shard_root / shard_name).relative_to(ROOT_DIR)),
                entity_type="courses",
                offset=offset,
                limit=limit,
                model=args.model,
            )
        )

    failures: list[tuple[str, int]] = []
    with ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        futures = {pool.submit(run_command, command): command for command in commands}
        for future in as_completed(futures):
            command, code = future.result()
            if code != 0:
                failures.append((command, code))

    if failures:
        print("[runner] failures detected:", flush=True)
        for command, code in failures:
            print(f"  exit={code} :: {command}", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
