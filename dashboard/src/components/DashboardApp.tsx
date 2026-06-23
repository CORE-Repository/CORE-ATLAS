"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "./AppShell";
import { ArchitectureWorkbench } from "./ArchitectureWorkbench";
import { DashboardDataProvider } from "./DashboardDataProvider";
import { DataCatalog } from "./DataCatalog";
import { GraphExplorer } from "./GraphExplorer";
import { Overview } from "./Overview";
import type { ViewKey } from "@/lib/viewModels";

const validViews: ViewKey[] = [
  "overview",
  "catalog",
  "graph",
  "architecture",
];

export default function DashboardApp() {
  return (
    <DashboardDataProvider>
      <DashboardAppInner />
    </DashboardDataProvider>
  );
}

function DashboardAppInner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawView = searchParams.get("view") as ViewKey | null;
  const view = rawView && validViews.includes(rawView) ? rawView : "overview";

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

  const setView = useCallback(
    (nextView: ViewKey) => updateQuery({ view: nextView }),
    [updateQuery],
  );

  return (
    <AppShell view={view} onViewChange={setView}>
      {view === "overview" ? (
        <Overview onViewChange={setView} />
      ) : null}
      {view === "catalog" ? (
        <DataCatalog
          dataset={searchParams.get("table") ?? ""}
          onDatasetChange={(table) => updateQuery({ table })}
        />
      ) : null}
      {view === "graph" ? (
        <GraphExplorer
          focusUri={searchParams.get("focus") ?? searchParams.get("profile") ?? ""}
        />
      ) : null}
      {view === "architecture" ? <ArchitectureWorkbench /> : null}
    </AppShell>
  );
}
