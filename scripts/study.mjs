/**
 * Counterbalanced paired study. No recordings, network calls or example results.
 * See docs/STUDY.md for the timing protocol and the meaning of each field.
 */
import { createHash, randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FORMAT = "realtime-detection/paired-study@1";
const REVIEWERS = 6;
const PAIRS = 4;
const METHODS = ["baseline", "review"];
const WEEK = 7 * 86_400_000;

function check(value, message) {
  if (!value) throw new Error(message);
}

function randomGenerator(seed) {
  // Seeded integer permutation for reproducibility, not for concealing labels.
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function shuffle(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function template(seed = randomInt(2 ** 32)) {
  check(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32, "Seed must be a 32-bit unsigned integer.");
  const random = randomGenerator(seed);
  const pairs = [1, 2, 3, 4];
  // Every possible choice of two out of four pairs occurs once. Balance
  // which method starts each pair separately from which recording it gets.
  const choices = pairs.flatMap(a => pairs.filter(b => b > a).map(b => [a, b]));
  const baselineFirst = shuffle(choices, random);
  const baselineA = shuffle(choices, random);
  const recordings = {};
  for (const pair of pairs) {
    for (const side of ["A", "B"]) recordings[pair + side] = { recordingId: null, blindedLabelId: null };
  }
  const attempts = [];
  for (let i = 0; i < REVIEWERS; i++) {
    const reviewer = "R" + (i + 1);
    for (const pair of shuffle(pairs, random)) {
      const first = baselineFirst[i].includes(pair) ? "baseline" : "review";
      for (const method of [first, METHODS.find(m => m !== first)]) {
        const side = baselineA[i].includes(pair) === (method === "baseline") ? "A" : "B";
        attempts.push({
          reviewer, pair, method, clip: pair + side,
          elapsedSec: null, activeSec: null, correctionSec: null, supportRequests: null,
          preparation: method === "baseline" ? "ordinary" : null, outcome: null, assessmentId: null,
        });
      }
    }
  }
  return { format: FORMAT, seed, recordings, attempts, repeatWeeks: [] };
}

function reference(value) {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 256;
}

export function validate(study) {
  check(study?.format === FORMAT && Number.isInteger(study.seed), "Unrecognized study format or missing seed.");
  const planned = template(study.seed);
  const ids = new Set();
  const assessments = new Set();
  for (const clip of Object.keys(planned.recordings)) {
    const record = study.recordings?.[clip];
    check(reference(record?.recordingId) && reference(record?.blindedLabelId), `Add recording and blinded label IDs for ${clip}.`);
    check(!ids.has(record.recordingId), "Each matched clip must be a different recording.");
    ids.add(record.recordingId);
  }
  check(Array.isArray(study.attempts) && study.attempts.length === REVIEWERS * PAIRS * 2, "Expected 48 attempts.");
  for (const [i, row] of study.attempts.entries()) {
    const context = `Attempt ${i + 1}`;
    for (const key of ["reviewer", "pair", "method", "clip"]) {
      check(row?.[key] === planned.attempts[i][key], `${context} changed the seeded assignment (${key}).`);
    }
    check(Number.isFinite(row.elapsedSec) && row.elapsedSec > 0 &&
      Number.isFinite(row.activeSec) && row.activeSec >= 0 && row.activeSec <= row.elapsedSec &&
      Number.isFinite(row.correctionSec) && row.correctionSec >= 0 && row.correctionSec <= row.activeSec,
    `${context} needs elapsed, active and correction seconds in descending order.`);
    check(Number.isSafeInteger(row.supportRequests) && row.supportRequests >= 0, `${context} needs a support request count.`);
    check(["correct", "incorrect", "abandoned"].includes(row.outcome), `${context} needs a blinded outcome.`);
    check(reference(row.assessmentId) && !assessments.has(row.assessmentId), `${context} needs a unique assessment ID.`);
    assessments.add(row.assessmentId);
    check(row.method === "baseline" ? row.preparation === "ordinary" : ["first-scan", "prepared"].includes(row.preparation),
      `${context} has invalid preparation.`);
  }
  check(Array.isArray(study.repeatWeeks), "Missing repeatWeeks array.");
  for (const row of study.repeatWeeks) {
    const date = new Date(row?.weekOf);
    check(reference(row?.team) && Number.isFinite(date.getTime()) && date.getUTCDay() === 1 &&
      date.toISOString().slice(0, 10) === row.weekOf, "Repeat weeks need a team and a Monday in YYYY-MM-DD format.");
    check(reference(row.recordingId) && !ids.has(row.recordingId), "Each repeat needs a fresh recording ID.");
    ids.add(row.recordingId);
  }
  return study;
}

function median(numbers) {
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quality(attempts) {
  const count = outcome => attempts.filter(a => a.outcome === outcome).length;
  return {
    attempts: attempts.length, correct: count("correct"), incorrect: count("incorrect"), abandoned: count("abandoned"),
    accuracy: count("correct") / attempts.length,
    supportRequests: attempts.reduce((sum, a) => sum + a.supportRequests, 0),
    repeatRequests: attempts.reduce((sum, a) => sum + Math.max(0, a.supportRequests - 1), 0),
    medianCorrectionSec: median(attempts.map(a => a.correctionSec)),
  };
}

function timing(pairs) {
  const valid = pairs.filter(pair => pair.every(a => a.outcome === "correct"));
  const reviewers = [];
  for (let i = 1; i <= REVIEWERS; i++) {
    const reviewer = "R" + i;
    const rows = valid.filter(([a]) => a.reviewer === reviewer);
    reviewers.push({
      reviewer, correctPairs: rows.length,
      medianElapsedSecSaved: median(rows.map(([a, b]) => a.elapsedSec - b.elapsedSec)),
      medianElapsedFractionSaved: median(rows.map(([a, b]) => 1 - b.elapsedSec / a.elapsedSec)),
      medianActiveSecSaved: median(rows.map(([a, b]) => a.activeSec - b.activeSec)),
    });
  }
  const savings = reviewers.map(r => r.medianElapsedFractionSaved).filter(Number.isFinite);
  return {
    pairs: pairs.length, correctPairs: valid.length, excludedPairs: pairs.length - valid.length,
    reviewers, reviewersWithCorrectPairs: savings.length, medianElapsedFractionSaved: median(savings),
    range: savings.length ? [Math.min(...savings), Math.max(...savings)] : null,
    medianActiveSecSaved: median(reviewers.map(r => r.medianActiveSecSaved).filter(Number.isFinite)),
  };
}

function repeated(weeks) {
  const teams = new Map();
  for (const row of weeks) {
    if (!teams.has(row.team)) teams.set(row.team, new Set());
    teams.get(row.team).add(Date.parse(row.weekOf));
  }
  return [...teams.values()].some(days => [...days].some(day => days.has(day + WEEK) && days.has(day + 2 * WEEK)));
}

export function summarize(input) {
  const { seed, attempts, repeatWeeks } = validate(input);
  const pairs = [];
  for (let i = 0; i < attempts.length; i += 2) {
    const pair = attempts.slice(i, i + 2);
    pairs.push(pair[0].method === "baseline" ? pair : pair.reverse());
  }
  const methods = Object.fromEntries(METHODS.map(method => [method, quality(attempts.filter(a => a.method === method))]));
  const overall = timing(pairs);
  const gates = {
    medianTimeHalved: overall.reviewersWithCorrectPairs === REVIEWERS ? overall.medianElapsedFractionSaved >= 0.5 : null,
    accuracyMaintained: methods.review.accuracy >= methods.baseline.accuracy,
    threeConsecutiveWeeks: repeated(repeatWeeks),
  };
  return {
    seed, methods, overall,
    firstScan: timing(pairs.filter(([, app]) => app.preparation === "first-scan")),
    prepared: timing(pairs.filter(([, app]) => app.preparation === "prepared")),
    gates, workflowTargetsMet: Object.values(gates).every(value => value === true),
  };
}

function main([command, path, seed]) {
  check(path && ["init", "validate", "summary"].includes(command), "Usage: node scripts/study.mjs init|validate|summary file.json [seed]");
  if (command === "init") {
    const study = template(seed === undefined ? undefined : Number(seed));
    writeFileSync(path, JSON.stringify(study, null, 2) + "\n", { flag: "wx" });
    console.log(`Created ${path} with seed ${study.seed} and 48 blank attempts.`);
    return;
  }
  const bytes = readFileSync(path);
  const study = JSON.parse(bytes.toString("utf8"));
  if (command === "validate") {
    validate(study);
    console.log("Validated all 48 attempts and the seeded assignments.");
  } else {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    console.log(JSON.stringify({ sha256, ...summarize(study) }, null, 2));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
