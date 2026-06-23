import {
  buildCanonicalClusterPayload,
  buildCanonicalScopeOptions,
} from "./canonicalGraphView.ts";
import type { ClusterGraphPayload } from "./graphExport.ts";
import type {
  CanonicalGraphNodeType,
  GraphNetworkEdge,
  GraphNetworkNode,
  GraphNetworkPayload,
  OccupationStemClass,
  OccupationStemSummary,
} from "./types.ts";

export type WorkspaceMode = "institution" | "pathfinder";
export type WorkspaceScope = "local" | "comparative" | "atlas";
export type WorkspaceVisualMode = "cluster" | "cluster3d";
export type InstitutionGraphDetailMode = "curated" | "full";
export type InstitutionExploreBy =
  | "occupation"
  | "credential"
  | "skill"
  | "uncovered";
export type AtlasLens =
  | "coverage"
  | "credentials"
  | "skill_bottlenecks"
  | "bridge_occupations"
  | "bridge_skills";
export type RouteStrategy = "shortest" | "overlap" | "occupation";

export type GraphBrief = {
  id: string;
  label: string;
  nodeType: CanonicalGraphNodeType;
};

export type SkillCoverageBrief = GraphBrief & {
  taughtByCredentialCount: number;
  requiredByOccupationCount: number;
};

export type CredentialSupportBrief = GraphBrief & {
  skillCount: number;
  coveredSkillCount: number;
  coveredSkillIds: string[];
  taughtSkills: SkillCoverageBrief[];
};

export type OccupationCoverageRow = GraphBrief & {
  requiredSkillCount: number;
  coveredSkillCount: number;
  uncoveredSkillCount: number;
  coveragePct: number;
  credentialSupportCount: number;
  stemClass: OccupationStemClass;
  stemDominanceShare: number;
  strictPostingCount: number;
};

export type OccupationCoverageSummary = {
  occupationCount: number;
  avgCoveragePct: number;
  weakCoverageCount: number;
  strongCoverageCount: number;
  uncoveredOccupationCount: number;
  totalCredentialLinks: number;
};

export type SimilarOccupationBrief = GraphBrief & {
  sharedSkillCount: number;
  overlapPct: number;
  coveragePct: number;
};

export type OccupationCoverageDetail = OccupationCoverageRow & {
  requiredSkills: SkillCoverageBrief[];
  coveredSkills: SkillCoverageBrief[];
  uncoveredSkills: SkillCoverageBrief[];
  supportingCredentials: CredentialSupportBrief[];
  similarOccupations: SimilarOccupationBrief[];
};

export type OccupationCoverageInsightGroups = {
  topStem: OccupationCoverageRow[];
  topNonStem: OccupationCoverageRow[];
  bottomStem: OccupationCoverageRow[];
  bottomNonStem: OccupationCoverageRow[];
};

export type AtlasRankingRow = GraphBrief & {
  primaryValue: number;
  secondaryValue: number;
  detail: string;
};

export type PathfinderStep = CredentialSupportBrief & {
  strategy: RouteStrategy;
  remainingGapCount: number;
  rationale: string;
  bridge: boolean;
};

export type BridgeOccupationBrief = SimilarOccupationBrief & {
  currentSkillOverlap: number;
  targetSkillOverlap: number;
};

export type PathfinderPlan = {
  seed: GraphBrief;
  target: GraphBrief;
  strategy: RouteStrategy;
  currentSkills: SkillCoverageBrief[];
  targetSkills: SkillCoverageBrief[];
  matchedSkills: SkillCoverageBrief[];
  missingSkills: SkillCoverageBrief[];
  remainingSkills: SkillCoverageBrief[];
  credentialSteps: PathfinderStep[];
  bridgeOccupations: BridgeOccupationBrief[];
  currentOverlapPct: number;
  targetCoveragePct: number;
};

export type CanonicalAtlasPayload = {
  graph: ClusterGraphPayload;
  emphasizedIds: Set<string>;
  rankings: AtlasRankingRow[];
};

export type SkillOptionGroup = {
  id: string;
  label: string;
  nodeType: "esco_skill";
  uncovered: boolean;
};

export type CanonicalInsightHighlight = {
  active: boolean;
  startIds: Set<string>;
  endIds: Set<string>;
  pathNodeIds: Set<string>;
  pathEdgeKeys: Set<string>;
};

type CanonicalGraphIndex = {
  nodes: GraphNetworkNode[];
  edges: GraphNetworkEdge[];
  nodeById: Map<string, GraphNetworkNode>;
  nodesByType: Map<CanonicalGraphNodeType, GraphNetworkNode[]>;
  outBySource: Map<string, GraphNetworkEdge[]>;
  inByTarget: Map<string, GraphNetworkEdge[]>;
  requiredSkillsByOccupation: Map<string, Set<string>>;
  occupationsByRequiredSkill: Map<string, Set<string>>;
  taughtSkillsByCredential: Map<string, Set<string>>;
  credentialsByTaughtSkill: Map<string, Set<string>>;
  skillsByProfile: Map<string, Set<string>>;
  occupationsByProfile: Map<string, Set<string>>;
  skillsByJob: Map<string, Set<string>>;
  occupationsByJob: Map<string, Set<string>>;
};

const DEFAULT_ATLAS_LENS: AtlasLens = "coverage";

export function defaultAtlasLens(): AtlasLens {
  return DEFAULT_ATLAS_LENS;
}

