"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GraphModel } from "@/lib/graphModel";
import {
  buildProfileObjectivePlan,
  buildRecommendedObjectives,
  getReliableProfileSkills,
  type ObjectiveMode,
  type ProfileObjectivePlan,
  type RecommendedObjectiveOption,
} from "@/lib/profileObjectives";
import {
  buildProfilePathwaySummary,
  displayProfilePersona,
  type GraphFocus,
} from "@/lib/viewModels";
import type { ProfilePayload } from "@/lib/types";
import { useDashboardData } from "./DashboardDataProvider";
import { GraphWorkbench } from "./GraphWorkbench";
import { EmptyState, SearchCombobox, SegmentedControl } from "./ui";

type SourceSection = {
  key: string;
  title: string;
  description: string;
  status: string;
  empty: boolean;
  narrative?: string;
  chips?: string[];
  items?: { title: string; detail?: string }[];
  links?: string[];
};

type CredentialInput = NonNullable<
  NonNullable<ProfilePayload["extracted"]>["credentials"]
>[number];

const CERTIFICATION_PATTERNS = [
  /\bccna\b/i,
  /\bccnp\b/i,
  /\bcissp\b/i,
  /\bcfa\b/i,
  /\bshrm\b/i,
  /\bpmp\b/i,
  /\baws\b/i,
  /\bazure\b/i,
  /\bgcp\b/i,
  /\bcomptia\b/i,
  /\bcert/i,
  /\blicense/i,
  /\blicensed\b/i,
  /\bpractitioner\b/i,
  /\bprofessional\b/i,
];

const MICROCREDENTIAL_PATTERNS = [
  /coursera/i,
  /edx/i,
  /udacity/i,
  /speciali[sz]ation/i,
  /microcredential/i,
  /nanodegree/i,
  /bootcamp/i,
  /fundamentals/i,
  /foundations/i,
  /deep learning/i,
  /data analytics/i,
  /ux design/i,
  /project management/i,
];

