import type { GraphNodeData } from "./types";

/** ESCO overlay `group` (+ counts) → node kind for styling and layout hints. */
export function effectiveOverlayKind(n: {
  group: string;
  supply_count?: number;
  demand_count?: number;
}): GraphNodeData["kind"] {
  if (n.group === "occupation") return "occupation";
  if (n.group === "microcredential") return "microcredential";
  if (n.group === "posting") return "posting";
  if (n.group === "future_skill_need") return "future_skill_need";
  if (n.group === "skill_covered") {
    const d = n.demand_count ?? 0;
    const sup = n.supply_count ?? 0;
    if (d >= 3 * Math.max(1, sup) && d > 0) return "skill_hot_demand";
    return "skill_covered";
  }
  if (n.group === "skill_gap") {
    const d = n.demand_count ?? 0;
    if (d > 0) return "skill_uncovered_demand";
    return "skill_gap";
  }
  return "skill_gap";
}