export function buildCanonicalGraphIndex(
  network: GraphNetworkPayload,
): CanonicalGraphIndex {
  const nodeById = new Map(network.nodes.map((node) => [node.id, node]));
  const nodesByType = new Map<CanonicalGraphNodeType, GraphNetworkNode[]>();
  const outBySource = new Map<string, GraphNetworkEdge[]>();
  const inByTarget = new Map<string, GraphNetworkEdge[]>();
  const requiredSkillsByOccupation = new Map<string, Set<string>>();
  const occupationsByRequiredSkill = new Map<string, Set<string>>();
  const taughtSkillsByCredential = new Map<string, Set<string>>();
  const credentialsByTaughtSkill = new Map<string, Set<string>>();
  const skillsByProfile = new Map<string, Set<string>>();
  const occupationsByProfile = new Map<string, Set<string>>();
  const skillsByJob = new Map<string, Set<string>>();
  const occupationsByJob = new Map<string, Set<string>>();

  for (const node of network.nodes) {
    if (!nodesByType.has(node.nodeType)) nodesByType.set(node.nodeType, []);
    nodesByType.get(node.nodeType)!.push(node);
  }

  for (const edge of network.edges) {
    if (!outBySource.has(edge.source)) outBySource.set(edge.source, []);
    if (!inByTarget.has(edge.target)) inByTarget.set(edge.target, []);
    outBySource.get(edge.source)!.push(edge);
    inByTarget.get(edge.target)!.push(edge);

    if (edge.edgeType === "REQUIRES_ESSENTIAL_SKILL") {
      addToSetMap(requiredSkillsByOccupation, edge.source, edge.target);
      addToSetMap(occupationsByRequiredSkill, edge.target, edge.source);
    } else if (edge.edgeType === "TEACHES_SKILL") {
      addToSetMap(taughtSkillsByCredential, edge.source, edge.target);
      addToSetMap(credentialsByTaughtSkill, edge.target, edge.source);
    } else if (edge.edgeType === "HAS_SKILL") {
      addToSetMap(skillsByProfile, edge.source, edge.target);
    } else if (edge.edgeType === "ALIGNS_TO_OCCUPATION") {
      addToSetMap(occupationsByProfile, edge.source, edge.target);
    } else if (edge.edgeType === "REQUIRES_SKILL") {
      addToSetMap(skillsByJob, edge.source, edge.target);
    } else if (edge.edgeType === "MAPS_TO_OCCUPATION") {
      addToSetMap(occupationsByJob, edge.source, edge.target);
    }
  }

  return {
    nodes: network.nodes,
    edges: network.edges,
    nodeById,
    nodesByType,
    outBySource,
    inByTarget,
    requiredSkillsByOccupation,
    occupationsByRequiredSkill,
    taughtSkillsByCredential,
    credentialsByTaughtSkill,
    skillsByProfile,
    occupationsByProfile,
    skillsByJob,
    occupationsByJob,
  };
}

export function occupationCoverageRows(
  index: CanonicalGraphIndex,
  stemSummariesByOccupationUri: Map<string, OccupationStemSummary> = new Map(),
): OccupationCoverageRow[] {
  return (index.nodesByType.get("esco_occupation") ?? [])
    .map((node) => {
      const stemSummary = stemSummariesByOccupationUri.get(node.entityId);
      const requiredSkills = index.requiredSkillsByOccupation.get(node.id) ?? new Set();
      let coveredSkillCount = 0;
      const supportingCredentials = new Set<string>();
      for (const skillId of requiredSkills) {
        const credentials = index.credentialsByTaughtSkill.get(skillId);
        if (credentials?.size) {
          coveredSkillCount += 1;
          for (const credentialId of credentials) supportingCredentials.add(credentialId);
        }
      }
      const requiredSkillCount = requiredSkills.size;
      const uncoveredSkillCount = Math.max(0, requiredSkillCount - coveredSkillCount);
      const coveragePct = requiredSkillCount
        ? (coveredSkillCount / requiredSkillCount) * 100
        : 0;
      return {
        id: node.id,
        label: node.label,
        nodeType: node.nodeType,
        requiredSkillCount,
        coveredSkillCount,
        uncoveredSkillCount,
        coveragePct,
        credentialSupportCount: supportingCredentials.size,
        stemClass: stemSummary?.stemClass ?? "Review",
        stemDominanceShare: stemSummary?.stemDominanceShare ?? 0,
        strictPostingCount: stemSummary?.strictPostingCount ?? 0,
      };
    })
    .sort((left, right) => {
      const coverageDiff = left.coveragePct - right.coveragePct;
      if (coverageDiff) return coverageDiff;
      const uncoveredDiff = right.uncoveredSkillCount - left.uncoveredSkillCount;
      if (uncoveredDiff) return uncoveredDiff;
      return left.label.localeCompare(right.label);
    });
}

export function buildOccupationCoverageInsightGroups(
  rows: OccupationCoverageRow[],
): OccupationCoverageInsightGroups {
  const stemRows = rows.filter((row) => row.stemClass === "STEM");
  const nonStemRows = rows.filter((row) => row.stemClass === "Non-STEM");
  return {
    topStem: [...stemRows].sort(compareCoverageRowsHighToLow).slice(0, 3),
    topNonStem: [...nonStemRows].sort(compareCoverageRowsHighToLow).slice(0, 3),
    bottomStem: [...stemRows].sort(compareCoverageRowsLowToHigh).slice(0, 3),
    bottomNonStem: [...nonStemRows].sort(compareCoverageRowsLowToHigh).slice(0, 3),
  };
}

export function summarizeOccupationCoverage(
  rows: OccupationCoverageRow[],
): OccupationCoverageSummary {
  const occupationCount = rows.length;
  const totalCoveragePct = rows.reduce((sum, row) => sum + row.coveragePct, 0);
  const totalCredentialLinks = rows.reduce(
    (sum, row) => sum + row.credentialSupportCount,
    0,
  );
  return {
    occupationCount,
    avgCoveragePct: occupationCount ? totalCoveragePct / occupationCount : 0,
    weakCoverageCount: rows.filter((row) => row.coveragePct < 25).length,
    strongCoverageCount: rows.filter((row) => row.coveragePct >= 75).length,
    uncoveredOccupationCount: rows.filter((row) => row.coveredSkillCount === 0).length,
    totalCredentialLinks,
  };
}

