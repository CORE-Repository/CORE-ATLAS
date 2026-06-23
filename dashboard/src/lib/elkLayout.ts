import ELK from "elkjs/lib/elk.bundled.js";
import type { Node } from "@xyflow/react";
import type { GraphNodeData } from "./types";

const elk = new ELK();

/** Scale translated layout so the graph fits ~maxSpan px — avoids microscopic fitView on wide ELK drawings. */
export function compactNodePositions<N extends { id: string; position: { x: number; y: number }; data: { w: number; h: number } }>(
  nodes: N[],
  maxSpan = 1280,
  margin = 48,
): N[] {
  if (nodes.length === 0) return nodes;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const { x, y } = n.position;
    const w = n.data.w;
    const h = n.data.h;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }
  const bw = maxX - minX || 1;
  const bh = maxY - minY || 1;
  const scale = Math.min((maxSpan - margin * 2) / bw, (maxSpan * 0.72 - margin * 2) / bh, 1.35);
  return nodes.map((n) => ({
    ...n,
    position: {
      x: (n.position.x - minX) * scale + margin,
      y: (n.position.y - minY) * scale + margin,
    },
  }));
}

export async function layoutElk(
  flowNodes: Node<GraphNodeData>[],
  elkEdges: { id: string; sources: string[]; targets: string[] }[],
): Promise<Node<GraphNodeData>[]> {
  if (flowNodes.length === 0) return [];

  const children = flowNodes.map((n) => ({
    id: n.id,
    width: n.data.w,
    height: n.data.h,
    layoutOptions: {
      "org.eclipse.elk.priority": String(layerToPriority(n.data.kind)),
    },
  }));

  const graph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.layered.spacing.edgeNodeBetweenLayers": "56",
      "elk.spacing.nodeNode": "36",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.compaction.postCompaction.strategy": "EDGE_LENGTH",
      "elk.aspectRatio": "0.85",
      "elk.padding": "[top=24,left=24,bottom=24,right=24]",
    },
    children,
    edges: elkEdges,
  };

  const laidOut = await elk.layout(graph);
  const pos = new Map<string, { x: number; y: number }>();
  for (const ch of laidOut.children ?? []) {
    if (ch.x != null && ch.y != null) pos.set(ch.id!, { x: ch.x, y: ch.y });
  }

  return compactNodePositions(
    flowNodes.map((n) => {
      const p = pos.get(n.id);
      return {
        ...n,
        position: p ?? { x: 0, y: 0 },
      };
    }),
  );
}

function layerToPriority(kind: GraphNodeData["kind"]): number {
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
