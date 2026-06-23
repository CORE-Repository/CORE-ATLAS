"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { aggregateByCommunity, type ClusterGraphPayload } from "@/lib/graphExport";
import {
  atlasPayload,
  buildOccupationCoverageInsightGroups,
  buildCanonicalGraphIndex,
  buildPathfinderPlan,
  type CanonicalInsightHighlight,
  credentialOptions,
  defaultAtlasLens,
  findDefaultInstitutionOccupation,
  findDefaultPathSeed,
  findDefaultPathTarget,
  institutionGraph,
  institutionNarrativeInsight,
  pathfinderNarrativeInsight,
  occupationCoverageDetail,
  occupationCoverageRows,
  pathfinderGraph,
  seedOptions,
  skillOptions,
  summarizeOccupationCoverage,
  targetOptions,
  type OccupationCoverageInsightGroups,
  type AtlasLens,
  type CredentialSupportBrief,
    type InstitutionExploreBy,
    type InstitutionGraphDetailMode,
    type OccupationCoverageDetail,
    type OccupationCoverageRow,
  type PathfinderPlan,
  type RouteStrategy,
  type WorkspaceMode,
  type WorkspaceScope,
  type WorkspaceVisualMode,
} from "@/lib/canonicalGraphInsights";
import {
  runClusterCommunitiesAsync,
  runClusterLayoutAsync,
  type ClusterLayoutResult,
} from "@/lib/clusterLayoutClient";
import {
  CANONICAL_GRAPH_LEGEND,
  type GraphCategoryFocus,
} from "@/lib/clusterGraphVisual";
import { resolveCanonicalFocusNodeId } from "@/lib/canonicalGraphView";
import type {
  GraphNetworkNode,
  GraphNetworkPayload,
  GraphNodeDetailPayload,
  OccupationStemSummaryPayload,
} from "@/lib/types";
import { useDashboardData } from "./DashboardDataProvider";
import {
  EmptyState,
  SearchCombobox,
  SegmentedControl,
  StatCard,
  ToggleSwitch,
} from "./ui";

const ClusterGraphCanvas = dynamic(
  () => import("./ClusterGraphCanvas").then((mod) => mod.ClusterGraphCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="h-[min(70vh,720px)] min-h-[320px] grid place-items-center text-sm text-slate-500">
        Loading graph map…
      </div>
    ),
  },
);

const Graph3DCanvas = dynamic(
  () => import("./Graph3DCanvas").then((mod) => mod.Graph3DCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="h-[min(70vh,720px)] min-h-[320px] grid place-items-center text-sm text-slate-500">
        Loading 3D graph…
      </div>
    ),
  },
);

type InspectorTab = "summary" | "coverage" | "path" | "evidence" | "neighbors";

function isIndustry5RoleNode(node: GraphNetworkNode): boolean {
  if (node.nodeType === "job_posting") return Boolean(node.industry5StrictPass);
  if (node.nodeType === "esco_occupation") return Boolean(node.industry5Pass);
  return true;
}

function filterIndustry5Network(network: GraphNetworkPayload): GraphNetworkPayload {
  const nodeById = new Map(network.nodes.map((node) => [node.id, node]));
  const adjacency = new Map<string, Set<string>>();
  for (const edge of network.edges) {
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set());
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, new Set());
    adjacency.get(edge.source)!.add(edge.target);
    adjacency.get(edge.target)!.add(edge.source);
  }

  const seeds = network.nodes
    .filter(
      (node) =>
        (node.nodeType === "job_posting" && node.industry5StrictPass) ||
        (node.nodeType === "esco_occupation" && node.industry5Pass),
    )
    .map((node) => node.id);

  const visited = new Set<string>();
  const queue = [...seeds];
  while (queue.length) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    const currentNode = nodeById.get(currentId);
    if (!currentNode || !isIndustry5RoleNode(currentNode)) continue;
    visited.add(currentId);
    for (const neighborId of adjacency.get(currentId) ?? []) {
      const neighbor = nodeById.get(neighborId);
      if (!neighbor || !isIndustry5RoleNode(neighbor) || visited.has(neighborId)) continue;
      queue.push(neighborId);
    }
  }

  const nodes = network.nodes.filter((node) => visited.has(node.id));
  const edges = network.edges.filter(
    (edge) => visited.has(edge.source) && visited.has(edge.target),
  );

  return {
    ...network,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodes,
    edges,
  };
}