export function occupationCoverageDetail(
  index: CanonicalGraphIndex,
  occupationId: string,
  rows: OccupationCoverageRow[],
): OccupationCoverageDetail | null {
  const base = rows.find((row) => row.id === occupationId);
  if (!base) return null;

  const requiredSkillIds = index.requiredSkillsByOccupation.get(occupationId) ?? new Set();
  const coveredSkills: SkillCoverageBrief[] = [];
  const uncoveredSkills: SkillCoverageBrief[] = [];
  const supportingCredentialIds = new Set<string>();

  for (const skillId of requiredSkillIds) {
    const skill = skillBrief(index, skillId);
    if (!skill) continue;
    const credentialIds = index.credentialsByTaughtSkill.get(skillId);
    if (credentialIds?.size) {
      coveredSkills.push(skill);
      for (const credentialId of credentialIds) supportingCredentialIds.add(credentialId);
    } else {
      uncoveredSkills.push(skill);
    }
  }

  const supportingCredentials = [...supportingCredentialIds]
    .map((credentialId) =>
      credentialBrief(index, credentialId, new Set([...requiredSkillIds])),
    )
    .filter((item): item is CredentialSupportBrief => Boolean(item))
    .sort((left, right) => {
      const skillDiff = right.coveredSkillCount - left.coveredSkillCount;
      if (skillDiff) return skillDiff;
      return left.label.localeCompare(right.label);
    })
    .slice(0, 24);

  return {
    ...base,
    requiredSkills: [...requiredSkillIds]
      .map((skillId) => skillBrief(index, skillId))
      .filter((item): item is SkillCoverageBrief => Boolean(item))
      .sort((left, right) => left.label.localeCompare(right.label)),
    coveredSkills: coveredSkills.sort((left, right) => left.label.localeCompare(right.label)),
    uncoveredSkills: uncoveredSkills.sort((left, right) => left.label.localeCompare(right.label)),
    supportingCredentials,
    similarOccupations: similarOccupations(index, occupationId, rows),
  };
}

export function atlasPayload(
  index: CanonicalGraphIndex,
  lens: AtlasLens,
  rows: OccupationCoverageRow[],
): CanonicalAtlasPayload {
  const rankings = atlasRankings(index, lens, rows);
  const emphasizedIds = new Set(rankings.slice(0, 24).map((row) => row.id));
  const visibleNodeIds = new Set<string>();

  for (const occupation of index.nodesByType.get("esco_occupation") ?? []) {
    visibleNodeIds.add(occupation.id);
    for (const skillId of index.requiredSkillsByOccupation.get(occupation.id) ?? []) {
      visibleNodeIds.add(skillId);
      for (const credentialId of index.credentialsByTaughtSkill.get(skillId) ?? []) {
        visibleNodeIds.add(credentialId);
      }
    }
  }

  const nodes = [...visibleNodeIds]
    .map((id) => atlasNode(index, id, emphasizedIds))
    .filter((item): item is ClusterGraphPayload["nodes"][number] => Boolean(item));

  const edges = index.edges
    .filter(
      (edge) =>
        visibleNodeIds.has(edge.source) &&
        visibleNodeIds.has(edge.target) &&
        (edge.edgeType === "REQUIRES_ESSENTIAL_SKILL" ||
          edge.edgeType === "TEACHES_SKILL"),
    )
    .map((edge) => ({ source: edge.source, target: edge.target }));

  return {
    graph: { nodes, edges: dedupeEdges(edges) },
    emphasizedIds,
    rankings,
  };
}

export function credentialOptions(index: CanonicalGraphIndex): GraphBrief[] {
  return (index.nodesByType.get("microcredential") ?? [])
    .filter((node) => (index.taughtSkillsByCredential.get(node.id)?.size ?? 0) > 0)
    .map((node) => brief(index, node.id))
    .filter((item): item is GraphBrief => Boolean(item))
    .sort((left, right) => left.label.localeCompare(right.label));
}

export function skillOptions(index: CanonicalGraphIndex): SkillOptionGroup[] {
  return (index.nodesByType.get("esco_skill") ?? [])
    .filter(
      (node) =>
        (index.occupationsByRequiredSkill.get(node.id)?.size ?? 0) > 0 ||
        (index.credentialsByTaughtSkill.get(node.id)?.size ?? 0) > 0,
    )
    .map((node) => ({
      id: node.id,
      label: node.label,
      nodeType: "esco_skill" as const,
      uncovered: (index.credentialsByTaughtSkill.get(node.id)?.size ?? 0) === 0,
    }))
    .sort((left, right) => {
      if (left.uncovered !== right.uncovered) return left.uncovered ? -1 : 1;
      return left.label.localeCompare(right.label);
    });
}

export function institutionGraph(
  network: GraphNetworkPayload,
  index: CanonicalGraphIndex,
  exploreBy: InstitutionExploreBy,
  selectedId: string,
  scope: WorkspaceScope,
  graphDetailMode: InstitutionGraphDetailMode = "curated",
): ClusterGraphPayload {
  if (exploreBy === "occupation") {
    return occupationEvidenceGraph(network, selectedId, scope, graphDetailMode);
  }
  if (exploreBy === "credential") {
    return credentialReachGraph(index, selectedId, scope);
  }
  return skillCoverageGraph(index, selectedId, scope, exploreBy === "uncovered");
}

export function occupationEvidenceGraph(
  network: GraphNetworkPayload,
  occupationId: string,
  scope: WorkspaceScope,
  graphDetailMode: InstitutionGraphDetailMode = "curated",
): ClusterGraphPayload {
  const canonicalScope =
    graphDetailMode === "full"
      ? "complete"
      : scope === "local"
        ? "focused"
        : scope === "comparative"
          ? "expanded"
          : "wide";
  return buildCanonicalClusterPayload(
    network,
    occupationId,
    buildCanonicalScopeOptions(canonicalScope),
  );
}

