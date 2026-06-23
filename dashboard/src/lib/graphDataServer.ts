import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import path from "node:path";
import type {
  CsvRow,
  GraphBootstrapPayload,
  GraphCoveragePayload,
  GraphNetworkEdge,
  GraphNetworkNode,
  GraphNetworkPayload,
  GraphNodeDetailPayload,
  OccupationStemSummary,
  OccupationStemSummaryPayload,
  GraphRunManifest,
  GraphTableColumnValuesPayload,
  GraphTablePayload,
} from "./types";

type SqliteDatabase = {
  prepare: (sql: string) => {
    all: (...params: unknown[]) => Record<string, unknown>[];
    get: (...params: unknown[]) => Record<string, unknown> | undefined;
  };
  close: () => void;
};

const TABLE_DESCRIPTIONS: Record<string, string> = {
  profiles: "Canonical staged learner profiles from origin-source-data.",
  job_postings:
    "Canonical staged job postings after cross-source dedupe, including strict Industry 5.0 screening fields.",
  microcredentials: "Canonical staged Coursera microcredentials.",
  esco_occupations: "ESCO occupations referenced by the graph.",
  esco_skills: "ESCO skills referenced by the graph.",
  profile_skill_map: "LLM-mapped profile skill phrases to ESCO skills.",
  profile_occupation_map: "LLM-ranked profile occupation mappings.",
  job_skill_map: "LLM-mapped job skill phrases to ESCO skills.",
  job_occupation_map: "LLM-ranked job posting occupation mappings.",
  course_skill_map: "LLM-mapped microcredential skill phrases to ESCO skills.",
  occupation_skill_map: "Canonical ESCO essential occupation-skill edges.",
  llm_calls: "Cached raw LLM call log for extraction and mapping tasks.",
  graph_nodes: "Canonical graph nodes view exported to the dashboard.",
  graph_edges: "Canonical graph edges view exported to the dashboard.",
};

const ALLOWED_TABLES = Object.keys(TABLE_DESCRIPTIONS);
const requireFromHere = createRequire(import.meta.url);
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const repoRootFromModule = path.resolve(moduleDir, "../../..");

type StemBreakdown = {
  stemUnique: number;
  stemOccurrences: number;
  nonStemUnique: number;
  nonStemOccurrences: number;
  reviewUnique: number;
  reviewOccurrences: number;
};

type GraphTableQueryOptions = {
  page?: number;
  pageSize?: number;
  query?: string;
  sortColumn?: string | null;
  sortDirection?: "asc" | "desc";
  columnFilters?: Record<string, string[]>;
};

function databaseSyncCtor(): new (filename: string) => SqliteDatabase {
  // `node:sqlite` is available on the local Node runtime, but TS types lag behind.
  return (requireFromHere("node:sqlite") as { DatabaseSync: new (filename: string) => SqliteDatabase })
    .DatabaseSync;
}

export function getRepoRoot(): string {
  const candidates = [
    repoRootFromModule,
    process.cwd(),
    path.resolve(process.cwd(), ".."),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "data", "fully-mapped-graph"))) {
      return candidate;
    }
  }
  return repoRootFromModule;
}

export function getGraphRoot(repoRoot = getRepoRoot()): string {
  return path.join(repoRoot, "data", "fully-mapped-graph");
}

export function graphArtifactPaths(repoRoot = getRepoRoot()) {
  const graphRoot = getGraphRoot(repoRoot);
  return {
    graphRoot,
    graphDb: path.join(graphRoot, "graph.sqlite"),
    graphJson: path.join(graphRoot, "graph.json"),
    nodesCsv: path.join(graphRoot, "nodes.csv"),
    edgesCsv: path.join(graphRoot, "edges.csv"),
    manifestJson: path.join(graphRoot, "run_manifest.json"),
    coverageJson: path.join(graphRoot, "mapping_coverage.json"),
  };
}

