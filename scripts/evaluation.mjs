/** Offline event scoring. Usage and JSON schema in docs/BENCHMARK.md. */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { recipe, validateRun } from "../static/review/evidence.js";
import { evaluateRule } from "../static/review/rules.js";

const percentile = (values, q) => values.length ? values.toSorted((a, b) => a - b)[Math.ceil(values.length * q) - 1] : null;
const ratio = (n, d) => d ? n / d : null;
function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function iou(a, b) {
  if (a.label !== b.label || !isDeepStrictEqual(a.zone, b.zone)) return 0;
  const intersection = Math.min(a.endUs, b.endUs) - Math.max(a.startUs, b.startUs);
  return intersection > 0 ? intersection / (Math.max(a.endUs, b.endUs) - Math.min(a.startUs, b.startUs)) : 0;
}

// Hungarian assignment with zero weight for unmatched rows. One extra eligible
// match is worth more than the total possible IoU improvement across all rows.
export function matchEvents(truth, predicted) {
  const n = truth.length;
  const m = Math.max(n, predicted.length);
  if (!n || !predicted.length) return [];
  const weights = truth.map(a => predicted.map(b => {
    const overlap = iou(a, b);
    return overlap >= 0.5 ? n + 1 + overlap : 0;
  }));
  const rows = new Int32Array(m + 1);
  const previous = new Int32Array(m + 1);
  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  for (let i = 1; i <= n; i++) {
    rows[0] = i;
    let j = 0;
    const slack = new Float64Array(m + 1).fill(Infinity);
    const used = new Uint8Array(m + 1);
    do {
      used[j] = 1;
      const row = rows[j];
      let delta = Infinity;
      let next = 0;
      for (let k = 1; k <= m; k++) {
        if (used[k]) continue;
        const cost = -(weights[row - 1][k - 1] ?? 0) - u[row] - v[k];
        if (cost < slack[k]) {
          slack[k] = cost;
          previous[k] = j;
        }
        if (slack[k] < delta) {
          delta = slack[k];
          next = k;
        }
      }
      for (let k = 0; k <= m; k++) {
        if (used[k]) {
          u[rows[k]] += delta;
          v[k] -= delta;
        } else slack[k] -= delta;
      }
      j = next;
    } while (rows[j]);
    do {
      const from = previous[j];
      rows[j] = rows[from];
      j = from;
    } while (j);
  }
  const matches = [];
  for (let k = 1; k <= predicted.length; k++) {
    const row = rows[k] - 1;
    if (row >= 0 && weights[row][k - 1]) {
      matches.push({ truth: row, predicted: k - 1, iou: iou(truth[row], predicted[k - 1]) });
    }
  }
  return matches;
}

// Score independently annotated cycles, including negative or empty cycles.
// Recompute predictions from the log so human decisions never inflate recall.
export function scoreRecording(report, labels) {
  const run = validateRun(report.run ?? report);
  const rule = recipe(report.rules?.at(-1) ?? run.rule, run.floor);
  if (!labels.id || !labels.setup || labels.fingerprint !== run.source.fingerprint ||
      !isDeepStrictEqual(rule, recipe(labels.rule)) || labels.rule.sampleHz !== run.fps) {
    throw new Error("Recording fingerprint, setup or frozen rule does not match the labels.");
  }
  if (!Array.isArray(labels.cycles) || !labels.cycles.length) throw new Error("Expected labeled cycles.");
  const cycles = labels.cycles.map(cycle => {
    if (typeof cycle.positive !== "boolean" || !Number.isSafeInteger(cycle.startUs) || cycle.startUs < 0 ||
        !Number.isSafeInteger(cycle.endUs) || cycle.endUs <= cycle.startUs || cycle.endUs > run.durationUs ||
        (cycle.rejected != null && typeof cycle.rejected !== "boolean") ||
        (cycle.correctionSec != null && !(Number.isFinite(cycle.correctionSec) && cycle.correctionSec >= 0))) {
      throw new Error("Invalid cycle bounds, classification or review time.");
    }
    return { ...cycle, label: rule.label, zone: rule.zone };
  });
  const results = evaluateRule(run.observations, { ...rule, width: run.width, height: run.height,
    sampleHz: run.fps, durationUs: run.durationUs, total: run.total, runId: run.id });
  const automatic = results.filter(e => e.status === "match").map(e => ({ ...e, zone: rule.zone }));
  const review = results.filter(e => e.status === "review");
  const positive = cycles.filter(c => c.positive);
  const matches = matchEvents(positive, automatic);
  const errors = key => matches.map(m => Math.abs(positive[m.truth][key] - automatic[m.predicted][key]) / 1e6);
  return {
    id: labels.id, setup: labels.setup, fingerprint: labels.fingerprint, durationUs: run.durationUs,
    protocol: { label: rule.label, confidence: rule.confidence, thresholdSec: rule.thresholdSec, fps: run.fps,
      engineId: run.engineId, modelHash: run.profile?.modelHash ?? null },
    cycles: cycles.length, positives: positive.length, predictions: automatic.length, tp: matches.length,
    fp: automatic.length - matches.length, fn: positive.length - matches.length,
    reviewed: cycles.filter(c => review.some(e => c.startUs < e.endUs && e.startUs < c.endUs)).length,
    reviewEvents: review.length, planned: run.total, covered: run.observations.filter(s => s.status === "ok").length,
    startSec: errors("startUs"), endSec: errors("endUs"), matches,
    missed: positive.filter((_, i) => !matches.some(m => m.truth === i)).map(c => [c.startUs, c.endUs]),
    correctionSec: cycles.flatMap(c => c.correctionSec == null ? [] : [c.correctionSec]),
    rejected: cycles.filter(c => c.rejected === true).length,
    adjudicated: cycles.filter(c => typeof c.rejected === "boolean").length,
  };
}

