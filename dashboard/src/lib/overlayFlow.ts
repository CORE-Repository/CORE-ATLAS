import type { Edge, Node } from "@xyflow/react";
import type { GraphNodeData, OverlayPayload } from "./types";
import { effectiveOverlayKind as effectiveGroup } from "./nodeKind";

function nodeSize(kind: GraphNodeData["kind"]): { w: number; h: number } {
  if (kind === "profile") return { w: 210, h: 48 };
  if (kind === "microcredential") return { w: 200, h: 44 };
  if (kind === "occupation") return { w: 200, h: 52 };
  if (kind === "posting") return { w: 180, h: 40 };
  return { w: 170, h: 42 };
}

/** Map overlay node group → ELK layer priority (lower = higher in diagram). */
function layerPriority(kind: GraphNodeData["kind"]): number {
  switch (kind) {
    case "profile":
      return 0;
    case "posting":
      return 1;
    case "occupation":
      return 2;
    case "skill_covered":
    case "skill_gap":
    case "skill_hot_demand":
    case "skill_uncovered_demand":
    case "future_skill_need":
      return 3;
    case "microcredential":
      return 4;
    default:
      return 3;
  }
}

/** Build ELK layout edges: all directed downward (posting→…→credential). */
function elkEdge(
  from: string,
  to: string,
  typ: string,
): { id: string; sources: string[]; targets: string[] } {
  return { id: `${from}_${to}_${typ}`, sources: [from], targets: [to] };
}

export function overlayToReactFlow(
  raw: OverlayPayload,
  hiddenIds?: Set<string>,
): { nodes: Node<GraphNodeData>[]; elkEdges: ReturnType<typeof elkEdge>[] } {
  const nodes: Node<GraphNodeData>[] = [];
  const elkEdges: ReturnType<typeof elkEdge>[] = [];

  for (const n of raw.nodes) {
    if (hiddenIds?.has(n.id)) continue;
    const kind = effectiveGroup(n);
    const { w, h } = nodeSize(kind);
    const subtitle =
      kind === "skill_covered" || kind === "skill_gap" || kind === "skill_hot_demand" || kind === "skill_uncovered_demand"
        ? `supply ${n.supply_count ?? 0} · demand ${n.demand_count ?? 0}`
        : kind === "microcredential"
          ? `reach ${n.reach_count ?? 0} occ`
          : undefined;

    nodes.push({
      id: n.id,
      type: "esco",
      position: { x: 0, y: 0 },
      zIndex: 10,
      data: {
        label: n.label,
        kind,
        title: n.title,
        subtitle,
        w,
        h,
        dimmed: false,
        emphasized: false,
      },
    });
  }

  const visible = new Set(nodes.map((x) => x.id));

  for (const e of raw.edges) {
    if (hiddenIds?.has(e.from) || hiddenIds?.has(e.to)) continue;
    if (!visible.has(e.from) || !visible.has(e.to)) continue;

    if (e.type === "teaches") {
      elkEdges.push(elkEdge(e.to, e.from, "teaches"));
    } else {
      elkEdges.push(elkEdge(e.from, e.to, e.type));
    }
  }

  nodes.sort(
    (a, b) =>
      layerPriority(a.data.kind) - layerPriority(b.data.kind) ||
      a.id.localeCompare(b.id),
  );

  return { nodes, elkEdges };
}

export function subgraphToReactFlow(g: {
  nodes: { id: string; data: GraphNodeData }[];
  edges: { id: string; source: string; target: string; type?: string }[];
}): { nodes: Node<GraphNodeData>[]; elkEdges: ReturnType<typeof elkEdge>[] } {
  const nodes: Node<GraphNodeData>[] = g.nodes.map((n) => ({
    id: n.id,
    type: "esco",
    position: { x: 0, y: 0 },
    zIndex: 10,
    data: {
      ...n.data,
      dimmed: false,
      emphasized: false,
    },
  }));

  const elkEdges: ReturnType<typeof elkEdge>[] = g.edges.map((e) =>
    e.type === "teaches_layout"
      ? elkEdge(e.source, e.target, "teaches")
      : elkEdge(e.source, e.target, e.type ?? "essential"),
  );

  return { nodes, elkEdges };
}

