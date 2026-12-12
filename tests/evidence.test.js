import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {evaluateRule} from "../static/review/rules.js";
import {recipe, compare, record, decisionFor, undo, pack, readPack, renderReport, timestamp} from "../static/review/evidence.js";

const run = JSON.parse(readFileSync(new URL("../static/samples/bench.json", import.meta.url)));
const rule = {...run.rule, width:run.width, height:run.height, total:run.total, runId:run.id};
const events = evaluateRule(run.observations, rule);
const visit = events[1];
const edit = {status:"Accepted", startUs:8200000, endUs:14100000, note:"<script>unsafe</script>"};

test("compatible rule changes are replayable and preserve the original supporting samples", () => {
  const revised = evaluateRule(run.observations, {...rule, thresholdSec:8, revision:2});
  assert.deepEqual(compare(events, revised), {before:2, after:1, removed:[visit]});
  assert.equal(timestamp(visit.startUs), "0:08.0");
  assert.equal(timestamp(visit.endUs), "0:14.4");
  const history = record([], visit, edit, run.durationUs);
  assert.equal(decisionFor(history, revised[1]), null);
  assert.equal(visit.startUs, 8000000);
  assert.throws(() => record(history, visit, {...edit,endUs:1}, run.durationUs));
});

test("undo preserves the full audit trail across an intervening decision on another event", () => {
  let history = record([], visit, edit, run.durationUs);
  history = record(history, events[2], {...edit,status:"Unresolved"}, run.durationUs);
  history = record(history, visit, {...edit,status:"Rejected"}, run.durationUs);
  history = undo(history, visit);
  assert.equal(decisionFor(history, visit).status, "Accepted");
  history = undo(history, visit);
  assert.equal(decisionFor(history, visit), null);
  assert.equal(decisionFor(history, events[2]).status, "Unresolved");
  assert.equal(undo(history, visit).length, 5);
});

test("reports replay independently of storage, ignore supplied results and escape untrusted notes", () => {
  const history = record([], visit, edit, run.durationUs);
  const data = pack({...run,storageRevision:6,expiresAt:123}, [rule], history, events, "4");
  assert.equal(data.run.storageRevision, undefined);
  assert.equal(data.run.expiresAt, undefined);
  const html = renderReport(data);
  assert.ok(html.includes("&lt;script&gt;unsafe"));
  assert.ok(html.includes("0:19.4 – 0:24.6 · occluded"));
  assert.ok(html.includes("184 / 210"));
  assert.ok(html.includes("1 / 4"));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(!html.includes("<script>"));
  const imported = readPack({...data,events:[]});
  assert.deepEqual(imported.history, history);
  assert.equal(imported.run.observations.length, 210);
  assert.ok(!("events" in imported));
});

test("reject unscorable recipes, corrupt timestamps, sparse indexes and invalid candidate boxes", () => {
  assert.throws(() => recipe({...rule,confidence:0.01},0.05), /new scan/);
  assert.throws(() => recipe({...rule, zone:{x:0.9,y:0,width:0.2,height:1}}));
  assert.throws(() => recipe({...rule, thresholdSec: NaN}));
  for (const bad of [{seq:5}, {timeUs:-1}, {detections:[{box:{},label:"bottle",confidence:1}]}]) {
    const data = structuredClone(pack(run, [rule], [], events, "4"));
    Object.assign(data.run.observations[0], bad);
    assert.throws(() => readPack(data));
  }
});

test("new evidence after a resume invalidates the verdict while preserving the audit entry", () => {
  const edits = record([], visit, edit, run.durationUs);
  const extended = { ...visit, lastSeq: visit.lastSeq + 1, endUs:visit.endUs + 200000 };
  assert.equal(decisionFor(edits, extended), null);
  assert.equal(decisionFor(edits, { ...visit, status:"review" }), null);
  assert.equal(decisionFor(edits, visit).note, edit.note);
  assert.equal(undo(edits, extended), edits);
});

test("untrusted imports cannot smuggle media, storage handles or unsafe timings into a new report", () => {
  const data = pack(run, [rule], record([], visit, edit, run.durationUs), events, "4");
  const image = "data:image/jpeg;base64,abcd";
  data.run.source.thumbnail = data.run.media = data.run.storageRevision = image;
  data.run.observations[0].detections[0].preview = image;
  data.history[0].decision.media = data.run.profile.debug = image;
  const clean = readPack(data);
  assert.equal(JSON.stringify(clean).includes(image), false);
  for (const invalid of [{requestedUs: -2}, {width: 0}, {height: "320"}, {timeUs: run.durationUs + 1}]) {
    const source = structuredClone(data);
    Object.assign(source.run.observations[0], invalid);
    assert.throws(() => readPack(source));
  }
  data.run.profile.throughput = "fast";
  assert.throws(() => readPack(data));
});

test("live metadata has no relink request and retains simulated attribution", () => {
  const live = {...run, live:true, simulated:true, source:{...run.source,fingerprint:"live:" + run.id}};
  const data = pack(live, [rule], [], events, "4");
  const html = renderReport(data);
  assert.ok(html.includes("SIMULATED"));
  assert.ok(html.includes("no recording"));
  assert.ok(!html.includes("original file"));
});

test("review clips are bounded by source duration and the fifteen second cap", async () => {
  const { clipBounds } = await import("../static/review/clip.js");
  assert.deepEqual(clipBounds({startUs:2e6,endUs:30e6},40e6), {startUs:2e6,endUs:17e6,trimmed:true});
  assert.equal(clipBounds({startUs:5e6,endUs:10e6},9e6).endUs,9e6);
  assert.throws(() => clipBounds({startUs:12e6,endUs:12e6},40e6));
});

test("the walkthrough handoff reproduces the exported results and printed evidence", () => {
  const read = name => readFileSync(new URL("../docs/example-review." + name, import.meta.url), "utf8");
  const published = JSON.parse(read("json"));
  const report = read("html");
  const loaded = readPack(published);
  assert.equal(loaded.run.source.fingerprint, run.source.fingerprint);
  assert.deepEqual(loaded.rules.map(rule => rule.thresholdSec), [5, 8, 5]);
  const current = loaded.rules.at(-1);
  const visits = evaluateRule(loaded.run.observations, {...rule, ...current});
  const replay = pack(loaded.run, loaded.rules, loaded.history, visits, published.version);
  assert.deepEqual(JSON.parse(JSON.stringify(replay.events)), published.events);
  assert.equal(replay.events[2].decision.status, "Unresolved");
  // JSON and HTML are deliberate, separate download actions.
  replay.created = report.match(/<time>([^<]+)<\/time>/)[1];
  assert.equal(renderReport(replay), report);
});