export function ensureGraphArtifacts(repoRoot = getRepoRoot()): ReturnType<typeof graphArtifactPaths> {
  const artifacts = graphArtifactPaths(repoRoot);
  const required = [
    artifacts.graphDb,
    artifacts.graphJson,
    artifacts.nodesCsv,
    artifacts.edgesCsv,
    artifacts.manifestJson,
    artifacts.coverageJson,
  ];
  const missing = required.filter((item) => !fs.existsSync(item));
  if (missing.length) {
    throw new Error(
      "Fully mapped graph artifacts are missing. Run `python3 -m pipeline.fully_mapped_graph run --source-root data/origin-source-data --graph-root data/fully-mapped-graph`.",
    );
  }
  return artifacts;
}

function openDb(repoRoot = getRepoRoot()): SqliteDatabase {
  const { graphDb } = ensureGraphArtifacts(repoRoot);
  const DatabaseSync = databaseSyncCtor();
  return new DatabaseSync(graphDb);
}

function readJsonFile<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

export function loadGraphBootstrap(repoRoot = getRepoRoot()): GraphBootstrapPayload {
  const artifacts = ensureGraphArtifacts(repoRoot);
  const manifest = readJsonFile<GraphRunManifest>(artifacts.manifestJson);
  const coverage = readJsonFile<GraphCoveragePayload>(artifacts.coverageJson);
  const totalBytes = [
    artifacts.graphDb,
    artifacts.graphJson,
    artifacts.nodesCsv,
    artifacts.edgesCsv,
    artifacts.manifestJson,
    artifacts.coverageJson,
  ].reduce((sum, filePath) => sum + fs.statSync(filePath).size, 0);

  const db = openDb(repoRoot);
  try {
    const jobPostingOccurrenceCount = countScalar(
      db,
      "SELECT COALESCE(SUM(source_count), 0) AS c FROM job_postings",
    );
    const strictJobPostingOccurrenceCount = countScalar(
      db,
      "SELECT COALESCE(SUM(source_count), 0) AS c FROM job_postings WHERE industry5_strict_pass = 1",
    );
    const strictStemBreakdown = loadStemBreakdown(db);
    const tables = ALLOWED_TABLES.map((name) => ({
      name,
      rowCount: countRows(db, name),
      description: TABLE_DESCRIPTIONS[name],
    }));
    return {
      manifest,
      coverage,
      summary: {
        generatedAt: manifest.generatedAt,
        graphRoot: manifest.graphRoot,
        datasetCount: 6,
        totalBytes,
        profileCount: manifest.counts.profiles,
        jobPostingCount: manifest.counts.jobPostings,
        jobPostingOccurrenceCount,
        strictJobPostingCount: manifest.counts.strictJobPostings ?? manifest.counts.jobPostings,
        strictJobPostingOccurrenceCount,
        strictStemJobPostingCount: strictStemBreakdown.stemUnique,
        strictStemJobPostingOccurrenceCount: strictStemBreakdown.stemOccurrences,
        strictNonStemJobPostingCount: strictStemBreakdown.nonStemUnique,
        strictNonStemJobPostingOccurrenceCount: strictStemBreakdown.nonStemOccurrences,
        strictReviewJobPostingCount: strictStemBreakdown.reviewUnique,
        strictReviewJobPostingOccurrenceCount: strictStemBreakdown.reviewOccurrences,
        microcredentialCount: manifest.counts.microcredentials,
        occupationCount: manifest.counts.escoOccupations,
        industry5OccupationCount:
          manifest.counts.industry5Occupations ?? manifest.counts.escoOccupations,
        skillCount: manifest.counts.escoSkills,
        edgeCount: manifest.counts.graphEdges,
      },
      tables,
    };
  } finally {
    db.close();
  }
}