export type EdgeVisibility = {
  essential: boolean;
  teaches: boolean;
  postingFor: boolean;
  postingDemands: boolean;
  postingUnmapped: boolean;
};

export const defaultEdgeVisibility: EdgeVisibility = {
  essential: true,
  teaches: true,
  postingFor: true,
  postingDemands: true,
  postingUnmapped: true,
};

export function reactFlowDisplayEdges(
  raw: OverlayPayload,
  hiddenIds?: Set<string>,
  visibility: EdgeVisibility = defaultEdgeVisibility,
): Edge[] {
  const edges: Edge[] = [];
  const visible = new Set(
    raw.nodes.filter((n) => !hiddenIds?.has(n.id)).map((n) => n.id),
  );
  let i = 0;
  for (const e of raw.edges) {
    if (hiddenIds?.has(e.from) || hiddenIds?.has(e.to)) continue;
    if (!visible.has(e.from) || !visible.has(e.to)) continue;
    if (e.type === "essential" && !visibility.essential) continue;
    if (e.type === "teaches" && !visibility.teaches) continue;
    if (e.type === "posting_for" && !visibility.postingFor) continue;
    if (e.type === "posting_demands" && !visibility.postingDemands) continue;
    if (e.type === "posting_demands_unmapped" && !visibility.postingUnmapped)
      continue;

    const id = `e${i++}`;
    let stroke = "#64748b";
    let strokeWidth = 1;
    let opacity = 0.35;
    let dashed = false;

    if (e.type === "teaches") {
      stroke = "#be185d";
      strokeWidth = 1.25;
      opacity = 0.9;
      dashed = true;
    } else if (e.type === "posting_for") {
      stroke = "#c2410c";
      strokeWidth = 1;
      opacity = 0.65;
      dashed = true;
    } else if (e.type === "posting_demands") {
      stroke = "#b45309";
      strokeWidth = 0.85;
      opacity = 0.55;
      dashed = true;
    } else if (e.type === "posting_demands_unmapped") {
      stroke = "#6d28d9";
      strokeWidth = 0.85;
      opacity = 0.6;
      dashed = true;
    }

    edges.push({
      id,
      type: "smoothstep",
      source: e.from,
      target: e.to,
      animated: false,
      zIndex: 0,
      style: {
        stroke,
        strokeWidth,
        opacity,
        strokeDasharray: dashed ? "5 4" : undefined,
      },
    });
  }
  return edges;
}

export function subgraphDisplayEdges(
  edges: { id: string; source: string; target: string; type?: string }[],
  visibility?: Pick<EdgeVisibility, "essential" | "teaches">,
): Edge[] {
  const v = visibility ?? { essential: true, teaches: true };
  return edges
    .filter((e) => {
      const typ = e.type ?? "essential";
      if (typ === "teaches_layout") return v.teaches;
      return v.essential;
    })
    .map((e) => {
      const typ = e.type ?? "essential";
      let stroke = "#64748b";
      let strokeWidth = 1;
      let opacity = 0.4;
      if (typ === "teaches_layout") {
        stroke = "#be185d";
        strokeWidth = 1.2;
        opacity = 0.88;
        return {
          id: e.id,
          type: "smoothstep" as const,
          source: e.target,
          target: e.source,
          zIndex: 0,
          style: {
            stroke,
            strokeWidth,
            opacity,
            strokeDasharray: "5 4",
          },
        };
      }
      return {
        id: e.id,
        type: "smoothstep" as const,
        source: e.source,
        target: e.target,
        zIndex: 0,
        style: { stroke, strokeWidth, opacity },
      };
    });
}
