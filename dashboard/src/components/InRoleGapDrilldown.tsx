"use client";

import { useEffect, useMemo, useState } from "react";
import type { GraphFocus } from "@/lib/viewModels";
import { useDashboardData } from "./DashboardDataProvider";
import { GraphWorkbench } from "./GraphWorkbench";
import { EmptyState, SearchCombobox, StatCard } from "./ui";

export function InRoleGapDrilldown({
  occupationUri,
  onOccupationChange,
}: {
  occupationUri: string;
  onOccupationChange: (occupationUri: string) => void;
}) {
  const { industry5Rows, industry5OnlyRows, graphModel, ensureGraphModel, modelLoading, industry5ScopeOnly } =
    useDashboardData();
  const [graphFocus, setGraphFocus] = useState<GraphFocus | null>(null);

  useEffect(() => {
    void ensureGraphModel();
  }, [ensureGraphModel]);

  const options = useMemo(() => {
    const rows = industry5ScopeOnly ? industry5OnlyRows : industry5Rows;
    return rows.map((row) => ({
      value: row.occupation_uri,
      label: row.occupation_label,
      meta: ["1", "true", "yes"].includes(row.industry5_pass.toLowerCase())
        ? "Industry 5.0"
        : "ESCO occupation",
    }));
  }, [industry5Rows, industry5OnlyRows, industry5ScopeOnly]);
  const selectedLabel = useMemo(
    () =>
      industry5Rows.find((row) => row.occupation_uri === occupationUri)
        ?.occupation_label ?? occupationUri,
    [industry5Rows, occupationUri],
  );
  const essentials = useMemo(() => {
    if (!graphModel || !occupationUri) return [];
    return [...graphModel.essentialsForOcc(occupationUri)]
      .map((uri) => ({
        uri,
        label: graphModel.skillLabels.get(uri) ?? uri,
        credentialClusters: graphModel.skillToCreds.get(uri)?.size ?? 0,
      }))
      .sort((a, b) => a.credentialClusters - b.credentialClusters || a.label.localeCompare(b.label));
  }, [graphModel, occupationUri]);
  const uncovered = essentials.filter((skill) => skill.credentialClusters === 0);
  const covered = essentials.length - uncovered.length;

  useEffect(() => {
    if (!occupationUri) return;
    setGraphFocus({
      key: `inrole:${occupationUri}`,
      title: selectedLabel,
      seeds: [occupationUri],
      emphasizeIds: [occupationUri],
      maxHops: 2,
      maxNodes: 120,
    });
  }, [occupationUri, selectedLabel]);

  return (
    <div className="space-y-5">
      <section className="grid gap-5 xl:grid-cols-[420px_minmax(0,1fr)]">
        <aside className="panel p-4">
          <p className="eyebrow">In-role gaps</p>
          <h2 className="section-title mt-1">Essential skills lacking coverage</h2>
          <p className="mt-2 text-sm text-slate-500">
            The essentials and credential matches model loads automatically when
            this view opens.
          </p>
          <div className="mt-4">
            <SearchCombobox
              label="Occupation"
              value={occupationUri}
              options={options}
              onChange={onOccupationChange}
              placeholder="Search occupations"
            />
          </div>
          <p className="mt-3 text-xs text-slate-500">
            {modelLoading ? "Loading essentials and matches..." : graphModel ? "Model loaded" : "Model not loaded"}
          </p>
        </aside>

        {occupationUri && graphModel ? (
          <div className="grid gap-4 md:grid-cols-3">
            <StatCard label="Essential skills" value={essentials.length} />
            <StatCard label="Covered" value={covered} />
            <StatCard label="Uncovered" value={uncovered.length} />
          </div>
        ) : (
          <EmptyState
            title="Choose an occupation"
            body="Search for an occupation to inspect its essential-skill credential coverage."
          />
        )}
      </section>

      {occupationUri && graphModel ? (
        <section className="panel p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="eyebrow">Occupation</p>
              <h2 className="section-title">{selectedLabel}</h2>
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                setGraphFocus({
                  key: `inrole:${occupationUri}:all`,
                  title: selectedLabel,
                  seeds: [occupationUri, ...uncovered.slice(0, 20).map((s) => s.uri)],
                  emphasizeIds: [occupationUri, ...uncovered.map((s) => s.uri)],
                  maxNodes: 140,
                })
              }
            >
              Show uncovered graph
            </button>
          </div>
          <div className="table-wrap max-h-[460px]">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Skill</th>
                  <th className="text-right">Credential clusters</th>
                  <th>Status</th>
                  <th>Graph</th>
                </tr>
              </thead>
              <tbody>
                {essentials.map((skill) => (
                  <tr key={skill.uri}>
                    <td>
                      <button
                        type="button"
                        className="link-cell"
                        onClick={() =>
                          setGraphFocus({
                            key: `skill:${skill.uri}`,
                            title: skill.label,
                            seeds: [skill.uri],
                            emphasizeIds: [skill.uri],
                          })
                        }
                      >
                        {skill.label}
                      </button>
                    </td>
                    <td className="text-right tabular-nums">
                      {skill.credentialClusters}
                    </td>
                    <td>
                      {skill.credentialClusters === 0 ? (
                        <span className="status-bad">Uncovered</span>
                      ) : (
                        <span className="status-good">Covered</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() =>
                          setGraphFocus({
                            key: `skill:${skill.uri}`,
                            title: skill.label,
                            seeds: [skill.uri],
                            emphasizeIds: [skill.uri],
                          })
                        }
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <GraphWorkbench
        focus={graphFocus}
        title="In-role evidence graph"
        subtitle="Occupation and uncovered-skill neighborhoods appear after an occupation is selected."
      />
    </div>
  );
}
