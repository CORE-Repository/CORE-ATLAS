import type { GraphModel } from "./graphModel";

export type MissingSkillRow = {
  uri: string;
  label: string;
  /** Shortest hops from any essential skill of occupation A via skill–skill co-occurrence (shared ESCO occupation). Null if unreachable. */
  hopsFromSource: number | null;
};

export type CredentialStep = {
  clusterId: string;
  label: string;
  covers: string[];
  /** Sort key: minimum hops-from-A among covered skills (lower = closer to source role). */
  journeyRank: number;
};

export type TransitionResult = {
  /** Target essentials not in A, ordered by journey (BFS distance), then label. */
  missingSkills: MissingSkillRow[];
  /** Same URIs as missingSkills — explicit journey order for UI / LLM. */
  skillJourneyOrder: string[];
  credentialSteps: CredentialStep[];
  uncoveredSkills: { uri: string; label: string }[];
  metricLabel: string;
};

const UNREACHABLE_RANK = 1_000_000;

/**
 * Multi-source BFS on the skill graph: edges between skills that co-occur as essentials
 * of the same ESCO occupation. Edge weight = 1 → BFS depth = hop count from nearest source.
 */
export function skillHopsFromOccupationEssentials(
  model: GraphModel,
  sourceOccUri: string,
): Map<string, number> {
  const sources = model.essentialsForOcc(sourceOccUri);
  const dist = new Map<string, number>();
  const queue: string[] = [];
  for (const s of sources) {
    dist.set(s, 0);
    queue.push(s);
  }
  let qi = 0;
  while (qi < queue.length) {
    const u = queue[qi++]!;
    const du = dist.get(u)!;
    for (const occ of model.skillOccs.get(u) ?? []) {
      for (const v of model.essentialsForOcc(occ)) {
        if (v === u) continue;
        if (dist.has(v)) continue;
        dist.set(v, du + 1);
        queue.push(v);
      }
    }
  }
  return dist;
}

function hopsForSkill(
  dist: Map<string, number>,
  uri: string,
): number | null {
  if (!dist.has(uri)) return null;
  return dist.get(uri)!;
}

function journeyRankForCover(
  dist: Map<string, number>,
  covers: string[],
): number {
  let best = UNREACHABLE_RANK;
  for (const s of covers) {
    const h = dist.get(s);
    if (h !== undefined && h < best) best = h;
  }
  return best;
}

/** Greedy set cover on `need`; order credential steps by journey rank, then cover size tie-break. */
function greedyCredentialCoverOrdered(
  model: GraphModel,
  need: Set<string>,
  dist: Map<string, number>,
): CredentialStep[] {
  const remaining = new Set(need);
  const steps: CredentialStep[] = [];

  while (remaining.size > 0) {
    let bestCred: string | null = null;
    let bestCount = 0;
    let bestCover: string[] = [];

    for (const [cred, skills] of model.credToSkills) {
      const cover = [...skills].filter((s) => remaining.has(s));
      if (cover.length > bestCount) {
        bestCount = cover.length;
        bestCred = cred;
        bestCover = cover;
      }
    }

    if (!bestCred || bestCount === 0) break;

    steps.push({
      clusterId: bestCred.replace(/^cred:\/\//, ""),
      label: model.credLabels.get(bestCred) ?? bestCred,
      covers: bestCover,
      journeyRank: journeyRankForCover(dist, bestCover),
    });
    for (const s of bestCover) remaining.delete(s);
  }

  steps.sort((a, b) => {
    if (a.journeyRank !== b.journeyRank) return a.journeyRank - b.journeyRank;
    return b.covers.length - a.covers.length;
  });

  return steps;
}

/**
 * 1) BFS skill journey from occupation A essentials.
 * 2) Greedy set cover for credentials over (B \\ A), then sort steps by proximity to A.
 */
export function computeTransitionPlan(
  model: GraphModel,
  occAUri: string,
  occBUri: string,
): TransitionResult {
  const a = model.essentialsForOcc(occAUri);
  const b = model.essentialsForOcc(occBUri);
  const need = new Set<string>();
  for (const s of b) {
    if (!a.has(s)) need.add(s);
  }

  const dist = skillHopsFromOccupationEssentials(model, occAUri);

  const missingSkills: MissingSkillRow[] = [...need]
    .map((uri) => ({
      uri,
      label: model.skillLabels.get(uri) ?? uri,
      hopsFromSource: hopsForSkill(dist, uri),
    }))
    .sort((x, y) => {
      const hx = x.hopsFromSource;
      const hy = y.hopsFromSource;
      if (hx == null && hy == null) return x.label.localeCompare(y.label);
      if (hx == null) return 1;
      if (hy == null) return -1;
      if (hx !== hy) return hx - hy;
      return x.label.localeCompare(y.label);
    });

  const skillJourneyOrder = missingSkills.map((r) => r.uri);

  const credentialSteps = greedyCredentialCoverOrdered(model, need, dist);

  const covered = new Set<string>();
  for (const step of credentialSteps) {
    for (const s of step.covers) covered.add(s);
  }

  const uncoveredSkills = missingSkills
    .filter((m) => !covered.has(m.uri))
    .map((m) => ({ uri: m.uri, label: m.label }));

  return {
    missingSkills,
    skillJourneyOrder,
    credentialSteps,
    uncoveredSkills,
    metricLabel:
      "Skill journey: multi-source BFS over skill co-occurrence (shared ESCO occupations). " +
      "Credentials: greedy set cover on target essentials \\\\ source essentials, " +
      "steps sorted by closest missing skill to source occupation (then LLM may rationalize).",
  };
}

/** @deprecated Use computeTransitionPlan — alias for backwards compatibility. */
export function shortestCredentialCover(
  model: GraphModel,
  occAUri: string,
  occBUri: string,
): TransitionResult {
  return computeTransitionPlan(model, occAUri, occBUri);
}
