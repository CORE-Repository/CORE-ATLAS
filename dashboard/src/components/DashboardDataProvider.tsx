"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { GraphModel } from "@/lib/graphModel";
import type {
  CsvRow,
  GraphBootstrapPayload,
  GraphCoveragePayload,
  GraphNetworkPayload,
  GraphTableDescriptor,
  Industry5Row,
  ManifestFile,
  OverlayPayload,
  ProfilePayload,
} from "@/lib/types";
import type {
  DashboardSummary,
  DatasetDescriptor,
  GapRankingRow,
} from "@/lib/viewModels";

type DashboardData = {
  loading: boolean;
  loadError: string | null;
  summary: DashboardSummary | null;
  datasets: DatasetDescriptor[];
  graphTables: GraphTableDescriptor[];
  graphCoverage: GraphCoveragePayload | null;
  graphBootstrap: GraphBootstrapPayload | null;
  graphNetwork: GraphNetworkPayload | null;
  ensureGraphNetwork: () => Promise<GraphNetworkPayload>;

  manifest: ManifestFile | null;
  overlay: OverlayPayload | null;
  profiles: ProfilePayload[];
  graphModel: GraphModel | null;
  modelLoading: boolean;
  industry5Rows: Industry5Row[];
  industry5OnlyRows: Industry5Row[];
  industry5PassUris: Set<string>;
  industry5ScopeOnly: boolean;
  setIndustry5ScopeOnly: (value: boolean) => void;
  coverageRows: CsvRow[];
  supplyVsDemandRows: CsvRow[];
  demandGapRows: GapRankingRow[];
  coverageGapRows: GapRankingRow[];
  ensureGraphModel: () => Promise<GraphModel>;
};

const DashboardDataContext = createContext<DashboardData | null>(null);

export function DashboardDataProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [graphBootstrap, setGraphBootstrap] = useState<GraphBootstrapPayload | null>(null);
  const [graphNetwork, setGraphNetwork] = useState<GraphNetworkPayload | null>(null);
  const [modelLoading, setModelLoading] = useState(false);
  const [industry5ScopeOnly, setIndustry5ScopeOnly] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        const response = await fetch("/api/graph/bootstrap");
        if (!response.ok) {
          throw new Error(`Graph bootstrap request failed (${response.status})`);
        }
        const payload = (await response.json()) as GraphBootstrapPayload;
        if (!cancelled) setGraphBootstrap(payload);
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : String(error));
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

  const ensureGraphNetwork = useCallback(async () => {
    if (graphNetwork) return graphNetwork;
    setModelLoading(true);
    try {
      const response = await fetch("/api/graph/network");
      if (!response.ok) {
        throw new Error(`Graph network request failed (${response.status})`);
      }
      const payload = (await response.json()) as GraphNetworkPayload;
      setGraphNetwork(payload);
      return payload;
    } finally {
      setModelLoading(false);
    }
  }, [graphNetwork]);

  const summary = useMemo<DashboardSummary | null>(() => {
    if (!graphBootstrap) return null;
    return {
      snapshotDir: "fully-mapped-graph",
      syncedAt: graphBootstrap.summary.generatedAt,
      datasetCount: graphBootstrap.summary.datasetCount,
      totalBytes: graphBootstrap.summary.totalBytes,
      overlayCounts: {
        occupations:
          graphBootstrap.summary.industry5OccupationCount ??
          graphBootstrap.summary.occupationCount,
        credentials: graphBootstrap.summary.microcredentialCount,
        skills: graphBootstrap.summary.skillCount,
        postings:
          graphBootstrap.summary.strictJobPostingCount ??
          graphBootstrap.summary.jobPostingCount,
        edges: graphBootstrap.summary.edgeCount,
      },
      profileCount: graphBootstrap.summary.profileCount,
    };
  }, [graphBootstrap]);

  const datasets = useMemo<DatasetDescriptor[]>(
    () =>
      (graphBootstrap?.tables ?? []).map((table) => ({
        name: table.name,
        bytes: table.rowCount,
        source: "graph.sqlite",
        category: "Dashboard",
        description: table.description,
      })),
    [graphBootstrap],
  );

  const ensureGraphModel = useCallback(async () => new GraphModel(), []);

  const value = useMemo<DashboardData>(
    () => ({
      loading,
      loadError,
      summary,
      datasets,
      graphTables: graphBootstrap?.tables ?? [],
      graphCoverage: graphBootstrap?.coverage ?? null,
      graphBootstrap,
      graphNetwork,
      ensureGraphNetwork,

      manifest: null,
      overlay: null,
      profiles: [],
      graphModel: null,
      modelLoading,
      industry5Rows: [],
      industry5OnlyRows: [],
      industry5PassUris: new Set(),
      industry5ScopeOnly,
      setIndustry5ScopeOnly,
      coverageRows: [],
      supplyVsDemandRows: [],
      demandGapRows: [],
      coverageGapRows: [],
      ensureGraphModel,
    }),
    [
      loading,
      loadError,
      summary,
      datasets,
      graphBootstrap,
      graphNetwork,
      ensureGraphNetwork,
      modelLoading,
      industry5ScopeOnly,
      ensureGraphModel,
    ],
  );

  return (
    <DashboardDataContext.Provider value={value}>
      {children}
    </DashboardDataContext.Provider>
  );
}

export function useDashboardData(): DashboardData {
  const ctx = useContext(DashboardDataContext);
  if (!ctx) {
    throw new Error("useDashboardData must be used within DashboardDataProvider");
  }
  return ctx;
}