export function loadGraphNetwork(repoRoot = getRepoRoot()): GraphNetworkPayload {
  const { graphJson } = ensureGraphArtifacts(repoRoot);
  const network = readJsonFile<GraphNetworkPayload>(graphJson);
  const postingIds = network.nodes
    .filter((node) => node.nodeType === "job_posting")
    .map((node) => node.entityId);
  if (postingIds.length === 0) return network;

  const db = openDb(repoRoot);
  try {
    const sourceCountByPostingId = new Map<string, number>();
    for (let offset = 0; offset < postingIds.length; offset += 500) {
      const batch = postingIds.slice(offset, offset + 500);
      const placeholders = batch.map(() => "?").join(", ");
      const rows = db
        .prepare(
          `SELECT posting_id, source_count FROM job_postings WHERE posting_id IN (${placeholders})`,
        )
        .all(...batch);
      for (const row of rows) {
        sourceCountByPostingId.set(
          String(row.posting_id ?? ""),
          toNumber(row.source_count) || 1,
        );
      }
    }
    return {
      ...network,
      nodes: network.nodes.map((node) =>
        node.nodeType === "job_posting"
          ? {
              ...node,
              sourceCount: sourceCountByPostingId.get(node.entityId) ?? node.sourceCount ?? 1,
            }
          : node),
    };
  } finally {
    db.close();
  }
}

