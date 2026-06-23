import assert from "node:assert/strict";
import test from "node:test";
import {
  latestSnapshotName,
  previewModeForPath,
} from "./architecture.ts";

test("latestSnapshotName picks the most recent snapshot directory", () => {
  assert.equal(
    latestSnapshotName([
      "snapshot=2026-05-13",
      "snapshot=2026-05-24",
      "snapshot=2026-05-17",
      "notes",
    ]),
    "snapshot=2026-05-24",
  );
});

test("previewModeForPath classifies common architecture file types", () => {
  assert.equal(previewModeForPath("pipeline/fully_mapped_graph/core.py"), "code");
  assert.equal(
    previewModeForPath("data/origin-source-data/job-postings/ats-scraper/ats_jobs_expanded_2026-05-24.csv"),
    "table",
  );
  assert.equal(
    previewModeForPath("data/fully-mapped-graph/graph.sqlite"),
    "sqlite",
  );
  assert.equal(
    previewModeForPath("dashboard/src/app/api/graph/bootstrap/route.ts"),
    "code",
  );
  assert.equal(
    previewModeForPath("data/fully-mapped-graph/graph.json"),
    "json",
  );
});
