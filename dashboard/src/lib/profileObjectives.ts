import { GraphModel } from "./graphModel";
import type { ProfilePayload } from "./types";

export type ObjectiveMode = "occupation" | "skill";

export type RecommendedObjectiveOption = {
  id: string;
  kind: ObjectiveMode;
  label: string;
  meta: string;
  score: number;
  overlapCount?: number;
  fitScore?: number;
  coveragePct?: number;
  credentialCount?: number;
  demandCount?: number;
  supplyCount?: number;
  hopDistance?: number | null;
  targetSkillCount?: number;
};

export type ProfileObjectivePlan = {
  objective: RecommendedObjectiveOption;
  targetOccupationUri?: string;
  targetSkills: { uri: string; label: string }[];
  missingSkills: {
    uri: string;
    label: string;
    hopsFromCurrent: number | null;
  }[];
  credentialSteps: {
    clusterId: string;
    label: string;
    covers: string[];
    journeyRank: number;
    reach: number;
  }[];
  uncoveredSkills: { uri: string; label: string }[];
};

type CoverageRow = Record<string, string>;
type DemandRow = Record<string, string>;

const TRUSTED_MATCH_TYPES = new Set([
  "exact",
  "alias_exact",
  "llm_canonical",
  "embedding_auto",
]);

const GOAL_STOPWORDS = new Set([
  "ability",
  "advanced",
  "analytics",
  "basic",
  "career",
  "data",
  "development",
  "engineering",
  "fundamentals",
  "general",
  "industry",
  "introduction",
  "management",
  "objective",
  "planning",
  "principles",
  "process",
  "professional",
  "services",
  "skill",
  "skills",
  "strategy",
  "systems",
  "technology",
]);

const UNREACHABLE_RANK = 1_000_000;
const OCCUPATION_SKILL_SEED_LIMIT = 10;

export function buildRecommendedObjectives(args: {
  profile: ProfilePayload;
  model: GraphModel;
  coverageRows: CoverageRow[];
  demandRows: DemandRow[];
  occupationScopeUris?: Set<string>;
  occupationLimit?: number;
  skillLimit?: number;
}): {
  occupationOptions: RecommendedObjectiveOption[];
  skillOptions: RecommendedObjectiveOption[];
} {
  const currentSkills = getReliableProfileSkills(args.profile);
  const currentSkillUris = new Set(currentSkills.map((skill) => skill.uri));
  const currentClusterUris = new Set(
    (args.profile.current_cluster ?? []).slice(0, 3).map((row) => row.occupation_uri),
  );
  const coverageByOcc = new Map(
    args.coverageRows.map((row) => [row.occupation_uri, row]),
  );
  const demandBySkill = new Map(
    args.demandRows.map((row) => [row.skill_uri, row]),
  );
  const skillHops = skillHopsFromCurrentSkills(args.model, currentSkillUris);

  const occupationOptions: RecommendedObjectiveOption[] = [];
  const occupationLimit = args.occupationLimit ?? 24;
  for (const [occUri, coverage] of coverageByOcc) {
    if (args.occupationScopeUris && !args.occupationScopeUris.has(occUri)) continue;
    if (currentClusterUris.has(occUri)) continue;
    const essentials = args.model.essentialsForOcc(occUri);
    if (!essentials.size) continue;
    const overlapCount = countIntersection(currentSkillUris, essentials);
    if (overlapCount < 1) continue;
    const fitScore = overlapCount / essentials.size;
    if (fitScore < 0.04 && overlapCount < 2) continue;
    const coveragePct = numberValue(coverage.coverage_pct);
    const credentialCount = numberValue(coverage.credential_count);
    const missing = essentials.size - overlapCount;
    if (missing <= 0) continue;
    const score =
      overlapCount * 1000 +
      fitScore * 300 +
      Math.min(coveragePct, 100) * 8 +
      Math.min(credentialCount, 6000) / 15;
    occupationOptions.push({
      id: occUri,
      kind: "occupation",
      label: args.model.occLabels.get(occUri) ?? coverage.occupation_label ?? occUri,
      meta: [
        "career objective",
        `${overlapCount}/${essentials.size} essentials already matched`,
        `${coveragePct.toFixed(0)}% credential coverage`,
      ].join(" · "),
      score,
      overlapCount,
      fitScore,
      coveragePct,
      credentialCount,
      targetSkillCount: missing,
    });
  }
  occupationOptions.sort(
    (a, b) =>
      b.score - a.score ||
      (b.overlapCount ?? 0) - (a.overlapCount ?? 0) ||
      (b.coveragePct ?? 0) - (a.coveragePct ?? 0) ||
      a.label.localeCompare(b.label),
  );

  const goalTokens = goalTextTokens(args.profile);
  const skillOptions = buildSkillObjectiveOptions({
    occupationOptions,
    occupationSeedLimit: OCCUPATION_SKILL_SEED_LIMIT,
    currentSkillUris,
    demandBySkill,
    goalTokens,
    model: args.model,
    profile: args.profile,
    skillHops,
  });
  const skillLimit = args.skillLimit ?? 24;
  skillOptions.sort(
    (a, b) =>
      b.score - a.score ||
      (a.hopDistance ?? UNREACHABLE_RANK) - (b.hopDistance ?? UNREACHABLE_RANK) ||
      (b.demandCount ?? 0) - (a.demandCount ?? 0) ||
      a.label.localeCompare(b.label),
  );

  return {
    occupationOptions: occupationOptions.slice(0, occupationLimit),
    skillOptions: skillOptions.slice(0, skillLimit),
  };
}

