import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCanonicalClusterPayload,
  buildCanonicalScopeOptions,
  resolveCanonicalFocusNodeId,
} from "./canonicalGraphView.ts";
import type { GraphNetworkEdge, GraphNetworkNode } from "./types.ts";

test("resolveCanonicalFocusNodeId resolves exact ids, entity ids, and profile stems", () => {
  const nodes: GraphNetworkNode[] = [
    {
      id: "profile:p01-new-grad-smart-manufacturing",
      nodeType: "profile",
      entityId: "p01-new-grad-smart-manufacturing",
      entityUri: null,
      label: "Profile A",
      subtitle: "",
      degree: 2,
    },
    {
      id: "esco_occupation:occ-1",
      nodeType: "esco_occupation",
      entityId: "occ-1",
      entityUri: "occ-1",
      label: "Occupation",
      subtitle: "",
      degree: 1,
    },
  ];

  assert.equal(
    resolveCanonicalFocusNodeId(nodes, "profile:p01-new-grad-smart-manufacturing"),
    "profile:p01-new-grad-smart-manufacturing",
  );
  assert.equal(
    resolveCanonicalFocusNodeId(nodes, "p01-new-grad-smart-manufacturing"),
    "profile:p01-new-grad-smart-manufacturing",
  );
  assert.equal(
    resolveCanonicalFocusNodeId(nodes, "p01-network-to-ai"),
    "profile:p01-new-grad-smart-manufacturing",
  );
});

test("buildCanonicalClusterPayload derives a profile pathway subgraph with covered and missing skills", () => {
  const nodes: GraphNetworkNode[] = [
    {
      id: "profile:p01",
      nodeType: "profile",
      entityId: "p01",
      entityUri: null,
      label: "Profile",
      subtitle: "",
      degree: 2,
    },
    {
      id: "esco_occupation:occ1",
      nodeType: "esco_occupation",
      entityId: "occ1",
      entityUri: "occ1",
      label: "Data engineer",
      subtitle: "",
      degree: 3,
    },
    {
      id: "esco_skill:skill1",
      nodeType: "esco_skill",
      entityId: "skill1",
      entityUri: "skill1",
      label: "Python",
      subtitle: "",
      degree: 3,
    },
    {
      id: "esco_skill:skill2",
      nodeType: "esco_skill",
      entityId: "skill2",
      entityUri: "skill2",
      label: "Airflow",
      subtitle: "",
      degree: 3,
    },
    {
      id: "microcredential:course1",
      nodeType: "microcredential",
      entityId: "course1",
      entityUri: "course1",
      label: "Airflow course",
      subtitle: "",
      degree: 1,
    },
    {
      id: "job_posting:job1",
      nodeType: "job_posting",
      entityId: "job1",
      entityUri: null,
      label: "DE job",
      subtitle: "",
      degree: 2,
      sourceCount: 6,
    },
  ];

  const edges: GraphNetworkEdge[] = [
    { id: "e1", source: "profile:p01", target: "esco_skill:skill1", edgeType: "HAS_SKILL" },
    { id: "e2", source: "profile:p01", target: "esco_occupation:occ1", edgeType: "ALIGNS_TO_OCCUPATION" },
    { id: "e3", source: "esco_occupation:occ1", target: "esco_skill:skill1", edgeType: "REQUIRES_ESSENTIAL_SKILL" },
    { id: "e4", source: "esco_occupation:occ1", target: "esco_skill:skill2", edgeType: "REQUIRES_ESSENTIAL_SKILL" },
    { id: "e5", source: "microcredential:course1", target: "esco_skill:skill2", edgeType: "TEACHES_SKILL" },
    { id: "e6", source: "job_posting:job1", target: "esco_skill:skill2", edgeType: "REQUIRES_SKILL" },
    { id: "e7", source: "job_posting:job1", target: "esco_occupation:occ1", edgeType: "MAPS_TO_OCCUPATION" },
  ];

  const payload = buildCanonicalClusterPayload({ nodes, edges }, "profile:p01");
  const byId = new Map(payload.nodes.map((node) => [node.id, node]));

  assert.equal(byId.get("profile:p01")?.kind, "profile");
  assert.equal(byId.get("esco_occupation:occ1")?.kind, "occupation");
  assert.equal(byId.get("esco_skill:skill1")?.kind, "skill_covered");
  assert.equal(byId.get("esco_skill:skill2")?.kind, "skill_gap");
  assert.equal(byId.get("microcredential:course1")?.kind, "microcredential");
  assert.equal(byId.get("job_posting:job1")?.kind, "posting");
  assert.equal(byId.get("job_posting:job1")?.frequency, 6);
  assert.equal(byId.get("esco_occupation:occ1")?.frequency, 6);
  assert.equal(byId.get("esco_skill:skill2")?.frequency, 7);
  assert.ok(payload.edges.some((edge) => edge.source === "profile:p01" && edge.target === "esco_skill:skill1"));
  assert.ok(payload.edges.some((edge) => edge.source === "job_posting:job1" && edge.target === "esco_occupation:occ1"));
});

test("complete scope includes all supporting credentials for an occupation", () => {
  const nodes: GraphNetworkNode[] = [
    {
      id: "esco_occupation:occ1",
      nodeType: "esco_occupation",
      entityId: "occ1",
      entityUri: "occ1",
      label: "Process engineer",
      subtitle: "",
      degree: 5,
    },
    {
      id: "esco_skill:skill1",
      nodeType: "esco_skill",
      entityId: "skill1",
      entityUri: "skill1",
      label: "Engineering principles",
      subtitle: "",
      degree: 4,
    },
    {
      id: "esco_skill:skill2",
      nodeType: "esco_skill",
      entityId: "skill2",
      entityUri: "skill2",
      label: "Technical drawings",
      subtitle: "",
      degree: 4,
    },
    ...Array.from({ length: 10 }, (_, index) => ({
      id: `microcredential:course${index + 1}`,
      nodeType: "microcredential" as const,
      entityId: `course${index + 1}`,
      entityUri: `course${index + 1}`,
      label: `Course ${index + 1}`,
      subtitle: "",
      degree: 1,
    })),
  ];

  const edges: GraphNetworkEdge[] = [
    {
      id: "e_occ_skill_1",
      source: "esco_occupation:occ1",
      target: "esco_skill:skill1",
      edgeType: "REQUIRES_ESSENTIAL_SKILL",
    },
    {
      id: "e_occ_skill_2",
      source: "esco_occupation:occ1",
      target: "esco_skill:skill2",
      edgeType: "REQUIRES_ESSENTIAL_SKILL",
    },
    ...Array.from({ length: 10 }, (_, index) => ({
      id: `e_course_${index + 1}`,
      source: `microcredential:course${index + 1}`,
      target: index % 2 === 0 ? "esco_skill:skill1" : "esco_skill:skill2",
      edgeType: "TEACHES_SKILL" as const,
    })),
  ];

  const focusedPayload = buildCanonicalClusterPayload(
    { nodes, edges },
    "esco_occupation:occ1",
    buildCanonicalScopeOptions("focused"),
  );
  const completePayload = buildCanonicalClusterPayload(
    { nodes, edges },
    "esco_occupation:occ1",
    buildCanonicalScopeOptions("complete"),
  );

  const focusedCredentialCount = focusedPayload.nodes.filter(
    (node) => node.kind === "microcredential",
  ).length;
  const completeCredentialCount = completePayload.nodes.filter(
    (node) => node.kind === "microcredential",
  ).length;

  assert.equal(focusedCredentialCount, 8);
  assert.equal(completeCredentialCount, 10);
});
