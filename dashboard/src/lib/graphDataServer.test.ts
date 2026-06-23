import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ensureGraphArtifacts,
  getRepoRoot,
  loadGraphBootstrap,
  loadGraphNetwork,
  loadGraphNodeDetail,
  loadOccupationStemSummaries,
  loadGraphTable,
  loadGraphTableColumnValues,
} from "./graphDataServer.ts";
import type { GraphNetworkPayload } from "./types.ts";

type SqliteDatabase = {
  exec: (sql: string) => void;
  prepare: (sql: string) => {
    run: (...params: unknown[]) => void;
  };
  close: () => void;
};

const requireFromHere = createRequire(import.meta.url);

function databaseSyncCtor(): new (filename: string) => SqliteDatabase {
  return (requireFromHere("node:sqlite") as {
    DatabaseSync: new (filename: string) => SqliteDatabase;
  })
    .DatabaseSync;
}

function createFixtureRepo(): string {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), "graph-data-server-"));
  const graphRoot = path.join(repoRoot, "data", "fully-mapped-graph");
  fs.mkdirSync(graphRoot, { recursive: true });

  const DatabaseSync = databaseSyncCtor();
  const db = new DatabaseSync(path.join(graphRoot, "graph.sqlite"));
  db.exec(`
    CREATE TABLE profiles (
      profile_id TEXT PRIMARY KEY,
      name TEXT,
      raw_text TEXT,
      stated_goal TEXT,
      llm_text TEXT,
      content_hash TEXT,
      source_file TEXT,
      staged_at TEXT
    );
    CREATE TABLE job_postings (
      posting_id TEXT PRIMARY KEY,
      dedupe_key TEXT,
      canonical_url TEXT,
      title TEXT,
      employer TEXT,
      location TEXT,
      llm_text TEXT,
      raw_source_json TEXT,
      sources_json TEXT,
      source_count INTEGER,
      stem_nonstem_label TEXT,
      industry5_strict_pass INTEGER,
      content_hash TEXT,
      staged_at TEXT
    );
    CREATE TABLE microcredentials (
      microcredential_id TEXT PRIMARY KEY,
      source_url TEXT,
      name TEXT,
      category TEXT,
      what_you_learn TEXT,
      skills_text TEXT,
      language TEXT,
      instructors_json TEXT,
      content TEXT,
      llm_text TEXT,
      content_hash TEXT,
      source_file TEXT,
      staged_at TEXT
    );
    CREATE TABLE esco_occupations (
      occupation_uri TEXT PRIMARY KEY,
      occupation_label TEXT
    );
    CREATE TABLE esco_skills (
      skill_uri TEXT PRIMARY KEY,
      skill_label TEXT
    );
    CREATE TABLE profile_skill_map (
      profile_id TEXT,
      skill_phrase TEXT,
      matched_skill_uri TEXT,
      matched_skill_label TEXT,
      match_index INTEGER,
      confidence TEXT,
      rationale TEXT,
      candidate_labels_json TEXT,
      input_hash TEXT,
      prompt_version TEXT,
      model TEXT
    );
    CREATE TABLE profile_occupation_map (
      profile_id TEXT,
      occupation_uri TEXT,
      occupation_label TEXT,
      rank INTEGER,
      is_primary INTEGER,
      confidence TEXT,
      rationale TEXT,
      candidate_labels_json TEXT,
      input_hash TEXT,
      prompt_version TEXT,
      model TEXT
    );
    CREATE TABLE job_skill_map (
      posting_id TEXT,
      skill_phrase TEXT,
      matched_skill_uri TEXT,
      matched_skill_label TEXT,
      match_index INTEGER,
      confidence TEXT,
      rationale TEXT,
      candidate_labels_json TEXT,
      input_hash TEXT,
      prompt_version TEXT,
      model TEXT
    );
    CREATE TABLE job_occupation_map (
      posting_id TEXT,
      occupation_uri TEXT,
      occupation_label TEXT,
      rank INTEGER,
      is_primary INTEGER,
      confidence TEXT,
      rationale TEXT,
      candidate_labels_json TEXT,
      input_hash TEXT,
      prompt_version TEXT,
      model TEXT
    );
    CREATE TABLE course_skill_map (
      microcredential_id TEXT,
      skill_phrase TEXT,
      matched_skill_uri TEXT,
      matched_skill_label TEXT,
      match_index INTEGER,
      confidence TEXT,
      rationale TEXT,
      candidate_labels_json TEXT,
      input_hash TEXT,
      prompt_version TEXT,
      model TEXT
    );
    CREATE TABLE occupation_skill_map (
      occupation_uri TEXT,
      skill_uri TEXT,
      occupation_label TEXT,
      skill_label TEXT,
      edge_type TEXT
    );
    CREATE TABLE llm_calls (
      call_id TEXT,
      entity_type TEXT,
      entity_id TEXT,
      task_type TEXT,
      input_hash TEXT,
      prompt_version TEXT,
      model TEXT,
      request_json TEXT,
      response_json TEXT,
      response_status TEXT,
      error_text TEXT,
      created_at TEXT
    );
    CREATE TABLE graph_nodes (
      node_id TEXT,
      node_type TEXT,
      entity_id TEXT,
      entity_uri TEXT,
      label TEXT,
      subtitle TEXT
    );
    CREATE TABLE graph_edges (
      edge_id TEXT,
      source_node_id TEXT,
      target_node_id TEXT,
      edge_type TEXT
    );
  `);

  db.prepare(
    "INSERT INTO profiles VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "p01",
    "Alex Example",
    "Built ETL flows and Python APIs.",
    "Move into data engineering leadership.",
    "Profile text for LLM",
    "hash-profile",
    "data/origin-source-data/user_profiles/synthetic/profiles.jsonl",
    "2026-05-24T00:00:00Z",
  );
  db.prepare("INSERT INTO esco_occupations VALUES (?, ?)").run(
    "esco:occupation:data-engineer",
    "Data engineer",
  );
  db.prepare("INSERT INTO esco_occupations VALUES (?, ?)").run(
    "esco:occupation:operations-analyst",
    "Operations analyst",
  );
  db.prepare("INSERT INTO esco_occupations VALUES (?, ?)").run(
    "esco:occupation:mixed-role",
    "Mixed role",
  );
  db.prepare("INSERT INTO esco_occupations VALUES (?, ?)").run(
    "esco:occupation:review-role",
    "Review role",
  );
  db.prepare("INSERT INTO esco_occupations VALUES (?, ?)").run(
    "esco:occupation:secondary-role",
    "Secondary-only role",
  );
  db.prepare("INSERT INTO esco_skills VALUES (?, ?)").run(
    "esco:skill:python",
    "Python",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j01",
    "dedupe-1",
    "https://example.com/j01",
    "Data engineer I",
    "Example Co",
    "Remote",
    "Python pipelines",
    "{}",
    "[]",
    1,
    "STEM",
    1,
    "hash-j01",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j02",
    "dedupe-2",
    "https://example.com/j02",
    "Data engineer II",
    "Example Co",
    "Remote",
    "Python and warehousing",
    "{}",
    "[]",
    1,
    "STEM",
    1,
    "hash-j02",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j03",
    "dedupe-3",
    "https://example.com/j03",
    "Business data specialist",
    "Example Co",
    "Remote",
    "Reporting workflows",
    "{}",
    "[]",
    1,
    "Non-STEM",
    1,
    "hash-j03",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j04",
    "dedupe-4",
    "https://example.com/j04",
    "Operations analyst I",
    "Example Co",
    "Remote",
    "Operations reporting",
    "{}",
    "[]",
    1,
    "Non-STEM",
    1,
    "hash-j04",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j05",
    "dedupe-5",
    "https://example.com/j05",
    "Operations analyst II",
    "Example Co",
    "Remote",
    "Service operations",
    "{}",
    "[]",
    1,
    "Non-STEM",
    1,
    "hash-j05",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j06",
    "dedupe-6",
    "https://example.com/j06",
    "Hybrid role STEM",
    "Example Co",
    "Remote",
    "Hybrid operations and engineering",
    "{}",
    "[]",
    1,
    "STEM",
    1,
    "hash-j06",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j07",
    "dedupe-7",
    "https://example.com/j07",
    "Hybrid role nonstem",
    "Example Co",
    "Remote",
    "Hybrid operations and engineering",
    "{}",
    "[]",
    1,
    "Non-STEM",
    1,
    "hash-j07",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j08",
    "dedupe-8",
    "https://example.com/j08",
    "Review-only role",
    "Example Co",
    "Remote",
    "Awaiting classification",
    "{}",
    "[]",
    1,
    "",
    1,
    "hash-j08",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j09",
    "dedupe-9",
    "https://example.com/j09",
    "Secondary mapped role",
    "Example Co",
    "Remote",
    "Only a secondary mapping supports this role",
    "{}",
    "[]",
    1,
    "Non-STEM",
    1,
    "hash-j09",
    "2026-05-24T00:00:00Z",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j01",
    "esco:occupation:data-engineer",
    "Data engineer",
    1,
    1,
    "high",
    "Direct match",
    "[]",
    "job-occ-1",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j02",
    "esco:occupation:data-engineer",
    "Data engineer",
    1,
    1,
    "high",
    "Direct match",
    "[]",
    "job-occ-2",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j03",
    "esco:occupation:data-engineer",
    "Data engineer",
    1,
    1,
    "high",
    "Direct match",
    "[]",
    "job-occ-3",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j04",
    "esco:occupation:operations-analyst",
    "Operations analyst",
    1,
    1,
    "high",
    "Direct match",
    "[]",
    "job-occ-4",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j05",
    "esco:occupation:operations-analyst",
    "Operations analyst",
    1,
    1,
    "high",
    "Direct match",
    "[]",
    "job-occ-5",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j06",
    "esco:occupation:mixed-role",
    "Mixed role",
    1,
    1,
    "high",
    "Direct match",
    "[]",
    "job-occ-6",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j07",
    "esco:occupation:mixed-role",
    "Mixed role",
    1,
    1,
    "high",
    "Direct match",
    "[]",
    "job-occ-7",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j08",
    "esco:occupation:review-role",
    "Review role",
    1,
    1,
    "high",
    "Direct match",
    "[]",
    "job-occ-8",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO job_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "j09",
    "esco:occupation:secondary-role",
    "Secondary-only role",
    2,
    0,
    "medium",
    "Only a secondary match was found",
    "[]",
    "job-occ-9",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO profile_skill_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "p01",
    "python",
    "esco:skill:python",
    "Python",
    1,
    "high",
    "Direct technology match.",
    "[\"Python\", \"Programming languages\"]",
    "hash-1",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO profile_occupation_map VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "p01",
    "esco:occupation:data-engineer",
    "Data engineer",
    1,
    1,
    "high",
    "Experience centers on data pipelines.",
    "[\"Data engineer\", \"Data architect\"]",
    "hash-2",
    "v1",
    "gpt-4o-mini",
  );
  db.prepare(
    "INSERT INTO occupation_skill_map VALUES (?, ?, ?, ?, ?)",
  ).run(
    "esco:occupation:data-engineer",
    "esco:skill:python",
    "Data engineer",
    "Python",
    "REQUIRES_ESSENTIAL_SKILL",
  );
  db.prepare("INSERT INTO graph_nodes VALUES (?, ?, ?, ?, ?, ?)").run(
    "profile:p01",
    "profile",
    "p01",
    null,
    "Alex Example",
    "Move into data engineering leadership.",
  );
  db.prepare("INSERT INTO graph_nodes VALUES (?, ?, ?, ?, ?, ?)").run(
    "esco_occupation:esco:occupation:data-engineer",
    "esco_occupation",
    "esco:occupation:data-engineer",
    "esco:occupation:data-engineer",
    "Data engineer",
    "",
  );
  db.prepare("INSERT INTO graph_nodes VALUES (?, ?, ?, ?, ?, ?)").run(
    "esco_skill:esco:skill:python",
    "esco_skill",
    "esco:skill:python",
    "esco:skill:python",
    "Python",
    "",
  );
  db.prepare("INSERT INTO graph_edges VALUES (?, ?, ?, ?)").run(
    "HAS_SKILL:profile:p01:python",
    "profile:p01",
    "esco_skill:esco:skill:python",
    "HAS_SKILL",
  );
  db.prepare("INSERT INTO graph_edges VALUES (?, ?, ?, ?)").run(
    "ALIGNS_TO_OCCUPATION:profile:p01:data-engineer",
    "profile:p01",
    "esco_occupation:esco:occupation:data-engineer",
    "ALIGNS_TO_OCCUPATION",
  );
  db.prepare("INSERT INTO graph_edges VALUES (?, ?, ?, ?)").run(
    "REQUIRES_ESSENTIAL_SKILL:occupation:data-engineer:python",
    "esco_occupation:esco:occupation:data-engineer",
    "esco_skill:esco:skill:python",
    "REQUIRES_ESSENTIAL_SKILL",
  );
  db.close();

  fs.writeFileSync(
    path.join(graphRoot, "graph.json"),
    JSON.stringify(
      {
        generatedAt: "2026-05-24T00:00:00Z",
        nodeCount: 3,
        edgeCount: 3,
        nodes: [
          {
            id: "profile:p01",
            nodeType: "profile",
            entityId: "p01",
            entityUri: null,
            label: "Alex Example",
            subtitle: "Move into data engineering leadership.",
            degree: 2,
          },
        ],
        edges: [
          {
            id: "HAS_SKILL:profile:p01:python",
            source: "profile:p01",
            target: "esco_skill:esco:skill:python",
            edgeType: "HAS_SKILL",
          },
        ],
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(path.join(graphRoot, "nodes.csv"), "node_id,node_type\nprofile:p01,profile\n");
  fs.writeFileSync(path.join(graphRoot, "edges.csv"), "edge_id,edge_type\nHAS_SKILL:profile:p01:python,HAS_SKILL\n");
  fs.writeFileSync(
    path.join(graphRoot, "run_manifest.json"),
    JSON.stringify(
      {
        generatedAt: "2026-05-24T00:00:00Z",
        sourceRoot: "data/origin-source-data",
        graphRoot: "data/fully-mapped-graph",
        model: "gpt-4o-mini",
        promptVersion: "fully-mapped-graph-v1",
        inputs: [],
        counts: {
          profiles: 1,
          jobPostings: 0,
          microcredentials: 0,
          escoOccupations: 1,
          escoSkills: 1,
          graphNodes: 3,
          graphEdges: 3,
        },
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(graphRoot, "mapping_coverage.json"),
    JSON.stringify(
      {
        generatedAt: "2026-05-24T00:00:00Z",
        profiles: {
          total: 1,
          processedEntities: 1,
          mappedOccupationEntities: 1,
          occupationMatchedEntities: 1,
          skillMatchedEntities: 1,
          skillPhrases: 1,
          mappedSkillPhrases: 1,
        },
        job_postings: {
          total: 0,
          processedEntities: 0,
          mappedOccupationEntities: 0,
          occupationMatchedEntities: 0,
          skillMatchedEntities: 0,
          skillPhrases: 0,
          mappedSkillPhrases: 0,
        },
        microcredentials: {
          total: 0,
          processedEntities: 0,
          skillMatchedEntities: 0,
          skillPhrases: 0,
          mappedSkillPhrases: 0,
        },
        esco: {
          occupations: 1,
          skills: 1,
          essentialEdges: 1,
        },
        graph: {
          nodes: 3,
          edges: 3,
        },
      },
      null,
      2,
    ),
  );

  return repoRoot;
}

test("graph data server loads canonical bootstrap, tables, and node detail", () => {
  const repoRoot = createFixtureRepo();
  const artifacts = ensureGraphArtifacts(repoRoot);
  assert.match(artifacts.graphDb, /graph\.sqlite$/);

  const bootstrap = loadGraphBootstrap(repoRoot);
  assert.equal(bootstrap.summary.profileCount, 1);
  assert.equal(bootstrap.summary.edgeCount, 3);
  assert.ok(bootstrap.tables.some((table) => table.name === "graph_nodes"));

  const network = loadGraphNetwork(repoRoot);
  assert.equal(network.nodeCount, 3);
  assert.equal(network.edges[0]?.edgeType, "HAS_SKILL");

  const table = loadGraphTable("graph_nodes", {}, repoRoot);
  assert.equal(table.totalRows, 3);
  assert.equal(table.filteredRows, 3);
  assert.equal(table.page, 1);
  assert.equal(table.pageSize, 200);
  assert.ok(table.columns.includes("node_id"));

  const filteredTable = loadGraphTable(
    "graph_nodes",
    {
      query: "python",
      columnFilters: { node_type: ["esco_skill"] },
      page: 1,
      pageSize: 1,
    },
    repoRoot,
  );
  assert.equal(filteredTable.totalRows, 3);
  assert.equal(filteredTable.filteredRows, 1);
  assert.equal(filteredTable.rows.length, 1);
  assert.equal(filteredTable.rows[0]?.label, "Python");

  const columnValues = loadGraphTableColumnValues(
    "graph_nodes",
    "node_type",
    { query: "python" },
    repoRoot,
  );
  assert.deepEqual(columnValues.values, ["esco_skill"]);

  const detail = loadGraphNodeDetail("profile:p01", repoRoot);
  assert.equal(detail.node.label, "Alex Example");
  assert.equal(detail.mappedSkills[0]?.label, "Python");
  assert.equal(detail.mappedOccupations[0]?.label, "Data engineer");
  assert.ok(detail.neighbors.some((node) => node.nodeType === "esco_skill"));
});

test("occupation stem summaries classify dominant, mixed, and review roles", () => {
  const repoRoot = createFixtureRepo();
  const payload = loadOccupationStemSummaries(repoRoot);
  const byUri = new Map(payload.rows.map((row) => [row.occupationUri, row]));

  assert.equal(byUri.get("esco:occupation:data-engineer")?.stemClass, "STEM");
  assert.equal(byUri.get("esco:occupation:data-engineer")?.stemDominanceShare, 2 / 3);
  assert.equal(byUri.get("esco:occupation:operations-analyst")?.stemClass, "Non-STEM");
  assert.equal(byUri.get("esco:occupation:mixed-role")?.stemClass, "Mixed");
  assert.equal(byUri.get("esco:occupation:review-role")?.stemClass, "Review");
  assert.equal(byUri.has("esco:occupation:secondary-role"), false);
});

test("graph network includes posting source counts for frequency sizing", () => {
  const repoRoot = createFixtureRepo();
  const graphRoot = path.join(repoRoot, "data", "fully-mapped-graph");
  const DatabaseSync = databaseSyncCtor();
  const db = new DatabaseSync(path.join(graphRoot, "graph.sqlite"));
  db.prepare("INSERT INTO graph_nodes VALUES (?, ?, ?, ?, ?, ?)").run(
    "job_posting:job-1",
    "job_posting",
    "job-1",
    null,
    "Robotics engineer",
    "Boston, MA",
  );
  db.prepare("INSERT INTO graph_edges VALUES (?, ?, ?, ?)").run(
    "MAPS_TO_OCCUPATION:job-1:data-engineer",
    "job_posting:job-1",
    "esco_occupation:esco:occupation:data-engineer",
    "MAPS_TO_OCCUPATION",
  );
  db.prepare(
    "INSERT INTO job_postings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "job-1",
    "job-1",
    "https://example.com/job-1",
    "Robotics engineer",
    "Acme",
    "Boston, MA",
    "graph source text",
    "[]",
    "[]",
    7,
    "STEM",
    1,
    "hash-job-1",
    "2026-05-24T00:00:00Z",
  );
  db.close();

  const graphJson = path.join(graphRoot, "graph.json");
  const payload = JSON.parse(fs.readFileSync(graphJson, "utf8")) as GraphNetworkPayload;
  payload.nodeCount += 1;
  payload.edgeCount += 1;
  payload.nodes.push({
    id: "job_posting:job-1",
    nodeType: "job_posting",
    entityId: "job-1",
    entityUri: null,
    label: "Robotics engineer",
    subtitle: "Boston, MA",
    degree: 1,
  });
  payload.edges.push({
    id: "MAPS_TO_OCCUPATION:job-1:data-engineer",
    source: "job_posting:job-1",
    target: "esco_occupation:esco:occupation:data-engineer",
    edgeType: "MAPS_TO_OCCUPATION",
  });
  fs.writeFileSync(graphJson, JSON.stringify(payload, null, 2));

  const network = loadGraphNetwork(repoRoot);
  const postingNode = network.nodes.find((node) => node.id === "job_posting:job-1");
  assert.equal(postingNode?.sourceCount, 7);
});

test("getRepoRoot is stable even when process cwd is the repo root", () => {
  const originalCwd = process.cwd();
  process.chdir("/Users/johcuneo/Coding/CORE-ATLAS-project");
  try {
    assert.equal(getRepoRoot(), "/Users/johcuneo/Coding/CORE-ATLAS-project");
  } finally {
    process.chdir(originalCwd);
  }
});
