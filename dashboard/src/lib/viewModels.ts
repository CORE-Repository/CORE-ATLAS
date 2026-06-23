import type {
  ManifestFile,
  OverlayPayload,
  ProfilePayload,
} from "./types";
import type { TransitionResult } from "./transitionPath";

export type ViewKey =
  | "overview"
  | "individual"
  | "transition"
  | "institution"
  | "inrole"
  | "catalog"
  | "graph"
  | "architecture";

export type DatasetDescriptor = {
  name: string;
  bytes: number;
  source: string;
  category: "Snapshot" | "ESCO" | "Postings" | "Dashboard";
  description: string;
};

export type DashboardSummary = {
  snapshotDir: string;
  syncedAt: string;
  datasetCount: number;
  totalBytes: number;
  overlayCounts: {
    occupations: number;
    credentials: number;
    skills: number;
    postings: number;
    edges: number;
  };
  profileCount: number;
};

export type GapRankingRow = {
  id: string;
  label: string;
  uri?: string;
  demandCount?: number;
  supplyCount?: number;
  coveragePct?: number;
  essentialSkillCount?: number;
  coveredSkillCount?: number;
  credentialCount?: number;
  gapIndicator?: string;
  inSubsetView?: boolean;
  severityScore: number;
};

export type ProfilePathwaySummary = {
  id: string;
  name: string;
  targetLabel: string;
  targetKind: string;
  currentFit: {
    uri: string;
    label: string;
    fitScore: number | null;
    essentialTotal: number | null;
    essentialCovered: number | null;
  }[];
  matchedSkills: { uri: string; label: string }[];
  pathSteps: {
    kind: "credential" | "skill_gap";
    label: string;
    uri?: string;
    credentialClusterId?: string;
    issuer?: string;
    reach?: number;
  }[];
  graphSeeds: string[];
  emphasizeIds: string[];
};

export type TransitionPlanSummary = {
  fromUri: string;
  fromLabel: string;
  toUri: string;
  toLabel: string;
  missingSkillCount: number;
  credentialStepCount: number;
  uncoveredSkillCount: number;
  metricLabel: string;
};

export type GraphFocus = {
  key: string;
  title: string;
  seeds: string[];
  emphasizeIds?: string[];
  maxHops?: number;
  maxNodes?: number;
  /** When set, cluster / 3D maps highlight this transition path (nodes + edges). */
  transitionPlan?: {
    fromOccUri: string;
    toOccUri: string;
    result: TransitionResult;
  };
  /** When set, cluster / 3D highlight pathway from this synthetic profile. */
  profilePathwayId?: string;
};

const PROFILE_ROLE_PREFIXES = /^(?:senior|junior|jr\.?|sr\.?|lead|principal|staff|associate|mid[-\s]?level|entry[-\s]?level)\s+/i;
const PROFILE_ROLE_SUFFIXES = /\s+(?:tier\s*\d+|level\s*\d+|l\d+|i{1,4}|v)\s*$/i;
const ROLE_ACRONYMS = new Set([
  "AI",
  "AR",
  "BI",
  "CRM",
  "DBA",
  "ERP",
  "ESG",
  "HR",
  "ICT",
  "IT",
  "ML",
  "MLOPS",
  "PM",
  "PMO",
  "QA",
  "SOC",
  "SRE",
  "UI",
  "UX",
  "VR",
]);

