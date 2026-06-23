import type { ClusterGraphPayload, ClusterExportEdge, ClusterExportNode } from "./graphExport";
import type {
  CanonicalGraphEdgeType,
  CanonicalGraphNodeType,
  FlowNodeKind,
  GraphNetworkEdge,
  GraphNetworkNode,
} from "./types";

type GraphIndex = {
  nodeById: Map<string, GraphNetworkNode>;
  outBySource: Map<string, GraphNetworkEdge[]>;
  inByTarget: Map<string, GraphNetworkEdge[]>;
  computedDegreeById: Map<string, number>;
  postingFrequencyById: Map<string, number>;
  occupationFrequencyById: Map<string, number>;
  skillDemandFrequencyById: Map<string, number>;
};

type BuildOptions = {
  occupationLimit?: number;
  coveredSkillLimit?: number;
  missingSkillLimit?: number;
  profileLimit?: number;
  jobLimit?: number;
  courseLimit?: number;
  genericNeighborLimit?: number;
};

export type CanonicalGraphScope = "focused" | "expanded" | "wide" | "complete";

const DEFAULTS: Required<BuildOptions> = {
  occupationLimit: 12,
  coveredSkillLimit: 18,
  missingSkillLimit: 28,
  profileLimit: 10,
  jobLimit: 12,
  courseLimit: 12,
  genericNeighborLimit: 24,
};

const SCOPE_PRESETS: Record<CanonicalGraphScope, Required<BuildOptions>> = {
  focused: {
    occupationLimit: 10,
    coveredSkillLimit: 14,
    missingSkillLimit: 20,
    profileLimit: 8,
    jobLimit: 8,
    courseLimit: 8,
    genericNeighborLimit: 18,
  },
  expanded: {
    occupationLimit: 16,
    coveredSkillLimit: 24,
    missingSkillLimit: 38,
    profileLimit: 14,
    jobLimit: 18,
    courseLimit: 18,
    genericNeighborLimit: 34,
  },
  wide: {
    occupationLimit: 28,
    coveredSkillLimit: 40,
    missingSkillLimit: 64,
    profileLimit: 22,
    jobLimit: 28,
    courseLimit: 28,
    genericNeighborLimit: 56,
  },
  complete: {
    occupationLimit: Number.MAX_SAFE_INTEGER,
    coveredSkillLimit: Number.MAX_SAFE_INTEGER,
    missingSkillLimit: Number.MAX_SAFE_INTEGER,
    profileLimit: Number.MAX_SAFE_INTEGER,
    jobLimit: Number.MAX_SAFE_INTEGER,
    courseLimit: Number.MAX_SAFE_INTEGER,
    genericNeighborLimit: Number.MAX_SAFE_INTEGER,
  },
};

const EDGE_PRIORITY: Record<CanonicalGraphEdgeType, number> = {
  ALIGNS_TO_OCCUPATION: 8,
  MAPS_TO_OCCUPATION: 7,
  HAS_SKILL: 6,
  REQUIRES_SKILL: 5,
  TEACHES_SKILL: 5,
  REQUIRES_ESSENTIAL_SKILL: 4,
};

const EDGE_TYPES_TO_RENDER = new Set<CanonicalGraphEdgeType>([
  "HAS_SKILL",
  "ALIGNS_TO_OCCUPATION",
  "REQUIRES_SKILL",
  "MAPS_TO_OCCUPATION",
  "TEACHES_SKILL",
  "REQUIRES_ESSENTIAL_SKILL",
]);

export function resolveCanonicalFocusNodeId(
  nodes: GraphNetworkNode[],
  rawFocus: string,
): string | null {
  const focus = rawFocus.trim();
  if (!focus) return null;

  const exactId = nodes.find((node) => node.id === focus);
  if (exactId) return exactId.id;

  const exactEntity = nodes.find((node) => node.entityId === focus);
  if (exactEntity) return exactEntity.id;

  for (const prefix of [
    "profile",
    "job_posting",
    "microcredential",
    "esco_skill",
    "esco_occupation",
  ] as const) {
    const direct = `${prefix}:${focus}`;
    const match = nodes.find((node) => node.id === direct);
    if (match) return match.id;
  }

  const profileStem = focus.match(/^(p\d{2})\b/i)?.[1] ?? focus.match(/^(p\d{2})-/i)?.[1];
  if (profileStem) {
    const profileMatch = nodes.find(
      (node) =>
        node.nodeType === "profile" &&
        (node.entityId === profileStem || node.entityId.startsWith(`${profileStem}-`)),
    );
    if (profileMatch) return profileMatch.id;
  }

  const labelMatch = nodes.find((node) =>
    `${node.label} ${node.entityId}`.toLowerCase().includes(focus.toLowerCase()),
  );
  return labelMatch?.id ?? null;
}

