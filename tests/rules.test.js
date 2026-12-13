import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRule, coverageRanges } from "../static/review/rules.js";

const rule = {
  runId: "A", label: "bottle", confidence: 0.35, thresholdSec: 5, sampleHz: 5, revision: 1,
  zone: { x: 0.25, y: 0.1, width: 0.5, height: 0.8 }, width: 100, height: 100,
};
function detection(cx = 50) {
  return { label: "bottle", confidence: 0.35, box: { x: cx - 5, y: 40, width: 10, height: 20 } };
}

function samples(pattern) {
  return [...pattern].map((code, seq) => ({
    seq, requestedUs: seq * 200000, timeUs: seq * 200000,
    status: ({ "?": "missing", "!": "failed", "#": "missing" })[code] ?? "ok",
    occluded: code === "#", cut: code === "|",
    detections: ({ x: [detection()], b: [detection(25)], o: [detection(10)], m: [detection(), detection(65)] })[code] ?? [],
  }));
}

test("strict limit, entry/exit confirmation, deterministic identities and replay without mutation", () => {
  const log = samples(".x.." + "x".repeat(26) + ".." + "x".repeat(27) + "..");
  const original = structuredClone(log);
  const visits = evaluateRule(log, rule);
  assert.deepEqual(visits.map(v => [v.firstSeq, v.lastSeq, v.durationUs, v.status, v.open]), [
    [4, 29, 5000000, "below", false], [32, 58, 5200000, "match", false],
  ]);
  const replay = evaluateRule(log, { ...rule, revision: 2, thresholdSec: 8 });
  assert.deepEqual(replay.map(v => v.id), visits.map(v => v.id));
  assert.equal(replay[1].revision, 2);
  assert.equal(replay[1].status, "below");
  assert.deepEqual(log, original);
});

test("uses the normalized centre, confidence, class and observation dimensions with boundary hysteresis", () => {
  const log = samples("oobbxxbbxxoo");
  assert.deepEqual(evaluateRule(log, rule).map(v => [v.firstSeq, v.lastSeq]), [[4, 9]]);
  assert.deepEqual(evaluateRule(log, { ...rule, confidence: 0.36 }), []);
  assert.deepEqual(evaluateRule(log, { ...rule, label: "cup" }), []);
  const scaled = log.map(s => ({ ...s, width: 100, height: 100 }));
  assert.deepEqual(evaluateRule(scaled, { ...rule, width: 1000 }), evaluateRule(log, rule));
});

test("a single internal loss is visible and a near-limit gap is unresolved", () => {
  const [visit] = evaluateRule(samples("xx?" + "x".repeat(26) + ".."), rule);
  assert.equal(visit.status, "match");
  assert.deepEqual(visit.gaps, [{ startUs: 400000, endUs: 600000, kind: "missing" }]);
  assert.equal(evaluateRule(samples("xx!" + "x".repeat(24) + ".."), rule)[0].status, "review");
  assert.equal(evaluateRule(samples("xx.xx.."), rule)[0].gaps[0].kind, "clear");
  assert.deepEqual(evaluateRule(samples("x?x.."), rule), []);
});

test("camera cuts, obstruction, possible handoffs and two missing samples prevent an automatic verdict", () => {
  for (const interruption of ["|", "#", "m", "??", "!?", "?.."]) {
    const [visit] = evaluateRule(samples("xxx" + interruption + "xxx.."), { ...rule, thresholdSec: 0.1 });
    assert.equal(visit.status, "review", interruption);
  }
});