export function GraphExplorer({ focusUri }: { focusUri: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { ensureGraphNetwork, graphBootstrap, graphCoverage, graphNetwork, loading, loadError } =
    useDashboardData();

  const [detail, setDetail] = useState<GraphNodeDetailPayload | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [inspectorNodeId, setInspectorNodeId] = useState("");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("coverage");
  const [aggregateClusters, setAggregateClusters] = useState(true);
  const [expandedClusterIds, setExpandedClusterIds] = useState<number[]>([]);
  const [clusterCommunities, setClusterCommunities] = useState<Record<string, number> | null>(null);
  const [clusterBaseLayout, setClusterBaseLayout] = useState<ClusterLayoutResult | null>(null);
  const [clusterAggLayout, setClusterAggLayout] = useState<ClusterLayoutResult | null>(null);
  const [clusterRenderKey, setClusterRenderKey] = useState(0);
  const [occupationQuery, setOccupationQuery] = useState("");
  const [minCredentialSupport, setMinCredentialSupport] = useState(0);
  const [showAdvancedControls, setShowAdvancedControls] = useState(false);
  const [occupationStemRows, setOccupationStemRows] =
    useState<OccupationStemSummaryPayload["rows"]>([]);
  const [selectedInsightOccupationId, setSelectedInsightOccupationId] = useState("");

  useEffect(() => {
    void ensureGraphNetwork();
  }, [ensureGraphNetwork]);

  useEffect(() => {
    let cancelled = false;
    async function loadOccupationStem() {
      try {
        const response = await fetch("/api/graph/occupation-stem");
        if (!response.ok) {
          throw new Error(`Occupation stem request failed (${response.status})`);
        }
        const payload = (await response.json()) as OccupationStemSummaryPayload;
        if (!cancelled) setOccupationStemRows(payload.rows);
      } catch {
        if (!cancelled) setOccupationStemRows([]);
      }
    }
    void loadOccupationStem();
    return () => {
      cancelled = true;
    };
  }, []);

  const updateQuery = useCallback(
    (updates: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (!value) params.delete(key);
        else params.set(key, value);
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const rawMode = searchParams.get("mode");
  const rawScope = searchParams.get("scope");
  const rawLens = searchParams.get("lens");
  const rawStrategy = searchParams.get("strategy");
  const rawVisualMode = searchParams.get("render");
  const rawExploreBy = searchParams.get("explore");
  const rawGraphDetailMode = searchParams.get("graph");
  const rawIndustry5 = searchParams.get("industry5");
  const rawLabels = searchParams.get("labels");
  const industry5Only = rawIndustry5 !== "all";

  const mode: WorkspaceMode = rawMode === "pathfinder" ? "pathfinder" : "institution";
  const exploreBy: InstitutionExploreBy =
    rawExploreBy === "credential" ||
    rawExploreBy === "skill" ||
    rawExploreBy === "uncovered"
      ? rawExploreBy
      : "occupation";
  const scope: WorkspaceScope =
    rawScope === "local" || rawScope === "comparative" || rawScope === "atlas"
      ? rawScope
      : mode === "institution"
        ? "atlas"
        : "comparative";
  const lens: AtlasLens =
    rawLens === "coverage" ||
    rawLens === "credentials" ||
    rawLens === "skill_bottlenecks" ||
    rawLens === "bridge_occupations" ||
    rawLens === "bridge_skills"
      ? rawLens
      : defaultAtlasLens();
  const strategy: RouteStrategy =
    rawStrategy === "overlap" || rawStrategy === "occupation"
      ? rawStrategy
      : "shortest";
  const visualMode: WorkspaceVisualMode =
    rawVisualMode === "cluster3d" ? "cluster3d" : "cluster";
  const showLabels = rawLabels !== "off";
  const graphDetailMode: InstitutionGraphDetailMode =
    rawGraphDetailMode === "full" ? "full" : "curated";

  const activeNetwork = useMemo(
    () =>
      graphNetwork
        ? industry5Only
          ? filterIndustry5Network(graphNetwork)
          : graphNetwork
        : null,
    [graphNetwork, industry5Only],
  );

  const index = useMemo(
    () => (activeNetwork ? buildCanonicalGraphIndex(activeNetwork) : null),
    [activeNetwork],
  );
  const occupationStemByUri = useMemo(
    () => new Map(occupationStemRows.map((row) => [row.occupationUri, row])),
    [occupationStemRows],
  );
  const coverageRows = useMemo(
    () => (index ? occupationCoverageRows(index, occupationStemByUri) : []),
    [index, occupationStemByUri],
  );
  const coverageInsightGroups = useMemo<OccupationCoverageInsightGroups>(
    () => buildOccupationCoverageInsightGroups(coverageRows),
    [coverageRows],
  );
  const coverageSummary = useMemo(
    () => summarizeOccupationCoverage(coverageRows),
    [coverageRows],
  );
  const strictJobCount = graphCoverage?.job_postings.eligibleEntities ?? 0;
  const strictReachedOccupationCount = graphCoverage?.esco.industry5Occupations ?? 0;
  const strictStemJobs = graphBootstrap?.summary.strictStemJobPostingCount ?? 0;
  const strictNonStemJobs = graphBootstrap?.summary.strictNonStemJobPostingCount ?? 0;
  const strictJobSharePct =
    graphCoverage?.job_postings.total
      ? (strictJobCount / graphCoverage.job_postings.total) * 100
      : 0;

  const selectedInstitutionNodeId = useMemo(() => {
    if (!activeNetwork || !index) return "";
    const rawFocus = searchParams.get("focus") ?? focusUri;
    if (rawFocus) {
      const resolved = resolveCanonicalFocusNodeId(activeNetwork.nodes, rawFocus);
      const resolvedNode = resolved
        ? activeNetwork.nodes.find((node) => node.id === resolved)
        : null;
      if (!resolvedNode) return "";
      if (exploreBy === "occupation" && resolvedNode.nodeType === "esco_occupation") return resolvedNode.id;
      if (exploreBy === "credential" && resolvedNode.nodeType === "microcredential") return resolvedNode.id;
      if ((exploreBy === "skill" || exploreBy === "uncovered") && resolvedNode.nodeType === "esco_skill") {
        return resolvedNode.id;
      }
    }
    if (exploreBy === "credential") return credentialOptions(index)[0]?.id ?? "";
    if (exploreBy === "skill") return skillOptions(index)[0]?.id ?? "";
    if (exploreBy === "uncovered") {
      return skillOptions(index).find((item) => item.uncovered)?.id ?? "";
    }
    return findDefaultInstitutionOccupation(coverageRows);
  }, [activeNetwork, coverageRows, exploreBy, focusUri, index, searchParams]);

  const pathSeedId = useMemo(() => {
    if (!index || !activeNetwork) return "";
    const rawSeed = searchParams.get("seed") ?? focusUri;
    if (rawSeed) {
      const resolved = resolveCanonicalFocusNodeId(activeNetwork.nodes, rawSeed);
      if (resolved) return resolved;
    }
    return findDefaultPathSeed(index);
  }, [activeNetwork, focusUri, index, searchParams]);

  const pathTargetId = useMemo(() => {
    if (!index || !activeNetwork) return "";
    const rawTarget = searchParams.get("target");
    if (rawTarget) {
      const resolved = resolveCanonicalFocusNodeId(activeNetwork.nodes, rawTarget);
      if (resolved) return resolved;
    }
    return findDefaultPathTarget(index, pathSeedId);
  }, [activeNetwork, index, pathSeedId, searchParams]);

  const selectedOccupationDetail = useMemo<OccupationCoverageDetail | null>(
    () =>
      index && exploreBy === "occupation" && selectedInstitutionNodeId
        ? occupationCoverageDetail(index, selectedInstitutionNodeId, coverageRows)
        : null,
    [coverageRows, exploreBy, index, selectedInstitutionNodeId],
  );
  const insightOccupationId =
    selectedInsightOccupationId ||
    (exploreBy === "occupation" ? selectedInstitutionNodeId : "");
  const insightOccupationDetail = useMemo<OccupationCoverageDetail | null>(
    () =>
      index && insightOccupationId
        ? occupationCoverageDetail(index, insightOccupationId, coverageRows)
        : null,
    [coverageRows, index, insightOccupationId],
  );
  const canExpandCoverageGraph =
    mode === "institution" &&
    exploreBy === "occupation" &&
    scope !== "atlas" &&
    Boolean(selectedOccupationDetail);

  const atlas = useMemo(
    () => (index ? atlasPayload(index, lens, coverageRows) : null),
    [coverageRows, index, lens],
  );

  const plan = useMemo<PathfinderPlan | null>(
    () =>
      index && pathSeedId && pathTargetId
        ? buildPathfinderPlan(index, pathSeedId, pathTargetId, strategy)
        : null,
    [index, pathSeedId, pathTargetId, strategy],
  );

  const graphPayload = useMemo<ClusterGraphPayload | null>(() => {
    if (!activeNetwork || !index) return null;
    if (mode === "institution") {
      if (scope === "atlas") return atlas?.graph ?? null;
      if (!selectedInstitutionNodeId) return null;
      return institutionGraph(
        activeNetwork,
        index,
        exploreBy,
        selectedInstitutionNodeId,
        scope,
        graphDetailMode,
      );
    }
    if (scope === "atlas") {
      if (!atlas?.graph || !plan) return atlas?.graph ?? null;
      const emphasized = new Set<string>([
        ...atlas.emphasizedIds,
        plan.seed.id,
        plan.target.id,
        ...plan.credentialSteps.map((step) => step.id),
        ...plan.missingSkills.map((skill) => skill.id),
        ...plan.bridgeOccupations.map((occupation) => occupation.id),
      ]);
      return {
        nodes: atlas.graph.nodes.map((node) => ({
          ...node,
          emphasized: emphasized.has(node.id),
        })),
        edges: atlas.graph.edges,
      };
    }
    return plan ? pathfinderGraph(index, plan, scope) : null;
  }, [
    activeNetwork,
    atlas,
    exploreBy,
    graphDetailMode,
    index,
    mode,
    plan,
    selectedInstitutionNodeId,
    scope,
  ]);

  const graphInsight = useMemo<CanonicalInsightHighlight | null>(() => {
    if (!graphPayload) return null;
    if (mode === "institution") {
      const currentIndex = index;
      if (!currentIndex) return null;
      return institutionNarrativeInsight(
        currentIndex,
        graphPayload,
        exploreBy,
        selectedInstitutionNodeId,
      );
    }
    return pathfinderNarrativeInsight(graphPayload, plan);
  }, [exploreBy, graphPayload, index, mode, plan, selectedInstitutionNodeId]);

  const categoryFocus: GraphCategoryFocus =
    scope === "atlas"
      ? mode === "pathfinder"
        ? "all"
        : exploreBy === "credential"
          ? "credential"
          : exploreBy === "occupation"
            ? "occupation"
            : "skill"
      : "all";

  useEffect(() => {
    setExpandedClusterIds([]);
  }, [exploreBy, graphPayload, mode, scope, lens, strategy, selectedInstitutionNodeId, pathSeedId, pathTargetId]);

  useEffect(() => {
    if (scope === "atlas" && (mode === "pathfinder" || exploreBy === "credential" || lens === "credentials")) {
      setAggregateClusters(false);
    }
  }, [exploreBy, lens, mode, scope]);

  useEffect(() => {
    if (canExpandCoverageGraph && graphDetailMode === "full") {
      setAggregateClusters(false);
    }
  }, [canExpandCoverageGraph, graphDetailMode]);

  useEffect(() => {
    if (!graphPayload?.nodes.length) {
      setClusterCommunities(null);
      setClusterBaseLayout(null);
      return;
    }
    if (aggregateClusters) {
      let cancelled = false;
      setClusterBaseLayout(null);
      runClusterCommunitiesAsync(graphPayload)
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
    runClusterLayoutAsync(graphPayload)
      .then((layout) => {
        if (!cancelled) setClusterBaseLayout(layout);
      })
      .catch(() => {
        if (!cancelled) setClusterBaseLayout(null);
      });
    return () => {
      cancelled = true;
    };
  }, [aggregateClusters, graphPayload]);

  const aggPayload = useMemo(() => {
    if (!aggregateClusters || !clusterCommunities || !graphPayload) return null;
    return aggregateByCommunity(
      graphPayload,
      clusterCommunities,
      new Set(expandedClusterIds),
    );
  }, [aggregateClusters, clusterCommunities, expandedClusterIds, graphPayload]);

  useEffect(() => {
    if (!aggregateClusters || !aggPayload?.nodes.length) {
      setClusterAggLayout(null);
      return;
    }
    let cancelled = false;
    runClusterLayoutAsync(aggPayload)
      .then((layout) => {
        if (!cancelled) setClusterAggLayout(layout);
      })
      .catch(() => {
        if (!cancelled) setClusterAggLayout(null);
      });
    return () => {
      cancelled = true;
    };
  }, [aggPayload, aggregateClusters]);

  const clusterDisplay = useMemo(() => {
    if (!graphPayload?.nodes.length) return null;
    if (aggregateClusters && aggPayload && clusterAggLayout) {
      const colorKeyByNode: Record<string, number> = {};
      for (const node of aggPayload.nodes) {
        colorKeyByNode[node.id] =
          node.meta && node.clusterId != null
            ? node.clusterId
            : clusterCommunities?.[node.id] ?? 0;
      }
      return {
        nodes: aggPayload.nodes,
        edges: aggPayload.edges,
        positions: clusterAggLayout.positions,
        colorKeyByNode,
      };
    }
    if (!clusterBaseLayout) return null;
    return {
      nodes: graphPayload.nodes,
      edges: graphPayload.edges,
      positions: clusterBaseLayout.positions,
      colorKeyByNode: { ...clusterBaseLayout.communities },
    };
  }, [
    aggPayload,
    aggregateClusters,
    clusterAggLayout,
    clusterBaseLayout,
    clusterCommunities,
    graphPayload,
  ]);

  useEffect(() => {
    setClusterRenderKey((value) => value + 1);
  }, [clusterBaseLayout, clusterAggLayout, clusterCommunities]);

  useEffect(() => {
    if (mode === "institution") {
      setInspectorNodeId(selectedInstitutionNodeId);
      setInspectorTab("summary");
    } else {
      setInspectorNodeId(plan?.target.id ?? pathTargetId);
      setInspectorTab("path");
    }
  }, [mode, pathTargetId, plan?.target.id, selectedInstitutionNodeId]);

  useEffect(() => {
    if (
      !selectedInsightOccupationId &&
      exploreBy === "occupation" &&
      selectedInstitutionNodeId
    ) {
      setSelectedInsightOccupationId(selectedInstitutionNodeId);
    }
  }, [exploreBy, selectedInsightOccupationId, selectedInstitutionNodeId]);

  useEffect(() => {
    if (!inspectorNodeId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    async function loadNode() {
      setDetailError(null);
      try {
        const response = await fetch(`/api/graph/node?id=${encodeURIComponent(inspectorNodeId)}`);
        if (!response.ok) {
          throw new Error(`Graph node request failed (${response.status})`);
        }
        const payload = (await response.json()) as GraphNodeDetailPayload;
        if (!cancelled) setDetail(payload);
      } catch (error) {
        if (!cancelled) {
          setDetail(null);
          setDetailError(error instanceof Error ? error.message : String(error));
        }
      }
    }
    void loadNode();
    return () => {
      cancelled = true;
    };
  }, [inspectorNodeId]);

  const institutionRows = useMemo(() => {
    const q = occupationQuery.trim().toLowerCase();
    return coverageRows.filter((row) => {
      if (q && !row.label.toLowerCase().includes(q)) return false;
      if (row.credentialSupportCount < minCredentialSupport) return false;
      return true;
    });
  }, [coverageRows, minCredentialSupport, occupationQuery]);

  const seedSearchOptions = useMemo(
    () =>
      index
        ? seedOptions(index).map((node) => ({
            value: node.id,
            label: node.label,
            meta: node.nodeType.replaceAll("_", " "),
          }))
        : [],
    [index],
  );

  const institutionFocusOptions = useMemo(() => {
    if (!index) return [];
    if (exploreBy === "credential") {
      return credentialOptions(index).map((node) => ({
        value: node.id,
        label: node.label,
        meta: "credential",
      }));
    }
    if (exploreBy === "skill" || exploreBy === "uncovered") {
      return skillOptions(index)
        .filter((item) => (exploreBy === "uncovered" ? item.uncovered : true))
        .map((node) => ({
          value: node.id,
          label: node.label,
          meta: node.uncovered ? "uncovered skill" : "covered skill",
        }));
    }
    return coverageRows.map((row) => ({
      value: row.id,
      label: row.label,
      meta: `${row.coveragePct.toFixed(1)}% covered`,
    }));
  }, [coverageRows, exploreBy, index]);

  const targetSearchOptions = useMemo(
    () =>
      index
        ? targetOptions(index).map((node) => ({
            value: node.id,
            label: node.label,
            meta: node.nodeType.replaceAll("_", " "),
          }))
        : [],
    [index],
  );

  const activeNodeLabel = useMemo(() => {
    if (mode === "institution") {
      return index?.nodeById.get(selectedInstitutionNodeId)?.label ?? "Institution graph";
    }
    return plan?.target.label ?? "Pathfinder graph";
  }, [index, mode, plan?.target.label, selectedInstitutionNodeId]);

  const visibleGraphCounts = useMemo(() => {
    if (!graphPayload) return null;
    return graphPayload.nodes.reduce(
      (counts, node) => {
        if (node.kind === "microcredential") counts.credentials += 1;
        if (node.kind === "skill_covered" || node.kind === "skill_gap") counts.skills += 1;
        if (node.kind === "posting") counts.postings += 1;
        if (node.kind === "occupation") counts.occupations += 1;
        if (node.kind === "profile") counts.profiles += 1;
        return counts;
      },
      { credentials: 0, skills: 0, postings: 0, occupations: 0, profiles: 0 },
    );
  }, [graphPayload]);

  const handleInstitutionFocus = useCallback(
    (nodeId: string) => {
      const nodeType = index?.nodeById.get(nodeId)?.nodeType;
      if (nodeType === "microcredential") {
        updateQuery({ explore: "credential", focus: nodeId });
        return;
      }
      if (nodeType === "esco_skill") {
        updateQuery({ explore: "skill", focus: nodeId });
        return;
      }
      if (nodeType === "esco_occupation") {
        updateQuery({ explore: "occupation", focus: nodeId });
      }
    },
    [index, updateQuery],
  );

  const handleSelectInsightOccupation = useCallback(
    (occupationId: string) => {
      setSelectedInsightOccupationId(occupationId);
      setInspectorNodeId(occupationId);
      setInspectorTab("summary");
      updateQuery({
        mode: "institution",
        explore: "occupation",
        focus: occupationId,
        scope: "local",
      });
    },
    [updateQuery],
  );

  const handleSelectInsightSkill = useCallback(
    (skillId: string, uncovered: boolean) => {
      setInspectorNodeId(skillId);
      setInspectorTab("summary");
      updateQuery({
        mode: "institution",
        explore: uncovered ? "uncovered" : "skill",
        focus: skillId,
        scope: "local",
      });
    },
    [updateQuery],
  );

  const handleSelectInsightCredential = useCallback(
    (credentialId: string) => {
      setInspectorNodeId(credentialId);
      setInspectorTab("summary");
      updateQuery({
        mode: "institution",
        explore: "credential",
        focus: credentialId,
        scope: "local",
      });
    },
    [updateQuery],
  );

  const handleGraphDetailModeChange = useCallback(
    (nextMode: InstitutionGraphDetailMode) => {
      updateQuery({ graph: nextMode === "full" ? "full" : null });
    },
    [updateQuery],
  );

  const handleGraphNodeClick = useCallback(
    (nodeId: string) => {
      setInspectorNodeId(nodeId);
      if (mode === "institution") {
        const nodeType = index?.nodeById.get(nodeId)?.nodeType;
        if (
          (exploreBy === "occupation" && nodeType === "esco_occupation") ||
          (exploreBy === "credential" && nodeType === "microcredential") ||
          ((exploreBy === "skill" || exploreBy === "uncovered") && nodeType === "esco_skill")
        ) {
          updateQuery({ focus: nodeId });
        }
      }
    },
    [exploreBy, index, mode, updateQuery],
  );

  if (loading && !activeNetwork && !loadError) {
    return <EmptyState title="Loading graph" body="Fetching the canonical graph network." />;
  }

  if (loadError) {
    return <EmptyState title="Graph unavailable" body={loadError} />;
  }

  if (!activeNetwork || !index || !graphPayload) {
    return <EmptyState title="No graph data" body="Build the fully mapped graph to explore it here." />;
  }

  return (
    <div className="space-y-5">
      <section className="panel p-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="max-w-3xl">
            <p className="eyebrow">Canonical graph workspace</p>
            <h2 className="section-title mt-1 text-[1.15rem]">
              {mode === "institution"
                ? "Industry 5.0 career coverage insights"
                : "Pathfinder from current fit to target capability"}
            </h2>
            <p className="mt-2 text-sm text-slate-500">
              {mode === "institution"
                ? "Start from the strongest and weakest Industry 5.0 occupation coverage, then drill into the exact skills and credentials shaping each role."
                : "Trace a simple path from current capability to target capability across occupations, skills, and supporting microcredentials."}
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <StatCard
                label="Strict I5 jobs"
                value={strictJobCount.toLocaleString()}
                detail={`${strictJobSharePct.toFixed(1)}% of staged postings`}
              />
              <StatCard
                label="Mapped occupations"
                value={strictReachedOccupationCount.toLocaleString()}
                detail={`${strictStemJobs.toLocaleString()} STEM · ${strictNonStemJobs.toLocaleString()} Non-STEM`}
              />
              <StatCard
                label={mode === "institution" ? "Avg coverage" : "Current overlap"}
                value={
                  mode === "institution"
                    ? `${coverageSummary.avgCoveragePct.toFixed(1)}%`
                    : `${plan?.currentOverlapPct.toFixed(1) ?? "0.0"}%`
                }
                detail={
                  mode === "institution"
                    ? `${coverageSummary.occupationCount.toLocaleString()} occupations in scope`
                    : `${plan?.targetCoveragePct.toFixed(1) ?? "0.0"}% route coverage`
                }
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              label="Mode"
              value={mode}
              options={[
                { value: "institution", label: "Institution" },
                { value: "pathfinder", label: "Pathfinder" },
              ]}
              onChange={(nextMode) =>
                updateQuery({
                  mode: nextMode,
                  scope: nextMode === "institution" ? "local" : "comparative",
                })
              }
            />
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowAdvancedControls((value) => !value)}
            >
              {showAdvancedControls ? "Hide advanced controls" : "Show advanced controls"}
            </button>
          </div>
        </div>

        {showAdvancedControls ? (
          <div className="mt-4 grid gap-4 border-t border-slate-200 pt-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="flex flex-wrap items-center gap-3">
              <SegmentedControl
                label="View"
                value={visualMode}
                options={[
                  { value: "cluster", label: "Map" },
                  { value: "cluster3d", label: "3D" },
                ]}
                onChange={(nextVisualMode) => updateQuery({ render: nextVisualMode })}
              />
              <SegmentedControl
                label="Scope"
                value={scope}
                options={[
                  { value: "local", label: "Local" },
                  { value: "comparative", label: "Comparative" },
                  { value: "atlas", label: "Atlas" },
                ]}
                onChange={(nextScope) => updateQuery({ scope: nextScope })}
              />
              <ToggleSwitch
                label="Aggregate clusters"
                checked={aggregateClusters}
                disabled={canExpandCoverageGraph && graphDetailMode === "full"}
                onChange={setAggregateClusters}
              />
              <ToggleSwitch
                label="I5 roles only"
                checked={industry5Only}
                onChange={(value) => updateQuery({ industry5: value ? "strict" : "all" })}
              />
              <ToggleSwitch
                label="Show labels"
                checked={showLabels}
                onChange={(value) => updateQuery({ labels: value ? null : "off" })}
              />
            </div>
            {mode === "institution" ? (
              <div className="flex flex-wrap items-center gap-3">
                <SegmentedControl
                  label="Explore by"
                  value={exploreBy}
                  options={[
                    { value: "occupation", label: "Occupation" },
                    { value: "credential", label: "Credential" },
                    { value: "skill", label: "Skill" },
                    { value: "uncovered", label: "Uncovered" },
                  ]}
                  onChange={(nextExploreBy) =>
                    updateQuery({ explore: nextExploreBy, focus: null })
                  }
                />
                <SegmentedControl
                  label="Atlas lens"
                  value={lens}
                  options={[
                    { value: "coverage", label: "Coverage" },
                    { value: "credentials", label: "Credentials" },
                    { value: "skill_bottlenecks", label: "Bottlenecks" },
                    { value: "bridge_occupations", label: "Bridge occs" },
                    { value: "bridge_skills", label: "Bridge skills" },
                  ]}
                  onChange={(nextLens) => updateQuery({ lens: nextLens })}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="grid gap-5 xl:grid-cols-[320px_minmax(0,1.45fr)_360px]">
        <aside className="space-y-5">
          {mode === "institution" ? (
            <InstitutionRail
              focusOptions={institutionFocusOptions}
              focusValue={selectedInstitutionNodeId}
              groups={coverageInsightGroups}
              insightDetail={insightOccupationDetail}
              minCredentialSupport={minCredentialSupport}
              summary={coverageSummary}
              selectedId={insightOccupationId}
              onOccupationQueryChange={setOccupationQuery}
              onFocusChange={(focus) => {
                if (index?.nodeById.get(focus)?.nodeType === "esco_occupation") {
                  setSelectedInsightOccupationId(focus);
                }
                updateQuery({ focus });
              }}
              onMinCredentialSupportChange={setMinCredentialSupport}
              onSelectCredential={handleSelectInsightCredential}
              onSelectOccupation={handleSelectInsightOccupation}
              onSelectSkill={handleSelectInsightSkill}
              rows={institutionRows}
            />
          ) : (
            <PathfinderRail
              plan={plan}
              seedId={pathSeedId}
              seedOptions={seedSearchOptions}
              strategy={strategy}
              targetId={pathTargetId}
              targetOptions={targetSearchOptions}
              onSeedChange={(seed) => updateQuery({ seed })}
              onStrategyChange={(nextStrategy) => updateQuery({ strategy: nextStrategy })}
              onTargetChange={(target) => updateQuery({ target })}
              onSelectStep={(step) => setInspectorNodeId(step.id)}
              onSelectBridge={(occupationId) => setInspectorNodeId(occupationId)}
            />
          )}
        </aside>

        <section className="space-y-4">
          <div className="panel p-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="metric-pill">{mode === "institution" ? "Institution" : "Pathfinder"}</span>
                <span className="metric-pill">
                  {scope === "atlas"
                    ? "Complete graph atlas"
                    : scope === "comparative"
                      ? "Comparative graph"
                      : "Local evidence graph"}
                </span>
                <span className="metric-pill">{activeNodeLabel}</span>
                {canExpandCoverageGraph ? (
                  <span className="metric-pill">
                    {graphDetailMode === "full" ? "Full evidence" : "Curated evidence"}
                  </span>
                ) : null}
                {scope === "atlas" ? (
                  <span className="metric-pill">
                    {lens.replaceAll("_", " ")}
                  </span>
                ) : null}
              </div>
              {canExpandCoverageGraph ? (
                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedControl
                    label="Graph detail"
                    value={graphDetailMode}
                    options={[
                      { value: "curated", label: "Curated" },
                      { value: "full", label: "Full evidence" },
                    ]}
                    onChange={handleGraphDetailModeChange}
                  />
                </div>
              ) : null}
            </div>
            {canExpandCoverageGraph && selectedOccupationDetail && visibleGraphCounts ? (
              <p className="mt-3 text-sm text-slate-500">
                {graphDetailMode === "full"
                  ? `Showing all ${visibleGraphCounts.credentials.toLocaleString()} supporting credentials and ${visibleGraphCounts.skills.toLocaleString()} required skills for ${selectedOccupationDetail.label}.`
                  : `Showing ${visibleGraphCounts.credentials.toLocaleString()} of ${selectedOccupationDetail.credentialSupportCount.toLocaleString()} supporting credentials and ${visibleGraphCounts.skills.toLocaleString()} of ${selectedOccupationDetail.requiredSkillCount.toLocaleString()} required skills. Expand to render the full evidence graph.`}
              </p>
            ) : null}
          </div>

          {mode === "institution" && insightOccupationDetail ? (
            <SelectedOccupationStrip
              detail={insightOccupationDetail}
              showCoverageGraphStatus={canExpandCoverageGraph}
              graphDetailMode={graphDetailMode}
              visibleCredentialCount={visibleGraphCounts?.credentials ?? 0}
              visibleSkillCount={visibleGraphCounts?.skills ?? 0}
              onSelectCredential={handleSelectInsightCredential}
              onSelectSkill={handleSelectInsightSkill}
            />
          ) : null}

          <div className="panel overflow-hidden p-3">
            {!clusterDisplay ? (
              <div className="h-[min(70vh,720px)] min-h-[320px] grid place-items-center text-sm text-slate-500">
                Computing canonical graph layout…
              </div>
            ) : visualMode === "cluster3d" ? (
              <Graph3DCanvas
                renderKey={clusterRenderKey}
                nodes={clusterDisplay.nodes}
                edges={clusterDisplay.edges}
                positions={clusterDisplay.positions}
                colorKeyByNode={clusterDisplay.colorKeyByNode}
                showLabels={showLabels}
                insight={graphInsight}
                categoryFocus={categoryFocus}
                legendEntries={CANONICAL_GRAPH_LEGEND}
                onNodeClick={handleGraphNodeClick}
                onNodeDoubleClick={(id) => {
                  handleGraphNodeClick(id);
                  if (mode === "institution") {
                    handleInstitutionFocus(id);
                    if (index.nodeById.get(id)?.nodeType === "esco_occupation") {
                      updateQuery({ scope: "local" });
                    }
                  }
                }}
                onMetaClusterClick={(clusterId) =>
                  setExpandedClusterIds((current) =>
                    current.includes(clusterId)
                      ? current.filter((value) => value !== clusterId)
                      : [...current, clusterId],
                  )
                }
              />
            ) : (
              <ClusterGraphCanvas
                renderKey={clusterRenderKey}
                nodes={clusterDisplay.nodes}
                edges={clusterDisplay.edges}
                positions={clusterDisplay.positions}
                colorKeyByNode={clusterDisplay.colorKeyByNode}
                showLabels={showLabels}
                focusedNodeId={visualMode === "cluster" ? inspectorNodeId : undefined}
                insight={graphInsight}
                categoryFocus={categoryFocus}
                legendEntries={CANONICAL_GRAPH_LEGEND}
                onNodeClick={(id) => handleGraphNodeClick(id)}
                onNodeDoubleClick={(id) => {
                  handleGraphNodeClick(id);
                  if (mode === "institution") {
                    handleInstitutionFocus(id);
                    if (index.nodeById.get(id)?.nodeType === "esco_occupation") {
                      updateQuery({ scope: "local" });
                    }
                  }
                }}
                onMetaClusterClick={(clusterId) =>
                  setExpandedClusterIds((current) =>
                    current.includes(clusterId)
                      ? current.filter((value) => value !== clusterId)
                      : [...current, clusterId],
                  )
                }
              />
            )}
          </div>
        </section>

        <InspectorPanel
          detail={detail}
          detailError={detailError}
          institutionDetail={selectedOccupationDetail}
          inspectorNodeId={inspectorNodeId}
          mode={mode}
          onSelectNeighbor={setInspectorNodeId}
          onTabChange={setInspectorTab}
          plan={plan}
          selectedTab={inspectorTab}
        />
      </div>
    </div>
  );
}

function InstitutionRail({
  focusOptions,
  focusValue,
  groups,
  insightDetail,
  summary,
  selectedId,
  minCredentialSupport,
  onMinCredentialSupportChange,
  onOccupationQueryChange,
  onFocusChange,
  onSelectCredential,
  onSelectOccupation,
  onSelectSkill,
  rows,
}: {
  focusOptions: Array<{ value: string; label: string; meta?: string }>;
  focusValue: string;
  groups: OccupationCoverageInsightGroups;
  insightDetail: OccupationCoverageDetail | null;
  summary: ReturnType<typeof summarizeOccupationCoverage>;
  selectedId: string;
  minCredentialSupport: number;
  onMinCredentialSupportChange: (value: number) => void;
  onOccupationQueryChange: (value: string) => void;
  onFocusChange: (focus: string) => void;
  onSelectCredential: (credentialId: string) => void;
  onSelectOccupation: (occupationId: string) => void;
  onSelectSkill: (skillId: string, uncovered: boolean) => void;
  rows: OccupationCoverageRow[];
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
        <StatCard
          label="Avg coverage"
          value={`${summary.avgCoveragePct.toFixed(1)}%`}
          detail={`${summary.occupationCount} occupations in the canonical graph`}
        />
        <StatCard
          label="Weak occupations"
          value={summary.weakCoverageCount}
          detail="Below 25% skill coverage"
        />
        <StatCard
          label="Uncovered occupations"
          value={summary.uncoveredOccupationCount}
          detail="No credential-backed essential skills"
        />
        <StatCard
          label="Credential links"
          value={summary.totalCredentialLinks}
          detail="Unique occupation-to-credential supports"
        />
      </div>

      <section className="panel p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="eyebrow">Coverage leaders and gaps</p>
            <h3 className="section-title mt-1">Top and bottom Industry 5.0 roles</h3>
          </div>
          <span className="metric-pill">Top/bottom 3</span>
        </div>
        <div className="mt-4 space-y-4">
          <OccupationInsightGroup
            title="Top STEM coverage"
            rows={groups.topStem}
            selectedId={selectedId}
            onSelectOccupation={onSelectOccupation}
          />
          <OccupationInsightGroup
            title="Top Non-STEM coverage"
            rows={groups.topNonStem}
            selectedId={selectedId}
            onSelectOccupation={onSelectOccupation}
          />
          <OccupationInsightGroup
            title="Bottom STEM coverage"
            rows={groups.bottomStem}
            selectedId={selectedId}
            onSelectOccupation={onSelectOccupation}
          />
          <OccupationInsightGroup
            title="Bottom Non-STEM coverage"
            rows={groups.bottomNonStem}
            selectedId={selectedId}
            onSelectOccupation={onSelectOccupation}
          />
        </div>
      </section>

      {insightDetail ? (
        <section className="panel p-4">
          <p className="eyebrow">Selected role</p>
          <h3 className="section-title mt-1">{insightDetail.label}</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="metric-pill">{insightDetail.stemClass}</span>
            {insightDetail.stemDominanceShare > 0 &&
            insightDetail.stemDominanceShare < 1 ? (
              <span className="metric-pill">Mixed evidence</span>
            ) : null}
            <span className="metric-pill">
              {insightDetail.coveragePct.toFixed(1)}% covered
            </span>
            <span className="metric-pill">
              {insightDetail.coveredSkillCount}/{insightDetail.requiredSkillCount} skills
            </span>
          </div>
          <div className="mt-4 grid gap-3">
            {insightDetail.uncoveredSkills.length ? (
              <ActionChipList
                title="Priority uncovered skills"
                items={insightDetail.uncoveredSkills.slice(0, 6).map((skill) => ({
                  id: skill.id,
                  label: skill.label,
                  meta: `${skill.requiredByOccupationCount} occupations require it`,
                }))}
                onSelect={(id) => onSelectSkill(id, true)}
              />
            ) : null}
            {insightDetail.coveredSkills.length ? (
              <ActionChipList
                title="Covered skills"
                items={insightDetail.coveredSkills.slice(0, 6).map((skill) => ({
                  id: skill.id,
                  label: skill.label,
                  meta: `${skill.taughtByCredentialCount} credentials teach it`,
                }))}
                onSelect={(id) => onSelectSkill(id, false)}
              />
            ) : null}
            {insightDetail.supportingCredentials.length ? (
              <ActionChipList
                title="Supporting credentials"
                items={insightDetail.supportingCredentials.slice(0, 5).map((credential) => ({
                  id: credential.id,
                  label: credential.label,
                  meta: `${credential.coveredSkillCount} required skills covered`,
                }))}
                onSelect={onSelectCredential}
              />
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="panel p-4">
        <p className="eyebrow">Manual explorer</p>
        <div className="mt-3 space-y-4">
          <SearchCombobox
            label="Jump to occupation, skill, or credential"
            value={focusValue}
            options={focusOptions}
            onChange={onFocusChange}
            placeholder="Search canonical graph nodes"
          />
          <div>
            <label className="field-label">Filter occupation list</label>
            <input
              className="input mt-2"
              placeholder="e.g. data analyst"
              onChange={(event) => onOccupationQueryChange(event.target.value)}
            />
          </div>
          <div>
            <label className="field-label">Minimum credential support</label>
            <input
              type="number"
              min={0}
              className="input mt-2"
              value={minCredentialSupport}
              onChange={(event) =>
                onMinCredentialSupportChange(
                  Number.parseInt(event.target.value || "0", 10) || 0,
                )
              }
            />
          </div>
        </div>
        <div className="mt-4 table-wrap max-h-[360px]">
          <table className="data-table">
            <thead>
              <tr>
                <th>Occupation</th>
                <th className="text-right">Coverage</th>
                <th className="text-right">Class</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 24).map((row) => (
                <tr key={row.id} className={row.id === selectedId ? "bg-slate-50" : ""}>
                  <td>
                    <button
                      type="button"
                      className="link-cell"
                      onClick={() => onSelectOccupation(row.id)}
                    >
                      {row.label}
                    </button>
                  </td>
                  <td className="text-right tabular-nums">
                    {row.coveragePct.toFixed(1)}%
                  </td>
                  <td className="text-right tabular-nums">
                    {row.stemClass}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function OccupationInsightGroup({
  title,
  rows,
  selectedId,
  onSelectOccupation,
}: {
  title: string;
  rows: OccupationCoverageRow[];
  selectedId: string;
  onSelectOccupation: (occupationId: string) => void;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-900">{title}</p>
        <span className="text-xs text-slate-500">{rows.length} shown</span>
      </div>
      <div className="space-y-2">
        {rows.length ? (
          rows.map((row) => {
            const showMixedBadge =
              row.stemClass !== "Mixed" && row.stemDominanceShare > 0 && row.stemDominanceShare < 1;
            return (
              <button
                key={row.id}
                type="button"
                className={`list-card block w-full text-left ${
                  row.id === selectedId ? "border-blue-300 bg-blue-50/80 shadow-[0_18px_32px_rgba(59,130,246,0.16)]" : ""
                }`}
                onClick={() => onSelectOccupation(row.id)}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{row.label}</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <span className="soft-chip">{row.stemClass}</span>
                      {showMixedBadge ? (
                        <span className="soft-chip">Mixed evidence</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-base font-semibold text-slate-950">
                      {row.coveragePct.toFixed(1)}%
                    </p>
                    <p className="text-[11px] text-slate-500">coverage</p>
                  </div>
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  {row.coveredSkillCount}/{row.requiredSkillCount} skills covered ·{" "}
                  {row.credentialSupportCount} credentials ·{" "}
                  {row.strictPostingCount.toLocaleString()} strict postings
                </p>
              </button>
            );
          })
        ) : (
          <p className="text-sm text-slate-500">No occupations in this group yet.</p>
        )}
      </div>
    </div>
  );
}

function ActionChipList({
  title,
  items,
  onSelect,
}: {
  title: string;
  items: Array<{ id: string; label: string; meta: string }>;
  onSelect: (id: string) => void;
}) {
  return (
    <div>
      <p className="field-label">{title}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="rounded-full border border-slate-200 bg-white px-3 py-2 text-left shadow-[0_10px_24px_rgba(148,163,184,0.12)] transition hover:border-blue-200 hover:bg-blue-50"
            onClick={() => onSelect(item.id)}
          >
            <span className="block text-sm font-medium text-slate-900">{item.label}</span>
            <span className="block text-[11px] text-slate-500">{item.meta}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function SelectedOccupationStrip({
  detail,
  showCoverageGraphStatus,
  graphDetailMode,
  visibleCredentialCount,
  visibleSkillCount,
  onSelectCredential,
  onSelectSkill,
}: {
  detail: OccupationCoverageDetail;
  showCoverageGraphStatus: boolean;
  graphDetailMode: InstitutionGraphDetailMode;
  visibleCredentialCount: number;
  visibleSkillCount: number;
  onSelectCredential: (credentialId: string) => void;
  onSelectSkill: (skillId: string, uncovered: boolean) => void;
}) {
  return (
    <section className="panel p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="eyebrow">Selected occupation</p>
          <h3 className="section-title mt-1 text-[1.05rem]">{detail.label}</h3>
          <p className="mt-2 text-sm text-slate-500">
            {detail.coveragePct.toFixed(1)}% coverage across {detail.requiredSkillCount} essential skills with{" "}
            {detail.credentialSupportCount} supporting credentials.
          </p>
          {showCoverageGraphStatus ? (
            <p className="mt-2 text-sm text-slate-600">
              {graphDetailMode === "full"
                ? `Full evidence graph showing all ${visibleCredentialCount.toLocaleString()} supporting credentials and ${visibleSkillCount.toLocaleString()} required skills.`
                : `Curated graph showing ${visibleCredentialCount.toLocaleString()} of ${detail.credentialSupportCount.toLocaleString()} credentials and ${visibleSkillCount.toLocaleString()} of ${detail.requiredSkillCount.toLocaleString()} required skills.`}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="metric-pill">{detail.stemClass}</span>
          {detail.stemClass !== "Mixed" &&
          detail.stemDominanceShare > 0 &&
          detail.stemDominanceShare < 1 ? (
            <span className="metric-pill">Mixed evidence</span>
          ) : null}
          <span className="metric-pill">
            {detail.coveredSkillCount}/{detail.requiredSkillCount} skills covered
          </span>
          <span className="metric-pill">
            {detail.strictPostingCount.toLocaleString()} strict postings
          </span>
        </div>
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        {detail.uncoveredSkills.length ? (
          <ActionChipList
            title="Uncovered skills"
            items={detail.uncoveredSkills.slice(0, 6).map((skill) => ({
              id: skill.id,
              label: skill.label,
              meta: `${skill.requiredByOccupationCount} occupations require it`,
            }))}
            onSelect={(id) => onSelectSkill(id, true)}
          />
        ) : null}
        <ActionChipList
          title={detail.uncoveredSkills.length ? "Covered skills" : "Top covered skills"}
          items={detail.coveredSkills.slice(0, 6).map((skill) => ({
            id: skill.id,
            label: skill.label,
            meta: `${skill.taughtByCredentialCount} credentials teach it`,
          }))}
          onSelect={(id) => onSelectSkill(id, false)}
        />
        <ActionChipList
          title="Supporting credentials"
          items={detail.supportingCredentials.slice(0, 5).map((credential) => ({
            id: credential.id,
            label: credential.label,
            meta: `${credential.coveredSkillCount} required skills covered`,
          }))}
          onSelect={onSelectCredential}
        />
      </div>
    </section>
  );
}

function PathfinderRail({
  plan,
  seedId,
  seedOptions,
  strategy,
  targetId,
  targetOptions,
  onSeedChange,
  onStrategyChange,
  onTargetChange,
  onSelectStep,
  onSelectBridge,
}: {
  plan: PathfinderPlan | null;
  seedId: string;
  seedOptions: Array<{ value: string; label: string; meta?: string }>;
  strategy: RouteStrategy;
  targetId: string;
  targetOptions: Array<{ value: string; label: string; meta?: string }>;
  onSeedChange: (seed: string) => void;
  onStrategyChange: (strategy: RouteStrategy) => void;
  onTargetChange: (target: string) => void;
  onSelectStep: (step: CredentialSupportBrief) => void;
  onSelectBridge: (occupationId: string) => void;
}) {
  return (
    <>
      <section className="panel p-4">
        <p className="eyebrow">Route builder</p>
        <div className="mt-3 space-y-4">
          <SearchCombobox
            label="Start from"
            value={seedId}
            options={seedOptions}
            onChange={onSeedChange}
            placeholder="Search profiles, jobs, occupations, skills"
          />
          <SearchCombobox
            label="Target"
            value={targetId}
            options={targetOptions}
            onChange={onTargetChange}
            placeholder="Search target occupations, jobs, skills"
          />
          <SegmentedControl
            label="Strategy"
            value={strategy}
            options={[
              { value: "shortest", label: "Shortest path" },
              { value: "overlap", label: "Skill overlap" },
              { value: "occupation", label: "Occ aligned" },
            ]}
            onChange={onStrategyChange}
          />
        </div>
      </section>

      {plan ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
            <StatCard
              label="Current overlap"
              value={`${plan.currentOverlapPct.toFixed(1)}%`}
              detail={`${plan.matchedSkills.length}/${plan.targetSkills.length} target skills already present`}
            />
            <StatCard
              label="Route coverage"
              value={`${plan.targetCoveragePct.toFixed(1)}%`}
              detail={`${plan.credentialSteps.length} credential step${plan.credentialSteps.length === 1 ? "" : "s"}`}
            />
            <StatCard
              label="Missing now"
              value={plan.missingSkills.length}
              detail="Target skills not yet present"
            />
            <StatCard
              label="Remaining gap"
              value={plan.remainingSkills.length}
              detail="Still uncovered after recommended steps"
            />
          </div>

          <section className="panel p-4">
            <p className="eyebrow">Credential path</p>
            <div className="mt-3 space-y-2">
              {plan.credentialSteps.length ? (
                plan.credentialSteps.map((step, index) => (
                  <button
                    key={step.id}
                    type="button"
                    className="list-card block w-full text-left"
                    onClick={() => onSelectStep(step)}
                  >
                    <p className="text-sm font-semibold text-slate-900">
                      Step {index + 1}. {step.label}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">{step.rationale}</p>
                  </button>
                ))
              ) : (
                <p className="text-sm text-slate-500">
                  No credential route closes the remaining target skills directly.
                </p>
              )}
            </div>
          </section>

          <section className="panel p-4">
            <p className="eyebrow">Bridge occupations</p>
            <div className="mt-3 space-y-2">
              {plan.bridgeOccupations.length ? (
                plan.bridgeOccupations.slice(0, 6).map((occupation) => (
                  <button
                    key={occupation.id}
                    type="button"
                    className="list-card block w-full text-left"
                    onClick={() => onSelectBridge(occupation.id)}
                  >
                    <p className="text-sm font-semibold text-slate-900">{occupation.label}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {occupation.currentSkillOverlap} current-skill overlaps ·{" "}
                      {occupation.targetSkillOverlap} target-skill overlaps
                    </p>
                  </button>
                ))
              ) : (
                <p className="text-sm text-slate-500">
                  Direct skill closure dominates this route; no strong stepping-stone occupation was needed.
                </p>
              )}
            </div>
          </section>
        </>
      ) : (
        <EmptyState
          title="No viable path yet"
          body="Choose a start and target that expose canonical graph skills."
        />
      )}
    </>
  );
}

function InspectorPanel({
  detail,
  detailError,
  institutionDetail,
  inspectorNodeId,
  mode,
  onSelectNeighbor,
  onTabChange,
  plan,
  selectedTab,
}: {
  detail: GraphNodeDetailPayload | null;
  detailError: string | null;
  institutionDetail: OccupationCoverageDetail | null;
  inspectorNodeId: string;
  mode: WorkspaceMode;
  onSelectNeighbor: (id: string) => void;
  onTabChange: (tab: InspectorTab) => void;
  plan: PathfinderPlan | null;
  selectedTab: InspectorTab;
}) {
  const tabs: Array<{ value: InspectorTab; label: string }> =
    mode === "institution"
      ? [
          { value: "summary", label: "Summary" },
          { value: "coverage", label: "Coverage" },
          { value: "evidence", label: "Evidence" },
          { value: "neighbors", label: "Neighbors" },
        ]
      : [
          { value: "summary", label: "Summary" },
          { value: "path", label: "Path" },
          { value: "evidence", label: "Evidence" },
          { value: "neighbors", label: "Neighbors" },
        ];

  return (
    <aside className="panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Inspector</p>
          <h3 className="section-title mt-1">
            {detail?.node.label ?? institutionDetail?.label ?? "No selection"}
          </h3>
        </div>
        <SegmentedControl
          label="Tab"
          value={selectedTab}
          options={tabs}
          onChange={onTabChange}
        />
      </div>

      {detailError ? <p className="mt-4 text-sm text-rose-700">{detailError}</p> : null}

      {!inspectorNodeId ? (
        <EmptyState
          title="Nothing selected"
          body="Select a node from the graph or rail to inspect its canonical graph evidence."
        />
      ) : null}

      {selectedTab === "summary" ? (
        <div className="mt-4 space-y-4">
          {mode === "institution" && institutionDetail ? (
            <div className="rounded-2xl border border-blue-100 bg-blue-50/70 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-700">
                Coverage takeaway
              </p>
              <p className="mt-2 text-sm font-medium text-slate-900">
                {institutionDetail.coveragePct.toFixed(1)}% coverage with{" "}
                {institutionDetail.credentialSupportCount} supporting credentials.
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {institutionDetail.uncoveredSkills.length
                  ? `${institutionDetail.uncoveredSkills[0]?.label ?? "Uncovered skill"} is the top unresolved gap.`
                  : `${institutionDetail.coveredSkills[0]?.label ?? "A covered skill"} is already supported by credential evidence.`}
              </p>
            </div>
          ) : null}
          {detail ? (
            <>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                  Node type
                </p>
                <p className="mt-2 text-sm font-medium text-slate-900">
                  {detail.node.nodeType.replaceAll("_", " ")}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {detail.node.entityId}
                </p>
              </div>
              <AttributeBlock title="Attributes" values={detail.attributes} />
            </>
          ) : null}
        </div>
      ) : null}

      {selectedTab === "coverage" && institutionDetail ? (
        <div className="mt-4 space-y-4">
          <CoverageSummary detail={institutionDetail} />
        </div>
      ) : null}

      {selectedTab === "path" && plan ? (
        <div className="mt-4 space-y-4">
          <PathSummary plan={plan} />
        </div>
      ) : null}

      {selectedTab === "evidence" ? (
        <div className="mt-4 space-y-4">
          {detail?.rawText ? (
            <div>
              <p className="field-label">Raw source text</p>
              <pre className="mt-2 max-h-56 overflow-auto rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs whitespace-pre-wrap text-slate-700">
                {detail.rawText}
              </pre>
            </div>
          ) : null}
          {detail ? <AttributeBlock title="Evidence" values={detail.evidence} /> : null}
          {detail ? (
            <MappedList
              title="Mapped occupations"
              rows={detail.mappedOccupations.map((item) => ({
                label: item.label ?? item.uri ?? "No match",
                meta: [item.rank ? `rank ${item.rank}` : "", item.confidence ?? ""]
                  .filter(Boolean)
                  .join(" · "),
                rationale: item.rationale,
              }))}
            />
          ) : null}
          {detail ? (
            <MappedList
              title="Mapped skills"
              rows={detail.mappedSkills.map((item) => ({
                label: `${item.phrase} → ${item.label ?? "no_match"}`,
                meta: item.confidence ?? "",
                rationale: item.rationale,
              }))}
            />
          ) : null}
        </div>
      ) : null}

      {selectedTab === "neighbors" ? (
        <div className="mt-4 space-y-2">
          {detail?.neighbors.length ? (
            detail.neighbors.map((node) => (
              <button
                key={node.id}
                type="button"
                className="list-card block w-full text-left"
                onClick={() => onSelectNeighbor(node.id)}
              >
                <p className="text-sm font-semibold text-slate-900">{node.label}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {node.nodeType.replaceAll("_", " ")}
                </p>
              </button>
            ))
          ) : (
            <p className="text-sm text-slate-500">
              No neighboring nodes available for the current selection.
            </p>
          )}
        </div>
      ) : null}
    </aside>
  );
}

function CoverageSummary({ detail }: { detail: OccupationCoverageDetail }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            Coverage
          </p>
          <p className="mt-2 text-lg font-semibold text-slate-900">
            {detail.coveragePct.toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {detail.coveredSkillCount}/{detail.requiredSkillCount} essential skills covered
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            Supporting credentials
          </p>
          <p className="mt-2 text-lg font-semibold text-slate-900">
            {detail.credentialSupportCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Unique microcredentials linked to required skills
          </p>
        </div>
      </div>
      <ChipList title="Covered skills" items={detail.coveredSkills.map((skill) => skill.label)} />
      <ChipList title="Uncovered skills" items={detail.uncoveredSkills.map((skill) => skill.label)} />
      <ListGroup
        title="Supporting credentials"
        items={detail.supportingCredentials.map((credential) => ({
          title: credential.label,
          detail: `${credential.coveredSkillCount} required skills covered`,
        }))}
      />
      <ListGroup
        title="Nearby occupations"
        items={detail.similarOccupations.map((occupation) => ({
          title: occupation.label,
          detail: `${occupation.sharedSkillCount} shared skills · ${occupation.coveragePct.toFixed(1)}% covered`,
        }))}
      />
    </>
  );
}

function PathSummary({ plan }: { plan: PathfinderPlan }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            Current overlap
          </p>
          <p className="mt-2 text-lg font-semibold text-slate-900">
            {plan.currentOverlapPct.toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {plan.matchedSkills.length} target skills already present
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            Route coverage
          </p>
          <p className="mt-2 text-lg font-semibold text-slate-900">
            {plan.targetCoveragePct.toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-500">
            After {plan.credentialSteps.length} credential step{plan.credentialSteps.length === 1 ? "" : "s"}
          </p>
        </div>
      </div>
      <ChipList title="Already transferable" items={plan.matchedSkills.map((skill) => skill.label)} />
      <ChipList title="Still needed" items={plan.remainingSkills.map((skill) => skill.label)} />
      <ListGroup
        title="Recommended steps"
        items={plan.credentialSteps.map((step) => ({
          title: step.label,
          detail: step.rationale,
        }))}
      />
    </>
  );
}

function AttributeBlock({
  title,
  values,
}: {
  title: string;
  values: Record<string, string>;
}) {
  const entries = Object.entries(values).filter(([, value]) => value);
  if (!entries.length) return null;
  return (
    <div>
      <p className="field-label">{title}</p>
      <div className="mt-2 space-y-2">
        {entries.map(([key, value]) => (
          <div key={key} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
              {key.replaceAll("_", " ")}
            </p>
            <p className="mt-1 text-sm text-slate-700 break-words">{value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function MappedList({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ label: string; meta?: string; rationale?: string }>;
}) {
  if (!rows.length) return null;
  return (
    <div>
      <p className="field-label">{title}</p>
      <div className="mt-2 space-y-2">
        {rows.map((row, index) => (
          <div key={`${title}-${index}`} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-medium text-slate-900">{row.label}</p>
            {row.meta ? <p className="mt-1 text-xs text-slate-500">{row.meta}</p> : null}
            {row.rationale ? (
              <p className="mt-1 text-xs text-slate-600">{row.rationale}</p>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function ChipList({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="field-label">{title}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {items.length ? (
          items.map((item) => (
            <span key={item} className="skill-chip">
              {item}
            </span>
          ))
        ) : (
          <p className="text-sm text-slate-500">None</p>
        )}
      </div>
    </div>
  );
}

function ListGroup({
  title,
  items,
}: {
  title: string;
  items: Array<{ title: string; detail: string }>;
}) {
  return (
    <div>
      <p className="field-label">{title}</p>
      <div className="mt-2 space-y-2">
        {items.length ? (
          items.map((item) => (
            <div key={`${title}-${item.title}`} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm font-medium text-slate-900">{item.title}</p>
              <p className="mt-1 text-xs text-slate-500">{item.detail}</p>
            </div>
          ))
        ) : (
          <p className="text-sm text-slate-500">None</p>
        )}
      </div>
    </div>
  );
}
