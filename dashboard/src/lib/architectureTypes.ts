export type ArchitectureNodeGroup =
  | "source-data"
  | "processed-data"
  | "serving"
  | "config"
  | "pipeline"
  | "dashboard";

export type ArchitectureEdgeType =
  | "reads"
  | "writes"
  | "feeds"
  | "powers"
  | "routes";

export type ArchitectureNodeRecord = {
  id: string;
  path: string;
  label: string;
  group: ArchitectureNodeGroup;
  column: number;
  row: number;
  description: string;
  exists: boolean;
  bytes: number;
  updatedAt: string | null;
  incomingCount: number;
  outgoingCount: number;
};

export type ArchitectureEdgeRecord = {
  id: string;
  source: string;
  target: string;
  type: ArchitectureEdgeType;
  label: string;
};

export type ArchitectureGraphPayload = {
  generatedAt: string;
  snapshotDir: string | null;
  nodes: ArchitectureNodeRecord[];
  edges: ArchitectureEdgeRecord[];
  stats: {
    nodeCount: number;
    edgeCount: number;
    dataNodeCount: number;
    codeNodeCount: number;
  };
};

export type ArchitecturePreviewMode =
  | "code"
  | "table"
  | "json"
  | "text"
  | "sqlite"
  | "binary";

export type ArchitecturePreviewPayload = {
  path: string;
  exists: boolean;
  bytes: number;
  updatedAt: string | null;
  previewMode: ArchitecturePreviewMode;
  language?: string;
  text?: string;
  columns?: string[];
  rows?: Record<string, string>[];
  note?: string;
};