export function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function formatDateTime(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function buildDatasetDescriptors(
  manifest: ManifestFile | null,
): DatasetDescriptor[] {
  return (manifest?.files ?? []).map((f) => ({
    name: f.name,
    bytes: f.bytes,
    source: f.source,
    category: datasetCategory(f.name),
    description: datasetDescription(f.name),
  }));
}

/** Counts entity nodes from the overlay payload (source of truth vs stale meta). */
export function overlayEntityCounts(overlay: OverlayPayload): {
  occupations: number;
  credentials: number;
  skills: number;
  postings: number;
  edges: number;
} {
  let occupations = 0;
  let credentials = 0;
  let skills = 0;
  let postings = 0;
  for (const n of overlay.nodes) {
    const g = n.group;
    if (g === "occupation") occupations++;
    else if (g === "microcredential") credentials++;
    else if (g === "posting") postings++;
    else if (g === "skill_covered" || g === "skill_gap") skills++;
  }
  return {
    occupations,
    credentials,
    skills,
    postings,
    edges: overlay.edges.length,
  };
}

export function buildDashboardSummary(
  manifest: ManifestFile | null,
  overlay: OverlayPayload | null,
  profiles: ProfilePayload[],
  industry5OccupationScope: Set<string> | null = null,
): DashboardSummary | null {
  if (!manifest || !overlay) return null;
  const totalBytes = manifest.files.reduce((sum, f) => sum + f.bytes, 0);
  const fromNodes = overlayEntityCounts(overlay);
  const occCount =
    industry5OccupationScope == null
      ? fromNodes.occupations
      : overlay.nodes.filter(
          (n) =>
            n.group === "occupation" &&
            industry5OccupationScope.has(n.id),
        ).length;
  return {
    snapshotDir: manifest.snapshotDir,
    syncedAt: manifest.syncedAt,
    datasetCount: manifest.files.length,
    totalBytes,
    profileCount: profiles.length,
    overlayCounts: {
      occupations: occCount,
      credentials: fromNodes.credentials,
      skills: fromNodes.skills,
      postings: fromNodes.postings,
      edges: fromNodes.edges,
    },
  };
}

export function buildDemandGapRows(
  rows: Record<string, string>[],
): GapRankingRow[] {
  return rows
    .map((row) => {
      const demandCount = toNumber(row.demand_count);
      const supplyCount = toNumber(row.supply_count);
      const uncovered = row.gap_indicator === "uncovered_demand";
      const severityScore = uncovered
        ? demandCount * 2
        : Math.max(0, demandCount - supplyCount);
      return {
        id: row.skill_uri || row.skill_label,
        uri: row.skill_uri,
        label: row.skill_label || row.skill_uri || "Unknown skill",
        demandCount,
        supplyCount,
        gapIndicator: row.gap_indicator,
        inSubsetView: ["yes", "true", "1"].includes(
          String(row.in_subset_view).toLowerCase(),
        ),
        severityScore,
      };
    })
    .filter((row) => row.id && row.severityScore > 0)
    .sort((a, b) => b.severityScore - a.severityScore);
}

export function buildCoverageGapRows(
  coverageRows: Record<string, string>[],
  industry5Rows: {
    occupation_uri: string;
    occupation_label: string;
    industry5_pass: string;
  }[],
  industry5Only: boolean,
): GapRankingRow[] {
  const i5 = new Set(
    industry5Rows
      .filter((r) => isTruthy(r.industry5_pass))
      .map((r) => r.occupation_uri),
  );
  return coverageRows
    .filter((row) => !industry5Only || i5.has(row.occupation_uri))
    .map((row) => {
      const coveragePct = toNumber(row.coverage_pct);
      const essentialSkillCount = toNumber(row.essential_skill_count);
      const coveredSkillCount = toNumber(row.covered_skill_count);
      const credentialCount = toNumber(row.credential_count);
      return {
        id: row.occupation_uri || row.occupation_label,
        uri: row.occupation_uri,
        label: row.occupation_label || row.occupation_uri || "Unknown occupation",
        coveragePct,
        essentialSkillCount,
        coveredSkillCount,
        credentialCount,
        severityScore: Math.max(0, 100 - coveragePct),
      };
    })
    .filter((row) => row.id)
    .sort(
      (a, b) =>
        b.severityScore - a.severityScore ||
        (b.essentialSkillCount ?? 0) - (a.essentialSkillCount ?? 0),
    );
}

export function buildProfilePathwaySummary(
  profile: ProfilePayload,
): ProfilePathwaySummary {
  const currentFit = (profile.current_cluster ?? []).slice(0, 5).map((c) => ({
    uri: c.occupation_uri,
    label: c.occupation_label ?? c.occupation_uri,
    fitScore: c.fit_score ?? null,
    essentialTotal: c.essential_total ?? null,
    essentialCovered: c.essential_covered ?? null,
  }));
  const matchedSkills = (profile.user_esco_skills ?? []).map((s) => ({
    uri: s.esco_uri,
    label: s.label ?? s.esco_uri,
  }));
  const pathSteps = (profile.path ?? []).map((step) => {
    if ((step.kind ?? "credential") === "skill_gap") {
      return {
        kind: "skill_gap" as const,
        label: step.esco_skill_label ?? step.esco_skill_uri ?? "Uncovered skill",
        uri: step.esco_skill_uri,
      };
    }
    return {
      kind: "credential" as const,
      label: step.credential_name ?? step.credential_cluster_id ?? "Credential",
      credentialClusterId: step.credential_cluster_id,
      issuer: step.issuer,
      reach: step.reach,
    };
  });
  const target = profile.target;
  const targetLabel =
    target?.occupation_label ??
    (target?.target_skill_uris?.length
      ? `${target.target_skill_uris.length} target skills`
      : "No target specified");
  const graphSeeds = [
    ...currentFit.slice(0, 2).map((c) => c.uri),
    ...matchedSkills.slice(0, 8).map((s) => s.uri),
    ...pathSteps
      .slice(0, 6)
      .map((s) =>
        s.kind === "credential" && s.credentialClusterId
          ? `cred://${s.credentialClusterId}`
          : s.uri,
      )
      .filter(Boolean),
  ] as string[];
  return {
    id: profile.profile_id,
    name: displayProfilePersona(profile),
    targetLabel,
    targetKind: target?.kind ?? "unspecified",
    currentFit,
    matchedSkills,
    pathSteps,
    graphSeeds: [...new Set(graphSeeds)],
    emphasizeIds: [
      ...currentFit.map((c) => c.uri),
      ...matchedSkills.map((s) => s.uri),
      ...pathSteps
        .map((s) =>
          s.kind === "credential" && s.credentialClusterId
            ? `cred://${s.credentialClusterId}`
            : s.uri,
        )
        .filter(Boolean),
    ] as string[],
  };
}

export function displayProfilePersona(profile: ProfilePayload): string {
  const currentRole =
    profile.extracted?.roles_history?.find((role) => role?.trim()) ??
    profile.current_cluster?.[0]?.occupation_label ??
    primaryRoleFromStoredName(profile.name) ??
    profile.profile_id;
  return normalizePersonaLabel(currentRole);
}

export function buildTransitionPlanSummary(
  fromUri: string,
  fromLabel: string,
  toUri: string,
  toLabel: string,
  result: TransitionResult,
): TransitionPlanSummary {
  return {
    fromUri,
    fromLabel,
    toUri,
    toLabel,
    missingSkillCount: result.missingSkills.length,
    credentialStepCount: result.credentialSteps.length,
    uncoveredSkillCount: result.uncoveredSkills.length,
    metricLabel: result.metricLabel,
  };
}

export function extractSeedsFromRow(row: Record<string, string>): string[] {
  return [
    ...new Set(
      Object.values(row).filter(
        (v) =>
          typeof v === "string" &&
          (v.startsWith("http://data.europa.eu/esco/") ||
            v.startsWith("cred://")),
      ),
    ),
  ];
}

function datasetCategory(name: string): DatasetDescriptor["category"] {
  if (name.startsWith("esco_")) return "ESCO";
  if (name.includes("posting")) return "Postings";
  if (["overlay.json", "profiles.json"].includes(name)) return "Dashboard";
  return "Snapshot";
}

function datasetDescription(name: string): string {
  if (name.includes("supply_vs_demand")) {
    return "Skill-level demand and credential supply comparison.";
  }
  if (name.includes("occupation_coverage")) {
    return "Occupation coverage by essential skills and mapped credentials.";
  }
  if (name.includes("skill_gaps")) {
    return "Uncovered essential skills by occupation.";
  }
  if (name.includes("credential_reach")) {
    return "Credential clusters ranked by occupations reached.";
  }
  if (name.includes("esco_essential")) {
    return "Full ESCO occupation-to-essential-skill relation table.";
  }
  if (name.includes("industry5")) {
    return "Industry 5.0 occupation dimension and filter flags.";
  }
  if (name.includes("user_profiles") || name.includes("profiles")) {
    return "Learner persona profiles and credential pathway demos.";
  }
  if (name.includes("overlay")) {
    return "Default dashboard graph lens for the I5.0 snapshot.";
  }
  if (name.includes("included_postings")) {
    return "Included job posting records used for demand signals.";
  }
  return "Synced research export.";
}

function isTruthy(value: string): boolean {
  return ["1", "true", "yes"].includes(String(value).toLowerCase());
}

function primaryRoleFromStoredName(name?: string): string | null {
  const raw = name?.trim();
  if (!raw) return null;
  return raw.split(/\s+(?:to|add)\s+/i)[0]?.trim() || raw;
}

function normalizePersonaLabel(value: string): string {
  const cleaned = value
    .replace(/[-–]+/g, " ")
    .replace(PROFILE_ROLE_PREFIXES, "")
    .replace(PROFILE_ROLE_SUFFIXES, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "Learner";
  return cleaned
    .split(" ")
    .map((part) => formatRoleWord(part))
    .join(" ");
}

function formatRoleWord(word: string): string {
  const upper = word.toUpperCase();
  if (ROLE_ACRONYMS.has(upper)) return upper;
  if (word.includes("/")) {
    return word
      .split("/")
      .map((part) => formatRoleWord(part))
      .join("/");
  }
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}
