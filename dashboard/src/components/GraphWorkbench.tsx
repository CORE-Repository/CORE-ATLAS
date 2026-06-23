"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import dynamic from "next/dynamic";
import type { GraphNodeData, OverlayPayload } from "@/lib/types";
import {
  defaultEdgeVisibility,
  type EdgeVisibility,
} from "@/lib/overlayFlow";
import {
  aggregateByCommunity,
  buildClusterGraphFromOverlay,
  buildClusterGraphFromSubgraph,
  hiddenOccupationsOutsideIndustry5Pass,
} from "@/lib/graphExport";
import {
  insightFromProfile,
  insightFromTransition,
} from "@/lib/profileClusterHighlight";
import { neighbourSetWithinHops } from "@/lib/graphNeighborhood";
import {
  runClusterCommunitiesAsync,
  runClusterLayoutAsync,
  type ClusterLayoutResult,
} from "@/lib/clusterLayoutClient";
import {
  CLUSTER_MAP_LEGEND,
  type GraphCategoryFocus,
} from "@/lib/clusterGraphVisual";
import type { GraphFocus } from "@/lib/viewModels";
import { useDashboardData } from "./DashboardDataProvider";
import { SegmentedControl, ToggleSwitch } from "./ui";

const ClusterGraphCanvas = dynamic(
  () => import("./ClusterGraphCanvas").then((m) => m.ClusterGraphCanvas),
  {
    ssr: false,
    loading: () => <GraphLoading label="Loading graph engine..." />,
  },
);

const Graph3DCanvas = dynamic(
  () => import("./Graph3DCanvas").then((m) => m.Graph3DCanvas),
  {
    ssr: false,
    loading: () => <GraphLoading label="Loading 3D graph..." />,
  },
);

const showGraph3DOption = process.env.NEXT_PUBLIC_ENABLE_GRAPH_3D === "1";

type VisualMode = "cluster" | "cluster3d";
type GraphSource = "overlay" | "subgraph";

export type GraphWorkbenchHandle = {
  focusSeeds: (focus: GraphFocus) => Promise<void>;
  focusPath: (focus: GraphFocus) => Promise<void>;
  focusOccupation: (occupationUri: string, label?: string) => Promise<void>;
  resetOverlay: () => void;
};

type SubgraphSnapshot = {
  nodes: { id: string; data: GraphNodeData }[];
  edges: { id: string; source: string; target: string; type?: string }[];
  emphasizeIds?: Set<string>;
};

export const GraphWorkbench = forwardRef<
  GraphWorkbenchHandle,
  {
    focus?: GraphFocus | null;
    explorer?: boolean;
    title?: string;
    subtitle?: string;
    emptyLabel?: string;
  }
