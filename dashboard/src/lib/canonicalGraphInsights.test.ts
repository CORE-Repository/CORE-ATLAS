import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOccupationCoverageInsightGroups,
  buildCanonicalGraphIndex,
  buildPathfinderPlan,
  credentialReachGraph,
  occupationCoverageDetail,
  occupationCoverageRows,
  skillCoverageGraph,
  summarizeOccupationCoverage,
} from "./canonicalGraphInsights.ts";
import type { GraphNetworkPayload, OccupationStemSummary } from "./types.ts";

function fixtureNetwork(): GraphNetworkPayload {
  return {
    generatedAt: "2026-05-25T00:00:00Z",
    nodeCount: 8,
    edgeCount: 10,
    nodes: [
      {
        id: "profile:p1",
        nodeType: "profile",
        entityId: "p1",
        entityUri: null,
        label: "Backend engineer",
        subtitle: "",
        degree: 2,
      },
      {
        id: "job_posting:j1",
        nodeType: "job_posting",
        entityId: "j1",
        entityUri: null,
        label: "Platform SRE posting",
        subtitle: "",
        degree: 2,
      },
      {
        id: "esco_occupation:occ1",
        nodeType: "esco_occupation",
        entityId: "occ1",
        entityUri: "occ1",
        label: "Platform engineer",
        subtitle: "",
        degree: 3,
      },
      {
        id: "esco_occupation:occ2",
        nodeType: "esco_occupation",
        entityId: "occ2",
        entityUri: "occ2",
        label: "Reliability engineer",
        subtitle: "",
        degree: 3,
      },
      {
        id: "esco_skill:s1",
        nodeType: "esco_skill",
        entityId: "s1",
        entityUri: "s1",
        label: "Linux",
        subtitle: "",
        degree: 3,
      },
      {
        id: "esco_skill:s2",
        nodeType: "esco_skill",
        entityId: "s2",
        entityUri: "s2",
        label: "Kubernetes",
        subtitle: "",
        degree: 4,
      },
      {
        id: "esco_skill:s3",
        nodeType: "esco_skill",
        entityId: "s3",
        entityUri: "s3",
        label: "Observability",
        subtitle: "",
        degree: 2,
      },
      {
        id: "microcredential:c1",
        nodeType: "microcredential",
        entityId: "c1",
        entityUri: "c1",
        label: "Kubernetes and Observability",
        subtitle: "",
        degree: 2,
      },
    ],
    edges: [
      { id: "e1", source: "profile:p1", target: "esco_skill:s1", edgeType: "HAS_SKILL" },
      { id: "e2", source: "profile:p1", target: "esco_occupation:occ1", edgeType: "ALIGNS_TO_OCCUPATION" },
      { id: "e3", source: "job_posting:j1", target: "esco_skill:s2", edgeType: "REQUIRES_SKILL" },
      { id: "e4", source: "job_posting:j1", target: "esco_occupation:occ2", edgeType: "MAPS_TO_OCCUPATION" },
      { id: "e5", source: "esco_occupation:occ1", target: "esco_skill:s1", edgeType: "REQUIRES_ESSENTIAL_SKILL" },
      { id: "e6", source: "esco_occupation:occ1", target: "esco_skill:s2", edgeType: "REQUIRES_ESSENTIAL_SKILL" },
      { id: "e7", source: "esco_occupation:occ2", target: "esco_skill:s2", edgeType: "REQUIRES_ESSENTIAL_SKILL" },
      { id: "e8", source: "esco_occupation:occ2", target: "esco_skill:s3", edgeType: "REQUIRES_ESSENTIAL_SKILL" },
      { id: "e9", source: "microcredential:c1", target: "esco_skill:s2", edgeType: "TEACHES_SKILL" },
      { id: "e10", source: "microcredential:c1", target: "esco_skill:s3", edgeType: "TEACHES_SKILL" },
    ],
  };
}

test("occupation coverage is derived from required and taught skill edges", () => {
  const index = buildCanonicalGraphIndex(fixtureNetwork());
  const stemSummaries = new Map<string, OccupationStemSummary>([
    [
      "occ1",
      {
        occupationUri: "occ1",
        stemClass: "STEM",
        stemDominanceShare: 1,
        strictPostingCount: 4,
        stemPostingCount: 4,
        nonStemPostingCount: 0,
        reviewPostingCount: 0,
      },
    ],
    [
      "occ2",
      {
        occupationUri: "occ2",
        stemClass: "Non-STEM",
        stemDominanceShare: 0.75,
        strictPostingCount: 4,
        stemPostingCount: 1,
        nonStemPostingCount: 3,
        reviewPostingCount: 0,
      },
    ],
  ]);
  const rows = occupationCoverageRows(index, stemSummaries);
  const occ1 = rows.find((row) => row.id === "esco_occupation:occ1");
  const occ2 = rows.find((row) => row.id === "esco_occupation:occ2");

  assert.ok(occ1);
  assert.ok(occ2);
  assert.equal(occ1.requiredSkillCount, 2);
  assert.equal(occ1.coveredSkillCount, 1);
  assert.equal(occ1.coveragePct, 50);
  assert.equal(occ1.credentialSupportCount, 1);
  assert.equal(occ1.stemClass, "STEM");
  assert.equal(occ2.requiredSkillCount, 2);
  assert.equal(occ2.coveredSkillCount, 2);
  assert.equal(occ2.coveragePct, 100);
  assert.equal(occ2.stemClass, "Non-STEM");

  const summary = summarizeOccupationCoverage(rows);
  assert.equal(summary.occupationCount, 2);
  assert.equal(summary.weakCoverageCount, 0);
  assert.equal(summary.strongCoverageCount, 1);

  const detail = occupationCoverageDetail(index, "esco_occupation:occ1", rows);
  assert.ok(detail);
  assert.equal(detail.coveredSkills.length, 1);
  assert.equal(detail.uncoveredSkills.length, 1);
  assert.equal(detail.supportingCredentials[0]?.id, "microcredential:c1");
});