export function buildCanonicalClusterPayload(
  network: { nodes: GraphNetworkNode[]; edges: GraphNetworkEdge[] },
  selectedNodeId: string,
  options?: BuildOptions,
): ClusterGraphPayload {
  const config = { ...DEFAULTS, ...options };
  const index = buildIndex(network.nodes, network.edges);
  const root = index.nodeById.get(selectedNodeId);
  if (!root) return { nodes: [], edges: [] };

  const nodeKinds = new Map<string, FlowNodeKind>();
  const emphasizedIds = new Set<string>();
  const visibleIds = new Set<string>([selectedNodeId]);
  emphasizedIds.add(selectedNodeId);
  nodeKinds.set(selectedNodeId, kindForNode(root.nodeType, "root"));

  if (root.nodeType === "profile") {
    populateForProfile(root.id, index, visibleIds, nodeKinds, emphasizedIds, config);
  } else if (root.nodeType === "job_posting") {
    populateForJob(root.id, index, visibleIds, nodeKinds, emphasizedIds, config);
  } else if (root.nodeType === "microcredential") {
    populateForCourse(root.id, index, visibleIds, nodeKinds, emphasizedIds, config);
  } else if (root.nodeType === "esco_occupation") {
    populateForOccupation(root.id, index, visibleIds, nodeKinds, emphasizedIds, config);
  } else if (root.nodeType === "esco_skill") {
    populateForSkill(root.id, index, visibleIds, nodeKinds, emphasizedIds, config);
  } else {
    populateGeneric(root.id, index, visibleIds, nodeKinds, emphasizedIds, config);
  }

  const nodes: ClusterExportNode[] = [];
  for (const id of visibleIds) {
    const node = index.nodeById.get(id);
    if (!node) continue;
    nodes.push({
      id,
      label: node.label,
      kind: nodeKinds.get(id) ?? kindForNode(node.nodeType, "default"),
      emphasized: emphasizedIds.has(id),
      frequency: nodeFrequency(index, node),
    });
  }

  const edges = filterVisibleEdges(network.edges, visibleIds);
  return { nodes, edges };
}

export function buildCanonicalScopeOptions(
  scope: CanonicalGraphScope,
): Required<BuildOptions> {
  return SCOPE_PRESETS[scope];
}

function buildIndex(
  nodes: GraphNetworkNode[],
  edges: GraphNetworkEdge[],
): GraphIndex {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const outBySource = new Map<string, GraphNetworkEdge[]>();
  const inByTarget = new Map<string, GraphNetworkEdge[]>();
  const computedDegreeById = new Map<string, number>();
  const postingFrequencyById = new Map<string, number>();
  const occupationFrequencyById = new Map<string, number>();
  const skillDemandFrequencyById = new Map<string, number>();

  for (const node of nodes) {
    if (node.nodeType === "job_posting") {
      postingFrequencyById.set(node.id, Math.max(1, node.sourceCount ?? 1));
    }
  }

  for (const edge of edges) {
    if (!outBySource.has(edge.source)) outBySource.set(edge.source, []);
    if (!inByTarget.has(edge.target)) inByTarget.set(edge.target, []);
    outBySource.get(edge.source)!.push(edge);
    inByTarget.get(edge.target)!.push(edge);
    computedDegreeById.set(edge.source, (computedDegreeById.get(edge.source) ?? 0) + 1);
    computedDegreeById.set(edge.target, (computedDegreeById.get(edge.target) ?? 0) + 1);

    if (edge.edgeType === "MAPS_TO_OCCUPATION") {
      const postingWeight = postingFrequencyById.get(edge.source) ?? 1;
      occupationFrequencyById.set(
        edge.target,
        (occupationFrequencyById.get(edge.target) ?? 0) + postingWeight,
      );
    } else if (edge.edgeType === "REQUIRES_SKILL") {
      const postingWeight = postingFrequencyById.get(edge.source) ?? 1;
      skillDemandFrequencyById.set(
        edge.target,
        (skillDemandFrequencyById.get(edge.target) ?? 0) + postingWeight,
      );
    } else if (edge.edgeType === "REQUIRES_ESSENTIAL_SKILL") {
      skillDemandFrequencyById.set(
        edge.target,
        (skillDemandFrequencyById.get(edge.target) ?? 0) + 1,
      );
    }
  }

  return {
    nodeById,
    outBySource,
    inByTarget,
    computedDegreeById,
    postingFrequencyById,
    occupationFrequencyById,
    skillDemandFrequencyById,
  };
}

