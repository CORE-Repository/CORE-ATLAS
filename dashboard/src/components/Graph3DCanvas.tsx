"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { ClusterExportEdge, ClusterExportNode } from "@/lib/graphExport";
import type { ClusterInsightHighlight } from "@/lib/profileClusterHighlight";
import {
  CLUSTER_MAP_LEGEND,
  type GraphCategoryFocus,
  nodeMatchesCategoryFocus,
  resolveClusterEdgeVisual,
  resolveClusterNodeVisual,
  semanticKindColor,
  shouldAlwaysShowClusterNodeLabel,
} from "@/lib/clusterGraphVisual";
import { GraphLegend } from "./GraphLegend";

const ForceGraph3D = dynamic(() => import("react-force-graph-3d"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-slate-500">
      Loading 3D engine…
    </div>
  ),
});

function kindZ(n: ClusterExportNode, categoryFocus: GraphCategoryFocus): number {
  let z: number;
  if (n.meta) z = -8;
  else {
    switch (n.kind) {
      case "profile":
        z = -72;
        break;
      case "posting":
        z = -50;
        break;
      case "future_skill_need":
        z = -40;
        break;
      case "occupation":
        z = -15;
        break;
      case "microcredential":
        z = 50;
        break;
      default:
        z = 12;
    }
  }
  if (categoryFocus !== "all") {
    if (nodeMatchesCategoryFocus(n, categoryFocus)) z -= 35;
    else z += 22;
  }
  return z;
}

type GNode = {
  id: string;
  name: string;
  color: string;
  kind: ClusterExportNode["kind"];
  fx?: number;
  fy?: number;
  fz?: number;
  val: number;
  alwaysShowLabel: boolean;
};

type GLink = {
  source: string;
  target: string;
  color: string;
  width: number;
};

function nodeVolumeFor3D(size: number): number {
  const radius = Math.max(1.2, size * 0.5);
  return radius ** 3;
}

type OverlayLabel = {
  id: string;
  name: string;
  borderColor: string;
  x: number;
  y: number;
};

