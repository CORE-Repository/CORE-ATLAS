"use client";

import type { ViewKey } from "@/lib/viewModels";
import { formatBytes, formatDateTime } from "@/lib/viewModels";
import { useDashboardData } from "./DashboardDataProvider";
import { EmptyState, StatCard } from "./ui";

export function Overview({
  onViewChange,
}: {
  onViewChange: (view: ViewKey) => void;
}) {
  const { summary, graphBootstrap, graphCoverage, graphTables } = useDashboardData();

  if (!summary || !graphCoverage) {
    return (
      <EmptyState
        title="Graph bootstrap unavailable"
        body="Run the fully mapped graph pipeline to populate the dashboard."
      />
    );
  }

  const strictJobCount =
    graphCoverage.job_postings.eligibleEntities ?? summary.overlayCounts.postings;
  const totalJobOccurrences =
    graphBootstrap?.summary.jobPostingOccurrenceCount ?? graphCoverage.job_postings.total;
  const strictJobOccurrences =
    graphBootstrap?.summary.strictJobPostingOccurrenceCount ?? strictJobCount;
  const strictStemJobs = graphBootstrap?.summary.strictStemJobPostingCount ?? 0;
  const strictStemOccurrences =
    graphBootstrap?.summary.strictStemJobPostingOccurrenceCount ?? strictStemJobs;
  const strictNonStemJobs = graphBootstrap?.summary.strictNonStemJobPostingCount ?? 0;
  const strictNonStemOccurrences =
    graphBootstrap?.summary.strictNonStemJobPostingOccurrenceCount ?? strictNonStemJobs;
  const strictReviewJobs = graphBootstrap?.summary.strictReviewJobPostingCount ?? 0;
  const strictReviewOccurrences =
    graphBootstrap?.summary.strictReviewJobPostingOccurrenceCount ?? strictReviewJobs;
  const strictJobSharePct =
    graphCoverage.job_postings.total > 0
      ? Math.round((strictJobCount / graphCoverage.job_postings.total) * 1000) / 10
      : 0;
  const strictStemSharePct =
    strictJobCount > 0 ? Math.round((strictStemJobs / strictJobCount) * 1000) / 10 : 0;
  const strictNonStemSharePct =
    strictJobCount > 0 ? Math.round((strictNonStemJobs / strictJobCount) * 1000) / 10 : 0;
  const reachedOccupationCount =
    graphCoverage.esco.industry5Occupations ?? summary.overlayCounts.occupations;

  return (
    <div className="space-y-5">
      <section className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.95fr)]">
        <div className="hero-panel p-5 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <p className="eyebrow">Canonical graph</p>
              <h2 className="section-title mt-2 text-[1.65rem] leading-tight">
                Trace people, jobs, microcredentials, occupations, and skills from
                one strict Industry 5.0 graph instead of a pile of intermediate artifacts.
              </h2>
              <p className="mt-3 text-sm leading-6 text-slate-600">
                The rebuilt pipeline reads only
                {" "}
                <code>data/origin-source-data</code>
                {" "}
                and writes only
                {" "}
                <code>data/fully-mapped-graph</code>
                . The dashboard now reads that canonical output directly, and the
                LLM job mapping scope is limited to the strict Industry 5.0 pass set:
                {" "}
                <strong>{strictJobCount.toLocaleString()}</strong>
                {" "}
                of
                {" "}
                <strong>{graphCoverage.job_postings.total.toLocaleString()}</strong>
                {" "}
                canonical job postings
                {" "}
                ({strictJobSharePct.toFixed(1)}%)
                . Across the full staged corpus that is
                {" "}
                <strong>{graphCoverage.job_postings.total.toLocaleString()}</strong>
                {" "}
                unique canonical postings representing
                {" "}
                <strong>{totalJobOccurrences.toLocaleString()}</strong>
                {" "}
                total source occurrences before dedupe. The strict Industry 5.0 slice splits into
                {" "}
                <strong>{strictStemJobs.toLocaleString()}</strong>
                {" "}
                STEM,
                {" "}
                <strong>{strictNonStemJobs.toLocaleString()}</strong>
                {" "}
                Non-STEM, and
                {" "}
                <strong>{strictReviewJobs.toLocaleString()}</strong>
                {" "}
                review-labeled roles.
              </p>
            </div>
            <div className="glass-grid min-w-[280px] flex-1">
              <div className="glass-stat">
                <span className="eyebrow">Graph build</span>
                <strong>{formatDateTime(summary.syncedAt)}</strong>
                <span className="glass-detail">{summary.snapshotDir}</span>
              </div>
              <div className="glass-stat">
                <span className="eyebrow">Artifacts</span>
                <strong>{summary.datasetCount}</strong>
                <span className="glass-detail">
                  {formatBytes(summary.totalBytes)} in canonical outputs
                </span>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              className="btn-primary"
              onClick={() => onViewChange("graph")}
            >
              Open graph
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onViewChange("catalog")}
            >
              Inspect tables
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onViewChange("architecture")}
            >
              Trace architecture
            </button>
          </div>
        </div>

        <div className="panel p-5">
          <p className="eyebrow">Coverage</p>
          <h2 className="section-title mt-1">LLM mapping progress</h2>
          <div className="mt-4 space-y-3 text-sm text-slate-600">
            <CoverageCard
              label="Profiles"
              processed={graphCoverage.profiles.processedEntities}
              total={graphCoverage.profiles.total}
              matchedLabel="Occupation matched"
              matched={graphCoverage.profiles.occupationMatchedEntities}
              matchedBase={graphCoverage.profiles.processedEntities}
              phraseLabel="Skill phrases matched"
              phraseMatched={graphCoverage.profiles.mappedSkillPhrases}
              phraseTotal={graphCoverage.profiles.skillPhrases}
            />
            <CoverageCard
              label="Strict I5 job postings"
              processed={graphCoverage.job_postings.processedEntities}
              total={graphCoverage.job_postings.total}
              processedTotal={
                graphCoverage.job_postings.eligibleEntities ?? graphCoverage.job_postings.total
              }
              matchedLabel="Occupation matched"
              matched={graphCoverage.job_postings.occupationMatchedEntities}
              matchedBase={graphCoverage.job_postings.processedEntities}
              phraseLabel="Skill phrases matched"
              phraseMatched={graphCoverage.job_postings.mappedSkillPhrases}
              phraseTotal={graphCoverage.job_postings.skillPhrases}
              contextNote={
                graphCoverage.job_postings.eligibleEntities != null
                  ? `${graphCoverage.job_postings.eligibleEntities.toLocaleString()} strict Industry 5.0 postings from ${graphCoverage.job_postings.total.toLocaleString()} unique staged rows (${totalJobOccurrences.toLocaleString()} total source occurrences before dedupe). Strict I5 mix: ${strictStemJobs.toLocaleString()} STEM, ${strictNonStemJobs.toLocaleString()} Non-STEM, ${strictReviewJobs.toLocaleString()} review. ${reachedOccupationCount.toLocaleString()} ESCO occupations are reached downstream by current mappings; that lower occupation count is an ontology/mapping insight, not the number of qualifying postings.`
                  : undefined
              }
            />
            <CoverageCard
              label="Microcredentials"
              processed={graphCoverage.microcredentials.processedEntities}
              total={graphCoverage.microcredentials.total}
              processedTotal={graphCoverage.microcredentials.total}
              matchedLabel="Courses with skill matches"
              matched={graphCoverage.microcredentials.skillMatchedEntities}
              matchedBase={graphCoverage.microcredentials.processedEntities}
              phraseLabel="Skill phrases matched"
              phraseMatched={graphCoverage.microcredentials.mappedSkillPhrases}
              phraseTotal={graphCoverage.microcredentials.skillPhrases}
            />
          </div>
          <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
              Canonical tables
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {graphTables.slice(0, 8).map((table) => (
                <div
                  key={table.name}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                >
                  <p className="font-mono text-xs text-slate-700">{table.name}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {table.rowCount.toLocaleString()} rows
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label="Canonical postings"
          value={graphCoverage.job_postings.total}
          detail={`${totalJobOccurrences.toLocaleString()} total source occurrences`}
        />
        <StatCard
          label="I5 job postings"
          value={summary.overlayCounts.postings}
          detail={`${strictJobOccurrences.toLocaleString()} total source occurrences`}
        />
        <StatCard
          label="STEM I5 roles"
          value={strictStemJobs}
          detail={`${strictStemOccurrences.toLocaleString()} occurrences · ${strictStemSharePct.toFixed(1)}% of strict I5`}
        />
        <StatCard
          label="Non-STEM I5 roles"
          value={strictNonStemJobs}
          detail={`${strictNonStemOccurrences.toLocaleString()} occurrences · ${strictNonStemSharePct.toFixed(1)}% of strict I5`}
        />
        <StatCard
          label="Occupations reached"
          value={reachedOccupationCount}
          detail="Downstream ESCO occupation reach from strict I5 postings"
        />
        <StatCard
          label="Profiles"
          value={summary.profileCount}
          detail="Sample person profiles"
        />
      </section>
    </div>
  );
}

function CoverageCard({
  label,
  processed,
  total,
  processedTotal,
  matchedLabel,
  matched,
  matchedBase,
  phraseLabel,
  phraseMatched,
  phraseTotal,
  contextNote,
}: {
  label: string;
  processed: number;
  total: number;
  processedTotal?: number;
  matchedLabel: string;
  matched: number;
  matchedBase: number;
  phraseLabel: string;
  phraseMatched: number;
  phraseTotal: number;
  contextNote?: string;
}) {
  const processedDenominator = processedTotal ?? total;
  const processedPct =
    processedDenominator > 0
      ? Math.round((processed / processedDenominator) * 100)
      : 0;
  const matchedPct =
    matchedBase > 0 ? Math.round((matched / matchedBase) * 100) : 0;
  const phrasePct =
    phraseTotal > 0 ? Math.round((phraseMatched / phraseTotal) * 100) : 0;
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium text-slate-950">{label}</p>
        <span className="metric-pill">
          processed {processed.toLocaleString()}/{processedDenominator.toLocaleString()} · {processedPct}%
        </span>
      </div>
      <div className="mt-3 grid gap-2 text-xs text-slate-500 md:grid-cols-3">
        <CoverageMetric
          label="Processed"
          value={`${processed.toLocaleString()}/${processedDenominator.toLocaleString()}`}
          pct={processedPct}
        />
        <CoverageMetric
          label={matchedLabel}
          value={`${matched.toLocaleString()}/${matchedBase.toLocaleString()}`}
          pct={matchedPct}
        />
        <CoverageMetric
          label={phraseLabel}
          value={`${phraseMatched.toLocaleString()}/${phraseTotal.toLocaleString()}`}
          pct={phrasePct}
        />
      </div>
      {contextNote ? <p className="mt-3 text-xs text-slate-500">{contextNote}</p> : null}
    </div>
  );
}

function CoverageMetric({
  label,
  value,
  pct,
}: {
  label: string;
  value: string;
  pct: number;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
        {label}
      </p>
      <p className="mt-1 text-sm font-medium text-slate-900">{value}</p>
      <p className="mt-1 text-[11px] text-slate-500">Match rate {pct}%</p>
    </div>
  );
}