function aggregate(records) {
  const sum = key => records.reduce((total, row) => total + row[key], 0);
  const p95 = key => percentile(records.flatMap(r => r[key]), 0.95);
  const counts = Object.fromEntries(["positives", "predictions", "tp", "fp", "fn", "planned", "covered", "cycles",
    "reviewed", "reviewEvents", "rejected", "adjudicated"].map(key => [key, sum(key)]));
  const { tp, fp, positives, predictions, covered, planned, reviewed, cycles } = counts;
  return { recordings: records.length, counts,
    metrics: { recall: ratio(tp, positives), precision: ratio(tp, predictions),
      falseAlertsPerHour: ratio(fp * 3.6e9, sum("durationUs")), coverage: ratio(covered, planned),
      reviewBurden: ratio(reviewed, cycles), startP95Sec: p95("startSec"), endP95Sec: p95("endSec"),
      correctionMedianSec: median(records.flatMap(r => r.correctionSec)) } };
}

export function scorecard(records, { draws = 2000, seed = 1729 } = {}) {
  if (!records.length || new Set(records.map(r => r.fingerprint)).size !== records.length) {
    throw new Error("Provide independent recordings with unique fingerprints.");
  }
  if (records.some(r => !isDeepStrictEqual(r.protocol, records[0].protocol))) {
    throw new Error("Score different detection and timing protocols separately.");
  }
  const total = aggregate(records);
  // Whole-recording percentile bootstrap. Keep undefined denominator counts
  // explicit, including resamples without positive labels or predictions.
  let state = seed;
  const pick = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return records[Math.floor(state / 2 ** 32 * records.length)];
  };
  const trials = records.length < 2 ? [] : Array.from({ length: draws }, () =>
    aggregate(Array.from({ length: records.length }, pick)).metrics);
  const intervals95 = Object.fromEntries(Object.keys(total.metrics).map(key => {
    const samples = trials.map(row => row[key]).filter(Number.isFinite);
    return [key, { validDraws: samples.length, low: percentile(samples, 0.025), high: percentile(samples, 0.975) }];
  }));
  const { metrics, counts } = total;
  const atLeast = (value, target) => value == null ? null : value >= target;
  const atMost = (value, target) => value == null ? null : value <= target;
  const pilot = {
    minimumSampleCounts: records.length >= 30 && counts.positives >= 100 &&
      counts.cycles - counts.positives >= 100 && new Set(records.map(r => r.setup)).size >= 3,
    pointTargets: {
      recall: atLeast(metrics.recall, 0.95), precision: atLeast(metrics.precision, 0.90),
      startP95Sec: atMost(metrics.startP95Sec, 0.5), endP95Sec: atMost(metrics.endP95Sec, 0.5),
      coverage: atLeast(metrics.coverage, 0.99), reviewBurden: atMost(metrics.reviewBurden, 0.15),
    },
  };
  return { ...total, pilot, intervals95, seed, bootstrapDraws: trials.length,
    bySetup: Object.fromEntries(Object.entries(Object.groupBy(records, r => r.setup)).map(([k, rows]) => [k, aggregate(rows)])),
    records };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  if (files.length % 2) throw new Error("Supply pairs of report.json and labels.json paths.");
  if (!files.length) files.push(new URL("../static/samples/bench.json", import.meta.url),
    new URL("../tests/fixtures/bench-labels.json", import.meta.url));
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const records = [];
  for (let i = 0; i < files.length; i += 2) records.push(scoreRecording(read(files[i]), read(files[i + 1])));
  console.log(JSON.stringify(scorecard(records), null, 2));
}