export function loadGraphNodeDetail(
  nodeId: string,
  repoRoot = getRepoRoot(),
): GraphNodeDetailPayload {
  const db = openDb(repoRoot);
  try {
    const node = normalizeNodeRow(
      db.prepare("SELECT * FROM graph_nodes WHERE node_id = ?").get(nodeId),
    );
    if (!node) {
      throw new Error(`Unknown graph node: ${nodeId}`);
    }
    const edgeRows = db
      .prepare(
        "SELECT * FROM graph_edges WHERE source_node_id = ? OR target_node_id = ? ORDER BY edge_type, source_node_id, target_node_id",
      )
      .all(nodeId, nodeId);
    const edges = edgeRows.map(normalizeEdgeRow);
    const neighborIds = [...new Set(edges.flatMap((edge) => [edge.source, edge.target]).filter((id) => id !== nodeId))];
    const neighbors = neighborIds
      .map((id) =>
        normalizeNodeRow(
          db.prepare("SELECT * FROM graph_nodes WHERE node_id = ?").get(id),
        ),
      )
      .filter((item): item is GraphNetworkNode => Boolean(item));

    const attributes: Record<string, string> = {};
    const evidence: Record<string, string> = {};
    let rawText = "";
    let mappedSkills: GraphNodeDetailPayload["mappedSkills"] = [];
    let mappedOccupations: GraphNodeDetailPayload["mappedOccupations"] = [];

    if (node.nodeType === "profile") {
      const row = db.prepare("SELECT * FROM profiles WHERE profile_id = ?").get(node.entityId);
      rawText = String(row?.raw_text ?? "");
      attributes.name = String(row?.name ?? "");
      attributes.stated_goal = String(row?.stated_goal ?? "");
      evidence.source_file = String(row?.source_file ?? "");
      mappedSkills = db
        .prepare("SELECT * FROM profile_skill_map WHERE profile_id = ? ORDER BY skill_phrase")
        .all(node.entityId)
        .map((row) => ({
          phrase: String(row.skill_phrase ?? ""),
          uri: emptyToUndefined(row.matched_skill_uri),
          label: emptyToUndefined(row.matched_skill_label),
          confidence: emptyToUndefined(row.confidence),
          rationale: emptyToUndefined(row.rationale),
        }));
      mappedOccupations = db
        .prepare("SELECT * FROM profile_occupation_map WHERE profile_id = ? ORDER BY rank")
        .all(node.entityId)
        .map((row) => ({
          uri: emptyToUndefined(row.occupation_uri),
          label: emptyToUndefined(row.occupation_label),
          rank: toNumber(row.rank),
          confidence: emptyToUndefined(row.confidence),
          rationale: emptyToUndefined(row.rationale),
        }));
    } else if (node.nodeType === "job_posting") {
      const row = db.prepare("SELECT * FROM job_postings WHERE posting_id = ?").get(node.entityId);
      rawText = String(row?.llm_text ?? "");
      attributes.title = String(row?.title ?? "");
      attributes.employer = String(row?.employer ?? "");
      attributes.location = String(row?.location ?? "");
      attributes.source_count = String(row?.source_count ?? "");
      attributes.include_exclude_decision = String(row?.include_exclude_decision ?? "");
      attributes.industry_5_0_total_score = String(row?.industry_5_0_total_score ?? "");
      attributes.industry_5_0_dimension_count = String(row?.industry_5_0_dimension_count ?? "");
      attributes.stem_nonstem_label = String(row?.stem_nonstem_label ?? "");
      attributes.posting_date = String(row?.posting_date ?? "");
      evidence.canonical_url = String(row?.canonical_url ?? "");
      evidence.sources_json = String(row?.sources_json ?? "");
      evidence.inclusion_rationale = String(row?.inclusion_rationale ?? "");
      mappedSkills = db
        .prepare("SELECT * FROM job_skill_map WHERE posting_id = ? ORDER BY skill_phrase")
        .all(node.entityId)
        .map((row) => ({
          phrase: String(row.skill_phrase ?? ""),
          uri: emptyToUndefined(row.matched_skill_uri),
          label: emptyToUndefined(row.matched_skill_label),
          confidence: emptyToUndefined(row.confidence),
          rationale: emptyToUndefined(row.rationale),
        }));
      mappedOccupations = db
        .prepare("SELECT * FROM job_occupation_map WHERE posting_id = ? ORDER BY rank")
        .all(node.entityId)
        .map((row) => ({
          uri: emptyToUndefined(row.occupation_uri),
          label: emptyToUndefined(row.occupation_label),
          rank: toNumber(row.rank),
          confidence: emptyToUndefined(row.confidence),
          rationale: emptyToUndefined(row.rationale),
        }));
    } else if (node.nodeType === "microcredential") {
      const row = db
        .prepare("SELECT * FROM microcredentials WHERE microcredential_id = ?")
        .get(node.entityId);
      rawText = String(row?.llm_text ?? "");
      attributes.name = String(row?.name ?? "");
      attributes.category = String(row?.category ?? "");
      attributes.source_url = String(row?.source_url ?? "");
      evidence.source_file = String(row?.source_file ?? "");
      mappedSkills = db
        .prepare("SELECT * FROM course_skill_map WHERE microcredential_id = ? ORDER BY skill_phrase")
        .all(node.entityId)
        .map((row) => ({
          phrase: String(row.skill_phrase ?? ""),
          uri: emptyToUndefined(row.matched_skill_uri),
          label: emptyToUndefined(row.matched_skill_label),
          confidence: emptyToUndefined(row.confidence),
          rationale: emptyToUndefined(row.rationale),
        }));
    } else if (node.nodeType === "esco_occupation") {
      const row = db
        .prepare("SELECT * FROM esco_occupations WHERE occupation_uri = ?")
        .get(node.entityId);
      attributes.label = String(row?.occupation_label ?? "");
      attributes.industry5_pass = String(row?.industry5_pass ?? "");
      attributes.industry_5_0_total_score = String(row?.industry_5_0_total_score ?? "");
      attributes.industry_5_0_dimension_count = String(row?.industry_5_0_dimension_count ?? "");
      attributes.essential_skill_edges = String(
        countScalar(
          db,
          "SELECT COUNT(*) AS c FROM occupation_skill_map WHERE occupation_uri = ?",
          node.entityId,
        ),
      );
    } else if (node.nodeType === "esco_skill") {
      const row = db.prepare("SELECT * FROM esco_skills WHERE skill_uri = ?").get(node.entityId);
      attributes.label = String(row?.skill_label ?? "");
      attributes.incoming_mappings = String(
        countScalar(
          db,
          `
            SELECT
              (SELECT COUNT(*) FROM profile_skill_map WHERE matched_skill_uri = ?) +
              (SELECT COUNT(*) FROM job_skill_map WHERE matched_skill_uri = ?) +
              (SELECT COUNT(*) FROM course_skill_map WHERE matched_skill_uri = ?) +
              (SELECT COUNT(*) FROM occupation_skill_map WHERE skill_uri = ?)
            AS c
          `,
          node.entityId,
          node.entityId,
          node.entityId,
          node.entityId,
        ),
      );
    }

    return {
      node,
      attributes,
      rawText: rawText || undefined,
      mappedSkills,
      mappedOccupations,
      neighbors,
      edges,
      evidence,
    };
  } finally {
    db.close();
  }
}

