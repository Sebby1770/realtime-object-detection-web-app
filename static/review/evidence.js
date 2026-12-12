import { coverageRanges } from "./rules.js";

/** Review state is separate from observations. Replaying edits never mutates the detector log. */
export const FORMAT = "realtime-detection/review@1";
export const RECIPE = "realtime-detection/rule@1";
export const initialRule = {
  label: "bottle", confidence: 0.35, thresholdSec: 5,
  zone: { x: 0, y: 0, width: 1, height: 1 }, revision: 1,
};
export const verdicts = { match: "Match", review: "Needs review", below: "Below limit" };
export function timestamp(us) {
  const tenths = Math.round(us / 100000);
  return Math.floor(tenths / 600) + ":" + String(Math.floor(tenths / 10) % 60).padStart(2, "0") + "." + tenths % 10;
}

function check(ok, message = "Invalid or unsupported evidence file.") {
  if (!ok) throw new Error(message);
}
const between = (n, low, high) => Number.isFinite(n) && n >= low && n <= high;
const bounded = (s, n = 128) => typeof s === "string" && s.length <= n;

export function recipe(input, floor = 0) {
  const { label, confidence, thresholdSec, zone } = input || {};
  check(bounded(label, 60) && label.trim() && between(thresholdSec, 0, 86400) && between(confidence, 0, 1));
  check(confidence >= floor, "This rule needs scores below the saved floor. Run a new scan with a lower floor.");
  const { x, y, width, height } = zone || {};
  check([x, y, width, height].every(n => between(n, 0, 1)) && width > 0 && height > 0 &&
    x + width <= 1.000001 && y + height <= 1.000001, "The zone must fit inside the source.");
  return { label, confidence, thresholdSec, zone: { x, y, width, height } };
}

export function compare(previous, current) {
  const matches = list => list.filter(item => item.status === "match");
  const before = matches(previous);
  const after = matches(current);
  const keys = new Set(after.map(item => item.firstSeq + "/" + item.lastSeq));
  return { before: before.length, after: after.length, removed: before.filter(item => !keys.has(item.firstSeq + "/" + item.lastSeq)) };
}

// A visit may keep its first sample and rule revision while a resumed scan
// changes its end, gaps or verdict. Keep the old edits for audit only.
function basis(event) {
  return [event.startUs, event.endUs, event.lastSeq, event.open, event.status, event.gaps.length];
}

function sameVisit(edit, event) {
  return edit.eventId === event.id && edit.revision === event.revision &&
    edit.basis && basis(event).every((value, i) => edit.basis[i] === value);
}

export function decisionFor(history, event) {
  return history.findLast(edit => sameVisit(edit, event))?.decision ?? null;
}

function cleanDecision(value, durationUs) {
  if (value === null) return null;
  const { status, note, startUs, endUs } = value || {};
  check(["Accepted", "Rejected", "Unresolved"].includes(status));
  check(bounded(note, 1000) && between(startUs, 0, durationUs) && between(endUs, startUs, durationUs),
    "Check the start and end times against the recording.");
  return { status, note, startUs, endUs };
}

export function record(history, event, decision, durationUs) {
  return [...history, { eventId: event.id, revision: event.revision, basis: basis(event),
    at: new Date().toISOString(), decision: cleanDecision(decision, durationUs) }];
}

export function undo(history, event) {
  const stack = [];
  for (const edit of history) {
    if (!sameVisit(edit, event)) continue;
    if (edit.undo) stack.pop();
    else stack.push(edit.decision);
  }
  if (!stack.length) return history;
  stack.pop();
  return [...history, { eventId: event.id, revision: event.revision, basis: basis(event),
    at: new Date().toISOString(), undo: true, decision: stack.at(-1) ?? null }];
}

const natural = n => Number.isSafeInteger(n) && n >= 0;
const dimension = n => natural(n) && n > 0 && n <= 65536;
const metric = n => Number.isFinite(n) && n >= 0;

