import type { GraphNodeData, OverlayPayload } from "./types";
import type { EdgeVisibility } from "./overlayFlow";
import { effectiveOverlayKind } from "./nodeKind";

export type ClusterExportNode = {
  id: string;
  label: string;
  kind: GraphNodeData["kind"];
  emphasized?: boolean;
  frequency?: number;
  /** Multilevel meta-node */
  meta?: boolean;
  clusterId?: number;
  memberCount?: number;
};

export type ClusterExportEdge = { source: string; target: string };

export type ClusterGraphPayload = {
  nodes: ClusterExportNode[];
  edges: ClusterExportEdge[];
};

function overlayEdgeVisible(e: { type: string }, v: EdgeVisibility): boolean {
  if (e.type === "essential" && !v.essential) return false;
  if (e.type === "teaches" && !v.teaches) return false;
  if (e.type === "posting_for" && !v.postingFor) return false;
  if (e.type === "posting_demands" && !v.postingDemands) return false;
  if (e.type === "posting_demands_unmapped" && !v.postingUnmapped) return false;
  return true;
}

function dedupeUndirectedEdges(edges: ClusterExportEdge[]): ClusterExportEdge[] {
  const seen = new Set<string>();
  const out: ClusterExportEdge[] = [];
  for (const { source, target } of edges) {
    const a = source < target ? source : target;
    const b = source < target ? target : source;
    const key = `${a}\0${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ source: a, target: b });
  }
  return out;
}

export function buildClusterGraphFromOverlay(
  raw: OverlayPayload,
  hiddenIds: Set<string>,
  visibility: EdgeVisibility,
): ClusterGraphPayload {
  const nodes: ClusterExportNode[] = [];
  for (const n of raw.nodes) {
    if (hiddenIds.has(n.id)) continue;
    const kind = effectiveOverlayKind(n);
    nodes.push({
      id: n.id,
      label: n.label,
      kind,
      emphasized: false,
      frequency: undefined,
    });
  }
  const visible = new Set(nodes.map((x) => x.id));
  const edges: ClusterExportEdge[] = [];
  for (const e of raw.edges) {
    if (!overlayEdgeVisible(e, visibility)) continue;
    if (hiddenIds.has(e.from) || hiddenIds.has(e.to)) continue;
    if (!visible.has(e.from) || !visible.has(e.to)) continue;
    edges.push({ source: e.from, target: e.to });
  }
  return { nodes, edges: dedupeUndirectedEdges(edges) };
}

/** Hide overlay occupations not in the Industry 5.0 pass set (client-side scope). */
export function hiddenOccupationsOutsideIndustry5Pass(
  raw: OverlayPayload,
  passOccupationUris: Set<string>,
): Set<string> {
  const hidden = new Set<string>();
  for (const n of raw.nodes) {
    if (n.group === "occupation" && !passOccupationUris.has(n.id)) {
      hidden.add(n.id);
    }
  }
  return hidden;
}

export function buildClusterGraphFromSubgraph(
  sub: {
    nodes: { id: string; data: GraphNodeData }[];
    edges: { id: string; source: string; target: string; type?: string }[];
    emphasizeIds?: Set<string>;
  },
  visibility: Pick<EdgeVisibility, "essential" | "teaches">,
): ClusterGraphPayload {
  const nodes: ClusterExportNode[] = sub.nodes.map((n) => ({
    id: n.id,
    label: n.data.label,
    kind: n.data.kind,
    emphasized: Boolean(
      sub.emphasizeIds?.has(n.id) || n.data.emphasized,
    ),
    frequency: undefined,
  }));
  const visible = new Set(nodes.map((x) => x.id));
  const edges: ClusterExportEdge[] = [];
  for (const e of sub.edges) {
    const typ = e.type ?? "essential";
    if (typ === "teaches_layout" && !visibility.teaches) continue;
    if (typ !== "teaches_layout" && !visibility.essential) continue;
    if (!visible.has(e.source) || !visible.has(e.target)) continue;
    edges.push({ source: e.source, target: e.target });
  }
  return { nodes, edges: dedupeUndirectedEdges(edges) };
}

/** Build aggregated “multilevel” graph: collapsed communities become meta-nodes. */
export function aggregateByCommunity(
  base: ClusterGraphPayload,
  communityByNode: Record<string, number>,
  expandedClusterIds: Set<number>,
): ClusterGraphPayload {
  const byCluster = new Map<number, ClusterExportNode[]>();
  for (const n of base.nodes) {
    const c = communityByNode[n.id] ?? 0;
    if (!byCluster.has(c)) byCluster.set(c, []);
    byCluster.get(c)!.push(n);
  }

  const rep = new Map<string, string>();
  const metaNodes: ClusterExportNode[] = [];
  const expandedNodes: ClusterExportNode[] = [];

  for (const [cid, members] of byCluster) {
    if (members.length === 1 || expandedClusterIds.has(cid)) {
      for (const m of members) {
        rep.set(m.id, m.id);
        expandedNodes.push({ ...m, meta: false });
      }
    } else {
      const byKind = new Map<string, ClusterExportNode[]>();
      for (const member of members) {
        const key = collapseKindKey(member.kind);
        if (!byKind.has(key)) byKind.set(key, []);
        byKind.get(key)!.push(member);
      }
      for (const [kindKey, kindMembers] of byKind) {
        if (kindMembers.length === 1) {
          const single = kindMembers[0]!;
          rep.set(single.id, single.id);
          expandedNodes.push({ ...single, meta: false });
          continue;
        }
        const mid = `__cluster_${cid}_${kindKey}`;
        const preferred =
          kindMembers.find((m) => m.emphasized) ??
          kindMembers.find((m) => !m.meta) ??
          kindMembers[0]!;
        const label = `${metaLabel(kindKey)} (${kindMembers.length})`;
        for (const member of kindMembers) rep.set(member.id, mid);
        metaNodes.push({
          id: mid,
          label: preferred.meta ? label : `${preferred.label} +${kindMembers.length - 1}`,
          kind: metaKind(kindKey),
          meta: true,
          clusterId: cid,
          memberCount: kindMembers.length,
          emphasized: kindMembers.some((m) => m.emphasized),
          frequency: kindMembers.reduce((sum, member) => sum + (member.frequency ?? 0), 0),
        });
      }
    }
  }

  const outNodes = [...metaNodes, ...expandedNodes];
  const visibleOut = new Set(outNodes.map((n) => n.id));
  const edgeKeys = new Set<string>();
  const outEdges: ClusterExportEdge[] = [];
  for (const e of base.edges) {
    const a = rep.get(e.source) ?? e.source;
    const b = rep.get(e.target) ?? e.target;
    if (a === b) continue;
    const s = a < b ? a : b;
    const t = a < b ? b : a;
    const key = `${s}\0${t}`;
    if (edgeKeys.has(key)) continue;
    if (!visibleOut.has(s) || !visibleOut.has(t)) continue;
    edgeKeys.add(key);
    outEdges.push({ source: s, target: t });
  }
  return { nodes: outNodes, edges: outEdges };
}

function collapseKindKey(kind: ClusterExportNode["kind"]): string {
  if (kind === "microcredential") return "credential";
  if (kind === "occupation") return "occupation";
  if (kind === "profile") return "profile";
  if (kind === "posting") return "posting";
  return "skill";
}

function metaKind(kindKey: string): ClusterExportNode["kind"] {
  switch (kindKey) {
    case "credential":
      return "microcredential";
    case "profile":
      return "profile";
    case "posting":
      return "posting";
    case "occupation":
      return "occupation";
    default:
      return "skill_covered";
  }
}

function metaLabel(kindKey: string): string {
  switch (kindKey) {
    case "credential":
      return "Credential cluster";
    case "profile":
      return "Profile cluster";
    case "posting":
      return "Job cluster";
    case "occupation":
      return "Occupation cluster";
    default:
      return "Skill cluster";
  }
}