function buildSkillObjectiveOptions(args: {
  occupationOptions: RecommendedObjectiveOption[];
  occupationSeedLimit: number;
  currentSkillUris: Set<string>;
  demandBySkill: Map<string, DemandRow>;
  goalTokens: Set<string>;
  model: GraphModel;
  profile: ProfilePayload;
  skillHops: Map<string, number>;
}): RecommendedObjectiveOption[] {
  const options = new Map<string, RecommendedObjectiveOption>();
  const seededOccupations = args.occupationOptions.slice(0, args.occupationSeedLimit);
  const supportBySkill = new Map<
    string,
    {
      occupationCount: number;
      bestCoveragePct: number;
      bestFitScore: number;
    }
  >();

  for (const occupation of seededOccupations) {
    for (const skillUri of args.model.essentialsForOcc(occupation.id)) {
      if (!skillUri || args.currentSkillUris.has(skillUri)) continue;
      const label =
        args.model.skillLabels.get(skillUri) ??
        args.demandBySkill.get(skillUri)?.skill_label ??
        skillUri;
      if (!isObjectiveSkillLabel(label)) continue;
      const support = supportBySkill.get(skillUri) ?? {
        occupationCount: 0,
        bestCoveragePct: 0,
        bestFitScore: 0,
      };
      support.occupationCount += 1;
      support.bestCoveragePct = Math.max(
        support.bestCoveragePct,
        occupation.coveragePct ?? 0,
      );
      support.bestFitScore = Math.max(support.bestFitScore, occupation.fitScore ?? 0);
      supportBySkill.set(skillUri, support);
    }
  }

  for (const [skillUri, support] of supportBySkill) {
    const option = buildSkillObjectiveOption({
      currentSkillUris: args.currentSkillUris,
      demandBySkill: args.demandBySkill,
      goalTokens: args.goalTokens,
      model: args.model,
      skillHops: args.skillHops,
      skillUri,
      occupationCount: support.occupationCount,
      bestCoveragePct: support.bestCoveragePct,
      bestFitScore: support.bestFitScore,
    });
    if (option) options.set(skillUri, option);
  }

  if (!options.size) {
    for (const [skillUri] of args.demandBySkill) {
      const option = buildSkillObjectiveOption({
        currentSkillUris: args.currentSkillUris,
        demandBySkill: args.demandBySkill,
        goalTokens: args.goalTokens,
        model: args.model,
        skillHops: args.skillHops,
        skillUri,
      });
      if (option) options.set(skillUri, option);
    }
  }

  const savedSkillUris = args.profile.target?.target_skill_uris ?? [];
  savedSkillUris.forEach((skillUri, index) => {
    if (options.has(skillUri)) return;
    const label =
      args.profile.target?.target_skill_labels?.[index] ??
      args.model.skillLabels.get(skillUri) ??
      args.demandBySkill.get(skillUri)?.skill_label ??
      skillUri;
    if (!label || !isObjectiveSkillLabel(label)) return;
    options.set(skillUri, {
      id: skillUri,
      kind: "skill",
      label,
      meta: "saved learner target skill",
      score: -1,
      targetSkillCount: 1,
    });
  });

  return [...options.values()];
}

