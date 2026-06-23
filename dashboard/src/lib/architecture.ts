import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import Papa from "papaparse";
import type {
  ArchitectureEdgeRecord,
  ArchitectureGraphPayload,
  ArchitectureNodeRecord,
  ArchitecturePreviewMode,
  ArchitecturePreviewPayload,
} from "./architectureTypes";

type SeedNode = {
  path: string;
  label: string;
  group: ArchitectureNodeRecord["group"];
  column: number;
  row: number;
  description: string;
};

type SeedEdge = {
  source: string;
  target: string;
  type: ArchitectureEdgeRecord["type"];
  label: string;
};

type SqlitePreviewDatabase = {
  prepare: (sql: string) => {
    all: () => Array<Record<string, unknown>>;
  };
  close: () => void;
};

const CODE_EXTENSIONS = new Set([".py", ".ts", ".tsx", ".js", ".mjs", ".jsx"]);
const TEXT_EXTENSIONS = new Set([".md", ".txt", ".html", ".css", ".yml", ".yaml"]);
const PREVIEW_ROW_LIMIT = 20;
const requireFromHere = createRequire(import.meta.url);

export function latestSnapshotName(names: string[]): string | null {
  return [...names]
    .filter((name) => name.startsWith("snapshot="))
    .sort()
    .reverse()[0] ?? null;
}

export function previewModeForPath(filePath: string): ArchitecturePreviewMode {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".json-ld")) return "json";
  const ext = path.extname(filePath).toLowerCase();
  if (CODE_EXTENSIONS.has(ext)) return "code";
  if (ext === ".csv" || ext === ".tsv" || ext === ".jsonl") return "table";
  if (ext === ".json") return "json";
  if (ext === ".sqlite" || ext === ".db") return "sqlite";
  if (TEXT_EXTENSIONS.has(ext)) return "text";
  return "binary";
}

export function getRepoRoot(): string {
  return path.resolve(process.cwd(), "..");
}