export function buildPathfinderPlan(
  index: CanonicalGraphIndex,
  seedId: string,
  targetId: string,
  strategy: RouteStrategy,
): PathfinderPlan | null {
  const seed = brief(index, seedId);
  const target = brief(index, targetId);
  if (!seed || !target) return null;

  const currentSkillIds = resolveSkillSet(index, seedId);
  const targetSkillIds = resolveSkillSet(index, targetId);
  if (!targetSkillIds.size) return null;

  const matchedSkillIds = intersectSets(currentSkillIds, targetSkillIds);
  let remainingSkillIds = subtractSets(targetSkillIds, currentSkillIds);
  const chosenCredentialIds = new Set<string>();
  const steps: PathfinderStep[] = [];

  while (remainingSkillIds.size > 0 && steps.length < 6) {
    const candidateIds = candidateCredentialsForSkills(index, remainingSkillIds).filter(
      (credentialId) => !chosenCredentialIds.has(credentialId),
    );
    const ranked = candidateIds
      .map((credentialId) =>
        scoreCredential(index, credentialId, remainingSkillIds, targetSkillIds, strategy),
      )
      .filter((item) => item.coveredSkillIds.length > 0)
      .sort((left, right) => {
        const scoreDiff = right.score - left.score;
        if (scoreDiff) return scoreDiff;
        const coveredDiff = right.coveredSkillIds.length - left.coveredSkillIds.length;
        if (coveredDiff) return coveredDiff;
        return left.label.localeCompare(right.label);
      });

    const next = ranked[0];
    if (!next) break;
    chosenCredentialIds.add(next.id);
    remainingSkillIds = subtractSets(
      remainingSkillIds,
      new Set(next.coveredSkillIds),
    );
    steps.push({
      ...next,
      strategy,
      remainingGapCount: remainingSkillIds.size,
      rationale: credentialRationale(next.coveredSkillIds.length, remainingSkillIds.size, strategy),
      bridge: next.bridge,
    });
  }

  const currentSkills = materializeSkills(index, currentSkillIds);
  const targetSkills = materializeSkills(index, targetSkillIds);
  const matchedSkills = materializeSkills(index, matchedSkillIds);
  const missingSkills = materializeSkills(index, subtractSets(targetSkillIds, currentSkillIds));
  const remainingSkills = materializeSkills(index, remainingSkillIds);
  const bridgeOccupations = pathBridgeOccupations(index, seedId, targetId, currentSkillIds, targetSkillIds);

  return {
    seed,
    target,
    strategy,
    currentSkills,
    targetSkills,
    matchedSkills,
    missingSkills,
    remainingSkills,
    credentialSteps: steps,
    bridgeOccupations,
    currentOverlapPct: targetSkillIds.size
      ? (matchedSkillIds.size / targetSkillIds.size) * 100
      : 0,
    targetCoveragePct: targetSkillIds.size
      ? ((targetSkillIds.size - remainingSkillIds.size) / targetSkillIds.size) * 100
      : 0,
  };
}

export function pathfinderGraph(
  index: CanonicalGraphIndex,
  plan: PathfinderPlan,
  scope: WorkspaceScope,
): ClusterGraphPayload {
  const addedNodeIds = new Set<string>();
  const nodes: ClusterGraphPayload["nodes"] = [];
  const edges: ClusterGraphPayload["edges"] = [];

  const addNode = (
    id: string,
    kind: ClusterGraphPayload["nodes"][number]["kind"],
    emphasized = false,
  ) => {
    const node = index.nodeById.get(id);
    if (!node || addedNodeIds.has(id)) return;
    addedNodeIds.add(id);
    nodes.push({
      id,
      label: node.label,
      kind,
      emphasized,
    });
  };

  const addEdge = (source: string, target: string) => {
    edges.push({ source, target });
  };

  addNode(plan.seed.id, kindForNode(plan.seed.nodeType), true);
  addNode(plan.target.id, kindForNode(plan.target.nodeType), true);

  for (const skill of plan.matchedSkills) {
    addNode(skill.id, "skill_covered", true);
    addEdge(plan.target.id, skill.id);
    addSeedSkillEdge(index, plan.seed.id, skill.id, addEdge);
  }

  for (const skill of plan.missingSkills) {
    addNode(skill.id, plan.remainingSkills.some((item) => item.id === skill.id) ? "skill_gap" : "skill_covered", true);
    addEdge(plan.target.id, skill.id);
  }

  for (const step of plan.credentialSteps) {
    addNode(step.id, "microcredential", true);
    for (const skillId of step.coveredSkillIds) {
      if (plan.missingSkills.some((item) => item.id === skillId)) {
        addEdge(step.id, skillId);
      }
    }
  }

  if (scope !== "local") {
    for (const bridge of plan.bridgeOccupations.slice(0, scope === "comparative" ? 4 : 8)) {
      addNode(bridge.id, "occupation", scope === "comparative");
      for (const skillId of index.requiredSkillsByOccupation.get(bridge.id) ?? []) {
        if (plan.targetSkills.some((skill) => skill.id === skillId) || plan.currentSkills.some((skill) => skill.id === skillId)) {
          addNode(skillId, plan.missingSkills.some((skill) => skill.id === skillId) ? "skill_gap" : "skill_covered");
          addEdge(bridge.id, skillId);
        }
      }
    }
  }

  return { nodes, edges: dedupeEdges(edges) };
}

export function credentialReachGraph(
  index: CanonicalGraphIndex,
  credentialId: string,
  scope: WorkspaceScope,
): ClusterGraphPayload {
  const visibleIds = new Set<string>([credentialId]);
  const taughtSkillIds = [...(index.taughtSkillsByCredential.get(credentialId) ?? [])];
  for (const skillId of taughtSkillIds) {
    visibleIds.add(skillId);
    for (const occupationId of index.occupationsByRequiredSkill.get(skillId) ?? []) {
      visibleIds.add(occupationId);
      if (scope !== "local") {
        for (const neighboringSkillId of index.requiredSkillsByOccupation.get(occupationId) ?? []) {
          if (neighboringSkillId === skillId) continue;
          visibleIds.add(neighboringSkillId);
        }
      }
    }
  }

  return buildTypedGraph(index, visibleIds, {
    includeCredentialTeachEdges: true,
    includeOccupationSkillEdges: true,
  });
}