export function ProfilePathways({
  profileId,
  onProfileChange,
}: {
  profileId: string;
  onProfileChange: (profileId: string) => void;
}) {
  const {
    profiles,
    graphModel,
    ensureGraphModel,
    modelLoading,
    coverageRows,
    supplyVsDemandRows,
    industry5Rows,
    industry5OnlyRows,
    industry5ScopeOnly,
  } = useDashboardData();
  const [graphFocus, setGraphFocus] = useState<GraphFocus | null>(null);
  const [plannerModel, setPlannerModel] = useState<GraphModel | null>(graphModel);
  const [objectiveMode, setObjectiveMode] = useState<ObjectiveMode>("occupation");
  const [selectedOccupationObjective, setSelectedOccupationObjective] = useState("");
  const [selectedSkillObjective, setSelectedSkillObjective] = useState("");
  const occupationObjectiveTouched = useRef(false);
  const skillObjectiveTouched = useRef(false);
  const selectedProfile = useMemo(
    () => profiles.find((p) => p.profile_id === profileId) ?? null,
    [profiles, profileId],
  );
  const summary = useMemo(
    () => (selectedProfile ? buildProfilePathwaySummary(selectedProfile) : null),
    [selectedProfile],
  );

  const roleHistory = selectedProfile?.extracted?.roles_history ?? [];
  const claimedSkills = selectedProfile?.extracted?.claimed_skills ?? [];
  const credentials = selectedProfile?.extracted?.credentials ?? [];
  const education = selectedProfile?.extracted?.education ?? [];
  const normalizedSkills = selectedProfile?.user_esco_skills ?? [];
  const goalText =
    selectedProfile?.extracted?.stated_goal ??
    selectedProfile?.target?.rationale ??
    selectedProfile?.target?.occupation_label ??
    "";

  const credentialBuckets = useMemo(
    () => splitCredentialInputs(credentials),
    [credentials],
  );
  const sourceSections = useMemo(
    () =>
      buildSourceSections({
        profile: selectedProfile,
        roleHistory,
        claimedSkills,
        credentials,
        education,
        credentialBuckets,
      }),
    [
      claimedSkills,
      credentialBuckets,
      credentials,
      education,
      roleHistory,
      selectedProfile,
    ],
  );
  const presentSourceCount = sourceSections.filter((section) => !section.empty).length;
  const reliableSkills = useMemo(
    () => (selectedProfile ? getReliableProfileSkills(selectedProfile) : []),
    [selectedProfile],
  );
  const occupationScopeUris = useMemo(
    () =>
      new Set(
        (industry5ScopeOnly ? industry5OnlyRows : industry5Rows).map(
          (row) => row.occupation_uri,
        ),
      ),
    [industry5OnlyRows, industry5Rows, industry5ScopeOnly],
  );
  const recommendedObjectives = useMemo(() => {
    if (!selectedProfile || !plannerModel) return null;
    return buildRecommendedObjectives({
      profile: selectedProfile,
      model: plannerModel,
      coverageRows,
      demandRows: supplyVsDemandRows,
      occupationScopeUris,
    });
  }, [
    coverageRows,
    occupationScopeUris,
    plannerModel,
    selectedProfile,
    supplyVsDemandRows,
  ]);
  const occupationOptions = useMemo(
    () =>
      mergeObjectiveOptions(
        recommendedObjectives?.occupationOptions ?? [],
        selectedProfile?.target?.occupation_uri
          ? [
              {
                id: selectedProfile.target.occupation_uri,
                kind: "occupation" as const,
                label:
                  selectedProfile.target.occupation_label ??
                  selectedProfile.target.occupation_uri,
                meta: "saved learner target",
                score: -1,
              },
            ]
          : [],
      ),
    [recommendedObjectives?.occupationOptions, selectedProfile?.target],
  );
  const skillOptions = useMemo(() => {
    const savedSkillOptions =
      selectedProfile?.target?.target_skill_uris?.map((uri, index) => ({
        id: uri,
        kind: "skill" as const,
        label:
          selectedProfile.target?.target_skill_labels?.[index] ?? compactUri(uri),
        meta: "saved learner target skill",
        score: -1,
      })) ?? [];
    return mergeObjectiveOptions(
      recommendedObjectives?.skillOptions ?? [],
      savedSkillOptions,
    );
  }, [recommendedObjectives?.skillOptions, selectedProfile?.target]);
  const activeObjectiveOptions =
    objectiveMode === "occupation" ? occupationOptions : skillOptions;
  const hasRankedOccupationOptions = (recommendedObjectives?.occupationOptions.length ?? 0) > 0;
  const hasRankedSkillOptions = (recommendedObjectives?.skillOptions.length ?? 0) > 0;
  const activeObjectiveId =
    objectiveMode === "occupation"
      ? selectedOccupationObjective
      : selectedSkillObjective;
  const activeObjective = useMemo(
    () =>
      activeObjectiveOptions.find((option) => option.id === activeObjectiveId) ??
      activeObjectiveOptions[0] ??
      null,
    [activeObjectiveId, activeObjectiveOptions],
  );
  const activePlan = useMemo<ProfileObjectivePlan | null>(() => {
    if (!selectedProfile || !plannerModel || !activeObjective) return null;
    return buildProfileObjectivePlan({
      profile: selectedProfile,
      model: plannerModel,
      objective: activeObjective,
    });
  }, [activeObjective, plannerModel, selectedProfile]);
  const targetSkills = activePlan?.targetSkills ?? [];
  const targetSkillLabels = targetSkills.map((skill) => skill.label);
  const targetSkillUris = targetSkills.map((skill) => skill.uri);
  const remainingGap = activePlan?.uncoveredSkills ?? [];
  const dynamicPathSteps = activePlan?.credentialSteps ?? [];
  const activeSkillLabelLookup = useMemo(
    () => buildSkillLabelLookup(selectedProfile, activePlan),
    [activePlan, selectedProfile],
  );
  const objectiveTypeLabel = describeObjectiveKind(activeObjective?.kind);
  const targetMappingMethod = activeObjective
    ? "Dataset-ranked recommendation"
    : describeTargetMappingMethod(selectedProfile);

  useEffect(() => {
    if (!profileId && profiles[0]) onProfileChange(profiles[0].profile_id);
  }, [profileId, profiles, onProfileChange]);

  useEffect(() => {
    if (graphModel) {
      setPlannerModel(graphModel);
      return;
    }
    let cancelled = false;
    void ensureGraphModel().then((model) => {
      if (!cancelled) setPlannerModel(model);
    });
    return () => {
      cancelled = true;
    };
  }, [ensureGraphModel, graphModel]);

  useEffect(() => {
    if (!selectedProfile) return;
    occupationObjectiveTouched.current = false;
    skillObjectiveTouched.current = false;
    setObjectiveMode(selectedProfile.target?.kind === "skills" ? "skill" : "occupation");
    setSelectedOccupationObjective("");
    setSelectedSkillObjective("");
  }, [profileId, selectedProfile]);

  useEffect(() => {
    if (objectiveMode === "occupation" && !occupationOptions.length && skillOptions.length) {
      setObjectiveMode("skill");
      return;
    }
    if (objectiveMode === "skill" && !skillOptions.length && occupationOptions.length) {
      setObjectiveMode("occupation");
      return;
    }
    const topOccupationId = occupationOptions[0]?.id ?? "";
    const topSkillId = skillOptions[0]?.id ?? "";
    const savedOccupationId = selectedProfile?.target?.occupation_uri ?? "";
    const savedSkillIds = new Set(selectedProfile?.target?.target_skill_uris ?? []);

    if (!selectedOccupationObjective && topOccupationId) {
      if (hasRankedOccupationOptions || !modelLoading) {
        setSelectedOccupationObjective(topOccupationId);
      }
    }
    if (
      !occupationObjectiveTouched.current &&
      hasRankedOccupationOptions &&
      selectedOccupationObjective === savedOccupationId &&
      topOccupationId &&
      topOccupationId !== selectedOccupationObjective
    ) {
      setSelectedOccupationObjective(topOccupationId);
    }
    if (!selectedSkillObjective && topSkillId) {
      if (hasRankedSkillOptions || !modelLoading) {
        setSelectedSkillObjective(topSkillId);
      }
    }
    if (
      !skillObjectiveTouched.current &&
      hasRankedSkillOptions &&
      selectedSkillObjective &&
      savedSkillIds.has(selectedSkillObjective) &&
      topSkillId &&
      topSkillId !== selectedSkillObjective
    ) {
      setSelectedSkillObjective(topSkillId);
    }
  }, [
    hasRankedOccupationOptions,
    hasRankedSkillOptions,
    modelLoading,
    objectiveMode,
    occupationOptions,
    selectedOccupationObjective,
    selectedProfile,
    selectedSkillObjective,
    skillOptions,
  ]);

  useEffect(() => {
    if (!summary || !selectedProfile || !activePlan) return;
    const seeds = [
      ...summary.currentFit.slice(0, 2).map((fit) => fit.uri),
      ...reliableSkills.slice(0, 8).map((skill) => skill.uri),
      ...(activePlan.targetOccupationUri ? [activePlan.targetOccupationUri] : []),
      ...activePlan.targetSkills.slice(0, 12).map((skill) => skill.uri),
      ...activePlan.credentialSteps.slice(0, 8).map((step) => GraphModel.credId(step.clusterId)),
      ...activePlan.uncoveredSkills.slice(0, 8).map((skill) => skill.uri),
    ];
    setGraphFocus({
      key: `profile-objective:${summary.id}:${activePlan.objective.kind}:${activePlan.objective.id}`,
      title: `${summary.name} → ${activePlan.objective.label}`,
      seeds: [...new Set(seeds)],
      emphasizeIds: [...new Set(seeds)],
      maxHops: 2,
      maxNodes: 150,
    });
  }, [activePlan, reliableSkills, selectedProfile, summary]);

  return (
    <div className="space-y-5">
      <section className="hero-panel p-5 md:p-6">
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_380px]">
          <div>
            <p className="eyebrow">Individual pathways</p>
            <h2 className="section-title mt-2 text-[1.65rem] leading-tight">
              {summary?.name ?? "Learner profile"}
            </h2>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              {selectedProfile?.raw_text
                ? truncateText(selectedProfile.raw_text, 360)
                : "Inspect learner source inputs, normalized evidence, stated objective, and the mapped credential path in one place."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {summary ? (
                <>
                  <span className="metric-pill">{objectiveTypeLabel}</span>
                  <span className="metric-pill">
                    {presentSourceCount} populated source sections
                  </span>
                  <span className="metric-pill">
                    {normalizedSkills.length} normalized skills
                  </span>
                  <span className="metric-pill">
                    {dynamicPathSteps.length} pathway steps
                  </span>
                </>
              ) : null}
            </div>
          </div>
          <div className="glass-grid">
            <div className="glass-stat">
              <span className="eyebrow">Input evidence</span>
              <strong>{presentSourceCount} source buckets populated</strong>
              <span className="glass-detail">
                Resume-style narrative, work history, credentials, education, and
                optional website evidence.
              </span>
            </div>
            <div className="glass-stat">
              <span className="eyebrow">Normalized learner</span>
              <strong>{normalizedSkills.length} ESCO skill mappings</strong>
              <span className="glass-detail">
                {summary?.currentFit.length ?? 0} current-fit roles inferred from
                the normalized learner state.
              </span>
            </div>
            <div className="glass-stat">
              <span className="eyebrow">Objective</span>
              <strong>{activeObjective?.label ?? summary?.targetLabel ?? "No mapped target"}</strong>
              <span className="glass-detail">
                {activeObjective ? describeObjectiveMode(activeObjective.kind) : summary ? readableTargetKind(summary.targetKind) : "No objective"}
              </span>
            </div>
            <div className="glass-stat">
              <span className="eyebrow">Path status</span>
              <strong>
                {dynamicPathSteps.length} credential
                steps
              </strong>
              <span className="glass-detail">
                {remainingGap.length} remaining target
                gaps after the current path mapping.
              </span>
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-[440px_minmax(0,1fr)]">
        <aside className="space-y-4">
          <div className="panel p-4">
            <p className="eyebrow">Profile selector</p>
            <h3 className="section-title mt-1">Browse learner personas</h3>
            <div className="mt-4">
              <SearchCombobox
                label="Learner persona"
                value={profileId}
                options={profiles.map((p) => ({
                  value: p.profile_id,
                  label: displayProfilePersona(p),
                  meta: p.target?.occupation_label ?? p.target?.kind,
                }))}
                onChange={onProfileChange}
                placeholder="Search learner personas"
              />
            </div>
          </div>

          {selectedProfile ? (
            <>
              <div className="panel p-4">
                <div className="mb-4">
                  <p className="eyebrow">User input sources</p>
                  <h3 className="section-title mt-1">
                    Source evidence supplied for this learner
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-slate-500">
                    Learner profiles currently expose a learner narrative and
                    extracted source buckets. Empty sections below are useful
                    because they show what this learner did not provide.
                  </p>
                </div>
                <div className="space-y-3">
                  {sourceSections.map((section) => (
                    <div
                      key={section.key}
                      className={`list-card ${section.empty ? "opacity-75" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="field-label">{section.title}</span>
                          <p className="mt-1 text-xs leading-5 text-slate-500">
                            {section.description}
                          </p>
                        </div>
                        <span
                          className={`metric-pill shrink-0 ${
                            section.empty ? "opacity-60" : ""
                          }`}
                        >
                          {section.status}
                        </span>
                      </div>
                      {section.narrative ? (
                        <p className="mt-3 text-sm leading-6 text-slate-600">
                          {section.narrative}
                        </p>
                      ) : null}
                      {section.links?.length ? (
                        <div className="mt-3 space-y-2">
                          {section.links.map((link) => (
                            <a
                              key={link}
                              href={link}
                              target="_blank"
                              rel="noreferrer"
                              className="block break-all text-sm font-medium text-blue-700 hover:underline"
                            >
                              {link}
                            </a>
                          ))}
                        </div>
                      ) : null}
                      {section.items?.length ? (
                        <div className="mt-3 space-y-2">
                          {section.items.map((item) => (
                            <div
                              key={`${section.key}:${item.title}`}
                              className="rounded-[18px] border border-white/70 bg-white/60 px-3 py-3"
                            >
                              <span className="block text-sm font-medium text-slate-900">
                                {item.title}
                              </span>
                              {item.detail ? (
                                <span className="mt-1 block text-xs leading-5 text-slate-500">
                                  {item.detail}
                                </span>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {section.chips?.length ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {section.chips.map((chip) => (
                            <span key={`${section.key}:${chip}`} className="soft-chip">
                              {chip}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {section.empty ? (
                        <p className="mt-3 text-sm text-slate-400">
                          Not present in this learner input.
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>

              <div className="panel p-4">
                <div className="mb-4">
                  <p className="eyebrow">Normalized learner</p>
                  <h3 className="section-title mt-1">
                    Graph-ready learner representation
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-slate-500">
                    This is the learner state the mapping logic uses: normalized
                    skills, retained credential evidence, and current-fit role
                    hypotheses.
                  </p>
                </div>

                <div className="space-y-4">
                  <div>
                    <span className="field-label">Credential evidence retained</span>
                    {credentials.length ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {[
                          ...credentialBuckets.certifications,
                          ...credentialBuckets.microcredentials,
                          ...credentialBuckets.other,
                        ].map((credential) => (
                          <span
                            key={`${credential.name}-${credential.issuer ?? ""}`}
                            className="soft-chip"
                          >
                            {formatCredentialLabel(credential)}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-slate-400">
                        No credential evidence retained in this learner profile.
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="field-label">Normalized ESCO skills</span>
                      <span className="metric-pill">
                        {normalizedSkills.length} mapped
                      </span>
                    </div>
                    {normalizedSkills.length ? (
                      <div className="mt-3 max-h-[28rem] space-y-2 overflow-auto pr-1">
                        {normalizedSkills.map((skill) => (
                          <button
                            key={`${skill.esco_uri}-${skill.text ?? skill.label ?? ""}`}
                            type="button"
                            className="list-card w-full text-left"
                            onClick={() =>
                              setGraphFocus({
                                key: `skill:${skill.esco_uri}`,
                                title: skill.label ?? skill.esco_uri,
                                seeds: [skill.esco_uri],
                                emphasizeIds: [skill.esco_uri],
                              })
                            }
                          >
                            <span className="block text-xs font-medium uppercase tracking-wide text-slate-500">
                              {skill.text ? `${skill.text} ->` : "Mapped to"}
                            </span>
                            <span className="mt-1 block text-sm font-semibold text-slate-950">
                              {skill.label ?? compactUri(skill.esco_uri)}
                            </span>
                            <span className="mt-1 block text-xs leading-5 text-slate-500">
                              {formatMatchType(skill.match_type)}
                              {skill.confidence ? ` · ${skill.confidence} confidence` : ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-slate-400">
                        No normalized skill mappings available.
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="field-label">Current-fit roles</span>
                      <span className="metric-pill">
                        {summary?.currentFit.length ?? 0} roles
                      </span>
                    </div>
                    {summary?.currentFit.length ? (
                      <div className="mt-3 space-y-2">
                        {summary.currentFit.map((fit) => (
                          <button
                            key={fit.uri}
                            type="button"
                            className="list-card w-full text-left"
                            onClick={() =>
                              setGraphFocus({
                                key: `fit:${fit.uri}`,
                                title: fit.label,
                                seeds: [fit.uri],
                                emphasizeIds: [fit.uri],
                              })
                            }
                          >
                            <span className="block text-sm font-medium text-slate-950">
                              {fit.label}
                            </span>
                            <span className="mt-1 block text-xs text-slate-500">
                              Fit {fit.fitScore == null ? "n/a" : `${(fit.fitScore * 100).toFixed(1)}%`}
                              {fit.essentialCovered != null && fit.essentialTotal != null
                                ? ` · ${fit.essentialCovered}/${fit.essentialTotal} essentials`
                                : ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-slate-400">
                        No current-fit roles inferred yet.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </aside>

        <div className="space-y-5">
          {summary ? (
            <>
              <div className="panel p-4">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="eyebrow">Learner objective</p>
                    <h2 className="section-title mt-1">
                      Career and skill objective
                    </h2>
                  </div>
                  <span className="metric-pill">{objectiveTypeLabel}</span>
                </div>

                <div className="mb-4 rounded-[22px] border border-white/70 bg-white/55 p-4 shadow-[0_18px_36px_rgba(148,163,184,0.14)]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="field-label">Interactive objective selector</span>
                      <p className="mt-1 text-sm text-slate-500">
                        Ranked from the live dataset for realism and available credential coverage.
                      </p>
                    </div>
                    <SegmentedControl
                      label="Target type"
                      value={objectiveMode}
                      options={[
                        { value: "occupation", label: "Occupations" },
                        { value: "skill", label: "Skills" },
                      ]}
                      onChange={setObjectiveMode}
                    />
                  </div>
                  <div className="mt-4">
                    <SearchCombobox
                      label={
                        objectiveMode === "occupation"
                          ? "Recommended occupations"
                          : "Recommended skills"
                      }
                      value={activeObjectiveId}
                      options={activeObjectiveOptions.map((option) => ({
                        value: option.id,
                        label: option.label,
                        meta: option.meta,
                      }))}
                      onChange={(value) => {
                        if (objectiveMode === "occupation") {
                          occupationObjectiveTouched.current = true;
                          setSelectedOccupationObjective(value);
                        } else {
                          skillObjectiveTouched.current = true;
                          setSelectedSkillObjective(value);
                        }
                      }}
                      placeholder={
                        objectiveMode === "occupation"
                          ? "Search recommended occupations"
                          : "Search recommended skills"
                      }
                      emptyLabel={
                        objectiveMode === "occupation"
                          ? "No occupation pathways available"
                          : "No skill pathways available"
                      }
                    />
                  </div>
                </div>

                <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
                  <div className="story-block">
                    <span className="field-label">Objective input</span>
                    <p className="mt-2 text-sm leading-6 text-slate-600">
                      {goalText || "No explicit learner objective was captured."}
                    </p>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="list-card">
                      <span className="field-label">Selected path target</span>
                      <p className="mt-2 text-base font-semibold text-slate-950">
                        {activeObjective?.label ?? summary.targetLabel}
                      </p>
                      <p className="mt-1 text-sm text-slate-500">
                        {activeObjective
                          ? describeObjectiveMode(activeObjective.kind)
                          : readableTargetKind(summary.targetKind)}
                      </p>
                    </div>
                    <div className="list-card">
                      <span className="field-label">Target mapping method</span>
                      <p className="mt-2 text-base font-semibold text-slate-950">
                        {targetMappingMethod}
                      </p>
                      <p className="mt-1 text-sm text-slate-500">
                        {activeObjective?.meta ??
                          (selectedProfile?.target?.llm_decision?.confidence
                            ? `${selectedProfile.target.llm_decision.confidence} confidence`
                            : "No confidence score provided")}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-4">
                  <span className="field-label">Target skills</span>
                  {targetSkillLabels.length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {targetSkillLabels.map((skill, index) => (
                        <button
                          key={`${skill}-${targetSkillUris[index] ?? index}`}
                          type="button"
                          className="soft-chip"
                          onClick={() => {
                            const uri = targetSkillUris[index];
                            if (!uri) return;
                            setGraphFocus({
                              key: `target-skill:${uri}`,
                              title: skill,
                              seeds: [uri],
                              emphasizeIds: [uri],
                            });
                          }}
                        >
                          {skill}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-slate-400">
                      No target skills were mapped for this learner objective.
                    </p>
                  )}
                </div>

                {activeObjective?.meta || selectedProfile?.target?.rationale ? (
                  <div className="story-block mt-4">
                    <span className="field-label">Target rationale</span>
                    <p className="mt-2 text-sm leading-6 text-slate-600">
                      {activeObjective?.meta ?? selectedProfile?.target?.rationale}
                    </p>
                  </div>
                ) : null}
              </div>

              <div className="panel p-4">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="eyebrow">Path mapping</p>
                    <h2 className="section-title mt-1">
                      Objective mapped into a learner path
                    </h2>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      if (!activePlan) return;
                      const seeds = [
                        ...summary.currentFit.slice(0, 2).map((fit) => fit.uri),
                        ...reliableSkills.slice(0, 8).map((skill) => skill.uri),
                        ...(activePlan.targetOccupationUri
                          ? [activePlan.targetOccupationUri]
                          : []),
                        ...activePlan.targetSkills
                          .slice(0, 12)
                          .map((skill) => skill.uri),
                        ...activePlan.credentialSteps
                          .slice(0, 8)
                          .map((step) => GraphModel.credId(step.clusterId)),
                        ...activePlan.uncoveredSkills
                          .slice(0, 8)
                          .map((skill) => skill.uri),
                      ];
                      setGraphFocus({
                        key: `profile-objective:${summary.id}:${activePlan.objective.kind}:${activePlan.objective.id}:all`,
                        title: `${summary.name} → ${activePlan.objective.label}`,
                        seeds: [...new Set(seeds)],
                        emphasizeIds: [...new Set(seeds)],
                        maxHops: 2,
                        maxNodes: 150,
                      });
                    }}
                  >
                    Show pathway graph
                  </button>
                </div>

                <div className="grid gap-3 lg:grid-cols-3">
                  <div className="list-card">
                    <span className="field-label">Current fit</span>
                    <p className="mt-2 text-base font-semibold text-slate-950">
                      {summary.currentFit[0]?.label ?? "No mapped role fit"}
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      {summary.currentFit.length} mapped roles inferred from the
                      normalized learner profile.
                    </p>
                  </div>
                  <div className="list-card">
                    <span className="field-label">Path coverage</span>
                    <p className="mt-2 text-base font-semibold text-slate-950">
                      {dynamicPathSteps.length} credential steps
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      0 explicit skill-gap steps and{" "}
                      {remainingGap.length} remaining
                      gaps after the current mapping.
                    </p>
                  </div>
                  <div className="list-card">
                    <span className="field-label">Objective skills</span>
                    <p className="mt-2 text-base font-semibold text-slate-950">
                      {targetSkillLabels.length} target skills
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      {activePlan?.missingSkills.length ?? remainingGap.length} missing
                      before path selection.
                    </p>
                  </div>
                </div>

                <div className="mt-5">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <span className="field-label">Recommended path</span>
                    <span className="metric-pill">
                      {dynamicPathSteps.length} steps
                    </span>
                  </div>
                  {dynamicPathSteps.length ? (
                    <div className="grid gap-3 md:grid-cols-2">
                      {dynamicPathSteps.map((step, index) => {
                        const seed = GraphModel.credId(step.clusterId);
                        const addedSkillLabels = step.covers.map((uri) =>
                          activeSkillLabelLookup.get(uri) ?? compactUri(uri),
                        );
                        return (
                          <button
                            key={`${step.clusterId}-${index}`}
                            type="button"
                            className="list-card text-left"
                            onClick={() =>
                              seed &&
                              setGraphFocus({
                                key: `step:${seed}`,
                                title: step.label,
                                seeds: [seed],
                                emphasizeIds: [seed, ...step.covers],
                              })
                            }
                          >
                            <div className="flex items-start justify-between gap-3">
                              <span className="metric-pill">{index + 1}</span>
                              <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                                Recommended credential
                              </span>
                            </div>
                            <span className="mt-3 block text-sm font-semibold text-slate-950">
                              {step.label}
                            </span>
                            <span className="mt-1 block text-xs leading-5 text-slate-500">
                              {[
                                `${step.covers.length} target skills covered`,
                                step.reach ? `${step.reach} occupation reach` : "",
                                step.journeyRank < 1_000_000
                                  ? `${step.journeyRank} hop${step.journeyRank === 1 ? "" : "s"} from current learner skills`
                                  : "no adjacency path",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                            {addedSkillLabels.length ? (
                              <div className="mt-3 flex flex-wrap gap-2">
                                {addedSkillLabels.map((label) => (
                                  <span key={`${step.clusterId}:${label}`} className="soft-chip">
                                    {label}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <EmptyState
                      title="No pathway steps yet"
                      body="This learner objective is mapped, but the current snapshot did not produce any credential or skill-gap steps."
                    />
                  )}
                </div>

                <div className="mt-5">
                  <span className="field-label">Remaining target gaps</span>
                  {remainingGap.length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {remainingGap.map((gap) => (
                        <button
                          key={gap.uri}
                          type="button"
                          className="soft-chip"
                          onClick={() =>
                            setGraphFocus({
                              key: `gap:${gap.uri}`,
                              title: gap.label || compactUri(gap.uri),
                              seeds: [gap.uri],
                              emphasizeIds: [gap.uri],
                            })
                          }
                        >
                          {gap.label || compactUri(gap.uri)}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-slate-500">
                      No remaining target gaps after the current path.
                    </p>
                  )}
                </div>
              </div>
            </>
          ) : (
            <EmptyState
              title="No learner selected"
              body="Pick a learner persona to review the input evidence, normalized profile, objective, and mapped pathway."
            />
          )}

          <GraphWorkbench
            focus={graphFocus}
            title="Pathway graph evidence"
            subtitle="Profile, skill, and credential nodes are shown only when they support the selected learner objective and path."
          />
        </div>
      </div>
    </div>
  );
}

function buildSourceSections({
  profile,
  roleHistory,
  claimedSkills,
  credentials,
  education,
  credentialBuckets,
}: {
  profile: ProfilePayload | null;
  roleHistory: string[];
  claimedSkills: string[];
  credentials: CredentialInput[];
  education: NonNullable<NonNullable<ProfilePayload["extracted"]>["education"]>;
  credentialBuckets: ReturnType<typeof splitCredentialInputs>;
}): SourceSection[] {
  const rawText = profile?.raw_text?.trim() ?? "";
  const urls = extractUrls(rawText);
  return [
    {
      key: "resume",
      title: "Resume / learner narrative",
      description: "Free-text learner summary used as the top-level intake narrative.",
      status: rawText ? "Provided" : "Missing",
      empty: !rawText,
      narrative: rawText ? truncateText(rawText, 320) : undefined,
    },
    {
      key: "professional-profile",
      title: "LinkedIn / professional profile",
      description: "Role history and claimed skill evidence from the learner work-profile style input.",
      status: roleHistory.length || claimedSkills.length ? "Provided" : "Missing",
      empty: !(roleHistory.length || claimedSkills.length),
      items: roleHistory.map((role) => ({ title: role, detail: "Role history" })),
      chips: claimedSkills.slice(0, 12),
    },
    {
      key: "portfolio",
      title: "Portfolio / website",
      description: "Direct links found in the learner narrative or supporting source text.",
      status: urls.length ? `${urls.length} links` : "Not provided",
      empty: !urls.length,
      links: urls,
    },
    {
      key: "certifications",
      title: "Certifications",
      description: "Provided certifications and licenses retained as learner evidence.",
      status: credentialBuckets.certifications.length
        ? `${credentialBuckets.certifications.length} items`
        : "Not provided",
      empty: !credentialBuckets.certifications.length,
      items: credentialBuckets.certifications.map((credential) => ({
        title: credential.name,
        detail: credential.issuer ?? "Issuer not provided",
      })),
    },
    {
      key: "microcredentials",
      title: "Microcredentials",
      description: "Short-form courses or microcredentials already held by the learner.",
      status: credentialBuckets.microcredentials.length
        ? `${credentialBuckets.microcredentials.length} items`
        : "Not provided",
      empty: !credentialBuckets.microcredentials.length,
      items: credentialBuckets.microcredentials.map((credential) => ({
        title: credential.name,
        detail: credential.issuer ?? "Issuer not provided",
      })),
    },
    {
      key: "degrees",
      title: "Degrees / education",
      description: "Degree or formal education evidence retained from the learner profile.",
      status: education.length ? `${education.length} items` : "Not provided",
      empty: !education.length,
      chips: education.map((item) => formatEducation(item)),
    },
  ];
}

function splitCredentialInputs(credentials: CredentialInput[]) {
  const certifications: CredentialInput[] = [];
  const microcredentials: CredentialInput[] = [];
  const other: CredentialInput[] = [];
  for (const credential of credentials) {
    const name = credential.name ?? "";
    if (matchesAny(name, CERTIFICATION_PATTERNS)) {
      certifications.push(credential);
    } else if (matchesAny(name, MICROCREDENTIAL_PATTERNS)) {
      microcredentials.push(credential);
    } else {
      other.push(credential);
    }
  }
  return { certifications, microcredentials, other };
}

function matchesAny(value: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(value));
}

function buildSkillLabelLookup(
  profile: ProfilePayload | null,
  activePlan: ProfileObjectivePlan | null,
): Map<string, string> {
  const lookup = new Map<string, string>();
  if (!profile) return lookup;
  for (const skill of profile.user_esco_skills ?? []) {
    if (skill.esco_uri) lookup.set(skill.esco_uri, skill.label ?? compactUri(skill.esco_uri));
  }
  const targetUris = activePlan?.targetSkills.map((skill) => skill.uri) ?? profile.target?.target_skill_uris ?? [];
  const targetLabels = activePlan?.targetSkills.map((skill) => skill.label) ?? profile.target?.target_skill_labels ?? [];
  targetUris.forEach((uri, index) => {
    lookup.set(uri, targetLabels[index] ?? compactUri(uri));
  });
  for (const gap of profile.remaining_gap ?? []) {
    if (gap.esco_uri) lookup.set(gap.esco_uri, gap.label || compactUri(gap.esco_uri));
  }
  for (const gap of activePlan?.uncoveredSkills ?? []) {
    lookup.set(gap.uri, gap.label || compactUri(gap.uri));
  }
  for (const step of profile.path ?? []) {
    if (step.esco_skill_uri) {
      lookup.set(
        step.esco_skill_uri,
        step.esco_skill_label || compactUri(step.esco_skill_uri),
      );
    }
  }
  for (const step of activePlan?.credentialSteps ?? []) {
    for (const uri of step.covers) {
      if (!lookup.has(uri)) lookup.set(uri, compactUri(uri));
    }
  }
  return lookup;
}

function describeObjectiveKind(kind?: string): string {
  switch (kind) {
    case "occupation":
      return "Career objective";
    case "skills":
      return "Skill objective";
    case "occupation_plus_skills":
      return "Career + skills objective";
    default:
      return "Objective";
  }
}

function readableTargetKind(kind?: string): string {
  return (kind ?? "unspecified").replaceAll("_", " ");
}

function describeObjectiveMode(kind: ObjectiveMode): string {
  return kind === "occupation" ? "career objective" : "skill objective";
}

function describeTargetMappingMethod(profile: ProfilePayload | null): string {
  const raw = profile?.target?.llm_decision?.raw;
  if (raw && typeof raw === "object" && "fallback" in raw) {
    return "Heuristic fallback";
  }
  if (profile?.target?.llm_decision) {
    return "LLM target mapping";
  }
  return "Objective mapping";
}

function formatMatchType(matchType?: string): string {
  if (!matchType) return "mapped skill";
  return matchType.replaceAll("_", " ");
}

function formatCredentialLabel(credential: CredentialInput): string {
  return credential.issuer
    ? `${credential.name} · ${credential.issuer}`
    : credential.name;
}

function extractUrls(text: string): string[] {
  const matches = text.match(/\bhttps?:\/\/[^\s)]+/gi) ?? [];
  return [...new Set(matches.map((match) => match.replace(/[.,;]+$/, "")))];
}

function compactUri(uri: string): string {
  if (!uri) return "Unknown";
  const parts = uri.split("/");
  return parts[parts.length - 1] || uri;
}

function mergeObjectiveOptions(
  primary: RecommendedObjectiveOption[],
  fallback: RecommendedObjectiveOption[],
): RecommendedObjectiveOption[] {
  const out: RecommendedObjectiveOption[] = [];
  const seen = new Set<string>();
  for (const option of [...primary, ...fallback]) {
    if (!option.id || seen.has(option.id)) continue;
    seen.add(option.id);
    out.push(option);
  }
  return out;
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function formatEducation(
  item:
    | string
    | {
        degree?: string;
        field?: string;
        institution?: string | null;
      },
): string {
  if (typeof item === "string") return item;
  return [item.degree, item.field, item.institution].filter(Boolean).join(" · ");
}