export function Graph3DCanvas({
  renderKey,
  nodes,
  edges,
  positions,
  colorKeyByNode,
  showLabels = true,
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
  insight?: ClusterInsightHighlight | null;
  categoryFocus?: GraphCategoryFocus;
  legendEntries?: Array<{ label: string; color: string }>;
  onNodeClick?: (id: string) => void;
  onNodeDoubleClick?: (id: string) => void;
  onMetaClusterClick?: (clusterId: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const graphRef = useRef<{
    camera?: () => unknown;
    graph2ScreenCoords: (x: number, y: number, z: number) => { x: number; y: number };
  } | undefined>(undefined);
  const [overlayLabels, setOverlayLabels] = useState<OverlayLabel[]>([]);

  const graphData = useMemo(() => {
    const nodeById: Record<string, ClusterExportNode> = {};
    for (const n of nodes) nodeById[n.id] = n;

    const gn: GNode[] = nodes.map((n) => {
      const p = positions[n.id] ?? { x: 0, y: 0 };
      const ck = colorKeyByNode[n.id] ?? 0;
      const st = resolveClusterNodeVisual(n, ck, insight, categoryFocus);
      const z = kindZ(n, categoryFocus);
      return {
        id: n.id,
        name: n.label.slice(0, 40),
        color: st.color,
        kind: n.kind,
        fx: p.x * 1.15,
        fy: p.y * 1.15,
        fz: z,
        val: nodeVolumeFor3D(st.size),
        alwaysShowLabel: shouldAlwaysShowClusterNodeLabel(n),
      };
    });
    const links: GLink[] = edges.map((e) => {
      const ev = resolveClusterEdgeVisual(
        e.source,
        e.target,
        insight,
        categoryFocus,
        nodeById,
      );
      return {
        source: e.source,
        target: e.target,
        color: ev.color,
        width: ev.width,
      };
    });
    return { nodes: gn, links };
  }, [nodes, edges, positions, colorKeyByNode, insight, categoryFocus]);

  const persistentLabelNodes = useMemo(
    () => graphData.nodes.filter((node) => node.alwaysShowLabel),
    [graphData.nodes],
  );

  useEffect(() => {
    if (!showLabels) {
      setOverlayLabels([]);
      return;
    }
    let rafId = 0;
    const frame = () => {
      const graph = graphRef.current;
      const container = containerRef.current;
      const camera = graph?.camera?.() as { projectionMatrix?: unknown } | undefined;
      if (graph && container && camera) {
        const { width, height } = container.getBoundingClientRect();
        const nextLabels: OverlayLabel[] = [];
        for (const node of persistentLabelNodes) {
          const world = new THREE.Vector3(
            node.fx ?? 0,
            node.fy ?? 0,
            node.fz ?? 0,
          );
          const projected = world.clone().project(camera);
          if (projected.z < -1 || projected.z > 1) continue;
          const { x, y } = graph.graph2ScreenCoords(
            node.fx ?? 0,
            node.fy ?? 0,
            node.fz ?? 0,
          );
          if (x < -120 || x > width + 120 || y < -80 || y > height + 80) continue;
          nextLabels.push({
            id: node.id,
            name: node.name,
            borderColor: semanticKindColor(node.kind),
            x,
            y,
          });
        }
        setOverlayLabels(nextLabels);
      }
      rafId = window.requestAnimationFrame(frame);
    };
    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [persistentLabelNodes, renderKey, showLabels]);

  const handleClick = useCallback(
    (node: object) => {
      const id = (node as GNode).id;
      if (id.startsWith("__cluster_")) {
        const cid = Number.parseInt(id.replace("__cluster_", ""), 10);
        if (!Number.isNaN(cid)) onMetaClusterClick?.(cid);
      } else {
        onNodeClick?.(id);
      }
    },
    [onMetaClusterClick, onNodeClick],
  );

  if (nodes.length === 0) {
    return (
      <div className="h-[min(70vh,720px)] min-h-[320px] flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-sm text-slate-500">
        No nodes for 3D view.
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative h-[min(70vh,720px)] w-full min-h-[320px] overflow-hidden rounded-lg border border-slate-300 bg-slate-950"
    >
      <ForceGraph3D
        ref={graphRef as never}
        key={renderKey}
        graphData={graphData}
        nodeLabel="name"
        nodeColor={(n) => (n as GNode).color}
        nodeVal="val"
        nodeRelSize={1}
        linkColor={(l) => (l as GLink).color}
        linkOpacity={0.42}
        linkWidth={(l) => (l as GLink).width}
        backgroundColor="#0f172a"
        showNavInfo={false}
        enableNodeDrag
        onNodeClick={handleClick}
        onNodeRightClick={(node) => {
          const id = (node as GNode).id;
          onNodeDoubleClick?.(id);
        }}
      />
      {showLabels ? (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {overlayLabels.map((label) => (
            <div
              key={label.id}
              className="absolute rounded border bg-slate-950/88 px-2 py-1 text-[12px] font-medium leading-none whitespace-nowrap text-slate-50"
              style={{
                borderColor: label.borderColor,
                boxShadow: `0 0 0 1px ${label.borderColor}33`,
                left: `${label.x}px`,
                top: `${label.y - 12}px`,
                transform: "translate(-50%, -100%)",
              }}
            >
              {label.name}
            </div>
          ))}
        </div>
      ) : null}
      <div className="pointer-events-none absolute bottom-2 left-2 max-w-[260px] rounded border border-slate-600 bg-slate-900/90 px-2 py-1 text-[10px] text-slate-300">
        {showLabels
          ? "Experimental 3D · Z = kind · drag nodes · orbit empty space · right-click = focus · ESCO occupations and skills stay labeled"
          : "Experimental 3D · Z = kind · drag nodes · orbit empty space · right-click = focus"}
      </div>
      <GraphLegend
        entries={legendEntries}
        className="border-slate-600 bg-slate-900/90 text-slate-200"
      />
    </div>
  );
}