>(function GraphWorkbench(
  {
    focus,
    explorer = false,
    title = "Evidence graph",
    subtitle = "Focused graph evidence for the selected workflow.",
    emptyLabel = "Choose a row, profile, or occupation to open graph context.",
  },
  ref,
) {
  const { overlay, ensureGraphModel, modelLoading, industry5ScopeOnly, industry5PassUris, profiles } =
    useDashboardData();
  const [hideGaps, setHideGaps] = useState(false);
  const [hidePostings, setHidePostings] = useState(true);
  const [demandLens, setDemandLens] = useState(false);
  const [focusOcc, setFocusOcc] = useState<string | null>(null);
  const [neighborhoodHops, setNeighborhoodHops] = useState(1);
  const [edgeVisibility, setEdgeVisibility] =
    useState<EdgeVisibility>(defaultEdgeVisibility);
  const [visualMode, setVisualMode] = useState<VisualMode>("cluster");
  const [categoryFocus, setCategoryFocus] =
    useState<GraphCategoryFocus>("all");
  const [aggregateClusters, setAggregateClusters] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [expandedClusterIds, setExpandedClusterIds] = useState<number[]>([]);
  const [showFullOverlay, setShowFullOverlay] = useState(false);
  const [source, setSource] = useState<GraphSource>("overlay");
  const [activeFocus, setActiveFocus] = useState<GraphFocus | null>(null);
  const [subgraphSnapshot, setSubgraphSnapshot] =
    useState<SubgraphSnapshot | null>(null);
  const [clusterCommunities, setClusterCommunities] = useState<
    Record<string, number> | null
  >(null);
  const [clusterBaseLayout, setClusterBaseLayout] =
    useState<ClusterLayoutResult | null>(null);
  const [clusterAggLayout, setClusterAggLayout] =
    useState<ClusterLayoutResult | null>(null);
  const [clusterRenderKey, setClusterRenderKey] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const resetOverlay = useCallback(() => {
    setSource("overlay");
    setActiveFocus(null);
    setSubgraphSnapshot(null);
    setFocusOcc(null);
    setSelectedId(null);
  }, []);

  const focusSeeds = useCallback(
    async (nextFocus: GraphFocus) => {
      if (!nextFocus.seeds.length) return;
      const model = await ensureGraphModel();
      const sub = model.subgraphFromSeeds(nextFocus.seeds, {
        maxHops: nextFocus.maxHops ?? 2,
        maxNodes: nextFocus.maxNodes ?? 110,
        addCredentials: true,
      });
      const emphasizeIds = new Set([
        ...nextFocus.seeds,
        ...(nextFocus.emphasizeIds ?? []),
      ]);
      setSource("subgraph");
      setActiveFocus(nextFocus);
      setSubgraphSnapshot({
        nodes: sub.nodes.map((n) => ({
          ...n,
          data: {
            ...n.data,
            emphasized: emphasizeIds.has(n.id),
          },
        })),
        edges: sub.edges,
        emphasizeIds,
      });
      setSelectedId(nextFocus.seeds[0] ?? null);
    },
    [ensureGraphModel],
  );

  const focusOccupation = useCallback(
    async (occupationUri: string, label?: string) =>
      focusSeeds({
        key: `occupation:${occupationUri}`,
        title: label ?? "Occupation neighborhood",
        seeds: [occupationUri],
        emphasizeIds: [occupationUri],
        maxHops: 2,
        maxNodes: 120,
      }),
    [focusSeeds],
  );

  useImperativeHandle(
    ref,
    () => ({
      focusSeeds,
      focusPath: focusSeeds,
      focusOccupation,
      resetOverlay,
    }),
    [focusSeeds, focusOccupation, resetOverlay],
  );

  useEffect(() => {
    if (focus) void focusSeeds(focus);
  }, [focus, focusSeeds]);

  const industry5HiddenOccupations = useMemo(() => {
    if (!overlay || !industry5ScopeOnly) return new Set<string>();
    return hiddenOccupationsOutsideIndustry5Pass(overlay, industry5PassUris);
  }, [overlay, industry5ScopeOnly, industry5PassUris]);

  const hiddenIds = useMemo(() => {
    if (!overlay) return new Set<string>();
    const hidden = new Set<string>();
    for (const id of industry5HiddenOccupations) hidden.add(id);
    if (hideGaps) {
      for (const n of overlay.nodes) {
        if (n.group === "skill_gap") hidden.add(n.id);
      }
    }
    if (hidePostings) {
      for (const n of overlay.nodes) {
        if (n.group === "posting" || n.group === "future_skill_need") {
          hidden.add(n.id);
        }
      }
    }
    if (demandLens) {
      const keep = computeDemandKeep(overlay);
      for (const n of overlay.nodes) {
        if (!keep.has(n.id)) hidden.add(n.id);
      }
    }
    if (focusOcc) {
      const keep = neighbourSetWithinHops(focusOcc, overlay, neighborhoodHops);
      for (const n of overlay.nodes) {
        if (!keep.has(n.id)) hidden.add(n.id);
      }
    }
    return hidden;
  }, [
    overlay,
    industry5HiddenOccupations,
    hideGaps,
    hidePostings,
    demandLens,
    focusOcc,
    neighborhoodHops,
  ]);

  const baseClusterPayload = useMemo(() => {
    if (!overlay) return null;
    if (source === "overlay" && (!explorer || !showFullOverlay)) return null;
    return source === "subgraph" && subgraphSnapshot
      ? buildClusterGraphFromSubgraph(subgraphSnapshot, edgeVisibility)
      : buildClusterGraphFromOverlay(overlay, hiddenIds, edgeVisibility);
  }, [
    overlay,
    source,
    explorer,
    showFullOverlay,
    subgraphSnapshot,
    hiddenIds,
    edgeVisibility,
  ]);

  const clusterInsight = useMemo(() => {
    if (!baseClusterPayload?.edges.length || !activeFocus) return null;
    const plan = activeFocus.transitionPlan;
    if (plan) {
      return insightFromTransition(
        plan.fromOccUri,
        plan.toOccUri,
        plan.result,
        baseClusterPayload.edges,
      );
    }
    const pid = activeFocus.profilePathwayId;
    if (pid) {
      const p = profiles.find((x) => x.profile_id === pid);
      if (p) return insightFromProfile(p, baseClusterPayload.edges);
    }
    return null;
  }, [activeFocus, baseClusterPayload, profiles]);

  useEffect(() => {
    if (!clusterInsight?.active) setCategoryFocus("all");
  }, [clusterInsight?.active]);

  /** Collapse breaks path edge keys; keep full node-level graph while a pathway is highlighted. */
  const effectiveAggregateClusters =
    aggregateClusters && !clusterInsight?.active;

  useEffect(() => {
    setExpandedClusterIds([]);
  }, [hiddenIds, edgeVisibility, source, subgraphSnapshot]);

  useEffect(() => {
    if (!baseClusterPayload?.nodes.length) {
      setClusterCommunities(null);
      setClusterBaseLayout(null);
      return;
    }
    if (effectiveAggregateClusters) {
      let cancelled = false;
      setClusterBaseLayout(null);
      runClusterCommunitiesAsync(baseClusterPayload)
        .then((communities) => {
          if (!cancelled) setClusterCommunities(communities);
        })
        .catch(() => {
          if (!cancelled) setClusterCommunities(null);
        });
      return () => {
        cancelled = true;
      };
    }
    let cancelled = false;
    setClusterCommunities(null);
    runClusterLayoutAsync(baseClusterPayload)
      .then((r) => {
        if (!cancelled) setClusterBaseLayout(r);
      })
      .catch(() => {
        if (!cancelled) setClusterBaseLayout(null);
      });
    return () => {
      cancelled = true;
    };
  }, [baseClusterPayload, effectiveAggregateClusters]);

  const aggPayload = useMemo(() => {
    if (!effectiveAggregateClusters || !clusterCommunities || !baseClusterPayload) {
      return null;
    }
    return aggregateByCommunity(
      baseClusterPayload,
      clusterCommunities,
      new Set(expandedClusterIds),
    );
  }, [
    effectiveAggregateClusters,
    clusterCommunities,
    baseClusterPayload,
    expandedClusterIds,
  ]);

  useEffect(() => {
    if (!effectiveAggregateClusters || !aggPayload?.nodes.length) {
      setClusterAggLayout(null);
      return;
    }
    let cancelled = false;
    runClusterLayoutAsync(aggPayload)
      .then((r) => {
        if (!cancelled) setClusterAggLayout(r);
      })
      .catch(() => {
        if (!cancelled) setClusterAggLayout(null);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveAggregateClusters, aggPayload]);

  const clusterDisplay = useMemo(() => {
    if (!baseClusterPayload?.nodes.length) return null;
    if (effectiveAggregateClusters && aggPayload && clusterAggLayout) {
      const colorKey: Record<string, number> = {};
      for (const n of aggPayload.nodes) {
        colorKey[n.id] =
          n.meta && n.clusterId != null
            ? n.clusterId
            : clusterCommunities?.[n.id] ?? 0;
      }
      return {
        nodes: aggPayload.nodes,
        edges: aggPayload.edges,
        positions: clusterAggLayout.positions,
        colorKeyByNode: colorKey,
      };
    }
    if (!clusterBaseLayout) return null;
    return {
      nodes: baseClusterPayload.nodes,
      edges: baseClusterPayload.edges,
      positions: clusterBaseLayout.positions,
      colorKeyByNode: { ...clusterBaseLayout.communities },
    };
  }, [
    baseClusterPayload,
    clusterBaseLayout,
    effectiveAggregateClusters,
    aggPayload,
    clusterAggLayout,
    clusterCommunities,
  ]);

  useEffect(() => {
    setClusterRenderKey((k) => k + 1);
  }, [clusterBaseLayout, clusterAggLayout, clusterCommunities]);

  const selected = useMemo(() => {
    if (!selectedId) return null;
    const clusterNode = clusterDisplay?.nodes.find((n) => n.id === selectedId);
    if (clusterNode) {
      return {
        id: clusterNode.id,
        label: clusterNode.label,
        kind: clusterNode.meta ? "community" : clusterNode.kind,
      };
    }
    const subNode = subgraphSnapshot?.nodes.find((n) => n.id === selectedId);
    if (subNode) {
      return {
        id: subNode.id,
        label: subNode.data.label,
        kind: subNode.data.kind,
      };
    }
    const ovNode = overlay?.nodes.find((n) => n.id === selectedId);
    if (ovNode) {
      return { id: ovNode.id, label: ovNode.label, kind: ovNode.group };
    }
    return { id: selectedId, label: selectedId, kind: "entity" };
  }, [selectedId, clusterDisplay, subgraphSnapshot, overlay]);

  const onGraphNodeClick = useCallback(
    (id: string, kind?: GraphNodeData["kind"]) => {
      setSelectedId(id);
      if (explorer && kind === "occupation" && source === "overlay") {
        setFocusOcc((prev) => (prev === id ? null : id));
        setDemandLens(false);
      }
    },
    [explorer, source],
  );

  const onGraphNodeDoubleClick = useCallback(
    (id: string) => {
      void focusSeeds({
        key: `focus:${id}`,
        title: "Focused neighborhood",
        seeds: [id],
        emphasizeIds: [id],
        maxHops: 2,
        maxNodes: 100,
      });
    },
    [focusSeeds],
  );

  const onMetaClusterClick = useCallback((cid: number) => {
    setExpandedClusterIds((prev) =>
      prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid],
    );
  }, []);

  if (!overlay) {
    return <GraphLoading label="Graph data is loading..." />;
  }

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div>
          <h2 className="text-base font-semibold text-slate-950">{title}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {activeFocus?.title ?? subtitle}
            {modelLoading ? " Loading graph model..." : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {showGraph3DOption ? (
            <SegmentedControl
              label="View"
              value={visualMode}
              onChange={(v) => setVisualMode(v)}
              options={[
                { value: "cluster", label: "Map" },
                { value: "cluster3d", label: "3D" },
              ]}
            />
          ) : null}
          <ToggleSwitch
            label="Collapse communities"
            checked={aggregateClusters}
            onChange={setAggregateClusters}
          />
          <ToggleSwitch
            label="Show labels"
            checked={showLabels}
            onChange={setShowLabels}
          />
          {source === "subgraph" ? (
            <button type="button" className="btn-secondary" onClick={resetOverlay}>
              Reset to overlay
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 bg-white px-4 py-2 text-[11px] text-slate-600">
        <span className="font-medium text-slate-500">Node colors</span>
        {CLUSTER_MAP_LEGEND.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5">
            <span
              className="inline-block size-2.5 shrink-0 rounded-full border border-black/10"
              style={{ backgroundColor: item.color }}
              aria-hidden
            />
            {item.label}
          </span>
        ))}
      </div>

      {clusterInsight?.active ? (
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
          <SegmentedControl
            label="Bring to front"
            value={categoryFocus}
            onChange={setCategoryFocus}
            options={[
              { value: "all", label: "All types" },
              { value: "occupation", label: "Occupations" },
              { value: "skill", label: "Skills" },
              { value: "credential", label: "Credentials" },
              { value: "job", label: "Job postings" },
            ]}
          />
          <p className="mt-2 text-[11px] text-slate-500">
            Does not change the highlighted path — only z-order, size, and edge emphasis.
          </p>
        </div>
      ) : null}

      {explorer ? (
        <div className="grid gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 md:grid-cols-3">
          <div className="space-y-2">
            <p className="eyebrow">Scope</p>
            <div className="flex flex-wrap gap-3">
              <ToggleSwitch label="Hide gap skills" checked={hideGaps} onChange={setHideGaps} />
              <ToggleSwitch label="Hide postings" checked={hidePostings} onChange={setHidePostings} />
              <ToggleSwitch
                label="Demand lens"
                checked={demandLens}
                onChange={(checked) => {
                  setDemandLens(checked);
                  if (checked) setFocusOcc(null);
                }}
              />
            </div>
          </div>
          <div className="space-y-2">
            <label className="field-label">Neighborhood depth</label>
            <select
              className="input"
              value={neighborhoodHops}
              onChange={(e) =>
                setNeighborhoodHops(Number.parseInt(e.target.value, 10))
              }
            >
              <option value={1}>1 hop</option>
              <option value={2}>2 hops</option>
              <option value={3}>3 hops</option>
            </select>
          </div>
          <div className="space-y-2">
            <p className="eyebrow">Edges</p>
            <div className="flex flex-wrap gap-x-3 gap-y-2">
              {(
                [
                  ["essential", "Essential"] as const,
                  ["teaches", "Teaches"] as const,
                  ["postingFor", "Postings"] as const,
                  ["postingDemands", "Demand"] as const,
                  ["postingUnmapped", "Unmapped"] as const,
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={edgeVisibility[key]}
                    onChange={() =>
                      setEdgeVisibility((v) => ({ ...v, [key]: !v[key] }))
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid gap-4 p-4 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div>
          {source === "overlay" && !explorer && !activeFocus ? (
            <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
              {emptyLabel}
            </div>
          ) : null}
          {source === "overlay" && explorer && !showFullOverlay ? (
            <div className="flex h-[min(64vh,680px)] min-h-[320px] flex-col items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-6 text-center">
              <p className="max-w-xl text-sm text-slate-600">
                The full overlay graph is large enough to be expensive by default.
                Focus an occupation first, or load the full overlay only when you
                need it.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setShowFullOverlay(true)}
                >
                  Load full overlay
                </button>
                <span className="text-xs text-slate-500">
                  Approx. {overlay.nodes.length.toLocaleString()} nodes ·{" "}
                  {overlay.edges.length.toLocaleString()} edges
                </span>
              </div>
            </div>
          ) : visualMode === "cluster3d" ? (
            clusterDisplay ? (
              <Graph3DCanvas
                renderKey={clusterRenderKey}
                nodes={clusterDisplay.nodes}
                edges={clusterDisplay.edges}
                positions={clusterDisplay.positions}
                colorKeyByNode={clusterDisplay.colorKeyByNode}
                showLabels={showLabels}
                insight={clusterInsight}
                categoryFocus={categoryFocus}
                onNodeClick={(id) => onGraphNodeClick(id)}
                onNodeDoubleClick={onGraphNodeDoubleClick}
                onMetaClusterClick={onMetaClusterClick}
              />
            ) : (
              <GraphLoading label="Computing cluster layout..." />
            )
          ) : clusterDisplay ? (
            <ClusterGraphCanvas
              renderKey={clusterRenderKey}
              nodes={clusterDisplay.nodes}
              edges={clusterDisplay.edges}
              positions={clusterDisplay.positions}
              colorKeyByNode={clusterDisplay.colorKeyByNode}
              showLabels={showLabels}
              insight={clusterInsight}
              categoryFocus={categoryFocus}
              onNodeClick={(id, kind) => onGraphNodeClick(id, kind)}
              onNodeDoubleClick={onGraphNodeDoubleClick}
              onMetaClusterClick={onMetaClusterClick}
            />
          ) : (
            <GraphLoading label="Computing cluster layout..." />
          )}
        </div>
        <aside className="rounded-md border border-slate-200 bg-slate-50 p-3">
          <p className="eyebrow">Selected entity</p>
          {selected ? (
            <div className="mt-3 space-y-3">
              <div>
                <p className="text-sm font-semibold text-slate-950">
                  {selected.label}
                </p>
                <p className="mt-1 text-xs uppercase text-slate-500">
                  {selected.kind}
                </p>
              </div>
              <p className="break-all text-xs text-slate-500">{selected.id}</p>
              {!selected.id.startsWith("__cluster_") ? (
                <button
                  type="button"
                  className="btn-secondary w-full"
                  onClick={() =>
                    void focusSeeds({
                      key: `detail:${selected.id}`,
                      title: selected.label,
                      seeds: [selected.id],
                      emphasizeIds: [selected.id],
                      maxHops: 2,
                      maxNodes: 100,
                    })
                  }
                >
                  Focus neighborhood
                </button>
              ) : null}
            </div>
          ) : (
            <p className="mt-3 text-sm text-slate-500">
              Click a node to inspect it. Double-click a node to focus its local
              neighborhood.
            </p>
          )}
        </aside>
      </div>
    </section>
  );
});

function GraphLoading({ label }: { label: string }) {
  return (
    <div className="flex h-[min(64vh,680px)] min-h-[320px] items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-sm text-slate-500">
      {label}
    </div>
  );
}

function computeDemandKeep(raw: OverlayPayload): Set<string> {
  const keep = new Set<string>();
  for (const n of raw.nodes) {
    const isUncovered = n.group === "skill_gap" && (n.demand_count ?? 0) > 0;
    const isHot =
      n.group === "skill_covered" &&
      (n.demand_count ?? 0) >= 3 * Math.max(1, n.supply_count ?? 0);
    const isFuture =
      n.group === "future_skill_need" && (n.emerging_demand_count ?? 0) > 0;
    if (isUncovered || isHot || isFuture) {
      keep.add(n.id);
      for (const e of raw.edges) {
        if (e.from === n.id) keep.add(e.to);
        if (e.to === n.id) keep.add(e.from);
      }
    }
  }
  return keep;
}
