import assert from "node:assert/strict";
import test from "node:test";
import { GraphModel } from "./graphModel.ts";
import {
  buildCoverageGapRows,
  buildDemandGapRows,
  buildProfilePathwaySummary,
  displayProfilePersona,
  extractSeedsFromRow,
} from "./viewModels.ts";

test("buildDemandGapRows ranks uncovered and undersupplied skills by severity", () => {
  const rows = buildDemandGapRows([
    {
      skill_uri: "skill:a",
      skill_label: "A",
      demand_count: "20",
      supply_count: "10",
      gap_indicator: "demand_outstrips_supply",
      in_subset_view: "yes",
    },
    {
      skill_uri: "skill:b",
      skill_label: "B",
      demand_count: "12",
      supply_count: "0",
      gap_indicator: "uncovered_demand",
      in_subset_view: "no",
    },
  ]);

  assert.equal(rows[0].id, "skill:b");
  assert.equal(rows[0].severityScore, 24);
  assert.equal(rows[1].severityScore, 10);
});

test("buildCoverageGapRows filters to Industry 5.0 occupations", () => {
  const rows = buildCoverageGapRows(
    [
      {
        occupation_uri: "occ:i5",
        occupation_label: "I5 role",
        essential_skill_count: "10",
        covered_skill_count: "2",
        coverage_pct: "20",
        credential_count: "3",
      },
      {
        occupation_uri: "occ:other",
        occupation_label: "Other role",
        essential_skill_count: "10",
        covered_skill_count: "0",
        coverage_pct: "0",
        credential_count: "0",
      },
    ],
    [
      {
        occupation_uri: "occ:i5",
        occupation_label: "I5 role",
        industry5_pass: "1",
      },
      {
        occupation_uri: "occ:other",
        occupation_label: "Other role",
        industry5_pass: "0",
      },
    ],
    true,
  );

  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "occ:i5");
});

test("buildProfilePathwaySummary preserves target labels and graph seeds", () => {
  const summary = buildProfilePathwaySummary({
    profile_id: "p1",
    name: "Network engineer to AI infrastructure",
    extracted: {
      roles_history: ["Senior Network Engineer"],
    },
    current_cluster: [
      {
        occupation_uri: "occ:a",
        occupation_label: "Source role",
        fit_score: 0.5,
      },
    ],
    user_esco_skills: [{ esco_uri: "skill:a", label: "Skill A" }],
    target: {
      kind: "occupation",
      occupation_uri: "occ:b",
      occupation_label: "Target role",
    },
    path: [
      {
        credential_cluster_id: "cred1",
        credential_name: "Credential 1",
      },
      {
        kind: "skill_gap",
        esco_skill_uri: "skill:gap",
        esco_skill_label: "Gap skill",
      },
    ],
  });

  assert.equal(summary.targetLabel, "Target role");
  assert.ok(summary.graphSeeds.includes("occ:a"));
  assert.ok(summary.graphSeeds.includes("skill:a"));
  assert.ok(summary.graphSeeds.includes("cred://cred1"));
  assert.equal(summary.name, "Network Engineer");
});

test("displayProfilePersona normalizes a current-role label", () => {
  assert.equal(
    displayProfilePersona({
      profile_id: "p2",
      name: "ESG consultant to AI for climate analytics",
      extracted: {
        roles_history: ["Senior ESG consultant"],
      },
    }),
    "ESG Consultant",
  );
});

test("extractSeedsFromRow returns deduped ESCO and credential identifiers", () => {
  assert.deepEqual(
    extractSeedsFromRow({
      a: "http://data.europa.eu/esco/skill/1",
      b: "http://data.europa.eu/esco/skill/1",
      c: "cred://abc",
      d: "not-a-seed",
    }),
    ["http://data.europa.eu/esco/skill/1", "cred://abc"],
  );
});

test("GraphModel subgraphFromSeeds honors maxNodes cap", () => {
  const model = new GraphModel();
  const occ = "http://data.europa.eu/esco/occupation/1";
  for (let i = 0; i < 10; i += 1) {
    model.addEssential(occ, "Role", `http://data.europa.eu/esco/skill/${i}`, `Skill ${i}`);
  }
  const subgraph = model.subgraphFromSeeds([occ], {
    maxHops: 2,
    maxNodes: 4,
    addCredentials: true,
  });

  assert.equal(subgraph.nodes.length, 4);
});
