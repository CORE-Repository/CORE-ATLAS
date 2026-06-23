import type {
  DashboardGraphPayload,
  EssentialSkillRow,
  GraphNodeData,
  FlowNodeKind,
  SkillMatchRow,
} from "./types";

export type SubgraphOptions = {
  maxHops: number;
  maxNodes: number;
  addCredentials: boolean;
};

const defaultSubgraphOpts: SubgraphOptions = {
  maxHops: 2,
  maxNodes: 120,
  addCredentials: true,
};

export class GraphModel {
  occSkills = new Map<string, Set<string>>();
  skillOccs = new Map<string, Set<string>>();
  skillLabels = new Map<string, string>();
  occLabels = new Map<string, string>();
  skillToCreds = new Map<string, Set<string>>();
  credToSkills = new Map<string, Set<string>>();
  credLabels = new Map<string, string>();

  /** cred://cluster_id */
  static credId(clusterId: string): string {
    return `cred://${clusterId}`;
  }

  addEssential(occUri: string, occLabel: string, skillUri: string, skillLabel: string) {
    if (!this.occSkills.has(occUri)) this.occSkills.set(occUri, new Set());
    this.occSkills.get(occUri)!.add(skillUri);
    if (!this.skillOccs.has(skillUri)) this.skillOccs.set(skillUri, new Set());
    this.skillOccs.get(skillUri)!.add(occUri);
    this.skillLabels.set(skillUri, skillLabel);
    this.occLabels.set(occUri, occLabel);
  }

  addTeaches(clusterId: string, credName: string, skillUri: string) {
    const cid = GraphModel.credId(clusterId);
    if (!this.credToSkills.has(cid)) this.credToSkills.set(cid, new Set());
    this.credToSkills.get(cid)!.add(skillUri);
    if (!this.skillToCreds.has(skillUri)) this.skillToCreds.set(skillUri, new Set());
    this.skillToCreds.get(skillUri)!.add(cid);
    this.credLabels.set(cid, credName);
  }

  essentialsForOcc(occUri: string): Set<string> {
    return new Set(this.occSkills.get(occUri) ?? []);
  }

  /** BFS on occ↔skill bipartite + optional credential expansion */
  subgraphFromSeeds(seedUris: string[], opts: Partial<SubgraphOptions> = {}) {
    const o = { ...defaultSubgraphOpts, ...opts };
    const visited = new Set<string>();
    const frontier: { id: string; hops: number }[] = seedUris.map((id) => ({
      id,
      hops: 0,
    }));

    while (frontier.length && visited.size < o.maxNodes) {
      const { id, hops } = frontier.shift()!;
      if (visited.has(id)) continue;
      visited.add(id);
      if (hops >= o.maxHops) continue;

      if (id.startsWith("http://data.europa.eu/esco/occupation/")) {
        for (const s of this.occSkills.get(id) ?? []) {
          if (!visited.has(s) && visited.size < o.maxNodes) {
            frontier.push({ id: s, hops: hops + 1 });
          }
        }
      } else if (id.startsWith("http://data.europa.eu/esco/skill/")) {
        for (const occ of this.skillOccs.get(id) ?? []) {
          if (!visited.has(occ) && visited.size < o.maxNodes) {
            frontier.push({ id: occ, hops: hops + 1 });
          }
        }
        if (o.addCredentials) {
          for (const c of this.skillToCreds.get(id) ?? []) {
            if (!visited.has(c) && visited.size < o.maxNodes) {
              frontier.push({ id: c, hops: hops + 1 });
            }
          }
        }
      } else if (id.startsWith("cred://")) {
        for (const s of this.credToSkills.get(id) ?? []) {
          if (!visited.has(s) && visited.size < o.maxNodes) {
            frontier.push({ id: s, hops: hops + 1 });
          }
        }
      }
    }

    return this.buildFlowFromVisited(visited);
  }

  buildFlowFromVisited(visited: Set<string>): {
    nodes: { id: string; data: GraphNodeData }[];
    edges: { id: string; source: string; target: string; type?: string }[];
  } {
    const nodeList: { id: string; data: GraphNodeData }[] = [];
    const edgeMap = new Map<string, { source: string; target: string; type?: string }>();

    for (const id of visited) {
      nodeList.push(this.uriToFlowNode(id));
    }

    const addEdge = (s: string, t: string, typ: string) => {
      if (!visited.has(s) || !visited.has(t)) return;
      const key = `${s}|${t}|${typ}`;
      edgeMap.set(key, { source: s, target: t, type: typ });
    };

    for (const occ of visited) {
      if (!occ.startsWith("http://data.europa.eu/esco/occupation/")) continue;
      for (const sk of this.occSkills.get(occ) ?? []) {
        if (visited.has(sk)) addEdge(occ, sk, "essential");
      }
    }
    for (const sk of visited) {
      if (!sk.startsWith("http://data.europa.eu/esco/skill/")) continue;
      for (const c of this.skillToCreds.get(sk) ?? []) {
        if (visited.has(c)) addEdge(sk, c, "teaches_layout");
      }
    }

    return {
      nodes: nodeList,
      edges: [...edgeMap.entries()].map(([key, e]) => ({
        id: key.replace(/\|/g, "_"),
        ...e,
      })),
    };
  }

  private uriToFlowNode(id: string): { id: string; data: GraphNodeData } {
    if (id.startsWith("http://data.europa.eu/esco/occupation/")) {
      return {
        id,
        data: {
          label: this.occLabels.get(id) ?? shortUri(id),
          kind: "occupation",
          w: 200,
          h: 52,
        },
      };
    }
    if (id.startsWith("cred://")) {
      return {
        id,
        data: {
          label: this.credLabels.get(id) ?? shortUri(id),
          kind: "microcredential",
          w: 200,
          h: 44,
        },
      };
    }
    const credCount = this.skillToCreds.get(id)?.size ?? 0;
    const kind: FlowNodeKind =
      credCount > 0 ? "skill_covered" : "skill_gap";
    return {
      id,
      data: {
        label: this.skillLabels.get(id) ?? shortUri(id),
        kind,
        subtitle: credCount > 0 ? `${credCount} cred cluster(s)` : "no mapped cred",
        w: 180,
        h: 44,
      },
    };
  }
}

function shortUri(u: string): string {
  const parts = u.split("/");
  return parts[parts.length - 1]?.slice(0, 12) ?? u;
}

export function loadGraphModelFromPayload(
  essentials: EssentialSkillRow[],
  matches: SkillMatchRow[],
): GraphModel {
  const model = new GraphModel();

  for (const row of essentials) {
    if (!row.occupation_uri || !row.skill_uri) continue;
    model.addEssential(
      row.occupation_uri,
      row.occupation_label ?? "",
      row.skill_uri,
      row.skill_label ?? "",
    );
  }

  for (const row of matches) {
    if (
      !row.credential_cluster_id ||
      !row.matched_uri ||
      !row.matched_uri.startsWith("http://data.europa.eu/esco/skill/")
    ) {
      continue;
    }
    model.addTeaches(
      row.credential_cluster_id,
      row.credential_name ?? "",
      row.matched_uri,
    );
  }

  return model;
}

export async function loadGraphModelFromApi(
  graphApiUrl = "/api/dashboard/graph",
): Promise<GraphModel> {
  const response = await fetch(graphApiUrl);
  if (!response.ok) {
    throw new Error(`Graph payload request failed (${response.status})`);
  }
  const payload = (await response.json()) as DashboardGraphPayload;
  return loadGraphModelFromPayload(payload.essentials, payload.matches);
}