// Only copy expected scalar fields. Unknown nested input must never follow a
// review into a metadata-only download, HTML audit log or device checkpoint.
function fields(input, names, valid) {
  const out = {};
  for (const name of names) {
    if (!Object.hasOwn(input, name)) continue;
    check(valid(input[name]));
    out[name] = input[name];
  }
  return out;
}

function profile(input = {}) {
  check(input && typeof input === "object" && !Array.isArray(input));
  return {
    ...fields(input, ["version", "modelHash", "path", "delegate", "fallback"], v => v === null || bounded(v, 2048)),
    ...fields(input, ["detectorCalls", "covered", "estimated", "candidates", "queueDepth", "skipped"], natural),
    ...fields(input, ["decodeMs", "transferMs", "inferenceMs", "storageMs", "wallMs", "scanMs", "fingerprintMs",
      "coverage", "throughput", "p50Ms", "p95Ms", "paintP95"], metric),
  };
}

function detection({ label, confidence, box }) {
  check(bounded(label) && between(confidence, 0, 1));
  const { x, y, width, height } = box || {};
  // MediaPipe can legitimately return boxes that straddle the frame edge.
  check([x, y].every(Number.isFinite) && metric(width) && metric(height));
  return { label, confidence, box: { x, y, width, height } };
}

export function validateRun(run) {
  check(bounded(run?.id) && run.id && bounded(run.engineId) && bounded(run.source?.name, 1024));
  const { id, engineId, width, height, durationUs, fps, floor, total, status } = run;
  const { name, fingerprint } = run.source;
  check(bounded(fingerprint, 256) && (run.live ? fingerprint === "live:" + id :
    /^(?:sha256-tree-8m:)?[0-9a-f]{64}$/.test(fingerprint)));
  check(dimension(width) && dimension(height) && natural(durationUs) && between(durationUs, 1, 86400e6) &&
    between(fps, 0.1, 120) && between(floor, 0, 1) && natural(total) && between(total, 1, 500000) &&
    Array.isArray(run.observations) && run.observations.length <= total &&
    ["scanning", "complete", "cancelled", "interrupted", "live"].includes(status));
  if (!run.live) check(total === Math.ceil(durationUs * fps / 1e6));
  let previous = -1;
  const observations = run.observations.map((sample, seq) => {
    const { timeUs, requestedUs, status, detections } = sample;
    check(sample.seq === seq && natural(requestedUs) && natural(timeUs) &&
      ["ok", "missing", "failed", "occluded"].includes(status) &&
      Array.isArray(detections) && detections.length <= 1000);
    check(dimension(sample.width) && dimension(sample.height));
    if (run.live) check(requestedUs === timeUs);
    else check(requestedUs === Math.round(seq * 1e6 / fps) && sample.width === width && sample.height === height);
    // A skipped slot can refer to a duplicate decoded frame. Only successful
    // samples qualify as new evidence and must advance in presentation time.
    if (status === "ok") {
      check(timeUs > previous && timeUs <= durationUs && Math.abs(timeUs - requestedUs) < 1e6 / fps);
      previous = timeUs;
    } else {
      check(!detections.length && timeUs <= durationUs + 1e6);
    }
    return { seq, requestedUs, timeUs, status, width: sample.width, height: sample.height,
      detections: detections.map(detection),
      ...fields(sample, ["frameId"], natural),
      ...fields(sample, ["elapsedMs", "inferenceMs"], metric),
      ...fields(sample, ["timing"], v => ["playhead", "presentation", "unavailable"].includes(v)),
      ...fields(sample, ["occluded", "cut", "cameraCut"], v => typeof v === "boolean"),
      ...fields(sample, ["error"], v => bounded(v, 2048)),
    };
  });
  return {
    id, engineId, width, height, durationUs, fps, floor, total, status, observations,
    source: { name, fingerprint, ...fields(run.source, ["size"], natural),
      ...fields(run.source, ["width", "height"], dimension) },
    profile: profile(run.profile), completed: observations.length,
    ...fields(run, ["live", "simulated"], v => typeof v === "boolean"),
    ...fields(run, ["createdAt"], metric),
    ...fields(run, ["error"], v => bounded(v, 2048)),
    ...(run.fixture ? { fixture: true } : {}),
    ...(run.rule ? { rule: recipe(run.rule, floor) } : {}),
  };
}

