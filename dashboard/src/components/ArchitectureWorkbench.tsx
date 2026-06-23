"use client";

import {
  useEffect,
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type {
  ArchitectureEdgeRecord,
  ArchitectureGraphPayload,
  ArchitectureNodeGroup,
  ArchitectureNodeRecord,
  ArchitecturePreviewPayload,
} from "@/lib/architectureTypes";
import { EmptyState, SearchCombobox } from "./ui";

type ArchitectureFlowData = {
  label: string;
  path: string;
  group: ArchitectureNodeGroup;
  description: string;
  exists: boolean;
  selected: boolean;
  highlighted: boolean;
  incomingCount: number;
  outgoingCount: number;
};

const nodeTypes = { architecture: ArchitectureNodeCard };
const edgeLabels = {
  reads: "Reads",
  writes: "Writes",
  feeds: "Feeds",
  powers: "Powers",
  routes: "Routes",
} as const;

const groupLabels: Record<ArchitectureNodeGroup, string> = {
  "source-data": "Source data",
  "processed-data": "Derived data",
  serving: "Serving layer",
  config: "Config",
  pipeline: "Pipeline code",
  dashboard: "Dashboard code",
};

export function ArchitectureWorkbench() {
  const [graph, setGraph] = useState<ArchitectureGraphPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState("");
  const [preview, setPreview] = useState<ArchitecturePreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [hiddenEdgeTypes, setHiddenEdgeTypes] = useState<
    Set<ArchitectureEdgeRecord["type"]>
  >(new Set());

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch("/api/architecture/graph");
        if (!response.ok) {
          throw new Error(`Architecture graph request failed (${response.status})`);
        }
        const payload = (await response.json()) as ArchitectureGraphPayload;
        if (cancelled) return;
        setGraph(payload);
        setSelectedPath(payload.nodes[0]?.path ?? "");
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Unable to load architecture graph",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedPath) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    async function load() {
      setPreviewLoading(true);
      try {
        const response = await fetch(
          `/api/architecture/node?path=${encodeURIComponent(selectedPath)}`,
        );
        if (!response.ok) {
          throw new Error(`Node preview request failed (${response.status})`);
        }
        const payload = (await response.json()) as ArchitecturePreviewPayload;
        if (!cancelled) setPreview(payload);
      } catch (loadError) {
        if (!cancelled) {
          setPreview({
            path: selectedPath,
            exists: false,
            bytes: 0,
            updatedAt: null,
            previewMode: "text",
            text:
              loadError instanceof Error
                ? loadError.message
                : "Unable to load preview",
          });
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedPath]);

  const selectedNode = useMemo(
    () => graph?.nodes.find((node) => node.path === selectedPath) ?? null,
    [graph, selectedPath],
  );

  const filteredGraph = useMemo(() => {
    if (!graph) return null;
    const term = search.trim().toLowerCase();
    const baseNodes = term
      ? graph.nodes.filter((node) =>
          `${node.label} ${node.path} ${node.description}`
            .toLowerCase()
            .includes(term),
        )
      : graph.nodes;
    const nodeIds = new Set(baseNodes.map((node) => node.id));
    const edges = graph.edges.filter(
      (edge) =>
        !hiddenEdgeTypes.has(edge.type) &&
        nodeIds.has(edge.source) &&
        nodeIds.has(edge.target),
    );
    const connectedIds = new Set<string>();
    for (const edge of edges) {
      connectedIds.add(edge.source);
      connectedIds.add(edge.target);
    }
    const nodes =
      term && connectedIds.size
        ? baseNodes.filter((node) => connectedIds.has(node.id))
        : baseNodes;
    return { nodes, edges };
  }, [graph, hiddenEdgeTypes, search]);

  const trace = useMemo(() => {
    if (!filteredGraph || !selectedPath) {
      return {
        nodeIds: new Set<string>(),
        edgeIds: new Set<string>(),
        upstreamIds: new Set<string>(),
        downstreamIds: new Set<string>(),
      };
    }
    return traceArchitectureGraph(selectedPath, filteredGraph.edges);
  }, [filteredGraph, selectedPath]);

  const related = useMemo(() => {
    if (!filteredGraph || !selectedPath) {
      return {
        upstream: [] as ArchitectureNodeRecord[],
        downstream: [] as ArchitectureNodeRecord[],
      };
    }
    const nodesById = new Map(filteredGraph.nodes.map((node) => [node.id, node]));
    const sortNodes = (items: ArchitectureNodeRecord[]) =>
      items.sort(
        (a, b) =>
          a.column - b.column ||
          a.row - b.row ||
          a.label.localeCompare(b.label),
      );
    const upstream = sortNodes(
      [...trace.upstreamIds]
        .map((id) => nodesById.get(id))
        .filter((node): node is ArchitectureNodeRecord => Boolean(node)),
    );
    const downstream = sortNodes(
      [...trace.downstreamIds]
        .map((id) => nodesById.get(id))
        .filter((node): node is ArchitectureNodeRecord => Boolean(node)),
    );
    return { upstream, downstream };
  }, [filteredGraph, selectedPath, trace.downstreamIds, trace.upstreamIds]);

  if (loading) {
    return (
      <div className="panel p-6">
        <p className="eyebrow">Architecture</p>
        <p className="mt-2 text-sm text-slate-600">
          Building the project map...
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="panel p-6">
        <p className="eyebrow">Architecture</p>
        <p className="mt-2 text-sm text-rose-700">{error}</p>
      </div>
    );
  }

  if (!graph || !filteredGraph) {
    return (
      <EmptyState
        title="Architecture graph unavailable"
        body="The graph payload did not return any nodes."
      />
    );
  }

  return (
    <div className="space-y-5">
      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <ArchitectureStat
          label="Nodes"
          value={graph.stats.nodeCount}
          detail="Files and modules in the focused dashboard flow"
        />
        <ArchitectureStat
          label="Edges"
          value={graph.stats.edgeCount}
          detail="Dataflow and view wiring relationships"
        />
        <ArchitectureStat
          label="Data files"
          value={graph.stats.dataNodeCount}
          detail="Source, derived, reference, and config assets"
        />
        <ArchitectureStat
          label="Code files"
          value={graph.stats.codeNodeCount}
          detail="Pipeline and dashboard files you can inspect inline"
        />
      </section>

      <section className="grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_420px]">
        <div className="panel overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-4">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
              <div className="max-w-3xl">
                <p className="eyebrow">System diagram</p>
                <h2 className="section-title mt-1">
                  Research pipeline to dashboard surfaces
                </h2>
                <p className="mt-2 text-sm leading-6 text-slate-600">
                  Click any node to inspect the real file. Data nodes show a
                  sample preview when possible; code nodes show the actual source.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  Object.keys(edgeLabels) as ArchitectureEdgeRecord["type"][]
                ).map((edgeType) => {
                  const active = !hiddenEdgeTypes.has(edgeType);
                  return (
                    <button
                      key={edgeType}
                      type="button"
                      className={`pill-toggle ${
                        active ? "pill-toggle-active" : ""
                      }`}
                      onClick={() =>
                        setHiddenEdgeTypes((current) => {
                          const next = new Set(current);
                          if (next.has(edgeType)) next.delete(edgeType);
                          else next.add(edgeType);
                          return next;
                        })
                      }
                    >
                      {edgeLabels[edgeType]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
              <SearchCombobox
                label="Jump to file"
                value={selectedPath}
                options={graph.nodes.map((node) => ({
                  value: node.path,
                  label: node.label,
                  meta: node.path,
                }))}
                onChange={setSelectedPath}
                placeholder="Pick a node"
              />
              <div className="space-y-3">
                <div>
                  <label className="field-label">Filter diagram</label>
                  <input
                    className="input mt-2"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Limit visible nodes by label or path"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    Object.entries(groupLabels) as [
                      ArchitectureNodeGroup,
                      string,
                    ][]
                  ).map(([group, label]) => (
                    <span key={group} className={`arch-legend arch-${group}`}>
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <ArchitectureFlowCanvas
            nodes={filteredGraph.nodes}
            edges={filteredGraph.edges}
            selectedPath={selectedPath}
            traceNodePaths={trace.nodeIds}
            traceEdgeIds={trace.edgeIds}
            onNodeClick={setSelectedPath}
          />
        </div>

        <aside className="panel architecture-detail-panel p-4">
          {selectedNode ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="eyebrow">{groupLabels[selectedNode.group]}</p>
                  <h2 className="section-title mt-1">{selectedNode.label}</h2>
                </div>
                <span
                  className={`arch-legend arch-${selectedNode.group} whitespace-nowrap`}
                >
                  {selectedNode.exists ? "Present" : "Missing"}
                </span>
              </div>

              <p className="mt-3 rounded-2xl bg-slate-50 px-3 py-2 font-mono text-[11px] leading-5 text-slate-700">
                {selectedNode.path}
              </p>
              <p className="mt-3 text-sm leading-6 text-slate-600">
                {selectedNode.description}
              </p>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <DetailMetric
                  label="Incoming"
                  value={selectedNode.incomingCount.toString()}
                />
                <DetailMetric
                  label="Outgoing"
                  value={selectedNode.outgoingCount.toString()}
                />
                <DetailMetric
                  label="Bytes"
                  value={formatBytes(selectedNode.bytes)}
                />
                <DetailMetric
                  label="Updated"
                  value={formatDate(selectedNode.updatedAt)}
                />
              </div>

              <div className="mt-5 grid gap-4 md:grid-cols-2">
                <RelatedNodeList
                  title="Upstream chain"
                  nodes={related.upstream}
                  onSelect={setSelectedPath}
                />
                <RelatedNodeList
                  title="Downstream chain"
                  nodes={related.downstream}
                  onSelect={setSelectedPath}
                />
              </div>

              <div className="mt-5 border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="eyebrow">Preview</p>
                    <h3 className="mt-1 text-sm font-semibold text-slate-950">
                      {previewTitle(preview)}
                    </h3>
                  </div>
                  {previewLoading ? (
                    <span className="text-xs text-slate-500">Loading...</span>
                  ) : null}
                </div>
                <div className="mt-3">
                  <PreviewPane preview={preview} />
                </div>
              </div>
            </>
          ) : (
            <EmptyState
              title="No file selected"
              body="Choose a node in the diagram to inspect its role and preview."
            />
          )}
        </aside>
      </section>
    </div>
  );
}

function ArchitectureFlowCanvas({
  nodes,
  edges,
  selectedPath,
  traceNodePaths,
  traceEdgeIds,
  onNodeClick,
}: {
  nodes: ArchitectureNodeRecord[];
  edges: ArchitectureEdgeRecord[];
  selectedPath: string;
  traceNodePaths: Set<string>;
  traceEdgeIds: Set<string>;
  onNodeClick: (path: string) => void;
}) {
  const flowNodes = useMemo<Node<ArchitectureFlowData>[]>(() => {
    return nodes.map((node) => ({
      id: node.id,
      type: "architecture",
      position: {
        x: node.column * 330 + 40,
        y: node.row * 112 + 40,
      },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        label: node.label,
        path: node.path,
        group: node.group,
        description: node.description,
        exists: node.exists,
        selected: node.path === selectedPath,
        highlighted: !selectedPath || traceNodePaths.has(node.path),
        incomingCount: node.incomingCount,
        outgoingCount: node.outgoingCount,
      },
      draggable: false,
      selectable: false,
    }));
  }, [nodes, selectedPath, traceNodePaths]);

  const flowEdges = useMemo<Edge[]>(() => {
    return edges.map((edge) => {
      const active = !selectedPath || traceEdgeIds.has(edge.id);
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: "smoothstep",
        label: edge.label,
        animated: false,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: edgeColor(edge.type),
          width: active ? 20 : 16,
          height: active ? 20 : 16,
        },
        style: {
          stroke: edgeColor(edge.type),
          strokeWidth: active ? 3.1 : 1.35,
          opacity: active ? 0.98 : 0.2,
          strokeDasharray:
            edge.type === "powers" || edge.type === "routes" ? "10 6" : undefined,
        },
        labelStyle: {
          fill: active ? "#0f172a" : "#64748b",
          fontSize: active ? 11 : 10,
          fontWeight: 700,
        },
        labelBgPadding: [5, 2],
        labelBgBorderRadius: 999,
        labelBgStyle: {
          fill: active ? "rgba(255,255,255,0.96)" : "rgba(255,255,255,0.78)",
          fillOpacity: 1,
          stroke: active ? edgeColor(edge.type) : "rgba(203,213,225,0.9)",
          strokeWidth: active ? 1.25 : 0.8,
        },
        zIndex: active ? 10 : 0,
      };
    });
  }, [edges, selectedPath, traceEdgeIds]);

  return (
    <div className="h-[780px]">
      <ReactFlowProvider>
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.22}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          onNodeClick={(_event: ReactMouseEvent, node) => onNodeClick(node.id)}
          className="architecture-canvas"
        >
          <Background gap={20} size={1} color="#dbe6f6" />
          <MiniMap pannable zoomable />
          <Controls />
          <Panel
            position="top-left"
            className="rounded-2xl border border-slate-200 bg-white/92 px-3 py-2 text-[11px] leading-5 text-slate-600 shadow-sm backdrop-blur"
          >
            The map is staged left-to-right: source/config, pipeline scripts,
            derived data, server-side APIs, then rendered dashboard code. Clicking
            a node now highlights the full reachable chain in both directions.
          </Panel>
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  );
}