function buildSkillObjectiveOption(args: {
  currentSkillUris: Set<string>;
  demandBySkill: Map<string, DemandRow>;
  goalTokens: Set<string>;
  model: GraphModel;
  skillHops: Map<string, number>;
  skillUri: string;
  occupationCount?: number;
  bestCoveragePct?: number;
  bestFitScore?: number;
}): RecommendedObjectiveOption | null {
  if (!args.skillUri || args.currentSkillUris.has(args.skillUri)) return null;
  if (!args.skillUri.startsWith("http://data.europa.eu/esco/skill/")) return null;

  const row = args.demandBySkill.get(args.skillUri);
  const label = row?.skill_label || args.model.skillLabels.get(args.skillUri) || "";
  if (!isObjectiveSkillLabel(label)) return null;

  const hopDistance = args.skillHops.get(args.skillUri) ?? null;
  if (hopDistance == null || hopDistance > 4) return null;

  const demandCount = numberValue(row?.demand_count);
  const supplyCount = numberValue(row?.supply_count);
  const credentialCoverage = args.model.skillToCreds.get(args.skillUri)?.size ?? 0;
  const goalOverlap = countSharedTokens(args.goalTokens, tokens(label));
  const occupationCount = args.occupationCount ?? 0;
  const bestCoveragePct = args.bestCoveragePct ?? 0;
  const bestFitScore = args.bestFitScore ?? 0;

  if (credentialCoverage <= 0) return null;
  if (occupationCount === 0 && goalOverlap === 0 && demandCount < 25) return null;

  const score =
    occupationCount * 850 +
    goalOverlap * 260 +
    Math.max(0, 500 - hopDistance * 100) +
    Math.min(credentialCoverage, 1200) * 0.35 +
    Math.min(demandCount, 600) * 1.8 +
    Math.min(supplyCount, 2400) * 0.05 +
    bestCoveragePct * 4 +
    bestFitScore * 140;

  const meta = [
    "skill objective",
    occupationCount > 0
      ? `supports ${occupationCount} ranked career path${occupationCount === 1 ? "" : "s"}`
      : "goal-aligned skill",
    `${credentialCoverage} credential cluster${credentialCoverage === 1 ? "" : "s"}`,
    `${hopDistance} hop${hopDistance === 1 ? "" : "s"} away`,
    demandCount > 0 ? `${demandCount} demand` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    id: args.skillUri,
    kind: "skill",
    label,
    meta,
    score,
    demandCount,
    supplyCount,
    hopDistance,
    targetSkillCount: 1,
  };
}

export function buildProfileObjectivePlan(args: {
  profile: ProfilePayload;
  model: GraphModel;
  objective: RecommendedObjectiveOption;
}): ProfileObjectivePlan {
  const currentSkills = getReliableProfileSkills(args.profile);
  const currentSkillUris = new Set(currentSkills.map((skill) => skill.uri));
  const currentHops = skillHopsFromCurrentSkills(args.model, currentSkillUris);

  const targetSkills =
    args.objective.kind === "occupation"
      ? [...args.model.essentialsForOcc(args.objective.id)].map((uri) => ({
          uri,
          label: args.model.skillLabels.get(uri) ?? uri,
        }))
      : [
          {
            uri: args.objective.id,
            label: args.model.skillLabels.get(args.objective.id) ?? args.objective.label,
          },
        ];

  const need = new Set(
    targetSkills.map((skill) => skill.uri).filter((uri) => !currentSkillUris.has(uri)),
  );

  const missingSkills = [...need]
    .map((uri) => ({
      uri,
      label: args.model.skillLabels.get(uri) ?? uri,
      hopsFromCurrent: currentHops.get(uri) ?? null,
    }))
    .sort((a, b) => {
      const ah = a.hopsFromCurrent ?? UNREACHABLE_RANK;
      const bh = b.hopsFromCurrent ?? UNREACHABLE_RANK;
      if (ah !== bh) return ah - bh;
      return a.label.localeCompare(b.label);
    });

  const credentialSteps = greedyCoverForNeed(args.model, need, currentHops);
  const covered = new Set<string>();
  for (const step of credentialSteps) {
    for (const uri of step.covers) covered.add(uri);
  }
  const uncoveredSkills = missingSkills
    .filter((skill) => !covered.has(skill.uri))
    .map((skill) => ({ uri: skill.uri, label: skill.label }));

  return {
    objective: args.objective,
    targetOccupationUri:
      args.objective.kind === "occupation" ? args.objective.id : undefined,
    targetSkills,
    missingSkills,
    credentialSteps,
    uncoveredSkills,
  };
}

export function getReliableProfileSkills(profile: ProfilePayload): {
  uri: string;
  label: string;
  text?: string;
}[] {
  const out: { uri: string; label: string; text?: string }[] = [];
  const seen = new Set<string>();
  for (const skill of profile.user_esco_skills ?? []) {
    if (!skill.esco_uri || seen.has(skill.esco_uri)) continue;
    if (!shouldKeepProfileSkill(skill)) continue;
    seen.add(skill.esco_uri);
    out.push({
      uri: skill.esco_uri,
      label: skill.label ?? skill.esco_uri,
      text: skill.text,
    });
  }
  return out;
}

