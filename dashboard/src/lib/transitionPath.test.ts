import test from "node:test";
import assert from "node:assert/strict";
import { GraphModel } from "./graphModel.ts";
import { computeTransitionPlan, skillHopsFromOccupationEssentials } from "./transitionPath.ts";

test("skillHopsFromOccupationEssentials: shared occupation links skills at depth 1", () => {
  const m = new GraphModel();
  const occ1 = "http://data.europa.eu/esco/occupation/o1";
  const occ2 = "http://data.europa.eu/esco/occupation/o2";
  m.addEssential(occ1, "Role1", "http://data.europa.eu/esco/skill/sA", "skill A");
  m.addEssential(occ1, "Role1", "http://data.europa.eu/esco/skill/sB", "skill B");
  m.addEssential(occ2, "Role2", "http://data.europa.eu/esco/skill/sB", "skill B");
  m.addEssential(occ2, "Role2", "http://data.europa.eu/esco/skill/sC", "skill C");

  const d = skillHopsFromOccupationEssentials(m, occ1);
  assert.equal(d.get("http://data.europa.eu/esco/skill/sA"), 0);
  assert.equal(d.get("http://data.europa.eu/esco/skill/sB"), 0);
  assert.equal(d.get("http://data.europa.eu/esco/skill/sC"), 1);
});

test("computeTransitionPlan: orders missing skills by BFS distance", () => {
  const m = new GraphModel();
  const occA = "http://data.europa.eu/esco/occupation/a";
  const occB = "http://data.europa.eu/esco/occupation/b";
  m.addEssential(occA, "A", "http://data.europa.eu/esco/skill/s0", "near");
  m.addEssential(occA, "A", "http://data.europa.eu/esco/skill/s1", "start2");
  const occBridge = "http://data.europa.eu/esco/occupation/bridge";
  m.addEssential(occBridge, "Br", "http://data.europa.eu/esco/skill/s0", "near");
  m.addEssential(occBridge, "Br", "http://data.europa.eu/esco/skill/sMid", "mid");
  const occFar = "http://data.europa.eu/esco/occupation/far";
  m.addEssential(occFar, "F", "http://data.europa.eu/esco/skill/sMid", "mid");
  m.addEssential(occFar, "F", "http://data.europa.eu/esco/skill/sFar", "far");
  m.addEssential(occB, "B", "http://data.europa.eu/esco/skill/sMid", "mid");
  m.addEssential(occB, "B", "http://data.europa.eu/esco/skill/sFar", "far");

  const cred = "c1";
  m.addTeaches(cred, "Cred bundle", "http://data.europa.eu/esco/skill/sMid");
  m.addTeaches(cred, "Cred bundle", "http://data.europa.eu/esco/skill/sFar");

  const r = computeTransitionPlan(m, occA, occB);
  const order = r.missingSkills.map((x) => x.uri);
  const idxMid = order.indexOf("http://data.europa.eu/esco/skill/sMid");
  const idxFar = order.indexOf("http://data.europa.eu/esco/skill/sFar");
  assert.ok(idxMid < idxFar, "mid should be closer in BFS order than far");
  assert.equal(r.credentialSteps.length, 1);
  assert.equal(r.credentialSteps[0]!.clusterId, cred);
});
