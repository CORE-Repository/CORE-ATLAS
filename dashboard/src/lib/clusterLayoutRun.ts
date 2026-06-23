import Graph from "graphology";
import louvain from "graphology-communities-louvain";
import forceAtlas2 from "graphology-layout-forceatlas2";
import type { ClusterGraphPayload } from "./graphExport";

export type ClusterLayoutResult = {
  positions: Record<string, { x: number; y: number }>;
  communities: Record<string, number>;
};

function kindHintY(kind: string): number {
  switch (kind) {
    case "profile":
      return -180;
    case "posting":
      return -140;
    case "future_skill_need":
      return -120;
    case "occupation":
      return -70;
    case "skill_covered":
    case "skill_gap":
    case "skill_hot_demand":
    case "skill_uncovered_demand":
      return 10;
    case "microcredential":
      return 90;
    default:
      return 0;
  }
}

function buildGraph(payload: ClusterGraphPayload): Graph {
  const { nodes, edges } = payload;
  const g = new Graph({
    type: "undirected",
    allowSelfLoops: false,
    multi: false,
  });

  for (const n of nodes) {
    if (!g.hasNode(n.id)) {
      const y = n.meta ? -40 : kindHintY(n.kind);
      g.addNode(n.id, {
        x: (Math.random() - 0.5) * 80,
        y: y + (Math.random() - 0.5) * 50,
      });
    }
  }

  for (const e of edges) {
    if (!g.hasNode(e.source) || !g.hasNode(e.target)) continue;
    if (!g.hasEdge(e.source, e.target)) {
      try {
        g.addEdge(e.source, e.target);
      } catch {
        /* ignore parallel */
      }
    }
  }

  return g;
}

function assignCommunities(g: Graph): Record<string, number> {
  if (g.order > 0) louvain.assign(g);
  const communities: Record<string, number> = {};
  g.forEachNode((id, attr) => {
    communities[id] =
      typeof attr.community === "number"
        ? attr.community
        : Number(attr.community ?? 0);
  });
  return communities;
}

function layoutIterations(order: number): number {
  if (order > 5000) return 24;
  if (order > 2500) return 36;
  if (order > 1000) return 52;
  if (order > 300) return 88;
  if (order > 100) return 120;
  if (order > 40) return 160;
  return 220;
}

export function detectClusterCommunities(
  payload: ClusterGraphPayload,
): Record<string, number> {
  return assignCommunities(buildGraph(payload));
}

/** ForceAtlas2 + Louvain on an undirected simple graph (runs in main thread or worker). */
export function runClusterLayout(payload: ClusterGraphPayload): ClusterLayoutResult {
  const { nodes } = payload;
  const g = buildGraph(payload);

  if (g.order > 0) {
    const communities = assignCommunities(g);
    for (const [id, community] of Object.entries(communities)) {
      g.setNodeAttribute(id, "community", community);
    }
    forceAtlas2.assign(g, {
      iterations: layoutIterations(g.order),
      settings: {
        gravity: 0.85,
        scalingRatio: 10,
        slowDown: g.order > 2500 ? 2.2 : g.order > 1000 ? 1.8 : 1,
      },
    });
  }

  const positions: Record<string, { x: number; y: number }> = {};
  const communities: Record<string, number> = {};

  g.forEachNode((id, attr) => {
    positions[id] = { x: attr.x ?? 0, y: attr.y ?? 0 };
    communities[id] =
      typeof attr.community === "number"
        ? attr.community
        : Number(attr.community ?? 0);
  });

  for (const n of nodes) {
    if (!positions[n.id]) positions[n.id] = { x: 0, y: 0 };
    if (communities[n.id] === undefined) communities[n.id] = 0;
  }

  return { positions, communities };
}