export function loadGraphTable(
  name: string,
  options: GraphTableQueryOptions = {},
  repoRoot = getRepoRoot(),
): GraphTablePayload {
  if (!ALLOWED_TABLES.includes(name)) {
    throw new Error(`Unknown table: ${name}`);
  }
  const db = openDb(repoRoot);
  try {
    const columns = columnsForTable(db, name);
    const safeColumns = new Set(columns);
    const pageSize = clampPageSize(options.pageSize);
    const page = Math.max(1, Math.trunc(options.page ?? 1) || 1);
    const { whereSql, params } = buildTableWhereClause(
      columns,
      options.query,
      options.columnFilters,
      safeColumns,
    );
    const sortColumn =
      options.sortColumn && safeColumns.has(options.sortColumn) ? options.sortColumn : null;
    const sortDirection = options.sortDirection === "desc" ? "desc" : "asc";
    const totalRows = countRows(db, name);
    const filteredRows = countScalar(
      db,
      `SELECT COUNT(*) AS c FROM ${name}${whereSql}`,
      ...params,
    );
    const offset = (page - 1) * pageSize;
    const orderBy = sortColumn
      ? ` ORDER BY ${quoteIdentifier(sortColumn)} ${sortDirection.toUpperCase()}, rowid`
      : " ORDER BY rowid";
    const rows = db
      .prepare(
        `SELECT * FROM ${name}${whereSql}${orderBy} LIMIT ${pageSize} OFFSET ${offset}`,
      )
      .all(...params);
    return {
      name,
      totalRows,
      filteredRows,
      page,
      pageSize,
      columns,
      rows: rows.map(toCsvRow),
    };
  } finally {
    db.close();
  }
}

export function loadGraphTableColumnValues(
  name: string,
  column: string,
  options: Omit<GraphTableQueryOptions, "page" | "pageSize" | "sortColumn" | "sortDirection"> = {},
  repoRoot = getRepoRoot(),
): GraphTableColumnValuesPayload {
  if (!ALLOWED_TABLES.includes(name)) {
    throw new Error(`Unknown table: ${name}`);
  }
  const db = openDb(repoRoot);
  try {
    const columns = columnsForTable(db, name);
    const safeColumns = new Set(columns);
    if (!safeColumns.has(column)) {
      throw new Error(`Unknown column ${column} for table ${name}`);
    }
    const filters = { ...(options.columnFilters ?? {}) };
    delete filters[column];
    const { whereSql, params } = buildTableWhereClause(columns, options.query, filters, safeColumns);
    const values = db
      .prepare(
        `SELECT DISTINCT COALESCE(CAST(${quoteIdentifier(column)} AS TEXT), '') AS value FROM ${name}${whereSql} ORDER BY value`,
      )
      .all(...params)
      .map((row) => String(row.value ?? ""));
    return {
      name,
      column,
      values,
    };
  } finally {
    db.close();
  }
}