export function buildArchitectureGraph(
  repoRoot = getRepoRoot(),
): ArchitectureGraphPayload {
  const nodes: SeedNode[] = [
    {
      path: "data/origin-source-data/ESCO/esco_essential.csv",
      label: "ESCO essential skills",
      group: "source-data",
      column: 0,
      row: 0,
      description: "Operational ESCO occupation-to-skill reference used by the rebuilt graph pipeline.",
    },
    {
      path: "data/origin-source-data/ESCO/esco-v1.2.1.json-ld",
      label: "ESCO JSON-LD fallback",
      group: "source-data",
      column: 0,
      row: 1,
      description: "Fallback ESCO reference for validation or missing labels only.",
    },
    {
      path: "data/origin-source-data/coursera-data-kaggle/courses_en.csv",
      label: "Coursera source",
      group: "source-data",
      column: 0,
      row: 3,
      description: "Microcredential source rows used for course skill extraction and ESCO mapping.",
    },
    {
      path: "data/origin-source-data/job-postings/ats-scraper/ats_jobs_expanded_2026-05-24.csv",
      label: "ATS jobs",
      group: "source-data",
      column: 0,
      row: 5,
      description: "ATS job-posting source feed entering the canonical posting dedupe stage.",
    },
    {
      path: "data/origin-source-data/job-postings/serpAPI/serpapi_jobs_all_deduped_2026-05-24.csv",
      label: "SerpAPI jobs",
      group: "source-data",
      column: 0,
      row: 6,
      description: "SerpAPI job-posting source feed entering the canonical posting dedupe stage.",
    },
    {
      path: "data/origin-source-data/job-postings/linkedin-jobs/LinkedIn_RDB_three.csv",
      label: "LinkedIn jobs",
      group: "source-data",
      column: 0,
      row: 7,
      description: "LinkedIn CSV job source entering the canonical posting dedupe stage.",
    },
    {
      path: "data/origin-source-data/user_profiles/synthetic/profiles.jsonl",
      label: "Synthetic profiles",
      group: "source-data",
      column: 0,
      row: 9,
      description: "Sample learner profiles requiring GPT-based skill extraction and ESCO occupation mapping.",
    },
    {
      path: "pipeline/fully_mapped_graph/__main__.py",
      label: "Pipeline entrypoint",
      group: "pipeline",
      column: 1,
      row: 2,
      description: "Single CLI entrypoint for stage, map, build-graph, export-dashboard, and run.",
    },
    {
      path: "pipeline/fully_mapped_graph/core.py",
      label: "Graph pipeline core",
      group: "pipeline",
      column: 1,
      row: 5,
      description: "Owns path resolution, staging, candidate retrieval, cached GPT calls, SQLite graph mart, and exports.",
    },
    {
      path: "data/fully-mapped-graph/graph.sqlite",
      label: "Canonical graph mart",
      group: "processed-data",
      column: 2,
      row: 3,
      description: "SQLite source of truth for staged entities, ESCO mappings, raw LLM calls, and graph views.",
    },
    {
      path: "data/fully-mapped-graph/graph.json",
      label: "Dashboard graph export",
      group: "processed-data",
      column: 2,
      row: 4,
      description: "Network export used by the graph explorer for focused neighborhood rendering.",
    },
    {
      path: "data/fully-mapped-graph/nodes.csv",
      label: "Graph nodes export",
      group: "processed-data",
      column: 2,
      row: 5,
      description: "Flat export of the canonical graph_nodes view for inspection and paper artifacts.",
    },
    {
      path: "data/fully-mapped-graph/edges.csv",
      label: "Graph edges export",
      group: "processed-data",
      column: 2,
      row: 6,
      description: "Flat export of the canonical graph_edges view for inspection and paper artifacts.",
    },
    {
      path: "data/fully-mapped-graph/run_manifest.json",
      label: "Run manifest",
      group: "processed-data",
      column: 2,
      row: 7,
      description: "Source hashes, model, prompt version, row counts, and build timestamp for the current graph run.",
    },
    {
      path: "data/fully-mapped-graph/mapping_coverage.json",
      label: "Mapping coverage",
      group: "processed-data",
      column: 2,
      row: 8,
      description: "Coverage metrics for profile, job, and microcredential ESCO mappings.",
    },
    {
      path: "dashboard/src/lib/graphDataServer.ts",
      label: "Graph data service",
      group: "serving",
      column: 3,
      row: 4,
      description: "Server-side reader for graph.sqlite, graph.json, manifest, and coverage artifacts.",
    },
    {
      path: "dashboard/src/app/api/graph/bootstrap/route.ts",
      label: "Bootstrap API",
      group: "serving",
      column: 4,
      row: 3,
      description: "Serves counts, coverage metrics, and canonical table descriptors.",
    },
    {
      path: "dashboard/src/app/api/graph/network/route.ts",
      label: "Network API",
      group: "serving",
      column: 4,
      row: 4,
      description: "Serves the full graph.json network payload.",
    },
    {
      path: "dashboard/src/app/api/graph/node/route.ts",
      label: "Node detail API",
      group: "serving",
      column: 4,
      row: 5,
      description: "Serves raw text, mappings, and neighboring edges for one graph node.",
    },
    {
      path: "dashboard/src/app/api/graph/table/route.ts",
      label: "Table preview API",
      group: "serving",
      column: 4,
      row: 6,
      description: "Serves preview rows from canonical SQLite tables and graph views.",
    },
    {
      path: "dashboard/src/components/DashboardApp.tsx",
      label: "Dashboard router",
      group: "dashboard",
      column: 5,
      row: 2,
      description: "Paper-simple router limited to overview, graph, catalog, and architecture routes.",
    },
    {
      path: "dashboard/src/components/DashboardDataProvider.tsx",
      label: "Dashboard data provider",
      group: "dashboard",
      column: 5,
      row: 3,
      description: "Loads the graph bootstrap and lazily loads the canonical graph network.",
    },
    {
      path: "dashboard/src/components/Overview.tsx",
      label: "Overview page",
      group: "dashboard",
      column: 6,
      row: 2,
      description: "Summarizes graph counts, coverage, and canonical tables.",
    },
    {
      path: "dashboard/src/components/GraphExplorer.tsx",
      label: "Graph page",
      group: "dashboard",
      column: 6,
      row: 3,
      description: "Loads graph.json and renders a focused neighborhood plus a node inspector.",
    },
    {
      path: "dashboard/src/components/DataCatalog.tsx",
      label: "Catalog page",
      group: "dashboard",
      column: 6,
      row: 4,
      description: "Inspects canonical SQLite-backed tables only, not legacy snapshot bundles.",
    },
    {
      path: "dashboard/src/components/ArchitectureWorkbench.tsx",
      label: "Architecture page",
      group: "dashboard",
      column: 6,
      row: 5,
      description: "Interactive system diagram for the simplified fully mapped graph pipeline.",
    },
  ];

  const edges: SeedEdge[] = [
    {
      source: "data/origin-source-data/ESCO/esco_essential.csv",
      target: "pipeline/fully_mapped_graph/core.py",
      type: "reads",
      label: "reads",
    },
    {
      source: "data/origin-source-data/ESCO/esco-v1.2.1.json-ld",
      target: "pipeline/fully_mapped_graph/core.py",
      type: "reads",
      label: "fallback",
    },
    {
      source: "data/origin-source-data/coursera-data-kaggle/courses_en.csv",
      target: "pipeline/fully_mapped_graph/core.py",
      type: "reads",
      label: "reads",
    },
    {
      source: "data/origin-source-data/job-postings/ats-scraper/ats_jobs_expanded_2026-05-24.csv",
      target: "pipeline/fully_mapped_graph/core.py",
      type: "reads",
      label: "reads",
    },
    {
      source: "data/origin-source-data/job-postings/serpAPI/serpapi_jobs_all_deduped_2026-05-24.csv",
      target: "pipeline/fully_mapped_graph/core.py",
      type: "reads",
      label: "reads",
    },
    {
      source: "data/origin-source-data/job-postings/linkedin-jobs/LinkedIn_RDB_three.csv",
      target: "pipeline/fully_mapped_graph/core.py",
      type: "reads",
      label: "reads",
    },
    {
      source: "data/origin-source-data/user_profiles/synthetic/profiles.jsonl",
      target: "pipeline/fully_mapped_graph/core.py",
      type: "reads",
      label: "reads",
    },
    {
      source: "pipeline/fully_mapped_graph/__main__.py",
      target: "pipeline/fully_mapped_graph/core.py",
      type: "routes",
      label: "invokes",
    },
    {
      source: "pipeline/fully_mapped_graph/core.py",
      target: "data/fully-mapped-graph/graph.sqlite",
      type: "writes",
      label: "writes",
    },
    {
      source: "pipeline/fully_mapped_graph/core.py",
      target: "data/fully-mapped-graph/graph.json",
      type: "writes",
      label: "exports",
    },
    {
      source: "pipeline/fully_mapped_graph/core.py",
      target: "data/fully-mapped-graph/nodes.csv",
      type: "writes",
      label: "exports",
    },
    {
      source: "pipeline/fully_mapped_graph/core.py",
      target: "data/fully-mapped-graph/edges.csv",
      type: "writes",
      label: "exports",
    },
    {
      source: "pipeline/fully_mapped_graph/core.py",
      target: "data/fully-mapped-graph/run_manifest.json",
      type: "writes",
      label: "writes",
    },
    {
      source: "pipeline/fully_mapped_graph/core.py",
      target: "data/fully-mapped-graph/mapping_coverage.json",
      type: "writes",
      label: "writes",
    },
    {
      source: "data/fully-mapped-graph/graph.sqlite",
      target: "dashboard/src/lib/graphDataServer.ts",
      type: "reads",
      label: "serves",
    },
    {
      source: "data/fully-mapped-graph/graph.json",
      target: "dashboard/src/lib/graphDataServer.ts",
      type: "reads",
      label: "serves",
    },
    {
      source: "data/fully-mapped-graph/run_manifest.json",
      target: "dashboard/src/lib/graphDataServer.ts",
      type: "reads",
      label: "reads",
    },
    {
      source: "data/fully-mapped-graph/mapping_coverage.json",
      target: "dashboard/src/lib/graphDataServer.ts",
      type: "reads",
      label: "reads",
    },
    {
      source: "dashboard/src/lib/graphDataServer.ts",
      target: "dashboard/src/app/api/graph/bootstrap/route.ts",
      type: "powers",
      label: "backs",
    },
    {
      source: "dashboard/src/lib/graphDataServer.ts",
      target: "dashboard/src/app/api/graph/network/route.ts",
      type: "powers",
      label: "backs",
    },
    {
      source: "dashboard/src/lib/graphDataServer.ts",
      target: "dashboard/src/app/api/graph/node/route.ts",
      type: "powers",
      label: "backs",
    },
    {
      source: "dashboard/src/lib/graphDataServer.ts",
      target: "dashboard/src/app/api/graph/table/route.ts",
      type: "powers",
      label: "backs",
    },
    {
      source: "dashboard/src/app/api/graph/bootstrap/route.ts",
      target: "dashboard/src/components/DashboardDataProvider.tsx",
      type: "feeds",
      label: "feeds",
    },
    {
      source: "dashboard/src/app/api/graph/network/route.ts",
      target: "dashboard/src/components/DashboardDataProvider.tsx",
      type: "feeds",
      label: "feeds",
    },
    {
      source: "dashboard/src/app/api/graph/node/route.ts",
      target: "dashboard/src/components/GraphExplorer.tsx",
      type: "feeds",
      label: "inspects",
    },
    {
      source: "dashboard/src/app/api/graph/table/route.ts",
      target: "dashboard/src/components/DataCatalog.tsx",
      type: "feeds",
      label: "previews",
    },
    {
      source: "dashboard/src/components/DashboardApp.tsx",
      target: "dashboard/src/components/Overview.tsx",
      type: "routes",
      label: "routes to",
    },
    {
      source: "dashboard/src/components/DashboardApp.tsx",
      target: "dashboard/src/components/GraphExplorer.tsx",
      type: "routes",
      label: "routes to",
    },
    {
      source: "dashboard/src/components/DashboardApp.tsx",
      target: "dashboard/src/components/DataCatalog.tsx",
      type: "routes",
      label: "routes to",
    },
    {
      source: "dashboard/src/components/DashboardApp.tsx",
      target: "dashboard/src/components/ArchitectureWorkbench.tsx",
      type: "routes",
      label: "routes to",
    },
  ];

  const nodeRecords = nodes.map((node) => toNodeRecord(repoRoot, node, edges));
  const edgeRecords = edges.map((edge) => ({
    ...edge,
    id: `${edge.source}->${edge.target}:${edge.type}`,
  }));
  return {
    generatedAt: new Date().toISOString(),
    snapshotDir: "data/fully-mapped-graph",
    nodes: nodeRecords,
    edges: edgeRecords,
    stats: {
      nodeCount: nodeRecords.length,
      edgeCount: edgeRecords.length,
      dataNodeCount: nodeRecords.filter((node) => !isCodeNode(node.path)).length,
      codeNodeCount: nodeRecords.filter((node) => isCodeNode(node.path)).length,
    },
  };
}