function shouldKeepProfileSkill(
  skill: NonNullable<ProfilePayload["user_esco_skills"]>[number],
): boolean {
  const label = (skill.label ?? "").trim();
  const matchType = skill.match_type ?? "";
  if (TRUSTED_MATCH_TYPES.has(matchType)) return true;
  if (matchType !== "substring_lexical") return false;
  if (label.length < 4) return false;
  const rawTokens = tokens(skill.text ?? "");
  const labelTokens = tokens(label);
  return countSharedTokens(rawTokens, labelTokens) > 0;
}

function greedyCoverForNeed(
  model: GraphModel,
  need: Set<string>,
  currentHops: Map<string, number>,
) {
  const remaining = new Set(need);
  const steps: {
    clusterId: string;
    label: string;
    covers: string[];
    journeyRank: number;
    reach: number;
  }[] = [];

  while (remaining.size > 0) {
    let bestCred: string | null = null;
    let bestCover: string[] = [];

    for (const [cred, skills] of model.credToSkills) {
      const cover = [...skills].filter((skill) => remaining.has(skill));
      if (cover.length > bestCover.length) {
        bestCred = cred;
        bestCover = cover;
      }
    }

    if (!bestCred || bestCover.length === 0) break;

    steps.push({
      clusterId: bestCred.replace(/^cred:\/\//, ""),
      label: model.credLabels.get(bestCred) ?? bestCred,
      covers: bestCover,
      journeyRank: journeyRankForCover(currentHops, bestCover),
      reach: credentialReach(model, bestCred),
    });
    for (const skill of bestCover) remaining.delete(skill);
  }

  steps.sort((a, b) => {
    if (a.journeyRank !== b.journeyRank) return a.journeyRank - b.journeyRank;
    return b.covers.length - a.covers.length;
  });

  return steps;
}

function credentialReach(model: GraphModel, credentialId: string): number {
  const occs = new Set<string>();
  for (const skill of model.credToSkills.get(credentialId) ?? []) {
    for (const occ of model.skillOccs.get(skill) ?? []) occs.add(occ);
  }
  return occs.size;
}

function journeyRankForCover(
  currentHops: Map<string, number>,
  covers: string[],
): number {
  let best = UNREACHABLE_RANK;
  for (const skill of covers) {
    const hop = currentHops.get(skill);
    if (hop !== undefined && hop < best) best = hop;
  }
  return best;
}

function skillHopsFromCurrentSkills(
  model: GraphModel,
  currentSkills: Set<string>,
): Map<string, number> {
  const dist = new Map<string, number>();
  const queue: string[] = [];
  for (const skill of currentSkills) {
    dist.set(skill, 0);
    queue.push(skill);
  }
  let qi = 0;
  while (qi < queue.length) {
    const skill = queue[qi++]!;
    const baseDistance = dist.get(skill)!;
    for (const occ of model.skillOccs.get(skill) ?? []) {
      for (const neighbor of model.essentialsForOcc(occ)) {
        if (neighbor === skill || dist.has(neighbor)) continue;
        dist.set(neighbor, baseDistance + 1);
        queue.push(neighbor);
      }
    }
  }
  return dist;
}

function goalTextTokens(profile: ProfilePayload): Set<string> {
  const rawGoal =
    profile.extracted?.stated_goal ??
    profile.target?.occupation_label ??
    profile.target?.target_skill_labels?.join(" ") ??
    "";
  return tokens(rawGoal);
}

function tokens(text: string): Set<string> {
  return new Set(
    (text || "")
      .toLowerCase()
      .replace(/[^\w\s]+/g, " ")
      .split(/\s+/)
      .map((token) => token.trim())
      .filter((token) => token && token.length >= 3 && !GOAL_STOPWORDS.has(token)),
  );
}

function countIntersection(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const value of a) {
    if (b.has(value)) count += 1;
  }
  return count;
}

function countSharedTokens(a: Set<string>, b: Set<string>): number {
  return countIntersection(a, b);
}

function numberValue(value: unknown): number {
  if (typeof value === "number") return value;
  const parsed = Number.parseFloat(String(value ?? "0"));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isObjectiveSkillLabel(label: string): boolean {
  const normalized = label.trim();
  if (normalized.length < 3) return false;
  if (!/[a-z]/i.test(normalized)) return false;
  if (/^[a-z]$/i.test(normalized)) return false;
  if (/^[A-Z0-9+\-#/().\s]{1,4}$/.test(normalized) && !/\s/.test(normalized)) {
    return false;
  }
  return tokens(normalized).size > 0;
}
