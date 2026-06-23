import type { ProfilePayload } from "./types";
import type { TransitionResult } from "./transitionPath";
import type { ClusterExportEdge } from "./graphExport";
import { GraphModel } from "./graphModel";

export type ClusterInsightHighlight = {
  /** When true, nodes/edges not on the insight are de-emphasized. */
  active: boolean;
  startIds: Set<string>;
  endIds: Set<string>;
  /** Union of nodes that belong to the narrative (path, anchors, user skills). */
  pathNodeIds: Set<string>;
  pathEdgeKeys: Set<string>;
};

export function edgeKeyUndirected(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

function buildAdjacency(edges: ClusterExportEdge[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!adj.has(e.source)) adj.set(e.source, new Set());
    if (!adj.has(e.target)) adj.set(e.target, new Set());
    adj.get(e.source)!.add(e.target);
    adj.get(e.target)!.add(e.source);
  }
  return adj;
}

/** BFS shortest path; returns undirected edge keys along the path, or null. */
function shortestPathEdgeKeys(
  adj: Map<string, Set<string>>,
  from: string,
  to: string,
): Set<string> | null {
  if (from === to) return new Set<string>();
  if (!adj.has(from) || !adj.has(to)) return null;
  const prev = new Map<string, string | null>();
  const q: string[] = [from];
  prev.set(from, null);
  let head = 0;
  while (head < q.length) {
    const u = q[head++]!;
    if (u === to) break;
    for (const v of adj.get(u) ?? []) {
      if (!prev.has(v)) {
        prev.set(v, u);
        q.push(v);
      }
    }
  }
  if (!prev.has(to)) return null;
  const keys = new Set<string>();
  let cur: string | null = to;
  while (cur !== null) {
    const parent = prev.get(cur);
    if (parent === null || parent === undefined) break;
    keys.add(edgeKeyUndirected(parent, cur));
    cur = parent;
  }
  return keys;
}

function accumulatePathEdges(
  adj: Map<string, Set<string>>,
  segments: [string, string][],
): Set<string> {
  const keys = new Set<string>();
  for (const [a, b] of segments) {
    const sp = shortestPathEdgeKeys(adj, a, b);
    if (sp) for (const k of sp) keys.add(k);
  }
  return keys;
}

export function insightFromProfile(
  profile: ProfilePayload,
  edges: ClusterExportEdge[],
): ClusterInsightHighlight {
  const ordered: string[] = [];
  for (const step of profile.path ?? []) {
    if ((step.kind ?? "credential") === "credential") {
      const id = GraphModel.credId(step.credential_cluster_id ?? "");
      if (id) ordered.push(id);
    } else if (step.kind === "skill_gap" && step.esco_skill_uri) {
      ordered.push(step.esco_skill_uri);
    }
  }

  const startIds = new Set(
    (profile.current_cluster ?? [])
      .map((c) => c.occupation_uri)
      .filter(Boolean),
  );
  const endIds = new Set<string>();
  if (profile.target?.occupation_uri) endIds.add(profile.target.occupation_uri);
  for (const u of profile.target?.target_skill_uris ?? []) {
    if (u) endIds.add(u);
  }

  const pathNodeIds = new Set<string>([
    ...ordered,
    ...startIds,
    ...endIds,
  ]);
  for (const s of profile.user_esco_skills ?? []) {
    if (s.esco_uri) pathNodeIds.add(s.esco_uri);
  }

  const adj = buildAdjacency(edges);
  const segments: [string, string][] = [];

  if (ordered.length === 0 && startIds.size && endIds.size) {
    for (const s of startIds) {
      for (const t of endIds) segments.push([s, t]);
    }
  } else {
    if (ordered.length && startIds.size) {
      const first = ordered[0]!;
      for (const s of startIds) segments.push([s, first]);
    }
    for (let i = 0; i < ordered.length - 1; i++) {
      segments.push([ordered[i]!, ordered[i + 1]!]);
    }
    if (ordered.length && endIds.size) {
      const last = ordered[ordered.length - 1]!;
      for (const t of endIds) segments.push([last, t]);
    }
  }

  const pathEdgeKeys = accumulatePathEdges(adj, segments);

  const active =
    ordered.length > 0 ||
    startIds.size > 0 ||
    endIds.size > 0 ||
    (profile.user_esco_skills?.length ?? 0) > 0;

  return {
    active,
    startIds,
    endIds,
    pathNodeIds,
    pathEdgeKeys,
  };
}

/** URIs emphasized in the ELK/profile view — reused for cluster node size. */
export function getProfileEmphasizedIds(profile: ProfilePayload): Set<string> {
  const out = new Set<string>();
  for (const s of profile.user_esco_skills ?? []) {
    if (s.esco_uri) out.add(s.esco_uri);
  }
  for (const u of profile.target?.target_skill_uris ?? []) {
    if (u) out.add(u);
  }
  for (const step of profile.path ?? []) {
    if ((step.kind ?? "credential") === "credential") {
      const id = GraphModel.credId(step.credential_cluster_id ?? "");
      if (id) out.add(id);
    } else if (step.kind === "skill_gap" && step.esco_skill_uri) {
      out.add(step.esco_skill_uri);
    }
  }
  return out;
}

export function insightFromTransition(
  occA: string,
  occB: string,
  result: TransitionResult,
  edges: ClusterExportEdge[],
): ClusterInsightHighlight {
  const ordered: string[] = [occA];
  for (const c of result.credentialSteps) {
    ordered.push(GraphModel.credId(c.clusterId));
  }
  ordered.push(occB);

  const pathNodeIds = new Set<string>(ordered);
  for (const s of result.missingSkills) pathNodeIds.add(s.uri);
  for (const s of result.uncoveredSkills) pathNodeIds.add(s.uri);

  const adj = buildAdjacency(edges);
  const segments: [string, string][] = [];
  for (let i = 0; i < ordered.length - 1; i++) {
    segments.push([ordered[i]!, ordered[i + 1]!]);
  }
  const pathEdgeKeys = accumulatePathEdges(adj, segments);

  return {
    active: true,
    startIds: new Set([occA]),
    endIds: new Set([occB]),
    pathNodeIds,
    pathEdgeKeys,
  };
}
