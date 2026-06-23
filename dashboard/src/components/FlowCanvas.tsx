"use client";

import { useCallback, useEffect, type MouseEvent } from "react";
import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  type Edge,
  type Node,
  useReactFlow,
  ReactFlowProvider,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { GraphNodeData } from "@/lib/types";
import { EscoNode } from "./EscoNode";

const nodeTypes = { esco: EscoNode };

const defaultEdgeOptions = { zIndex: 0 };

function FitView({ trigger }: { trigger: unknown }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const t = requestAnimationFrame(() =>
      fitView({ padding: 0.2, maxZoom: 1.15, duration: 220 }),
    );
    return () => cancelAnimationFrame(t);
  }, [fitView, trigger]);
  return null;
}

function FlowCanvasInner({
  nodes,
  edges,
  onNodeClick,
  onNodeDoubleClick,
  fitTrigger,
}: {
  nodes: Node<GraphNodeData>[];
  edges: Edge[];
  onNodeClick?: (id: string, kind: GraphNodeData["kind"]) => void;
  onNodeDoubleClick?: (id: string, kind: GraphNodeData["kind"]) => void;
  fitTrigger?: unknown;
}) {
  const handleClick = useCallback(
    (_evt: MouseEvent, n: Node<GraphNodeData>) => {
      onNodeClick?.(n.id, n.data.kind);
    },
    [onNodeClick],
  );

  const handleDbl = useCallback(
    (_evt: MouseEvent, n: Node<GraphNodeData>) => {
      onNodeDoubleClick?.(n.id, n.data.kind);
    },
    [onNodeDoubleClick],
  );

  return (
    <div className="h-[min(70vh,720px)] w-full min-h-[320px] rounded-lg border border-slate-300 bg-white">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elevateNodesOnSelect
        onNodeClick={handleClick}
        onNodeDoubleClick={handleDbl}
        defaultEdgeOptions={defaultEdgeOptions}
        fitView
        minZoom={0.08}
        className="bg-slate-50"
      >
        <Background gap={16} size={1} color="#e2e8f0" />
        <Controls />
        <MiniMap pannable zoomable zoomStep={0.5} />
        <Panel
          position="top-left"
          className="rounded-md border border-slate-200 bg-white/95 px-2 py-1.5 text-[11px] text-slate-600 shadow-sm backdrop-blur-sm max-w-[220px]"
        >
          <span className="font-medium text-slate-700">Focus</span>
          <p className="mt-0.5 leading-snug">
            Double-click any node for a hop-limited neighborhood (overlay). Use
            the sidebar to set hop depth and hide edge types.
          </p>
        </Panel>
        <FitView trigger={fitTrigger} />
      </ReactFlow>
    </div>
  );
}

export function FlowCanvas(props: {
  nodes: Node<GraphNodeData>[];
  edges: Edge[];
  onNodeClick?: (id: string, kind: GraphNodeData["kind"]) => void;
  onNodeDoubleClick?: (id: string, kind: GraphNodeData["kind"]) => void;
  fitTrigger?: unknown;
}) {
  return (
    <ReactFlowProvider>
      <FlowCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
