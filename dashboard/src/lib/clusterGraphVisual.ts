import type { GraphNodeData } from "./types";
import type { ClusterExportNode } from "./graphExport";
import {
  edgeKeyUndirected,
  type ClusterInsightHighlight,
} from "./profileClusterHighlight";

/** Hex fills for cluster / 3D maps (aligned with overlay taxonomy). */
export const CLUSTER_ENTITY_COLORS = {
  profile: "#0f766e",
  jobPosting: "#ea580c",
  escoOccupation: "#2563eb",
  postingSkillPhrase: "#a855f7",
  escoSkill: "#059669",
  credential: "#be185d",
  metaCluster: "#7c3aed",
} as const;

/** Bring-to-front lens (path / insight unchanged; only z-order & emphasis). */
export type GraphCategoryFocus = "all" | "occupation" | "skill" | "credential" | "job";

/** Labels for the Map/3D legend (order matches user mental model). */
export const CLUSTER_MAP_LEGEND: { label: string; color: string }[] = [
  { label: "Profile", color: CLUSTER_ENTITY_COLORS.profile },
  { label: "Job posting", color: CLUSTER_ENTITY_COLORS.jobPosting },
  { label: "ESCO occupation", color: CLUSTER_ENTITY_COLORS.escoOccupation },
  {
    label: "Posting skill (unmapped phrase)",
    color: CLUSTER_ENTITY_COLORS.postingSkillPhrase,
  },
  { label: "ESCO skill", color: CLUSTER_ENTITY_COLORS.escoSkill },
  { label: "Credential", color: CLUSTER_ENTITY_COLORS.credential },
  { label: "Collapsed community", color: CLUSTER_ENTITY_COLORS.metaCluster },
];

/** Labels for the canonical paper-simple graph page. */
export const CANONICAL_GRAPH_LEGEND: { label: string; color: string }[] = [
  { label: "Profile", color: CLUSTER_ENTITY_COLORS.profile },
  { label: "Job posting", color: CLUSTER_ENTITY_COLORS.jobPosting },
  { label: "ESCO occupation", color: CLUSTER_ENTITY_COLORS.escoOccupation },
  { label: "ESCO skill", color: CLUSTER_ENTITY_COLORS.escoSkill },
  { label: "Credential", color: CLUSTER_ENTITY_COLORS.credential },
  { label: "Collapsed community", color: CLUSTER_ENTITY_COLORS.metaCluster },
];

/** #RRGGBB or #RRGGBBAA → fixed alpha multiplier on existing alpha if present. */
export function hexApplyAlpha(hex: string, alpha: number): string {
  const raw = hex.replace("#", "");
  if (raw.length === 6) {
    const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
    return `#${raw}${a.toString(16).padStart(2, "0")}`;
  }
  if (raw.length === 8) {
    const rgb = raw.slice(0, 6);
    const cur = Number.parseInt(raw.slice(6, 8), 16) / 255;
    const next = Math.min(1, Math.max(0, cur * alpha));
    const a = Math.round(next * 255);
    return `#${rgb}${a.toString(16).padStart(2, "0")}`;
  }
  return hex;
}

export function nodeMatchesCategoryFocus(
  n: ClusterExportNode,
  focus: GraphCategoryFocus,
): boolean {
  if (focus === "all") return true;
  if (n.meta) return focus === "occupation";
  switch (focus) {
    case "occupation":
      return n.kind === "occupation";
    case "credential":
      return n.kind === "microcredential";
    case "job":
      return n.kind === "posting";
    case "skill":
      return (
        n.kind === "skill_covered" ||
        n.kind === "skill_gap" ||
        n.kind === "skill_hot_demand" ||
        n.kind === "skill_uncovered_demand" ||
        n.kind === "future_skill_need"
      );
    default:
      return true;
  }
}

export function shouldAlwaysShowClusterNodeLabel(
  n: Pick<ClusterExportNode, "kind">,
): boolean {
  switch (n.kind) {
    case "occupation":
    case "skill_covered":
    case "skill_gap":
    case "skill_hot_demand":
    case "skill_uncovered_demand":
    case "future_skill_need":
      return true;
    default:
      return false;
  }
}

export function semanticKindColor(kind: GraphNodeData["kind"]): string {
  switch (kind) {
    case "profile":
      return CLUSTER_ENTITY_COLORS.profile;
    case "posting":
      return CLUSTER_ENTITY_COLORS.jobPosting;
    case "occupation":
      return CLUSTER_ENTITY_COLORS.escoOccupation;
    case "future_skill_need":
      return CLUSTER_ENTITY_COLORS.postingSkillPhrase;
    case "skill_covered":
    case "skill_gap":
    case "skill_hot_demand":
    case "skill_uncovered_demand":
      return CLUSTER_ENTITY_COLORS.escoSkill;
    case "microcredential":
      return CLUSTER_ENTITY_COLORS.credential;
    default:
      return "#64748b";
  }
}

export function pickClusterNodeColor(
  _colorKey: number,
  n: ClusterExportNode,
): string {
  if (n.meta) return CLUSTER_ENTITY_COLORS.metaCluster;
  return semanticKindColor(n.kind);
}

