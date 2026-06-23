import type { OverlayPayload } from "./types";

/**
 * Ego-network within maxHops undirected steps (progressive disclosure pattern from
 * knowledge-graph UIs — see e.g. yFiles neighborhood panels).
 */
export function neighbourSetWithinHops(
  rootId: string,
  raw: OverlayPayload,
  maxHops: number,
): Set<string> {
  const adj = new Map<string, string[]>();
  for (const e of raw.edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from)!.push(e.to);
    adj.get(e.to)!.push(e.from);
  }
  const keep = new Set<string>([rootId]);
  const depth = new Map<string, number>([[rootId, 0]]);
  const q = [rootId];
  while (q.length) {
    const id = q.shift()!;
    const d = depth.get(id) ?? 0;
    if (d >= maxHops) continue;
    for (const nb of adj.get(id) ?? []) {
      if (depth.has(nb)) continue;
      const nd = d + 1;
      depth.set(nb, nd);
      if (nd <= maxHops) {
        keep.add(nb);
        q.push(nb);
      }
    }
  }
  return keep;
}