function cleanReview(run, rules, history) {
  check(Array.isArray(rules) && rules.length && Array.isArray(history));
  return {
    run,
    rules: rules.map((rule, i) => ({ ...recipe(rule, run.floor), revision: i + 1 })),
    history: history.map(({ eventId, revision, at, decision, undo, basis }) => {
      check(bounded(eventId, 512) && Number.isInteger(revision) && rules[revision - 1] && bounded(at));
      if (basis !== undefined) {
        check(Array.isArray(basis) && basis.length === 6 && basis.slice(0, 3).every(natural) &&
          typeof basis[3] === "boolean" && Object.hasOwn(verdicts, basis[4]) && typeof basis[4] === "string" && natural(basis[5]));
      }
      // Legacy edits lack an evidence snapshot. Keep the audit trail but
      // require a new review before treating one as the current decision.
      return { eventId, revision, at, decision: cleanDecision(decision, run.durationUs),
        ...(basis ? { basis: [...basis] } : {}), ...(undo === true ? { undo: true } : {}) };
    }),
  };
}

export function readPack(input) {
  check(input?.format === FORMAT);
  const run = validateRun(input.run);
  if (!run.live && run.status === "complete") check(run.completed === run.total);
  return cleanReview(run, input.rules, input.history);
}

export function pack(run, rules, history, events, version) {
  const report = cleanReview(validateRun(run), rules, history);
  return { format: FORMAT, version, created: new Date().toISOString(), ...report,
    events: events.map(({ id, label, revision, firstSeq, lastSeq, startUs, endUs, durationUs, status, open, reason, gaps }) => {
      const event = { id, label, revision, firstSeq, lastSeq, startUs, endUs, durationUs, status, open, reason,
        gaps: gaps.map(({ kind, startUs, endUs }) => ({ kind, startUs, endUs })) };
      return { ...event, decision: decisionFor(report.history, event) };
    }) };
}

