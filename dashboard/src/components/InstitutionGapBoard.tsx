"use client";

import { useMemo, useState } from "react";
import {
  buildCoverageGapRows,
  type GapRankingRow,
  type GraphFocus,
} from "@/lib/viewModels";
import { useDashboardData } from "./DashboardDataProvider";
import { GraphWorkbench } from "./GraphWorkbench";
import { SegmentedControl } from "./ui";

type SortMode = "severity" | "demand" | "coverage";

export function InstitutionGapBoard() {
  const { coverageRows, industry5Rows, demandGapRows, industry5ScopeOnly } =
    useDashboardData();
  const [sortMode, setSortMode] = useState<SortMode>("severity");
  const [graphFocus, setGraphFocus] = useState<GraphFocus | null>(null);

  const coverage = useMemo(
    () => buildCoverageGapRows(coverageRows, industry5Rows, industry5ScopeOnly),
    [coverageRows, industry5Rows, industry5ScopeOnly],
  );
  const demandRows = useMemo(() => {
    const rows = demandGapRows.slice();
    if (sortMode === "demand") {
      rows.sort((a, b) => (b.demandCount ?? 0) - (a.demandCount ?? 0));
    }
    return rows;
  }, [demandGapRows, sortMode]);

  return (
    <div className="space-y-5">
      <section className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="eyebrow">Institution gaps</p>
            <h2 className="section-title mt-1">Credential supply gaps at scale</h2>
            <p className="mt-2 max-w-3xl text-sm text-slate-500">
              Tables are the primary surface here. Graph actions open a focused
              neighborhood only when you need evidence for a specific skill or
              occupation. Narrow occupation coverage with the Industry 5.0 scope
              toggle in the header.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <SegmentedControl
              label="Sort"
              value={sortMode}
              onChange={setSortMode}
              options={[
                { value: "severity", label: "Severity" },
                { value: "demand", label: "Demand" },
                { value: "coverage", label: "Coverage" },
              ]}
            />
          </div>
        </div>
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        <GapTable
          title="Lowest occupation coverage"
          rows={
            sortMode === "coverage"
              ? coverage.slice().sort((a, b) => (a.coveragePct ?? 0) - (b.coveragePct ?? 0))
              : coverage
          }
          columns="coverage"
          onOpen={(row) =>
            row.uri &&
            setGraphFocus({
              key: `occupation:${row.uri}`,
              title: row.label,
              seeds: [row.uri],
              emphasizeIds: [row.uri],
              maxNodes: 120,
            })
          }
        />
        <GapTable
          title="Highest skill demand gaps"
          rows={demandRows}
          columns="demand"
          onOpen={(row) =>
            row.uri &&
            setGraphFocus({
              key: `skill:${row.uri}`,
              title: row.label,
              seeds: [row.uri],
              emphasizeIds: [row.uri],
              maxNodes: 120,
            })
          }
        />
      </section>

      <GraphWorkbench
        focus={graphFocus}
        title="Gap evidence graph"
        subtitle="Open a row above to inspect its local ESCO and credential context."
      />
    </div>
  );
}

function GapTable({
  title,
  rows,
  columns,
  onOpen,
}: {
  title: string;
  rows: GapRankingRow[];
  columns: "coverage" | "demand";
  onOpen: (row: GapRankingRow) => void;
}) {
  return (
    <div className="panel p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="section-title">{title}</h3>
        <span className="metric-pill">{rows.length} rows</span>
      </div>
      <div className="table-wrap max-h-[520px]">
        <table className="data-table">
          <thead>
            <tr>
              <th>{columns === "coverage" ? "Occupation" : "Skill"}</th>
              {columns === "coverage" ? (
                <>
                  <th className="text-right">Coverage</th>
                  <th className="text-right">Covered</th>
                </>
              ) : (
                <>
                  <th className="text-right">Demand</th>
                  <th className="text-right">Supply</th>
                </>
              )}
              <th>Graph</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 120).map((row) => (
              <tr key={row.id}>
                <td>
                  <button
                    type="button"
                    className="link-cell"
                    onClick={() => onOpen(row)}
                  >
                    {row.label}
                  </button>
                </td>
                {columns === "coverage" ? (
                  <>
                    <td className="text-right tabular-nums">
                      {row.coveragePct?.toFixed(1)}%
                    </td>
                    <td className="text-right tabular-nums">
                      {row.coveredSkillCount}/{row.essentialSkillCount}
                    </td>
                  </>
                ) : (
                  <>
                    <td className="text-right tabular-nums">{row.demandCount}</td>
                    <td className="text-right tabular-nums">{row.supplyCount}</td>
                  </>
                )}
                <td>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => onOpen(row)}
                  >
                    Open
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