function populateForProfile(
  rootId: string,
  index: GraphIndex,
  visibleIds: Set<string>,
  nodeKinds: Map<string, FlowNodeKind>,
  emphasizedIds: Set<string>,
  options: Required<BuildOptions>,
) {
  const profileSkills = outgoingTargets(index, rootId, "HAS_SKILL");
  const profileOccupations = rankedIds(
    outgoingTargets(index, rootId, "ALIGNS_TO_OCCUPATION"),
    index,
    () => 0,
    options.occupationLimit,
  );

  for (const occupationId of profileOccupations) {
    visibleIds.add(occupationId);
    nodeKinds.set(occupationId, "occupation");
    emphasizedIds.add(occupationId);
  }

  const occupationSkillCounts = countSkillsAcrossOccupations(index, profileOccupations);
  const coveredSkills = profileSkills.filter((id) => occupationSkillCounts.has(id));
  const profileOnlySkills = profileSkills.filter((id) => !occupationSkillCounts.has(id));
  const missingSkills = [...occupationSkillCounts.keys()].filter(
    (id) => !profileSkills.includes(id),
  );

  const coveredRanked = rankedIds(
    coveredSkills,
    index,
    (id) => occupationSkillCounts.get(id) ?? 0,
    options.coveredSkillLimit,
  );
  const missingRanked = rankedIds(
    missingSkills,
    index,
    (id) => occupationSkillCounts.get(id) ?? 0,
    options.missingSkillLimit,
  );
  const profileOnlyRanked = rankedIds(
    profileOnlySkills,
    index,
    () => 0,
    Math.max(4, Math.floor(options.coveredSkillLimit / 3)),
  );

  for (const skillId of coveredRanked) {
    visibleIds.add(skillId);
    nodeKinds.set(skillId, "skill_covered");
    emphasizedIds.add(skillId);
  }
  for (const skillId of missingRanked) {
    visibleIds.add(skillId);
    nodeKinds.set(skillId, "skill_gap");
    emphasizedIds.add(skillId);
  }
  for (const skillId of profileOnlyRanked) {
    visibleIds.add(skillId);
    nodeKinds.set(skillId, "skill_covered");
  }

  const courseIds = rankEntitiesBySkillOverlap(
    gatherIncomingSources(index, missingRanked, "TEACHES_SKILL", "microcredential"),
    index,
    new Set(missingRanked),
    "TEACHES_SKILL",
    options.courseLimit,
  );
  for (const courseId of courseIds) {
    visibleIds.add(courseId);
    nodeKinds.set(courseId, "microcredential");
  }

  const jobIds = rankEntitiesBySkillOverlap(
    gatherIncomingSources(index, missingRanked, "REQUIRES_SKILL", "job_posting"),
    index,
    new Set(missingRanked),
    "REQUIRES_SKILL",
    options.jobLimit,
    (entityId) => overlapCount(outgoingTargets(index, entityId, "MAPS_TO_OCCUPATION"), new Set(profileOccupations)) * 2,
  );
  for (const jobId of jobIds) {
    visibleIds.add(jobId);
    nodeKinds.set(jobId, "posting");
  }
}