function applyCategoryFocusToNode(
  n: ClusterExportNode,
  base: { color: string; size: number; zIndex: number },
  categoryFocus: GraphCategoryFocus,
): { color: string; size: number; zIndex: number } {
  if (categoryFocus === "all") return base;
  const match = nodeMatchesCategoryFocus(n, categoryFocus);
  if (match) {
    return {
      color: base.color,
      size: base.size * 1.2,
      zIndex: base.zIndex + 15,
    };
  }
  return {
    color: hexApplyAlpha(base.color, 0.4),
    size: Math.max(2.5, base.size * 0.82),
    zIndex: Math.max(0, base.zIndex - 3),
  };
}

export function resolveClusterNodeVisual(
  n: ClusterExportNode,
  colorKey: number,
  insight: ClusterInsightHighlight | null | undefined,
  categoryFocus: GraphCategoryFocus = "all",
): { color: string; size: number; zIndex: number } {
  const baseSize = resolveBaseNodeSize(n);
  let base: { color: string; size: number; zIndex: number };

  if (!insight?.active) {
    base = {
      color: pickClusterNodeColor(colorKey, n),
      size: baseSize,
      zIndex: 1,
    };
    return applyCategoryFocusToNode(n, base, categoryFocus);
  }

  const id = n.id;
  const inNarrative =
    insight.pathNodeIds.has(id) ||
    insight.startIds.has(id) ||
    insight.endIds.has(id);

  if (!inNarrative) {
    base = {
      color: "#cbd5e1",
      size: Math.max(3, baseSize * 0.55),
      zIndex: 0,
    };
    return applyCategoryFocusToNode(n, base, categoryFocus);
  }

  const isStart = insight.startIds.has(id);
  const isEnd = insight.endIds.has(id);
  const color = pickClusterNodeColor(colorKey, n);
  let size = Math.max(baseSize, 8);
  if (isStart) size = Math.max(size, 14);
  else if (isEnd) size = Math.max(size, 13);
  base = { color, size, zIndex: 3 };
  return applyCategoryFocusToNode(n, base, categoryFocus);
}

function resolveBaseNodeSize(n: ClusterExportNode): number {
  if (n.meta) {
    return scaleFrequency(n.frequency ?? n.memberCount ?? 1, 17, 32, 4);
  }

  switch (n.kind) {
    case "posting":
      return scaleFrequency(n.frequency ?? 1, n.emphasized ? 9.5 : 7.2, 22, 4.8);
    case "occupation":
      return scaleFrequency(n.frequency ?? 0, n.emphasized ? 10.5 : 8, 24, 5.3);
    case "skill_covered":
    case "skill_gap":
    case "skill_hot_demand":
    case "skill_uncovered_demand":
      return scaleFrequency(n.frequency ?? 0, n.emphasized ? 9.5 : 6.8, 20.5, 4.6);
    case "microcredential":
      return n.emphasized ? 10 : 5.5;
    case "profile":
      return n.emphasized ? 10.5 : 6;
    case "future_skill_need":
      return n.emphasized ? 9 : 5.5;
    default:
      return n.emphasized ? 10 : 5.5;
  }
}

function scaleFrequency(
  frequency: number,
  minSize: number,
  maxSize: number,
  logFactor: number,
): number {
  const safeFrequency = Math.max(0, frequency);
  return Math.min(maxSize, minSize + Math.log1p(safeFrequency) * logFactor);
}

export function resolveClusterEdgeVisual(
  source: string,
  target: string,
  insight: ClusterInsightHighlight | null | undefined,
  categoryFocus: GraphCategoryFocus = "all",
  nodeById?: Record<string, ClusterExportNode> | null,
): { color: string; size: number; width: number; opacity: number } {
  const k = edgeKeyUndirected(source, target);
  const onPath = Boolean(insight?.active && insight.pathEdgeKeys.has(k));

  if (onPath) {
    return {
      color: "#0284c7",
      size: 1.1,
      width: 0.45,
      opacity: 0.95,
    };
  }

  const sa = nodeById?.[source];
  const ta = nodeById?.[target];
  const touchesCategory =
    categoryFocus === "all" ||
    !nodeById ||
    (sa != null && nodeMatchesCategoryFocus(sa, categoryFocus)) ||
    (ta != null && nodeMatchesCategoryFocus(ta, categoryFocus));

  if (insight?.active) {
    if (categoryFocus !== "all" && nodeById) {
      if (touchesCategory) {
        return {
          color: "#94a3b8",
          size: 0.38,
          width: 0.22,
          opacity: 0.42,
        };
      }
      return {
        color: "#e2e8f0",
        size: 0.1,
        width: 0.05,
        opacity: 0.08,
      };
    }
    return {
      color: "#e2e8f0",
      size: 0.12,
      width: 0.06,
      opacity: 0.12,
    };
  }

  if (categoryFocus !== "all" && nodeById) {
    if (touchesCategory) {
      return {
        color: "#94a3b8",
        size: 0.4,
        width: 0.16,
        opacity: 0.48,
      };
    }
    return {
      color: "#e2e8f0",
      size: 0.12,
      width: 0.06,
      opacity: 0.14,
    };
  }

  return {
    color: "#94a3b8",
    size: 0.35,
    width: 0.15,
    opacity: 0.35,
  };
}