export function skillCoverageGraph(
  index: CanonicalGraphIndex,
  skillId: string,
  scope: WorkspaceScope,
  uncoveredOnly = false,
): ClusterGraphPayload {
  const visibleIds = new Set<string>([skillId]);
  const credentialIds = uncoveredOnly ? [] : [...(index.credentialsByTaughtSkill.get(skillId) ?? [])];
  const occupationIds = [...(index.occupationsByRequiredSkill.get(skillId) ?? [])];
  for (const credentialId of credentialIds) {
    visibleIds.add(credentialId);
    if (scope !== "local") {
      for (const taughtSkillId of index.taughtSkillsByCredential.get(credentialId) ?? []) {
        visibleIds.add(taughtSkillId);
      }
    }
  }
  for (const occupationId of occupationIds) {
    visibleIds.add(occupationId);
    if (scope !== "local") {
      for (const requiredSkillId of index.requiredSkillsByOccupation.get(occupationId) ?? []) {
        visibleIds.add(requiredSkillId);
      }
    }
  }

  return buildTypedGraph(index, visibleIds, {
    includeCredentialTeachEdges: !uncoveredOnly,
    includeOccupationSkillEdges: true,
  });
}

export function institutionNarrativeInsight(
  index: CanonicalGraphIndex,
  graph: ClusterGraphPayload,
  exploreBy: InstitutionExploreBy,
  selectedId: string,
): CanonicalInsightHighlight | null {
  if (!selectedId) return null;
  const pathNodeIds = new Set<string>([selectedId]);
  const startIds = new Set<string>();
  const endIds = new Set<string>();

  if (exploreBy === "occupation") {
    endIds.add(selectedId);
    for (const skillId of index.requiredSkillsByOccupation.get(selectedId) ?? []) {
      pathNodeIds.add(skillId);
      if ((index.credentialsByTaughtSkill.get(skillId)?.size ?? 0) > 0) {
        for (const credentialId of index.credentialsByTaughtSkill.get(skillId) ?? []) {
          pathNodeIds.add(credentialId);
          startIds.add(credentialId);
        }
      }
    }
  } else if (exploreBy === "credential") {
    startIds.add(selectedId);
    for (const skillId of index.taughtSkillsByCredential.get(selectedId) ?? []) {
      pathNodeIds.add(skillId);
      for (const occupationId of index.occupationsByRequiredSkill.get(skillId) ?? []) {
        pathNodeIds.add(occupationId);
        endIds.add(occupationId);
      }
    }
  } else {
    for (const credentialId of index.credentialsByTaughtSkill.get(selectedId) ?? []) {
      pathNodeIds.add(credentialId);
      startIds.add(credentialId);
    }
    for (const occupationId of index.occupationsByRequiredSkill.get(selectedId) ?? []) {
      pathNodeIds.add(occupationId);
      endIds.add(occupationId);
    }
  }

  return buildInsight(graph, pathNodeIds, startIds, endIds);
}

export function pathfinderNarrativeInsight(
  graph: ClusterGraphPayload,
  plan: PathfinderPlan | null,
): CanonicalInsightHighlight | null {
  if (!plan) return null;
  const startIds = new Set<string>([plan.seed.id]);
  const endIds = new Set<string>([plan.target.id]);
  const pathNodeIds = new Set<string>([
    plan.seed.id,
    plan.target.id,
    ...plan.currentSkills.map((skill) => skill.id),
    ...plan.missingSkills.map((skill) => skill.id),
    ...plan.remainingSkills.map((skill) => skill.id),
    ...plan.credentialSteps.map((step) => step.id),
    ...plan.bridgeOccupations.map((occupation) => occupation.id),
  ]);
  return buildInsight(graph, pathNodeIds, startIds, endIds);
}

export function atlasRankingFocus(lens: AtlasLens): "all" | "occupation" | "skill" | "credential" {
  switch (lens) {
    case "coverage":
    case "bridge_occupations":
      return "occupation";
    case "credentials":
      return "credential";
    case "skill_bottlenecks":
    case "bridge_skills":
      return "skill";
    default:
      return "all";
  }
}

export function seedOptions(index: CanonicalGraphIndex): GraphBrief[] {
  return [
    ...(index.nodesByType.get("profile") ?? []),
    ...(index.nodesByType.get("job_posting") ?? []),
    ...(index.nodesByType.get("esco_occupation") ?? []),
    ...(index.nodesByType.get("esco_skill") ?? []),
  ]
    .map((node) => brief(index, node.id))
    .filter((item): item is GraphBrief => Boolean(item));
}

export function targetOptions(index: CanonicalGraphIndex): GraphBrief[] {
  return [
    ...(index.nodesByType.get("esco_occupation") ?? []),
    ...(index.nodesByType.get("job_posting") ?? []),
    ...(index.nodesByType.get("esco_skill") ?? []),
  ]
    .map((node) => brief(index, node.id))
    .filter((item): item is GraphBrief => Boolean(item));
}

export function findDefaultInstitutionOccupation(rows: OccupationCoverageRow[]): string {
  return rows[0]?.id ?? "";
}

export function findDefaultPathSeed(index: CanonicalGraphIndex): string {
  return index.nodesByType.get("profile")?.[0]?.id
    ?? index.nodesByType.get("job_posting")?.[0]?.id
    ?? index.nodesByType.get("esco_occupation")?.[0]?.id
    ?? "";
}

export function findDefaultPathTarget(index: CanonicalGraphIndex, seedId: string): string {
  const seed = index.nodeById.get(seedId);
  if (seed?.nodeType === "profile") {
    return index.occupationsByProfile.get(seedId)?.values().next().value
      ?? index.nodesByType.get("esco_occupation")?.[0]?.id
      ?? "";
  }
  if (seed?.nodeType === "job_posting") {
    return index.occupationsByJob.get(seedId)?.values().next().value
      ?? index.nodesByType.get("esco_occupation")?.[0]?.id
      ?? "";
  }
  return index.nodesByType.get("esco_occupation")?.find((node) => node.id !== seedId)?.id
    ?? index.nodesByType.get("esco_skill")?.[0]?.id
    ?? "";
}