function ArchitectureNodeCard({
  data,
}: NodeProps<Node<ArchitectureFlowData>>) {
  return (
    <div
      className={`architecture-node arch-${data.group} ${
        data.selected ? "architecture-node-selected" : ""
      } ${data.highlighted ? "" : "architecture-node-dimmed"}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="architecture-handle"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="architecture-handle"
      />
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[12px] font-semibold leading-5 text-slate-950">
            {data.label}
          </div>
          <div className="mt-1 font-mono text-[10px] leading-4 text-slate-600">
            {data.path}
          </div>
        </div>
        <span className="rounded-full bg-white/85 px-2 py-0.5 text-[10px] font-medium text-slate-700">
          {data.exists ? "ok" : "missing"}
        </span>
      </div>
      <p className="mt-2 text-[11px] leading-5 text-slate-700">
        {data.description}
      </p>
      <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-medium text-slate-700">
        <span className="rounded-full bg-white/85 px-2 py-0.5">
          in {data.incomingCount}
        </span>
        <span className="rounded-full bg-white/85 px-2 py-0.5">
          out {data.outgoingCount}
        </span>
      </div>
    </div>
  );
}

function PreviewPane({
  preview,
}: {
  preview: ArchitecturePreviewPayload | null;
}) {
  if (!preview) {
    return (
      <EmptyState
        title="Preview not loaded"
        body="Select a file in the architecture graph to load its preview."
      />
    );
  }

  if (preview.rows?.length && preview.columns?.length) {
    return (
      <div className="preview-table-wrap">
        {preview.note ? (
          <p className="mb-2 text-xs text-slate-500">{preview.note}</p>
        ) : null}
        <table className="preview-table">
          <thead>
            <tr>
              {preview.columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row, index) => (
              <tr key={`${preview.path}:${index}`}>
                {preview.columns?.map((column) => (
                  <td key={`${preview.path}:${index}:${column}`}>
                    {String(row[column] ?? "")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (preview.text) {
    return (
      <div className="preview-code-wrap">
        {preview.note ? (
          <p className="mb-2 text-xs text-slate-500">{preview.note}</p>
        ) : null}
        <pre className="preview-code">
          <code>{preview.text}</code>
        </pre>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-600">
      {preview.note ?? "Preview unavailable for this file."}
    </div>
  );
}

function RelatedNodeList({
  title,
  nodes,
  onSelect,
}: {
  title: string;
  nodes: ArchitectureNodeRecord[];
  onSelect: (path: string) => void;
}) {
  return (
    <div>
      <p className="eyebrow">{title}</p>
      <div className="mt-2 space-y-2">
        {nodes.length ? (
          nodes.map((node) => (
            <button
              key={`${title}:${node.path}`}
              type="button"
              className="architecture-related-btn"
              onClick={() => onSelect(node.path)}
            >
              <span className="block text-left text-xs font-semibold text-slate-950">
                {node.label}
              </span>
              <span className="block text-left font-mono text-[10px] text-slate-600">
                {node.path}
              </span>
            </button>
          ))
        ) : (
          <p className="text-sm text-slate-500">None in the focused graph.</p>
        )}
      </div>
    </div>
  );
}

function ArchitectureStat({
  label,
  value,
  detail,
}: {
  label: string;
  value: number;
  detail: string;
}) {
  return (
    <div className="panel p-4">
      <p className="eyebrow">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-slate-950">{value}</p>
      <p className="mt-1 text-sm text-slate-500">{detail}</p>
    </div>
  );
}

function DetailMetric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
        {label}
      </p>
      <p className="mt-1 text-sm font-semibold text-slate-950">{value}</p>
    </div>
  );
}

function edgeColor(edgeType: ArchitectureEdgeRecord["type"]): string {
  switch (edgeType) {
    case "reads":
      return "#0f766e";
    case "writes":
      return "#b45309";
    case "feeds":
      return "#7c3aed";
    case "powers":
      return "#be185d";
    case "routes":
      return "#475569";
    default:
      return "#64748b";
  }
}

function previewTitle(preview: ArchitecturePreviewPayload | null): string {
  if (!preview) return "Select a file";
  switch (preview.previewMode) {
    case "code":
      return "Source code";
    case "table":
      return "Data sample";
    case "json":
      return "JSON payload";
    case "text":
      return "File contents";
    case "sqlite":
      return "SQLite schema sample";
    default:
      return "File preview";
  }
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatDate(value: string | null): string {
  if (!value) return "n/a";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function traceArchitectureGraph(
  selectedPath: string,
  edges: ArchitectureEdgeRecord[],
): {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
  upstreamIds: Set<string>;
  downstreamIds: Set<string>;
} {
  const incoming = new Map<string, ArchitectureEdgeRecord[]>();
  const outgoing = new Map<string, ArchitectureEdgeRecord[]>();
  for (const edge of edges) {
    const sourceEdges = outgoing.get(edge.source) ?? [];
    sourceEdges.push(edge);
    outgoing.set(edge.source, sourceEdges);

    const targetEdges = incoming.get(edge.target) ?? [];
    targetEdges.push(edge);
    incoming.set(edge.target, targetEdges);
  }

  const upstreamIds = new Set<string>();
  const downstreamIds = new Set<string>();
  const edgeIds = new Set<string>();
  const nodeIds = new Set<string>([selectedPath]);

  walkTrace(selectedPath, incoming, "source", upstreamIds, edgeIds, nodeIds);
  walkTrace(selectedPath, outgoing, "target", downstreamIds, edgeIds, nodeIds);

  return { nodeIds, edgeIds, upstreamIds, downstreamIds };
}

function walkTrace(
  start: string,
  adjacency: Map<string, ArchitectureEdgeRecord[]>,
  nextKey: "source" | "target",
  visitedNodes: Set<string>,
  visitedEdges: Set<string>,
  allNodes: Set<string>,
) {
  const queue = [start];
  const seen = new Set<string>([start]);
  while (queue.length) {
    const current = queue.shift();
    if (!current) continue;
    for (const edge of adjacency.get(current) ?? []) {
      visitedEdges.add(edge.id);
      const next = edge[nextKey];
      allNodes.add(next);
      if (next === start || seen.has(next)) continue;
      seen.add(next);
      visitedNodes.add(next);
      queue.push(next);
    }
  }
}