test("top and bottom coverage groups are split by dominant STEM class", () => {
  const rows = [
    {
      id: "s1",
      label: "Stem strongest",
      nodeType: "esco_occupation" as const,
      requiredSkillCount: 8,
      coveredSkillCount: 8,
      uncoveredSkillCount: 0,
      coveragePct: 100,
      credentialSupportCount: 4,
      stemClass: "STEM" as const,
      stemDominanceShare: 1,
      strictPostingCount: 5,
    },
    {
      id: "s2",
      label: "Stem weak",
      nodeType: "esco_occupation" as const,
      requiredSkillCount: 8,
      coveredSkillCount: 2,
      uncoveredSkillCount: 6,
      coveragePct: 25,
      credentialSupportCount: 1,
      stemClass: "STEM" as const,
      stemDominanceShare: 0.8,
      strictPostingCount: 5,
    },
    {
      id: "s3",
      label: "Stem middle",
      nodeType: "esco_occupation" as const,
      requiredSkillCount: 8,
      coveredSkillCount: 5,
      uncoveredSkillCount: 3,
      coveragePct: 62.5,
      credentialSupportCount: 2,
      stemClass: "STEM" as const,
      stemDominanceShare: 0.8,
      strictPostingCount: 5,
    },
    {
      id: "n1",
      label: "Non-stem strongest",
      nodeType: "esco_occupation" as const,
      requiredSkillCount: 5,
      coveredSkillCount: 5,
      uncoveredSkillCount: 0,
      coveragePct: 100,
      credentialSupportCount: 3,
      stemClass: "Non-STEM" as const,
      stemDominanceShare: 1,
      strictPostingCount: 4,
    },
    {
      id: "n2",
      label: "Non-stem weak",
      nodeType: "esco_occupation" as const,
      requiredSkillCount: 5,
      coveredSkillCount: 1,
      uncoveredSkillCount: 4,
      coveragePct: 20,
      credentialSupportCount: 1,
      stemClass: "Non-STEM" as const,
      stemDominanceShare: 0.75,
      strictPostingCount: 4,
    },
    {
      id: "n3",
      label: "Non-stem middle",
      nodeType: "esco_occupation" as const,
      requiredSkillCount: 5,
      coveredSkillCount: 3,
      uncoveredSkillCount: 2,
      coveragePct: 60,
      credentialSupportCount: 2,
      stemClass: "Non-STEM" as const,
      stemDominanceShare: 0.75,
      strictPostingCount: 4,
    },
    {
      id: "r1",
      label: "Needs review",
      nodeType: "esco_occupation" as const,
      requiredSkillCount: 6,
      coveredSkillCount: 6,
      uncoveredSkillCount: 0,
      coveragePct: 100,
      credentialSupportCount: 6,
      stemClass: "Review" as const,
      stemDominanceShare: 0,
      strictPostingCount: 0,
    },
  ];

  const groups = buildOccupationCoverageInsightGroups(rows);
  assert.deepEqual(groups.topStem.map((row) => row.id), ["s1", "s3", "s2"]);
  assert.deepEqual(groups.bottomStem.map((row) => row.id), ["s2", "s3", "s1"]);
  assert.deepEqual(groups.topNonStem.map((row) => row.id), ["n1", "n3", "n2"]);
  assert.deepEqual(groups.bottomNonStem.map((row) => row.id), ["n2", "n3", "n1"]);
  assert.equal(groups.topStem.some((row) => row.id === "r1"), false);
  assert.equal(groups.topNonStem.some((row) => row.id === "r1"), false);
});

test("pathfinder plan derives missing skills and credential steps from canonical graph topology", () => {
  const index = buildCanonicalGraphIndex(fixtureNetwork());
  const plan = buildPathfinderPlan(
    index,
    "profile:p1",
    "esco_occupation:occ2",
    "shortest",
  );

  assert.ok(plan);
  assert.equal(plan.currentSkills.length, 1);
  assert.equal(plan.targetSkills.length, 2);
  assert.equal(plan.matchedSkills.length, 0);
  assert.equal(plan.missingSkills.length, 2);
  assert.equal(plan.credentialSteps.length, 1);
  assert.deepEqual(
    plan.credentialSteps[0]?.coveredSkillIds.sort(),
    ["esco_skill:s2", "esco_skill:s3"],
  );
  assert.equal(plan.remainingSkills.length, 0);
  assert.equal(plan.targetCoveragePct, 100);
});

test("credential and skill exploration graphs expose credential-skill-occupation reach", () => {
  const index = buildCanonicalGraphIndex(fixtureNetwork());
  const credentialGraph = credentialReachGraph(index, "microcredential:c1", "comparative");
  const skillGraph = skillCoverageGraph(index, "esco_skill:s2", "comparative");

  assert.ok(credentialGraph.nodes.some((node) => node.id === "microcredential:c1"));
  assert.ok(credentialGraph.nodes.some((node) => node.id === "esco_skill:s2"));
  assert.ok(credentialGraph.nodes.some((node) => node.id === "esco_occupation:occ1"));
  assert.ok(credentialGraph.edges.some((edge) => edge.source === "microcredential:c1" && edge.target === "esco_skill:s2"));

  assert.ok(skillGraph.nodes.some((node) => node.id === "microcredential:c1"));
  assert.ok(skillGraph.nodes.some((node) => node.id === "esco_occupation:occ2"));
  assert.ok(skillGraph.edges.some((edge) => edge.source === "esco_occupation:occ2" && edge.target === "esco_skill:s2"));
});