export function loadOccupationStemSummaries(
  repoRoot = getRepoRoot(),
): OccupationStemSummaryPayload {
  const db = openDb(repoRoot);
  try {
    const rows = db
      .prepare(
        `
          SELECT
            occupation_uri,
            COALESCE(stem_nonstem_label, '') AS stem_label,
            COUNT(DISTINCT job_occupation_map.posting_id) AS posting_count
          FROM job_occupation_map
          JOIN job_postings
            ON job_postings.posting_id = job_occupation_map.posting_id
          WHERE
            job_postings.industry5_strict_pass = 1
            AND job_occupation_map.is_primary = 1
            AND COALESCE(job_occupation_map.occupation_uri, '') <> ''
          GROUP BY occupation_uri, COALESCE(stem_nonstem_label, '')
        `,
      )
      .all();

    const countsByOccupation = new Map<
      string,
      { stem: number; nonStem: number; review: number }
    >();

    for (const row of rows) {
      const occupationUri = String(row.occupation_uri ?? "");
      if (!occupationUri) continue;
      const postingCount = toNumber(row.posting_count);
      const existing = countsByOccupation.get(occupationUri) ?? {
        stem: 0,
        nonStem: 0,
        review: 0,
      };
      const label = String(row.stem_label ?? "");
      if (label === "STEM") {
        existing.stem += postingCount;
      } else if (label === "Non-STEM") {
        existing.nonStem += postingCount;
      } else {
        existing.review += postingCount;
      }
      countsByOccupation.set(occupationUri, existing);
    }

    const normalizedRows: OccupationStemSummary[] = [...countsByOccupation.entries()]
      .map(([occupationUri, counts]) => {
        const strictPostingCount = counts.stem + counts.nonStem + counts.review;
        const dominantCount = Math.max(counts.stem, counts.nonStem);
        let stemClass: OccupationStemSummary["stemClass"] = "Review";
        if (counts.stem === 0 && counts.nonStem === 0 && counts.review > 0) {
          stemClass = "Review";
        } else if (
          dominantCount === 0 ||
          counts.stem === counts.nonStem ||
          counts.review >= dominantCount
        ) {
          stemClass = "Mixed";
        } else if (counts.stem > counts.nonStem) {
          stemClass = "STEM";
        } else {
          stemClass = "Non-STEM";
        }
        return {
          occupationUri,
          stemClass,
          stemDominanceShare:
            strictPostingCount > 0 ? dominantCount / strictPostingCount : 0,
          strictPostingCount,
          stemPostingCount: counts.stem,
          nonStemPostingCount: counts.nonStem,
          reviewPostingCount: counts.review,
        };
      })
      .sort((left, right) => left.occupationUri.localeCompare(right.occupationUri));

    return {
      generatedAt: new Date().toISOString(),
      rows: normalizedRows,
    };
  } finally {
    db.close();
  }
}

function countRows(db: SqliteDatabase, name: string): number {
  return countScalar(db, `SELECT COUNT(*) AS c FROM ${name}`);
}

