"use client";

import { useMemo, useState } from "react";
import { GraphModel } from "@/lib/graphModel";
import { computeTransitionPlan, type TransitionResult } from "@/lib/transitionPath";
import {
  rationalizeResponseSchema,
  type RationalizeResponse,
} from "@/lib/transitionRationalize";
import {
  buildTransitionPlanSummary,
  type GraphFocus,
  type TransitionPlanSummary,
} from "@/lib/viewModels";
import { useDashboardData } from "./DashboardDataProvider";
import { GraphWorkbench } from "./GraphWorkbench";
import { EmptyState, SearchCombobox, StatCard } from "./ui";

export function TransitionPlanner({
  fromOcc,
  toOcc,
  onTransitionChange,
}: {
  fromOcc: string;
  toOcc: string;
  onTransitionChange: (fromOcc: string, toOcc: string) => void;
}) {
  const { industry5Rows, industry5OnlyRows, ensureGraphModel, modelLoading, industry5ScopeOnly } =
    useDashboardData();
  const [result, setResult] = useState<TransitionResult | null>(null);
  const [planSummary, setPlanSummary] = useState<TransitionPlanSummary | null>(
    null,
  );
  const [graphFocus, setGraphFocus] = useState<GraphFocus | null>(null);
  const [rationalize, setRationalize] = useState<RationalizeResponse | null>(
    null,
  );
  const [rationalizeLoading, setRationalizeLoading] = useState(false);
  const [rationalizeError, setRationalizeError] = useState<string | null>(null);

  const labelByUri = useMemo(() => {
    const m = new Map<string, string>();
    for (const row of industry5Rows) m.set(row.occupation_uri, row.occupation_label);
    return m;
  }, [industry5Rows]);
  const occOptions = useMemo(() => {
    const rows = industry5ScopeOnly ? industry5OnlyRows : industry5Rows;
    return rows.map((row) => ({
      value: row.occupation_uri,
      label: row.occupation_label,
      meta: industry5ScopeOnly
        ? "Industry 5.0"
        : ["1", "true", "yes"].includes(row.industry5_pass.toLowerCase())
          ? "Industry 5.0"
          : "ESCO",
    }));
  }, [industry5Rows, industry5OnlyRows, industry5ScopeOnly]);

  async function compute() {
    if (!fromOcc || !toOcc) return;
    const model = await ensureGraphModel();
    setRationalize(null);
    setRationalizeError(null);
    const next = computeTransitionPlan(model, fromOcc, toOcc);
    setResult(next);
    const fromLabel = labelByUri.get(fromOcc) ?? model.occLabels.get(fromOcc) ?? fromOcc;
    const toLabel = labelByUri.get(toOcc) ?? model.occLabels.get(toOcc) ?? toOcc;
    setPlanSummary(
      buildTransitionPlanSummary(fromOcc, fromLabel, toOcc, toLabel, next),
    );
    const credSeeds = next.credentialSteps.map((s) => GraphModel.credId(s.clusterId));
    const skillSeeds = [
      ...next.skillJourneyOrder.slice(0, 24),
      ...next.uncoveredSkills.slice(0, 12).map((s) => s.uri),
    ];
    setGraphFocus({
      key: `transition:${fromOcc}:${toOcc}`,
      title: `${fromLabel} to ${toLabel}`,
      seeds: [...new Set([fromOcc, toOcc, ...skillSeeds, ...credSeeds])],
      emphasizeIds: [...new Set([fromOcc, toOcc, ...skillSeeds, ...credSeeds])],
      maxHops: 2,
      maxNodes: 140,
      transitionPlan: { fromOccUri: fromOcc, toOccUri: toOcc, result: next },
    });
  }

  async function runRationalize() {
    if (!result) return;
    const model = await ensureGraphModel();
    const fromLabel =
      labelByUri.get(fromOcc) ?? model.occLabels.get(fromOcc) ?? fromOcc;
    const toLabel = labelByUri.get(toOcc) ?? model.occLabels.get(toOcc) ?? toOcc;
    setRationalizeLoading(true);
    setRationalizeError(null);
    try {
      const res = await fetch("/api/transition-rationalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromLabel,
          toLabel,
          skillJourney: result.missingSkills.map((s) => ({
            uri: s.uri,
            label: s.label,
            hopsFromSource: s.hopsFromSource,
          })),
          credentialSteps: result.credentialSteps.map((s) => ({
            clusterId: s.clusterId,
            label: s.label,
            covers: s.covers.map((uri) => ({
              uri,
              label: model.skillLabels.get(uri) ?? uri,
            })),
          })),
          uncoveredLabels: result.uncoveredSkills.map((s) => s.label),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        detail?: string;
        [k: string]: unknown;
      };
      if (!res.ok) {
        const msg = typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
        const extra = typeof data.detail === "string" ? `: ${data.detail.slice(0, 400)}` : "";
        throw new Error(msg + extra);
      }
      const parsed = rationalizeResponseSchema.safeParse(data);
      if (!parsed.success) {
        throw new Error("LLM returned JSON that did not match the expected schema.");
      }
      setRationalize(parsed.data);
    } catch (e) {
      setRationalizeError(e instanceof Error ? e.message : String(e));
      setRationalize(null);
    } finally {
      setRationalizeLoading(false);
    }
  }

  const annotationByCluster = useMemo(() => {
    if (!rationalize) return new Map<string, RationalizeResponse["stepAnnotations"][number]>();
    const m = new Map<string, RationalizeResponse["stepAnnotations"][number]>();
    for (const a of rationalize.stepAnnotations) {
      m.set(a.credentialClusterId, a);
    }
    return m;
  }, [rationalize]);

  return (
    <div className="space-y-5">
      <section className="grid gap-5 xl:grid-cols-[420px_minmax(0,1fr)]">
        <aside className="panel p-4">
          <p className="eyebrow">Career transition</p>
          <h2 className="section-title mt-1">Occupation A to B</h2>
          <p className="mt-2 text-sm text-slate-500">
            Skill journey orders gaps by BFS distance in the ESCO skill co-occurrence
            graph; credentials use greedy set cover, then journey proximity ordering.
            Use “Rationalize” for an LLM narrative review (needs API key on server).
          </p>
          <div className="mt-4 space-y-4">
            <SearchCombobox
              label="From occupation"
              value={fromOcc}
              options={occOptions}
              onChange={(value) => onTransitionChange(value, toOcc)}
              placeholder="Search source occupation"
            />
            <SearchCombobox
              label="To occupation"
              value={toOcc}
              options={occOptions}
              onChange={(value) => onTransitionChange(fromOcc, value)}
              placeholder="Search target occupation"
            />
            <button
              type="button"
              className="btn-primary w-full"
              disabled={!fromOcc || !toOcc || modelLoading}
              onClick={() => void compute()}
            >
              {modelLoading ? "Loading graph model..." : "Compute transition plan"}
            </button>
          </div>
        </aside>

        <div className="space-y-4">
          {planSummary ? (
            <>
              <div className="grid gap-4 md:grid-cols-3">
                <StatCard
                  label="Missing skills"
                  value={planSummary.missingSkillCount}
                  detail="Target essentials not already covered by source"
                />
                <StatCard
                  label="Credential steps"
                  value={planSummary.credentialStepCount}
                  detail="Set cover, sorted by skill proximity"
                />
                <StatCard
                  label="Uncovered skills"
                  value={planSummary.uncoveredSkillCount}
                  detail="No mapped credential in snapshot"
                />
              </div>
              <div className="panel p-4">
                <p className="eyebrow">Metric</p>
                <p className="mt-2 text-sm text-slate-600">
                  {planSummary.metricLabel}
                </p>
                <button
                  type="button"
                  className="btn-secondary mt-3"
                  disabled={!result || rationalizeLoading}
                  onClick={() => void runRationalize()}
                >
                  {rationalizeLoading
                    ? "Rationalizing…"
                    : "Rationalize journey (LLM)"}
                </button>
                {rationalizeError ? (
                  <p className="mt-2 text-sm text-red-600">{rationalizeError}</p>
                ) : null}
              </div>
            </>
          ) : (
            <EmptyState
              title="No transition computed"
              body={
                industry5ScopeOnly
                  ? "Choose two Industry 5.0 occupations and compute a plan."
                  : "Choose two ESCO occupations and compute a plan."
              }
            />
          )}
        </div>
      </section>

      {result ? (
        <section className="space-y-5">
          {rationalize ? (
            <div className="panel p-4">
              <h2 className="section-title">LLM journey review</h2>
              <p className="mt-2 text-sm text-slate-700">{rationalize.overview}</p>
              <p className="mt-3 text-sm text-slate-600">{rationalize.journeySummary}</p>
              {rationalize.irrelevantSkillLabels.length ? (
                <p className="mt-3 text-xs text-amber-800">
                  Possibly irrelevant gap skills:{" "}
                  {rationalize.irrelevantSkillLabels.join(", ")}
                </p>
              ) : null}
              {rationalize.caveats.length ? (
                <ul className="mt-2 list-inside list-disc text-xs text-slate-600">
                  {rationalize.caveats.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          <div className="grid gap-5 xl:grid-cols-2">
            <div className="panel p-4">
              <h2 className="section-title">Credential coverage</h2>
              <div className="mt-3 space-y-2">
                {result.credentialSteps.map((step, index) => {
                  const ann = annotationByCluster.get(step.clusterId);
                  const lowConfidence = ann && ann.keep === false;
                  return (
                <button
                  key={`${step.clusterId}-${index}`}
                  type="button"
                  className={`w-full rounded-md border p-3 text-left hover:border-blue-300 hover:bg-blue-50 ${
                    lowConfidence
                      ? "border-amber-300 bg-amber-50/50"
                      : "border-slate-200 bg-white"
                  }`}
                  onClick={() =>
                    setGraphFocus({
                      key: `credential:${step.clusterId}`,
                      title: step.label,
                      seeds: [GraphModel.credId(step.clusterId)],
                      emphasizeIds: [GraphModel.credId(step.clusterId), ...step.covers],
                    })
                  }
                >
                  <span className="metric-pill">{index + 1}</span>
                  <span className="ml-2 font-medium text-slate-950">
                    {step.label}
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">
                    Journey rank {step.journeyRank}; covers {step.covers.length}{" "}
                    missing skill(s)
                    {lowConfidence ? " · LLM flagged review" : ""}
                  </span>
                  {ann ? (
                    <span className="mt-1 block text-xs text-slate-600">
                      {ann.rationale}
                    </span>
                  ) : null}
                </button>
                  );
                })}
              </div>
            </div>
            <div className="panel p-4">
              <h2 className="section-title">Missing skills (journey order)</h2>
              <p className="mt-1 text-xs text-slate-500">
                Hops from source essentials via shared ESCO occupations (∅ = no
                path).
              </p>
              <div className="table-wrap mt-3 max-h-[380px]">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Skill</th>
                      <th className="text-right">Hops</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.missingSkills.slice(0, 80).map((skill, i) => {
                      const uncovered = result.uncoveredSkills.some(
                        (s) => s.uri === skill.uri,
                      );
                      const irrelevant =
                        rationalize?.irrelevantSkillLabels.includes(skill.label);
                      return (
                        <tr
                          key={skill.uri}
                          className={irrelevant ? "bg-amber-50/80" : undefined}
                        >
                          <td className="tabular-nums text-slate-500">{i + 1}</td>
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
                          <td className="text-right tabular-nums text-slate-600">
                            {skill.hopsFromSource ?? "—"}
                          </td>
                          <td>
                            {uncovered
                              ? "No mapped credential"
                              : irrelevant
                                ? "Covered · LLM: check relevance"
                                : "Covered"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <GraphWorkbench
        focus={graphFocus}
        title="Transition graph evidence"
        subtitle="Run a transition calculation to focus the graph on the relevant occupations, missing skills, and credentials."
      />
    </div>
  );
}