test("source presentation time alone determines the boundary, including delayed live samples", () => {
  const log = samples("xxxx..");
  for (const s of log) {
    s.timeUs += 70000 * s.seq;
    s.inferenceMs = 5000;
  }
  assert.equal(evaluateRule(log, { ...rule, thresholdSec: 0.8 })[0].durationUs, 810000);
  const paused = samples("xxx..");
  for (const s of paused.slice(2)) s.timeUs += 10000000;
  assert.equal(evaluateRule(paused, { ...rule, live: true })[0].status, "review");
  assert.equal(evaluateRule(samples("xxx"), { ...rule, live: true })[0].open, true);
  assert.equal(evaluateRule(samples("xxx"), { ...rule, live: true, thresholdSec: 0.1 })[0].status, "match");
  assert.equal(evaluateRule(samples("xxx"), rule)[0].status, "review");
  assert.equal(evaluateRule(samples("xxx"), { ...rule, live: true, finalized: true })[0].status, "review");
  const late = samples("xx").map(s => ({ ...s, timeUs: s.timeUs + 600000 }));
  assert.deepEqual(coverageRanges(late, { ...rule, live: true }), [{ kind: "missing", startUs: 0, endUs: 600000 }]);
  assert.equal(evaluateRule(late, { ...rule, live: true })[0].status, "review");
});

test("failed, occluded and unscanned ranges remain separate and a partial run cannot receive a pass", () => {
  const log = samples("xx?!!##x..xx").filter(s => s.seq !== 7);
  const options = { ...rule, total: 15, durationUs: 2900000 };
  assert.deepEqual(coverageRanges(log, options), [
    { kind: "missing", startUs: 400000, endUs: 600000 },
    { kind: "failed", startUs: 600000, endUs: 1000000 },
    { kind: "occluded", startUs: 1000000, endUs: 1400000 },
    { kind: "unprocessed", startUs: 1400000, endUs: 1600000 },
    { kind: "unprocessed", startUs: 2400000, endUs: 2900000 },
  ]);
  assert.deepEqual(evaluateRule(log, options).map(v => v.status), ["review", "review"]);
  assert.deepEqual(coverageRanges([], { total: 3000, sampleHz: 5 }),
    [{ kind: "unprocessed", startUs: 0, endUs: 600000000 }]);
  assert.throws(() => evaluateRule(log.reverse(), options), /sequence order/);
});

test("live coverage uses half-open slots despite capture jitter and counts only skipped slots", () => {
  const live = { ...rule, live: true, finalized: true, total: 4, durationUs: 780000 };
  const log = samples("xx..");
  [150000, 200000, 599999, 600000].forEach((timeUs, i) => { log[i].timeUs = timeUs; });
  assert.deepEqual(coverageRanges(log, live), []);
  const [visit] = evaluateRule(log, live);
  assert.equal(visit.status, "below");
  assert.equal(visit.durationUs, 50000);
  // The slot from 200 through 400 ms is empty, even though sequence IDs
  // remain consecutive. A capture at 599.999 ms is still in the next slot.
  const skipped = log.filter((_, i) => i !== 1).map((s, seq) => ({ ...s, seq }));
  assert.deepEqual(coverageRanges(skipped, live), [{ kind: "missing", startUs: 200000, endUs: 400000 }]);
});

test("stopping during a pause retains the unobserved tail, including a partially elapsed final slot", () => {
  const options = { ...rule, live: true, finalized: true, thresholdSec: 0.1, total: 8, durationUs: 1450000 };
  const log = samples("xx");
  assert.deepEqual(coverageRanges(log, options), [{ kind: "missing", startUs: 400000, endUs: 1450000 }]);
  const [event] = evaluateRule(log, options);
  assert.equal(event.status, "review");
  assert.equal(event.endUs, 200000);
  assert.deepEqual(event.gaps, coverageRanges(log, options));
  assert.deepEqual(coverageRanges([], options), [{ kind: "missing", startUs: 0, endUs: 1450000 }]);
  assert.deepEqual(coverageRanges(log, { ...options, finalized: false }), []);
  const sparse = log.map((s, i) => ({ ...s, timeUs: [450000, 790000][i] }));
  assert.deepEqual(coverageRanges(sparse, options), [
    { kind: "missing", startUs: 0, endUs: 400000 },
    { kind: "missing", startUs: 800000, endUs: 1450000 },
  ]);
});