function populateForJob(
  rootId: string,
  index: GraphIndex,
  visibleIds: Set<string>,
  nodeKinds: Map<string, FlowNodeKind>,
  emphasizedIds: Set<string>,
  options: Required<BuildOptions>,
) {
  const jobSkills = outgoingTargets(index, rootId, "REQUIRES_SKILL");
  const jobOccupations = rankedIds(
    outgoingTargets(index, rootId, "MAPS_TO_OCCUPATION"),
    index,
    () => 0,
    options.occupationLimit,
  );

  for (const occupationId of jobOccupations) {
    visibleIds.add(occupationId);
    nodeKinds.set(occupationId, "occupation");
    emphasizedIds.add(occupationId);
  }

  const occupationSkillCounts = countSkillsAcrossOccupations(index, jobOccupations);
  const coveredSkills = jobSkills.filter((id) => occupationSkillCounts.has(id));
  const missingSkills = [...occupationSkillCounts.keys()].filter((id) => !jobSkills.includes(id));

  for (const skillId of rankedIds(jobSkills, index, (id) => occupationSkillCounts.get(id) ?? 0, options.coveredSkillLimit)) {
    visibleIds.add(skillId);
    nodeKinds.set(skillId, coveredSkills.includes(skillId) ? "skill_covered" : "skill_covered");
    emphasizedIds.add(skillId);
  }
  for (const skillId of rankedIds(missingSkills, index, (id) => occupationSkillCounts.get(id) ?? 0, options.missingSkillLimit)) {
    visibleIds.add(skillId);
    nodeKinds.set(skillId, "skill_gap");
  }

  const courseIds = rankEntitiesBySkillOverlap(
    gatherIncomingSources(index, missingSkills, "TEACHES_SKILL", "microcredential"),
    index,
    new Set(missingSkills),
    "TEACHES_SKILL",
    options.courseLimit,
  );
  for (const courseId of courseIds) {
    visibleIds.add(courseId);
    nodeKinds.set(courseId, "microcredential");
  }
}

function populateForCourse(
  rootId: string,
  index: GraphIndex,
  visibleIds: Set<string>,
  nodeKinds: Map<string, FlowNodeKind>,
  emphasizedIds: Set<string>,
  options: Required<BuildOptions>,
) {
  const courseSkills = rankedIds(
    outgoingTargets(index, rootId, "TEACHES_SKILL"),
    index,
    () => 0,
    options.coveredSkillLimit + Math.floor(options.missingSkillLimit / 2),
  );
  for (const skillId of courseSkills) {
    visibleIds.add(skillId);
    nodeKinds.set(skillId, "skill_covered");
    emphasizedIds.add(skillId);
  }

  const occupationIds = rankEntitiesBySkillOverlap(
    gatherIncomingSources(index, courseSkills, "REQUIRES_ESSENTIAL_SKILL", "esco_occupation"),
    index,
    new Set(courseSkills),
    "REQUIRES_ESSENTIAL_SKILL",
    options.occupationLimit,
  );
  for (const occupationId of occupationIds) {
    visibleIds.add(occupationId);
    nodeKinds.set(occupationId, "occupation");
  }

  const jobIds = rankEntitiesBySkillOverlap(
    gatherIncomingSources(index, courseSkills, "REQUIRES_SKILL", "job_posting"),
    index,
    new Set(courseSkills),
    "REQUIRES_SKILL",
    options.jobLimit,
  );
  for (const jobId of jobIds) {
    visibleIds.add(jobId);
    nodeKinds.set(jobId, "posting");
  }
}

