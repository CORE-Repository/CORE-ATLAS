"use client";

import { formatBytes, formatDateTime, type ViewKey } from "@/lib/viewModels";
import { useDashboardData } from "./DashboardDataProvider";

const views: { key: ViewKey; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "catalog", label: "Data catalog" },
  { key: "graph", label: "Graph" },
  { key: "architecture", label: "Architecture" },
];

export function AppShell({
  view,
  onViewChange,
  children,
}: {
  view: ViewKey;
  onViewChange: (view: ViewKey) => void;
  children: React.ReactNode;
}) {
  const { loading, loadError, summary } = useDashboardData();
  const activeView = views.find((item) => item.key === view);

  if (loading && !loadError) {
    return (
      <div className="grid min-h-screen place-items-center px-4">
        <div className="panel max-w-md p-6 text-sm text-slate-600">
          Loading dashboard datasets...
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen px-4 py-10">
        <div className="panel mx-auto max-w-xl p-6">
          <h1 className="text-lg font-semibold text-amber-950">Data not ready</h1>
          <p className="mt-2 text-sm text-amber-800">{loadError}</p>
          <p className="mt-4 rounded bg-amber-50 p-3 font-mono text-sm text-amber-950">
            python3 -m pipeline.fully_mapped_graph run --source-root
            {" "}
            data/origin-source-data --graph-root data/fully-mapped-graph
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-shell min-h-screen text-slate-900">
      <header className="px-4 pt-4">
        <div className="mx-auto max-w-[1800px]">
          <div className="hero-panel p-5 md:p-6">
            <div className="flex flex-col gap-6 xl:flex-row xl:items-start xl:justify-between">
              <div className="max-w-3xl">
                <p className="eyebrow">Paper graph</p>
                <h1 className="hero-title mt-2">Fully mapped ESCO graph dashboard</h1>
                <p className="hero-subtitle mt-3">
                  One canonical graph mart, one graph export, and four routes to
                  inspect the paper dataset without the old research-workbench sprawl.
                </p>
                {summary ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <span className="metric-pill">
                      {summary.snapshotDir}
                    </span>
                    <span className="metric-pill">
                      Built {formatDateTime(summary.syncedAt)}
                    </span>
                    <span className="metric-pill">
                      {summary.datasetCount} datasets · {formatBytes(summary.totalBytes)}
                    </span>
                  </div>
                ) : null}
              </div>

              {summary ? (
                <div className="glass-grid w-full xl:max-w-xl">
                  <div className="glass-stat">
                    <span className="eyebrow">Active view</span>
                    <strong>{activeView?.label ?? "Overview"}</strong>
                    <span className="glass-detail">
                      Graph-first paper inspection workflow.
                    </span>
                  </div>
                  <div className="glass-stat">
                    <span className="eyebrow">Canonical graph</span>
                    <strong>{summary.overlayCounts.occupations} occupations</strong>
                    <span className="glass-detail">
                      {summary.overlayCounts.credentials} microcredentials ·{" "}
                      {summary.overlayCounts.edges} edges
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

          </div>
        </div>
      </header>
      <div className="sticky top-3 z-20 px-4 pt-3">
        <div className="mx-auto max-w-[1800px]">
          <div className="nav-rail panel px-3 py-2">
            <nav
              className="flex gap-2 overflow-x-auto pb-1"
              aria-label="Dashboard views"
            >
              {views.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`nav-tab ${view === item.key ? "nav-tab-active" : ""}`}
                  onClick={() => onViewChange(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </div>
        </div>
      </div>
      <main className="mx-auto max-w-[1800px] px-4 pb-8 pt-5">{children}</main>
    </div>
  );
}
