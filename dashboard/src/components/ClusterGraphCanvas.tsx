"use client";

import { useEffect, useRef } from "react";
import Graph from "graphology";
import Sigma from "sigma";
import type { ClusterExportEdge, ClusterExportNode } from "@/lib/graphExport";
import type { ClusterInsightHighlight } from "@/lib/profileClusterHighlight";
import type { GraphCategoryFocus } from "@/lib/clusterGraphVisual";
import {
  CLUSTER_MAP_LEGEND,
  resolveClusterEdgeVisual,
  resolveClusterNodeVisual,
  shouldAlwaysShowClusterNodeLabel,
} from "@/lib/clusterGraphVisual";
import type { GraphNodeData } from "@/lib/types";
import { GraphLegend } from "./GraphLegend";

export function ClusterGraphCanvas({
  renderKey,
  nodes,
  edges,
  positions,
  colorKeyByNode,
  showLabels = true,
  focusedNodeId,
  insight,
  categoryFocus = "all",
  legendEntries = CLUSTER_MAP_LEGEND,
  onNodeClick,
  onNodeDoubleClick,
  onMetaClusterClick,
}: {
  renderKey: number;
  nodes: ClusterExportNode[];
  edges: ClusterExportEdge[];
  positions: Record<string, { x: number; y: number }>;
  colorKeyByNode: Record<string, number>;
  showLabels?: boolean;
  focusedNodeId?: string;
  insight?: ClusterInsightHighlight | null;
  categoryFocus?: GraphCategoryFocus;
  legendEntries?: Array<{ label: string; color: string }>;
  onNodeClick?: (id: string, kind?: GraphNodeData["kind"]) => void;
  onNodeDoubleClick?: (id: string) => void;
  onMetaClusterClick?: (clusterId: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const graphRef = useRef<Graph | null>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const draggedNodeRef = useRef<string | null>(null);
  const dragMovedRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || nodes.length === 0) return;

    const nodeById: Record<string, ClusterExportNode> = {};
    for (const n of nodes) nodeById[n.id] = n;

    const g = new Graph({ type: "undirected", multi: false });
    for (const n of nodes) {
      const p = positions[n.id] ?? { x: 0, y: 0 };
      const ck = colorKeyByNode[n.id] ?? 0;
      const st = resolveClusterNodeVisual(n, ck, insight, categoryFocus);
      g.addNode(n.id, {
        x: p.x,
        y: p.y,
        label: n.label.slice(0, 48),
        size: st.size,
        color: st.color,
        zIndex: st.zIndex,
        forceLabel: showLabels && shouldAlwaysShowClusterNodeLabel(n),
      });
    }

    for (const e of edges) {
      if (!g.hasNode(e.source) || !g.hasNode(e.target)) continue;
      if (g.hasEdge(e.source, e.target)) continue;
      const est = resolveClusterEdgeVisual(
        e.source,
        e.target,
        insight,
        categoryFocus,
        nodeById,
      );
      try {
        g.addEdge(e.source, e.target, {
          color: est.color,
          size: est.size,
        });
      } catch {
        /* exists */
      }
    }

    graphRef.current = g;
    sigmaRef.current?.kill();
    const sigma = new Sigma(g, container, {
      /* Next.js / flex layouts can yield 0×0 for a frame (or while hidden). */
      allowInvalidContainer: true,
      minCameraRatio: 0.05,
      maxCameraRatio: 1.8,
      labelFont: "sans-serif",
      labelSize: 12,
      zIndex: true,
      labelDensity: 0.015,
      labelGridCellSize: 96,
      labelRenderedSizeThreshold: 9,
      renderLabels: showLabels,
      hideLabelsOnMove: false,
      hideEdgesOnMove: false,
    });
    sigmaRef.current = sigma;

    draggedNodeRef.current = null;
    dragMovedRef.current = false;

    const endDrag = () => {
      if (draggedNodeRef.current !== null) {
        draggedNodeRef.current = null;
        sigma.setSetting("enableCameraPanning", true);
      }
    };

    const onDownNode = (payload: {
      node: string;
      event: { preventSigmaDefault: () => void };
    }) => {
      draggedNodeRef.current = payload.node;
      dragMovedRef.current = false;
      payload.event.preventSigmaDefault();
      sigma.setSetting("enableCameraPanning", false);
    };

    const onMoveBody = (payload: { event: { x: number; y: number } }) => {
      if (!draggedNodeRef.current) return;
      dragMovedRef.current = true;
      const pos = sigma.viewportToGraph(payload.event);
      const id = draggedNodeRef.current;
      g.setNodeAttribute(id, "x", pos.x);
      g.setNodeAttribute(id, "y", pos.y);
      if (
        !disposed &&
        container.offsetWidth > 0 &&
        container.offsetHeight > 0
      ) {
        sigma.refresh();
      }
    };

    const onClick = ({ node: nodeId }: { node: string }) => {
      if (dragMovedRef.current) {
        dragMovedRef.current = false;
        return;
      }
      if (nodeId.startsWith("__cluster_")) {
        const cid = Number.parseInt(nodeId.replace("__cluster_", ""), 10);
        if (!Number.isNaN(cid)) onMetaClusterClick?.(cid);
      } else {
        const nd = nodes.find((n) => n.id === nodeId);
        onNodeClick?.(nodeId, nd?.kind);
      }
    };
    const onDbl = ({ node }: { node: string }) => {
      onNodeDoubleClick?.(node);
    };

    sigma.on("downNode", onDownNode);
    sigma.on("moveBody", onMoveBody);
    sigma.on("upNode", endDrag);
    sigma.on("upStage", endDrag);
    sigma.on("clickNode", onClick);
    sigma.on("doubleClickNode", onDbl);

    window.addEventListener("mouseup", endDrag);

    /* sigma.kill() empties nodePrograms; pending rAF / RO must not refresh after teardown. */
    let disposed = false;
    const refreshIfSized = () => {
      if (disposed) return;
      if (container.offsetWidth > 0 && container.offsetHeight > 0) {
        sigma.refresh();
      }
    };
    const ro = new ResizeObserver(refreshIfSized);
    ro.observe(container);
    const rafId = requestAnimationFrame(refreshIfSized);
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("mouseup", endDrag);
      ro.disconnect();
      if (graphRef.current === g) graphRef.current = null;
      sigma.kill();
      if (sigmaRef.current === sigma) sigmaRef.current = null;
    };
  }, [
    renderKey,
    nodes,
    edges,
    positions,
    colorKeyByNode,
    showLabels,
    insight,
    categoryFocus,
    onNodeClick,
    onNodeDoubleClick,
    onMetaClusterClick,
  ]);

  useEffect(() => {
    if (!focusedNodeId) return;
    const sigma = sigmaRef.current;
    const graph = graphRef.current;
    if (!sigma || !graph || !graph.hasNode(focusedNodeId)) return;
    const { x, y } = graph.getNodeAttributes(focusedNodeId) as { x: number; y: number };
    const camera = (sigma as Sigma & {
      getCamera: () => {
        animate?: (state: { x: number; y: number; ratio: number }, options?: { duration: number }) => void;
        setState?: (state: { x: number; y: number; ratio: number }) => void;
      };
    }).getCamera();
    if (camera.animate) {
      camera.animate({ x, y, ratio: 0.22 }, { duration: 450 });
    } else {
      camera.setState?.({ x, y, ratio: 0.22 });
    }
  }, [focusedNodeId, renderKey]);

  if (nodes.length === 0) {
    return (
      <div className="h-[min(70vh,720px)] min-h-[320px] flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-sm text-slate-500">
        No nodes to display — adjust filters or open a subgraph.
      </div>
    );
  }

  return (
    <div className="relative h-[min(70vh,720px)] w-full min-h-[320px] overflow-hidden rounded-lg border border-slate-300 bg-white">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute bottom-2 left-2 max-w-[280px] rounded border border-slate-200 bg-white/90 px-2 py-1 text-[10px] text-slate-600">
        {showLabels
          ? "Drag to pan · wheel to zoom · double-click a node to focus · ESCO occupations and skills stay labeled"
          : "Drag to pan · wheel to zoom · double-click a node to focus"}
      </div>
      <GraphLegend
        entries={legendEntries}
        className="border-slate-200 bg-white/95 text-slate-700"
      />
    </div>
  );
}
