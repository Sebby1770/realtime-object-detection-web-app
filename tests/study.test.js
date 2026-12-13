import assert from "node:assert/strict";
import test from "node:test";
import { summarize, template, validate } from "../scripts/study.mjs";

// Arithmetic fixtures only. The CLI itself creates no outcomes or timings.
function filled() {
  const study = template(13);
  for (const [key, clip] of Object.entries(study.recordings)) {
    clip.recordingId = "clip-" + key;
    clip.blindedLabelId = "truth-" + key;
  }
  study.attempts.forEach((a, i) => {
    const baseline = a.method === "baseline";
    Object.assign(a, {
      elapsedSec: baseline ? 120 : 60, activeSec: baseline ? 110 : 40,
      outcome: "correct", supportRequests: 0, correctionSec: 0, assessmentId: "score-" + i,
      preparation: baseline ? "ordinary" : a.pair > 2 ? "first-scan" : "prepared",
    });
  });
  return study;
}

test("seed reproduces blank assignments balanced for order and clip", () => {
  const plan = template(0);
  assert.deepEqual(plan, template(0));
  assert.notDeepEqual(plan.attempts, template(1).attempts);
  assert.equal(plan.attempts.length, 48);
  assert.ok(plan.attempts.every(a => a.outcome === null && a.elapsedSec === null));
  const first = plan.attempts.filter((_, i) => i % 2 === 0);
  for (let i = 1; i <= 6; i++) {
    const rows = plan.attempts.filter(a => a.reviewer === "R" + i);
    assert.equal(new Set(rows.map(a => a.clip)).size, 8);
    assert.equal(first.filter(a => a.reviewer === "R" + i && a.method === "review").length, 2);
  }
  for (let pair = 1; pair <= 4; pair++) {
    assert.equal(first.filter(a => a.pair === pair && a.method === "review").length, 3);
    assert.equal(plan.attempts.filter(a => a.clip === pair + "A" && a.method === "review").length, 3);
  }
  assert.throws(() => validate(plan), /blinded label/);
  assert.throws(() => template(-5), /Seed/);
});

test("incomplete, duplicated or reordered records cannot produce a result", () => {
  const study = filled();
  study.attempts[0].activeSec = 1000;
  assert.throws(() => summarize(study), /descending/);
  study.attempts[0].activeSec = 1;
  study.attempts.reverse();
  assert.throws(() => validate(study), /assignment/);
  study.attempts.reverse();
  study.attempts[1].assessmentId = study.attempts[0].assessmentId;
  assert.throws(() => summarize(study), /unique assessment/);
  study.attempts.pop();
  assert.throws(() => summarize(study), /48 attempts/);
});

test("paired time distinguishes first scans, active time and evidence of weekly repeat use", () => {
  const study = filled();
  const result = summarize(study);
  assert.equal(result.overall.medianElapsedFractionSaved, 0.5);
  assert.equal(result.overall.medianActiveSecSaved, 70);
  assert.equal(result.firstScan.pairs, 12);
  assert.equal(result.prepared.pairs, 12);
  assert.equal(result.gates.medianTimeHalved, true);
  assert.equal(result.workflowTargetsMet, false);
  study.repeatWeeks = ["2026-12-28", "2027-01-04", "2027-01-11"].map((weekOf, i) => ({
    team: "test", weekOf, recordingId: "fresh" + i,
  }));
  assert.equal(summarize(study).workflowTargetsMet, true);
  study.repeatWeeks[1].team = "second";
  assert.equal(summarize(study).workflowTargetsMet, false);
  study.repeatWeeks[0].recordingId = "clip-1A";
  assert.throws(() => summarize(study), /fresh/);
});

test("incorrect and abandoned handoffs remain in quality counts and suppress unsupported timing gates", () => {
  const study = filled();
  for (const row of study.attempts) {
    if (row.reviewer === "R1" && row.method === "review") {
      row.outcome = row.pair === 1 ? "incorrect" : "abandoned";
      row.supportRequests = 3;
    }
    if (row.reviewer === "R2" && row.method === "review") row.elapsedSec = 180;
  }
  const result = summarize(study);
  assert.equal(result.methods.review.incorrect, 1);
  assert.equal(result.methods.review.abandoned, 3);
  assert.equal(result.methods.review.repeatRequests, 8);
  assert.equal(result.methods.review.accuracy, 20 / 24);
  assert.equal(result.overall.excludedPairs, 4);
  assert.deepEqual(result.overall.range, [-0.5, 0.5]);
  assert.equal(result.gates.medianTimeHalved, null);
  assert.equal(result.gates.accuracyMaintained, false);
  assert.equal(result.workflowTargetsMet, false);
});