function toNodeRecord(
  repoRoot: string,
  node: SeedNode,
  edges: SeedEdge[],
): ArchitectureNodeRecord {
  const absPath = path.join(repoRoot, node.path);
  const exists = fs.existsSync(absPath);
  const stats = exists ? fs.statSync(absPath) : null;
  return {
    id: node.path,
    path: node.path,
    label: node.label,
    group: node.group,
    column: node.column,
    row: node.row,
    description: node.description,
    exists,
    bytes: stats?.size ?? 0,
    updatedAt: stats ? stats.mtime.toISOString() : null,
    incomingCount: edges.filter((edge) => edge.target === node.path).length,
    outgoingCount: edges.filter((edge) => edge.source === node.path).length,
  };
}

function isCodeNode(filePath: string): boolean {
  return CODE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export function loadNodePreview(
  nodePath: string,
  repoRoot = getRepoRoot(),
): ArchitecturePreviewPayload {
  const absPath = path.isAbsolute(nodePath) ? nodePath : path.join(repoRoot, nodePath);
  const exists = fs.existsSync(absPath);
  const stats = exists ? fs.statSync(absPath) : null;
  const previewMode = previewModeForPath(nodePath);
  const payload: ArchitecturePreviewPayload = {
    path: nodePath,
    exists,
    bytes: stats?.size ?? 0,
    updatedAt: stats ? stats.mtime.toISOString() : null,
    previewMode,
  };

  if (!exists) {
    payload.note = "File does not exist yet.";
    return payload;
  }

  if (previewMode === "sqlite") {
    const db = openSqlite(absPath);
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name")
        .all()
        .map((row: Record<string, unknown>) => String(row.name ?? ""));
      payload.text = `SQLite tables/views\n\n${tables.join("\n")}`;
      payload.note = "Use the catalog page for row-level inspection of canonical tables.";
    } finally {
      db.close();
    }
    return payload;
  }

  if (previewMode === "table") {
    const parsed = Papa.parse<Record<string, string>>(fs.readFileSync(absPath, "utf8"), {
      header: true,
      skipEmptyLines: true,
    });
    payload.columns = parsed.meta.fields ?? [];
    payload.rows = parsed.data.slice(0, PREVIEW_ROW_LIMIT);
    return payload;
  }

  if (previewMode === "json") {
    payload.text = JSON.stringify(JSON.parse(fs.readFileSync(absPath, "utf8")), null, 2);
    return payload;
  }

  if (previewMode === "code" || previewMode === "text") {
    payload.text = fs.readFileSync(absPath, "utf8");
    payload.language = path.extname(absPath).slice(1) || undefined;
    return payload;
  }

  payload.note = "Binary preview unavailable.";
  return payload;
}

function openSqlite(filePath: string) {
  return new (requireFromHere("node:sqlite") as {
    DatabaseSync: new (filename: string) => SqlitePreviewDatabase;
  })
    .DatabaseSync(filePath);
}