function buildTableWhereClause(
  columns: string[],
  query: string | undefined,
  columnFilters: Record<string, string[]> | undefined,
  safeColumns: Set<string>,
) {
  const clauses: string[] = [];
  const params: string[] = [];
  const normalizedQuery = query?.trim().toLowerCase() ?? "";
  if (normalizedQuery) {
    clauses.push(
      `(${columns
        .map((column) => `LOWER(COALESCE(CAST(${quoteIdentifier(column)} AS TEXT), '')) LIKE ?`)
        .join(" OR ")})`,
    );
    const likeValue = `%${normalizedQuery}%`;
    for (let index = 0; index < columns.length; index += 1) {
      params.push(likeValue);
    }
  }
  for (const [column, values] of Object.entries(columnFilters ?? {})) {
    if (!safeColumns.has(column)) {
      continue;
    }
    if (!values.length) {
      clauses.push("1 = 0");
      continue;
    }
    clauses.push(
      `COALESCE(CAST(${quoteIdentifier(column)} AS TEXT), '') IN (${values.map(() => "?").join(", ")})`,
    );
    params.push(...values);
  }
  return {
    whereSql: clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
}

function clampPageSize(value: number | undefined) {
  const pageSize = Math.trunc(value ?? 200) || 200;
  return Math.max(1, Math.min(pageSize, 200));
}

function loadStemBreakdown(db: SqliteDatabase): StemBreakdown {
  const rows = db.prepare(
    `
      SELECT
        COALESCE(stem_nonstem_label, '') AS label,
        COUNT(*) AS unique_count,
        COALESCE(SUM(source_count), 0) AS occurrence_count
      FROM job_postings
      WHERE industry5_strict_pass = 1
      GROUP BY COALESCE(stem_nonstem_label, '')
    `,
  ).all();
  const breakdown: StemBreakdown = {
    stemUnique: 0,
    stemOccurrences: 0,
    nonStemUnique: 0,
    nonStemOccurrences: 0,
    reviewUnique: 0,
    reviewOccurrences: 0,
  };
  for (const row of rows) {
    const label = String(row.label ?? "");
    const uniqueCount = toNumber(row.unique_count);
    const occurrenceCount = toNumber(row.occurrence_count);
    if (label === "STEM") {
      breakdown.stemUnique = uniqueCount;
      breakdown.stemOccurrences = occurrenceCount;
    } else if (label === "Non-STEM") {
      breakdown.nonStemUnique = uniqueCount;
      breakdown.nonStemOccurrences = occurrenceCount;
    } else {
      breakdown.reviewUnique += uniqueCount;
      breakdown.reviewOccurrences += occurrenceCount;
    }
  }
  return breakdown;
}

function countScalar(db: SqliteDatabase, sql: string, ...params: unknown[]): number {
  const row = db.prepare(sql).get(...params);
  return toNumber(row?.c ?? row?.["COUNT(*)"] ?? 0);
}

function columnsForTable(db: SqliteDatabase, name: string): string[] {
  const rows = db.prepare(`PRAGMA table_info(${name})`).all();
  return rows.map((row) => String(row.name ?? ""));
}

function quoteIdentifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

function toCsvRow(row: Record<string, unknown>): CsvRow {
  const result: CsvRow = {};
  for (const [key, value] of Object.entries(row)) {
    result[key] = stringifyValue(value);
  }
  return result;
}

function stringifyValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

function normalizeNodeRow(row?: Record<string, unknown>): GraphNetworkNode | null {
  if (!row) return null;
  return {
    id: String(row.node_id ?? ""),
    nodeType: String(row.node_type ?? "") as GraphNetworkNode["nodeType"],
    entityId: String(row.entity_id ?? ""),
    entityUri: emptyToUndefined(row.entity_uri) ?? null,
    label: String(row.label ?? ""),
    subtitle: String(row.subtitle ?? ""),
    degree: 0,
    industry5Pass: toBoolean(row.industry5_pass),
    industry5StrictPass: toBoolean(row.industry5_strict_pass),
    industry5Score: toOptionalNumber(row.industry5_score),
    includeExcludeDecision: emptyToUndefined(row.include_exclude_decision),
  };
}

function normalizeEdgeRow(row: Record<string, unknown>): GraphNetworkEdge {
  return {
    id: String(row.edge_id ?? ""),
    source: String(row.source_node_id ?? ""),
    target: String(row.target_node_id ?? ""),
    edgeType: String(row.edge_type ?? "") as GraphNetworkEdge["edgeType"],
  };
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toOptionalNumber(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toBoolean(value: unknown): boolean | undefined {
  if (value == null || value === "") return undefined;
  return toNumber(value) !== 0;
}

function emptyToUndefined(value: unknown): string | undefined {
  const text = String(value ?? "").trim();
  return text ? text : undefined;
}