function populateForOccupation(
  rootId: string,
  index: GraphIndex,
  visibleIds: Set<string>,
  nodeKinds: Map<string, FlowNodeKind>,
  emphasizedIds: Set<string>,
  options: Required<BuildOptions>,
) {
  const occupationSkills = rankedIds(
    outgoingTargets(index, rootId, "REQUIRES_ESSENTIAL_SKILL"),
    index,
    (id) => -nodeDegree(index, id),
    options.coveredSkillLimit + options.missingSkillLimit,
  );
  for (const skillId of occupationSkills) {
    visibleIds.add(skillId);
    nodeKinds.set(skillId, "skill_covered");
    emphasizedIds.add(skillId);
  }

  const profileIds = rankedIds(
    incomingSources(index, rootId, "ALIGNS_TO_OCCUPATION", "profile"),
    index,
    () => 0,
    options.profileLimit,
  );
  for (const profileId of profileIds) {
    visibleIds.add(profileId);
    nodeKinds.set(profileId, "profile");
  }

  const jobIds = rankedIds(
    incomingSources(index, rootId, "MAPS_TO_OCCUPATION", "job_posting"),
    index,
    () => 0,
    options.jobLimit,
  );
  for (const jobId of jobIds) {
    visibleIds.add(jobId);
    nodeKinds.set(jobId, "posting");
  }

  const courseIds = rankEntitiesBySkillOverlap(
    gatherIncomingSources(index, occupationSkills, "TEACHES_SKILL", "microcredential"),
    index,
    new Set(occupationSkills),
    "TEACHES_SKILL",
    options.courseLimit,
  );
  for (const courseId of courseIds) {
    visibleIds.add(courseId);
    nodeKinds.set(courseId, "microcredential");
  }
}

function populateForSkill(
  rootId: string,
  index: GraphIndex,
  visibleIds: Set<string>,
  nodeKinds: Map<string, FlowNodeKind>,
  emphasizedIds: Set<string>,
  options: Required<BuildOptions>,
) {
  nodeKinds.set(rootId, "skill_covered");
  emphasizedIds.add(rootId);

  const occupationIds = rankedIds(
    incomingSources(index, rootId, "REQUIRES_ESSENTIAL_SKILL", "esco_occupation"),
    index,
    () => 0,
    options.occupationLimit,
  );
  for (const occupationId of occupationIds) {
    visibleIds.add(occupationId);
    nodeKinds.set(occupationId, "occupation");
  }

  const profileIds = rankedIds(
    incomingSources(index, rootId, "HAS_SKILL", "profile"),
    index,
    () => 0,
    options.profileLimit,
  );
  for (const profileId of profileIds) {
    visibleIds.add(profileId);
    nodeKinds.set(profileId, "profile");
  }

  const jobIds = rankedIds(
    incomingSources(index, rootId, "REQUIRES_SKILL", "job_posting"),
    index,
    () => 0,
    options.jobLimit,
  );
  for (const jobId of jobIds) {
    visibleIds.add(jobId);
    nodeKinds.set(jobId, "posting");
  }

  const courseIds = rankedIds(
    incomingSources(index, rootId, "TEACHES_SKILL", "microcredential"),
    index,
    () => 0,
    options.courseLimit,
  );
  for (const courseId of courseIds) {
    visibleIds.add(courseId);
    nodeKinds.set(courseId, "microcredential");
  }
}

function populateGeneric(
  rootId: string,
  index: GraphIndex,
  visibleIds: Set<string>,
  nodeKinds: Map<string, FlowNodeKind>,
  emphasizedIds: Set<string>,
  options: Required<BuildOptions>,
) {
  const directEdges = [
    ...(index.outBySource.get(rootId) ?? []),
    ...(index.inByTarget.get(rootId) ?? []),
  ].sort((left, right) => {
    const priorityDiff = EDGE_PRIORITY[right.edgeType] - EDGE_PRIORITY[left.edgeType];
    if (priorityDiff) return priorityDiff;
    return nodeDegree(index, left.source === rootId ? left.target : left.source) -
      nodeDegree(index, right.source === rootId ? right.target : right.source);
  });

  for (const edge of directEdges.slice(0, options.genericNeighborLimit)) {
    const otherId = edge.source === rootId ? edge.target : edge.source;
    const node = index.nodeById.get(otherId);
    if (!node) continue;
    visibleIds.add(otherId);
    nodeKinds.set(otherId, kindForNode(node.nodeType, "default"));
    emphasizedIds.add(otherId);
  }
}