function atlasRankings(
  index: CanonicalGraphIndex,
  lens: AtlasLens,
  rows: OccupationCoverageRow[],
): AtlasRankingRow[] {
  switch (lens) {
    case "coverage":
      return rows.map((row) => ({
        id: row.id,
        label: row.label,
        nodeType: row.nodeType,
        primaryValue: 100 - row.coveragePct,
        secondaryValue: row.uncoveredSkillCount,
        detail: `${row.coveredSkillCount}/${row.requiredSkillCount} required skills covered`,
      }));
    case "credentials":
      return (index.nodesByType.get("microcredential") ?? [])
        .map((node) => {
          const skills = index.taughtSkillsByCredential.get(node.id) ?? new Set();
          return {
            id: node.id,
            label: node.label,
            nodeType: node.nodeType,
            primaryValue: skills.size,
            secondaryValue: summedOccupationReach(index, skills),
            detail: `${skills.size} taught skills · ${summedOccupationReach(index, skills)} occupation links`,
          };
        })
        .sort((left, right) => right.primaryValue - left.primaryValue || right.secondaryValue - left.secondaryValue || left.label.localeCompare(right.label));
    case "skill_bottlenecks":
      return (index.nodesByType.get("esco_skill") ?? [])
        .map((node) => {
          const occupationCount = index.occupationsByRequiredSkill.get(node.id)?.size ?? 0;
          const credentialCount = index.credentialsByTaughtSkill.get(node.id)?.size ?? 0;
          return {
            id: node.id,
            label: node.label,
            nodeType: node.nodeType,
            primaryValue: occupationCount * Math.max(1, 4 - credentialCount),
            secondaryValue: occupationCount,
            detail: `${occupationCount} occupations require it · ${credentialCount} credentials teach it`,
          };
        })
        .filter((row) => row.secondaryValue > 0)
        .sort((left, right) => right.primaryValue - left.primaryValue || right.secondaryValue - left.secondaryValue || left.label.localeCompare(right.label));
    case "bridge_occupations":
      return rows
        .map((row) => ({
          id: row.id,
          label: row.label,
          nodeType: row.nodeType,
          primaryValue: bridgeOccupationScore(index, row.id),
          secondaryValue: row.coveragePct,
          detail: `${row.coveragePct.toFixed(1)}% covered · ${bridgeOccupationScore(index, row.id)} overlap score`,
        }))
        .sort((left, right) => right.primaryValue - left.primaryValue || left.secondaryValue - right.secondaryValue || left.label.localeCompare(right.label));
    case "bridge_skills":
      return (index.nodesByType.get("esco_skill") ?? [])
        .map((node) => {
          const occupationCount = index.occupationsByRequiredSkill.get(node.id)?.size ?? 0;
          const credentialCount = index.credentialsByTaughtSkill.get(node.id)?.size ?? 0;
          return {
            id: node.id,
            label: node.label,
            nodeType: node.nodeType,
            primaryValue: occupationCount + credentialCount,
            secondaryValue: occupationCount,
            detail: `${occupationCount} occupations · ${credentialCount} credentials`,
          };
        })
        .filter((row) => row.primaryValue > 0)
        .sort((left, right) => right.primaryValue - left.primaryValue || right.secondaryValue - left.secondaryValue || left.label.localeCompare(right.label));
    default:
      return [];
  }
}

function atlasNode(
  index: CanonicalGraphIndex,
  id: string,
  emphasizedIds: Set<string>,
): ClusterGraphPayload["nodes"][number] | null {
  const node = index.nodeById.get(id);
  if (!node) return null;
  if (node.nodeType === "esco_occupation") {
    return { id, label: node.label, kind: "occupation", emphasized: emphasizedIds.has(id) };
  }
  if (node.nodeType === "microcredential") {
    return { id, label: node.label, kind: "microcredential", emphasized: emphasizedIds.has(id) };
  }
  if (node.nodeType === "esco_skill") {
    const hasTeaching = (index.credentialsByTaughtSkill.get(id)?.size ?? 0) > 0;
    return {
      id,
      label: node.label,
      kind: hasTeaching ? "skill_covered" : "skill_gap",
      emphasized: emphasizedIds.has(id),
    };
  }
  return null;
}

function buildTypedGraph(
  index: CanonicalGraphIndex,
  visibleIds: Set<string>,
  options: {
    includeCredentialTeachEdges: boolean;
    includeOccupationSkillEdges: boolean;
  },
): ClusterGraphPayload {
  const nodes: ClusterGraphPayload["nodes"] = [...visibleIds]
    .map<ClusterGraphPayload["nodes"][number] | null>((id) => {
      const node = index.nodeById.get(id);
      if (!node) return null;
      return {
        id,
        label: node.label,
        kind:
          node.nodeType === "microcredential"
            ? "microcredential"
            : node.nodeType === "esco_occupation"
              ? "occupation"
              : node.nodeType === "profile"
                ? "profile"
                : node.nodeType === "job_posting"
                  ? "posting"
                  : (index.credentialsByTaughtSkill.get(id)?.size ?? 0) > 0
                    ? "skill_covered"
                    : "skill_gap",
        emphasized: true,
      };
    })
    .filter(
      (item): item is ClusterGraphPayload["nodes"][number] => item !== null,
    );

  const edges = index.edges
    .filter((edge) => {
      if (!visibleIds.has(edge.source) || !visibleIds.has(edge.target)) return false;
      if (edge.edgeType === "TEACHES_SKILL") return options.includeCredentialTeachEdges;
      if (edge.edgeType === "REQUIRES_ESSENTIAL_SKILL") return options.includeOccupationSkillEdges;
      return false;
    })
    .map((edge) => ({ source: edge.source, target: edge.target }));

  return { nodes, edges: dedupeEdges(edges) };
}

function pathBridgeOccupations(
  index: CanonicalGraphIndex,
  seedId: string,
  targetId: string,
  currentSkills: Set<string>,
  targetSkills: Set<string>,
): BridgeOccupationBrief[] {
  const seedOccs = resolveOccupationSet(index, seedId);
  const targetOccs = resolveOccupationSet(index, targetId);
  const blocked = new Set<string>([...seedOccs, ...targetOccs]);

  return (index.nodesByType.get("esco_occupation") ?? [])
    .filter((node) => !blocked.has(node.id))
    .map((node) => {
      const required = index.requiredSkillsByOccupation.get(node.id) ?? new Set();
      const currentSkillOverlap = intersectionCount(required, currentSkills);
      const targetSkillOverlap = intersectionCount(required, targetSkills);
      const sharedSkillCount = currentSkillOverlap + targetSkillOverlap;
      const overlapPct = required.size
        ? (sharedSkillCount / (required.size * 2)) * 100
        : 0;
      return {
        id: node.id,
        label: node.label,
        nodeType: node.nodeType,
        sharedSkillCount,
        overlapPct,
        coveragePct: 0,
        currentSkillOverlap,
        targetSkillOverlap,
      };
    })
    .filter((row) => row.currentSkillOverlap > 0 && row.targetSkillOverlap > 0)
    .sort((left, right) => {
      const targetDiff = right.targetSkillOverlap - left.targetSkillOverlap;
      if (targetDiff) return targetDiff;
      const currentDiff = right.currentSkillOverlap - left.currentSkillOverlap;
      if (currentDiff) return currentDiff;
      return left.label.localeCompare(right.label);
    })
    .slice(0, 8);
}

