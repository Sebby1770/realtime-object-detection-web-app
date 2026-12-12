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