function filterVisibleEdges(
  edges: GraphNetworkEdge[],
  visibleIds: Set<string>,
): ClusterExportEdge[] {
  const out: ClusterExportEdge[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    if (!EDGE_TYPES_TO_RENDER.has(edge.edgeType)) continue;
    if (!visibleIds.has(edge.source) || !visibleIds.has(edge.target)) continue;
    const key = edge.source < edge.target
      ? `${edge.source}\0${edge.target}`
      : `${edge.target}\0${edge.source}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ source: edge.source, target: edge.target });
  }
  return out;
}

function outgoingTargets(
  index: GraphIndex,
  sourceId: string,
  edgeType: CanonicalGraphEdgeType,
): string[] {
  return (index.outBySource.get(sourceId) ?? [])
    .filter((edge) => edge.edgeType === edgeType)
    .map((edge) => edge.target);
}

function incomingSources(
  index: GraphIndex,
  targetId: string,
  edgeType: CanonicalGraphEdgeType,
  sourceType?: CanonicalGraphNodeType,
): string[] {
  return (index.inByTarget.get(targetId) ?? [])
    .filter((edge) => edge.edgeType === edgeType)
    .map((edge) => edge.source)
    .filter((sourceId) => {
      if (!sourceType) return true;
      return index.nodeById.get(sourceId)?.nodeType === sourceType;
    });
}

function gatherIncomingSources(
  index: GraphIndex,
  targetIds: string[],
  edgeType: CanonicalGraphEdgeType,
  sourceType: CanonicalGraphNodeType,
): string[] {
  const out = new Set<string>();
  for (const targetId of targetIds) {
    for (const sourceId of incomingSources(index, targetId, edgeType, sourceType)) {
      out.add(sourceId);
    }
  }
  return [...out];
}

function countSkillsAcrossOccupations(
  index: GraphIndex,
  occupationIds: string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const occupationId of occupationIds) {
    for (const skillId of outgoingTargets(index, occupationId, "REQUIRES_ESSENTIAL_SKILL")) {
      counts.set(skillId, (counts.get(skillId) ?? 0) + 1);
    }
  }
  return counts;
}

function rankEntitiesBySkillOverlap(
  entityIds: string[],
  index: GraphIndex,
  skillIds: Set<string>,
  skillEdgeType: CanonicalGraphEdgeType,
  limit: number,
  bonus?: (entityId: string) => number,
): string[] {
  return rankedIds(
    entityIds,
    index,
    (id) =>
      overlapCount(outgoingTargets(index, id, skillEdgeType), skillIds) * 10 +
      (bonus?.(id) ?? 0),
    limit,
  );
}

function rankedIds(
  ids: string[],
  index: GraphIndex,
  score: (id: string) => number,
  limit: number,
): string[] {
  return [...new Set(ids)]
    .map((id) => ({ id, score: score(id) }))
    .sort((left, right) => {
      const scoreDiff = right.score - left.score;
      if (scoreDiff) return scoreDiff;
      const degreeDiff = nodeDegree(index, left.id) - nodeDegree(index, right.id);
      if (degreeDiff) return degreeDiff;
      return nodeLabel(index, left.id).localeCompare(nodeLabel(index, right.id));
    })
    .slice(0, Math.max(0, limit))
    .map((item) => item.id);
}

function overlapCount(values: string[], set: Set<string>): number {
  let count = 0;
  for (const value of values) {
    if (set.has(value)) count += 1;
  }
  return count;
}

function nodeLabel(index: GraphIndex, id: string): string {
  return index.nodeById.get(id)?.label ?? id;
}

function nodeDegree(index: GraphIndex, id: string): number {
  return index.nodeById.get(id)?.degree || index.computedDegreeById.get(id) || 0;
}

function nodeFrequency(index: GraphIndex, node: GraphNetworkNode): number | undefined {
  switch (node.nodeType) {
    case "job_posting":
      return index.postingFrequencyById.get(node.id) ?? Math.max(1, node.sourceCount ?? 1);
    case "esco_occupation":
      return index.occupationFrequencyById.get(node.id) ?? 0;
    case "esco_skill":
      return index.skillDemandFrequencyById.get(node.id) ?? 0;
    default:
      return undefined;
  }
}

function kindForNode(
  nodeType: CanonicalGraphNodeType,
  mode: "root" | "default",
): FlowNodeKind {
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
      return mode === "root" ? "skill_covered" : "skill_covered";
    default:
      return "skill_gap";
  }
}