function similarOccupations(
  index: CanonicalGraphIndex,
  occupationId: string,
  rows: OccupationCoverageRow[],
): SimilarOccupationBrief[] {
  const baseSkills = index.requiredSkillsByOccupation.get(occupationId) ?? new Set();
  if (!baseSkills.size) return [];
  const rowById = new Map(rows.map((row) => [row.id, row]));
  return (index.nodesByType.get("esco_occupation") ?? [])
    .filter((node) => node.id !== occupationId)
    .map((node) => {
      const candidateSkills = index.requiredSkillsByOccupation.get(node.id) ?? new Set();
      const sharedSkillCount = intersectionCount(baseSkills, candidateSkills);
      const unionSize = new Set([...baseSkills, ...candidateSkills]).size;
      const overlapPct = unionSize ? (sharedSkillCount / unionSize) * 100 : 0;
      return {
        id: node.id,
        label: node.label,
        nodeType: node.nodeType,
        sharedSkillCount,
        overlapPct,
        coveragePct: rowById.get(node.id)?.coveragePct ?? 0,
      };
    })
    .filter((row) => row.sharedSkillCount > 0)
    .sort((left, right) => {
      const sharedDiff = right.sharedSkillCount - left.sharedSkillCount;
      if (sharedDiff) return sharedDiff;
      const overlapDiff = right.overlapPct - left.overlapPct;
      if (overlapDiff) return overlapDiff;
      return left.label.localeCompare(right.label);
    })
    .slice(0, 8);
}

function resolveSkillSet(index: CanonicalGraphIndex, nodeId: string): Set<string> {
  const node = index.nodeById.get(nodeId);
  if (!node) return new Set();
  switch (node.nodeType) {
    case "profile":
      return new Set(index.skillsByProfile.get(nodeId) ?? []);
    case "job_posting":
      return new Set(index.skillsByJob.get(nodeId) ?? []);
    case "esco_occupation":
      return new Set(index.requiredSkillsByOccupation.get(nodeId) ?? []);
    case "esco_skill":
      return new Set([nodeId]);
    case "microcredential":
      return new Set(index.taughtSkillsByCredential.get(nodeId) ?? []);
    default:
      return new Set();
  }
}

function resolveOccupationSet(index: CanonicalGraphIndex, nodeId: string): Set<string> {
  const node = index.nodeById.get(nodeId);
  if (!node) return new Set();
  switch (node.nodeType) {
    case "profile":
      return new Set(index.occupationsByProfile.get(nodeId) ?? []);
    case "job_posting":
      return new Set(index.occupationsByJob.get(nodeId) ?? []);
    case "esco_occupation":
      return new Set([nodeId]);
    case "esco_skill":
      return new Set(index.occupationsByRequiredSkill.get(nodeId) ?? []);
    default:
      return new Set();
  }
}

function scoreCredential(
  index: CanonicalGraphIndex,
  credentialId: string,
  remainingSkills: Set<string>,
  targetSkills: Set<string>,
  strategy: RouteStrategy,
): CredentialSupportBrief & { score: number; bridge: boolean } {
  const credential = credentialBrief(index, credentialId, remainingSkills) ?? {
    id: credentialId,
    label: credentialId,
    nodeType: "microcredential" as const,
    skillCount: 0,
    coveredSkillCount: 0,
    coveredSkillIds: [],
    taughtSkills: [],
  };
  const skillSet = new Set(index.taughtSkillsByCredential.get(credentialId) ?? []);
  const coveredSkillIds = [...skillSet].filter((skillId) => remainingSkills.has(skillId));
  const overlapSize = coveredSkillIds.length;
  const unionSize = new Set([...skillSet, ...targetSkills]).size;
  const occupationSpecificity = coveredSkillIds.reduce(
    (sum, skillId) => sum + 1 / Math.max(1, index.occupationsByRequiredSkill.get(skillId)?.size ?? 1),
    0,
  );
  let score = overlapSize * 100;
  if (strategy === "shortest") {
    score += overlapSize * 12 - skillSet.size;
  } else if (strategy === "overlap") {
    score += unionSize ? (overlapSize / unionSize) * 90 : 0;
  } else {
    score += occupationSpecificity * 140;
  }
  return {
    ...credential,
    coveredSkillIds,
    coveredSkillCount: coveredSkillIds.length,
    score,
    bridge: overlapSize === 1 && skillSet.size > overlapSize,
  };
}

function brief(index: CanonicalGraphIndex, id: string): GraphBrief | null {
  const node = index.nodeById.get(id);
  if (!node) return null;
  return {
    id: node.id,
    label: node.label,
    nodeType: node.nodeType,
  };
}

function skillBrief(index: CanonicalGraphIndex, id: string): SkillCoverageBrief | null {
  const node = index.nodeById.get(id);
  if (!node) return null;
  return {
    id: node.id,
    label: node.label,
    nodeType: node.nodeType,
    taughtByCredentialCount: index.credentialsByTaughtSkill.get(id)?.size ?? 0,
    requiredByOccupationCount: index.occupationsByRequiredSkill.get(id)?.size ?? 0,
  };
}