function escape(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
export function renderReport(data) {
  const { run, events, rules, created, version } = data;
  const rule = rules.at(-1);
  const gaps = coverageRanges(run.observations, {
    sampleHz:run.fps, total:run.total, durationUs:run.durationUs, live:run.live, finalized:run.status === "complete",
  });
  const usable = run.observations.filter(s => s.status === "ok" && !s.occluded).length;
  const count = status => events.filter(e => e.status === status).length;
  const summary = [
    ["Automatic matches", count("match")], ["Needs review", count("review")],
    ["Decisions recorded", events.filter(e => e.decision).length + " / " + events.length],
    ["Usable samples", usable + " / " + run.total],
  ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("");
  const position = us => Math.min(100, Math.max(0, us / run.durationUs * 100)).toFixed(4);
  const bar = ({startUs, endUs}, kind) =>
    `<i class="${kind}" style="left:${position(startUs)}%;width:${position(endUs - startUs)}%"></i>`;
  // Don't inflate a large report with thousands of subpixel markers.
  const timeline = events.length + gaps.length > 2000 ? "" :
    `<div class="track" aria-hidden="true">${events.map(e => bar(e, e.status)).join("")}${gaps.map(g => bar(g, "gap")).join("")}</div>
     <div class="axis"><span>0:00.0</span><span>Match · Below limit · Needs review · Striped gap</span><span>${timestamp(run.durationUs)}</span></div>`;
  const rows = events.map(event => {
    const d = event.decision;
    return `<tr><td>${timestamp(event.startUs)} – ${timestamp(event.endUs)}<br><strong>${(event.durationUs / 1e6).toFixed(1)} s</strong></td>
      <td><span class="tag ${event.status}">${verdicts[event.status]}</span></td>` +
      [event.reason, d?.status || "Pending", d ? timestamp(d.startUs) + " – " + timestamp(d.endUs) : "—",
        d?.note || ""].map(cell => "<td>" + escape(cell) + "</td>").join("") + "</tr>";
  }).join("");
  const gapList = gaps.map(g => `<li>${timestamp(g.startUs)} – ${timestamp(g.endUs)} · ${escape(g.kind)}</li>`).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>Bench review · ${escape(run.source.name)}</title>
<style>
body{font:15px/1.5 system-ui;color:#142d25;margin:3rem auto;padding:0 4vw;max-width:1100px;overflow-wrap:anywhere}
header,.axis,dl{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
header{border-top:5px solid #146248;padding-top:14px;letter-spacing:.07em}
header,.axis,dt,small{color:#435d54;font-size:13px}
h1{font-size:36px;line-height:1.1;margin-bottom:8px}h2{font-size:19px;margin:24px 0 6px}p{margin:6px 0}
dl{padding:16px 0;border-block:1px solid #ccd8d2}dd{margin:0;font-size:24px;font-weight:700;font-variant-numeric:tabular-nums}
.track{position:relative;height:22px;border-radius:5px;background:#edf1ed;overflow:hidden}.axis{margin:5px 0 18px}
i{position:absolute;top:0;bottom:0;min-width:1px}.match{background:#b6edce}.below{background:#d4e2f7}.review{background:#ffe1a3}
.gap{background:repeating-linear-gradient(-45deg,#722f4355 0 3px,#722f43 3px 5px)}.tag{display:inline-block;border-radius:4px;padding:3px 7px;font-weight:600}
.scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:14px;min-width:690px}
td,th{padding:12px 8px;border-bottom:1px solid #d3ded7;text-align:left;vertical-align:top}
td:first-child,td:nth-child(5){white-space:nowrap;font-variant-numeric:tabular-nums}th{background:#f0f4f0}
pre{white-space:pre-wrap;overflow-wrap:anywhere}summary{cursor:pointer;margin-top:12px}code{font-size:.92em}
@media print{body{margin:0;padding:0;font-size:10pt;print-color-adjust:exact}h1{font-size:24pt}table{min-width:0;font-size:9pt}tr,dl{break-inside:avoid}.scroll{overflow:visible}summary{display:none}}
</style>
<header><strong>REALTIME DETECTION / ${escape(version)}</strong><time>${escape(created)}</time></header>
<main><h1>${escape(run.source.name)}</h1>
<p>${run.simulated ? "<strong>SIMULATED · </strong>" : ""}${run.live ? "Live review · " : ""}${escape(run.engineId)} · ${run.fps} samples/s · ${escape(run.status)}</p>
<h2>${escape(rule.label)} · longer than ${rule.thresholdSec} s · minimum score ${Math.round(rule.confidence * 100)}% · revision ${rule.revision}</h2>
<dl>${summary}</dl>${timeline}
<div class="scroll"><table><thead><tr><th>Source time</th><th>Result</th><th>Reason</th><th>Decision</th><th>Reviewed time</th><th>Note</th></tr></thead>
<tbody>${rows || '<tr><td colspan="6">No visits found in the available samples.</td></tr>'}</tbody></table></div>
<h2>Coverage</h2><p>Occupancy measures the presence of a class. Individual identity and continuity across gaps are unverified.</p>
${gapList ? "<ul>" + gapList + "</ul>" : "<p>No sampling gaps were flagged.</p>"}
<h2>Reproduce this review</h2>
<p>${run.live ? "This live review has no recording to relink. Session" :
    "In Review, open the matching JSON report and relink the original file. Fingerprint"} <code>${escape(run.source.fingerprint)}</code>.</p>
<p>Run ${escape(run.id)} · ${run.width} × ${run.height} · zone coordinates are fractions of the source.</p>
<details><summary>Rule history and reviewer changes</summary><pre>${escape(JSON.stringify({rules, history:data.history}, null, 2))}</pre></details></main></html>`;
}
