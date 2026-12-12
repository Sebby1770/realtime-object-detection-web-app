import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { matchEvents, scorecard, scoreRecording } from "../scripts/evaluation.mjs";
import { evaluateRule, coverageRanges } from "../static/review/rules.js";

const read = path => readFileSync(new URL(path, import.meta.url));
const run = JSON.parse(read("../static/samples/bench.json"));
const labels = JSON.parse(read("fixtures/bench-labels.json"));

test("checked-in detector observations have matching source bytes, presentation times and scripted labels", () => {
  assert.equal(createHash("sha256").update(read("../static/samples/bench.mp4")).digest("hex"), labels.fingerprint);
  assert.equal(run.source.fingerprint, labels.fingerprint);
  assert.equal(run.total, 210);
  assert.equal(run.observations.length, run.total);
  assert.equal(run.profile.detectorCalls, 184);
  assert.ok(run.observations.every((s, i) => s.seq === i && s.timeUs === i * 200000 && s.timing === "presentation"));
  const options = { ...run.rule, runId: run.id, total: run.total };
  assert.deepEqual(coverageRanges(run.observations, options), [{ kind: "occluded", ...labels.obstruction }]);
  const original = evaluateRule(run.observations, options);
  assert.deepEqual(original, run.fixture.results);
  assert.deepEqual(original.map(e => [e.startUs, e.endUs]), labels.cycles.map(c => [c.startUs, c.endUs]));
  assert.deepEqual(original.map(e => e.status), ["below", "match", "review", "match"]);
  const revised = evaluateRule(run.observations, { ...options, thresholdSec: 8, revision: 2 });
  assert.deepEqual(revised.map(e => e.status), ["below", "below", "review", "match"]);
});

const event = (startUs, endUs, label = "bottle", zone = "bench") => ({ startUs, endUs, label, zone });

test("one-to-one assignment maximizes eligible matches before total overlap, even when greedy matching fails", () => {
  const matches = matchEvents([event(2, 12), event(5, 15)], [event(3, 13), event(0, 10)]);
  assert.deepEqual(matches.map(m => [m.truth, m.predicted]), [[1, 0], [0, 1]]);
  const duplicates = matchEvents([event(0, 10)], [event(0, 7), event(0, 10), event(0, 10)]);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].iou, 1);
  assert.equal(matchEvents([event(0, 10)], [event(0, 5)])[0].iou, 0.5);
  assert.deepEqual(matchEvents([event(0, 10)], [event(0, 4), event(0, 10, "cup"), event(0, 10, "bottle", "door")]), []);
  assert.deepEqual(matchEvents([event(0, 1)], []), []);
});

test("scripted positive behind obstruction counts as an automatic miss, even if accepted by a reviewer", () => {
  const report = { run, rules: [run.rule], events: [{ status: "match", decision: { status: "Accepted" } }] };
  const row = scoreRecording(report, labels);
  const scores = scorecard([row]);
  assert.deepEqual([row.tp, row.fp, row.fn, row.reviewed], [2, 0, 1, 1]);
  assert.deepEqual(row.missed, [[17000000, 29000000]]);
  assert.equal(scores.metrics.coverage, 184 / 210);
  assert.equal(scores.metrics.reviewBurden, 1 / 4);
  assert.equal(scores.metrics.recall, 2 / 3);
  assert.equal(scores.metrics.precision, 1);
  assert.equal(scores.metrics.startP95Sec, 0);
  assert.equal(scores.bootstrapDraws, 0);
  assert.equal(scores.pilot.minimumSampleCounts, false);
  assert.deepEqual(scores.pilot.pointTargets, { recall: false, precision: true, startP95Sec: true,
    endP95Sec: true, coverage: false, reviewBurden: false });
  assert.equal(scores.intervals95.recall.low, null);
  assert.throws(() => scorecard([row, row]), /unique fingerprints/);
});

test("a partial log retains the full denominator and no predictions does not imply perfect precision", () => {
  const row = scoreRecording({ ...run, observations: [] }, labels);
  const { metrics } = scorecard([row]);
  assert.equal(metrics.coverage, 0);
  assert.equal(metrics.recall, 0);
  assert.equal(metrics.precision, null);
  assert.equal(metrics.startP95Sec, null);
  assert.equal(row.fn, 3);
});

test("bootstrap resamples independent recordings as a unit and rejects mismatched sources or rules", () => {
  const row = scoreRecording(run, labels);
  const missing = { ...scoreRecording({ ...run, observations: [] }, labels), fingerprint: "other", setup: "B" };
  const first = scorecard([row, missing], { draws: 300 });
  assert.deepEqual(first, scorecard([row, missing], { draws: 300 }));
  assert.equal(first.bySetup.B.metrics.recall, 0);
  assert.equal(first.intervals95.recall.low, 0);
  assert.equal(first.intervals95.recall.high, 2 / 3);
  assert.ok(first.intervals95.precision.validDraws < 300);
  assert.throws(() => scoreRecording(run, { ...labels, fingerprint: "wrong" }), /fingerprint/);
  assert.throws(() => scoreRecording({ ...run, rule: { ...run.rule, thresholdSec: 8 } }, labels), /frozen rule/);
});


test("review times and adjudication counts include only recorded decisions", () => {
  const cases = structuredClone(labels);
  Object.assign(cases.cycles[0], { correctionSec: 2, rejected: false });
  Object.assign(cases.cycles[1], { correctionSec: 6, rejected: true });
  const row = scoreRecording(run, cases);
  const scores = scorecard([row]);
  assert.equal(scores.metrics.correctionMedianSec, 4);
  assert.equal(scores.counts.adjudicated, 2);
  assert.equal(scores.counts.rejected, 1);
  assert.throws(() => scorecard([row, { ...row, fingerprint: "different", protocol: {} }]), /separately/);
});

test("both recorded 720p performance passes report every slot and all 100 replay decisions", () => {
  const passes = ["benchmark-720p.json", "benchmark-720p-repeat.json"].map(name => JSON.parse(read("../docs/" + name)));
  assert.equal(passes[0].clipSha256, passes[1].clipSha256);
  assert.notEqual(passes[0].id, passes[1].id);
  for (const { source, total, completed, slotsMs, evaluator, fixture, profile } of passes) {
    assert.deepEqual([source.width, source.height, total, completed, slotsMs.length], [1280, 720, 3000, 3000, 3000]);
    assert.equal(profile.covered, total - 26);
    assert.equal(evaluator.additionalDetectorCalls, 0);
    assert.deepEqual(fixture.results.map(e => e.status), ["below", "match", "review", "match"]);
    assert.deepEqual(evaluator.matchCounts, Array.from({ length: 100 }, (_, i) => i % 2 ? 2 : 1));
    const sorted = evaluator.editsMs.toSorted((a, b) => a - b);
    assert.equal(sorted.length, 100);
    assert.equal(evaluator.p50Ms, sorted[49]);
    assert.equal(evaluator.p95Ms, sorted[94]);
  }
});

test("the published scorecard can be regenerated from the released fixture", () => {
  const published = JSON.parse(read("../docs/bench-scorecard.json"));
  const scored = scorecard([scoreRecording(run, labels)]);
  assert.deepEqual(JSON.parse(JSON.stringify(scored)), published);
});