function credentialBrief(
  index: CanonicalGraphIndex,
  id: string,
  focusSkillIds: Set<string>,
): CredentialSupportBrief | null {
  const node = index.nodeById.get(id);
  if (!node) return null;
  const taughtSkillIds = [...(index.taughtSkillsByCredential.get(id) ?? [])];
  const coveredSkillIds = taughtSkillIds.filter((skillId) => focusSkillIds.has(skillId));
  return {
    id: node.id,
    label: node.label,
    nodeType: node.nodeType,
    skillCount: taughtSkillIds.length,
    coveredSkillCount: coveredSkillIds.length,
    coveredSkillIds,
    taughtSkills: taughtSkillIds
      .map((skillId) => skillBrief(index, skillId))
      .filter((item): item is SkillCoverageBrief => Boolean(item)),
  };
}

function materializeSkills(
  index: CanonicalGraphIndex,
  skills: Set<string>,
): SkillCoverageBrief[] {
  return [...skills]
    .map((skillId) => skillBrief(index, skillId))
    .filter((item): item is SkillCoverageBrief => Boolean(item))
    .sort((left, right) => left.label.localeCompare(right.label));
}

function candidateCredentialsForSkills(
  index: CanonicalGraphIndex,
  skillIds: Set<string>,
): string[] {
  const credentialIds = new Set<string>();
  for (const skillId of skillIds) {
    for (const credentialId of index.credentialsByTaughtSkill.get(skillId) ?? []) {
      credentialIds.add(credentialId);
    }
  }
  return [...credentialIds];
}

function summedOccupationReach(
  index: CanonicalGraphIndex,
  skillIds: Set<string>,
): number {
  let total = 0;
  for (const skillId of skillIds) {
    total += index.occupationsByRequiredSkill.get(skillId)?.size ?? 0;
  }
  return total;
}

function bridgeOccupationScore(index: CanonicalGraphIndex, occupationId: string): number {
  const baseSkills = index.requiredSkillsByOccupation.get(occupationId) ?? new Set();
  let score = 0;
  for (const skillId of baseSkills) {
    score += Math.max(0, (index.occupationsByRequiredSkill.get(skillId)?.size ?? 0) - 1);
  }
  return score;
}

function compareCoverageRowsHighToLow(
  left: OccupationCoverageRow,
  right: OccupationCoverageRow,
) {
  const coverageDiff = right.coveragePct - left.coveragePct;
  if (coverageDiff) return coverageDiff;
  const coveredDiff = right.coveredSkillCount - left.coveredSkillCount;
  if (coveredDiff) return coveredDiff;
  const credentialDiff = right.credentialSupportCount - left.credentialSupportCount;
  if (credentialDiff) return credentialDiff;
  return left.label.localeCompare(right.label);
}

function compareCoverageRowsLowToHigh(
  left: OccupationCoverageRow,
  right: OccupationCoverageRow,
) {
  const coverageDiff = left.coveragePct - right.coveragePct;
  if (coverageDiff) return coverageDiff;
  const uncoveredDiff = right.uncoveredSkillCount - left.uncoveredSkillCount;
  if (uncoveredDiff) return uncoveredDiff;
  const requiredDiff = right.requiredSkillCount - left.requiredSkillCount;
  if (requiredDiff) return requiredDiff;
  return left.label.localeCompare(right.label);
}

function kindForNode(
  nodeType: CanonicalGraphNodeType,
): ClusterGraphPayload["nodes"][number]["kind"] {
  switch (nodeType) {
    case "profile":
      return "profile";
    case "job_posting":
      return "posting";
    case "microcredential":
      return "microcredential";
    case "esco_occupation":
      return "occupation";
    case "esco_skill":
      return "skill_covered";
    default:
      return "skill_gap";
  }
}

function addSeedSkillEdge(
  index: CanonicalGraphIndex,
  seedId: string,
  skillId: string,
  addEdge: (source: string, target: string) => void,
) {
  const nodeType = index.nodeById.get(seedId)?.nodeType;
  if (!nodeType) return;
  if (
    nodeType === "profile" ||
    nodeType === "job_posting" ||
    nodeType === "esco_occupation"
  ) {
    addEdge(seedId, skillId);
  }
}

function credentialRationale(
  coveredSkillCount: number,
  remainingGapCount: number,
  strategy: RouteStrategy,
): string {
  const prefix =
    strategy === "shortest"
      ? "Minimizes step count"
      : strategy === "overlap"
        ? "Maximizes target-skill overlap"
        : "Prioritizes occupation-specific skills";
  return `${prefix}; covers ${coveredSkillCount} remaining target skill${coveredSkillCount === 1 ? "" : "s"} and leaves ${remainingGapCount} uncovered.`;
}

function addToSetMap(map: Map<string, Set<string>>, key: string, value: string) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key)!.add(value);
}

function intersectSets(left: Set<string>, right: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const value of left) {
    if (right.has(value)) out.add(value);
  }
  return out;
}

function subtractSets(left: Set<string>, right: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const value of left) {
    if (!right.has(value)) out.add(value);
  }
  return out;
}

function intersectionCount(left: Set<string>, right: Set<string>): number {
  let count = 0;
  for (const value of left) {
    if (right.has(value)) count += 1;
  }
  return count;
}

function dedupeEdges(
  edges: ClusterGraphPayload["edges"],
): ClusterGraphPayload["edges"] {
  const seen = new Set<string>();
  const out: ClusterGraphPayload["edges"] = [];
  for (const edge of edges) {
    const key =
      edge.source < edge.target
        ? `${edge.source}\0${edge.target}`
        : `${edge.target}\0${edge.source}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(edge);
  }
  return out;
}

function buildInsight(
  graph: ClusterGraphPayload,
  pathNodeIds: Set<string>,
  startIds: Set<string>,
  endIds: Set<string>,
): CanonicalInsightHighlight {
  const pathEdgeKeys = new Set<string>();
  for (const edge of graph.edges) {
    if (pathNodeIds.has(edge.source) && pathNodeIds.has(edge.target)) {
      pathEdgeKeys.add(edgeKeyUndirectedLocal(edge.source, edge.target));
    }
  }
  return {
    active: pathNodeIds.size > 0,
    startIds,
    endIds,
    pathNodeIds,
    pathEdgeKeys,
  };
}

function edgeKeyUndirectedLocal(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}
