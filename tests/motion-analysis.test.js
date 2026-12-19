import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {analyzeMotion, crossingsForGate, isUsableSample} from "../static/motion/analysis.js";

const gate = {a:{x:.5, y:.2}, b:{x:.5, y:.8}};
const reverse = ({a, b}) => ({a:b, b:a});

function object(x, y = 50, label = "car", confidence = .8, span = 14) {
  return {label, confidence, box:{x:x - span / 2, y:y - span / 2, width:span, height:span}};
}

function video(...frames) {
  const observations = frames.map((frame, seq) => ({
    seq, timeUs:seq * 200_000, status:"ok", detections:Array.isArray(frame) ? frame : [object(frame)],
  }));
  return {width:100, height:100, fps:5, total:frames.length, observations};
}

test("crossings are ordered, normalized and anchored to the nearer source sample", () => {
  const run = video([object(32), object(58, 40, "truck")],
    [object(45, 50, "car", .62), object(43, 40, "truck")], [object(59)]);
  const snapshot = structuredClone(run);
  const {tracks, events, usable} = analyzeMotion(run, {gate});
  assert.deepEqual(run, snapshot);
  assert.equal(usable, 3);
  assert.equal(tracks.length, 2);
  assert.deepEqual(tracks[0].points[1], {seq:1, x:.45, y:.5, box:object(45).box, confidence:.62});
  assert.deepEqual(events, [
    {seq:1, timeUs:200000, trackId:1, label:"car", direction:"B", x:.5, y:.5, confidence:.62},
    {seq:1, timeUs:200000, trackId:2, label:"truck", direction:"A", x:.5, y:.4, confidence:.8},
  ]);
  const rerun = crossingsForGate(tracks, reverse(gate), run);
  assert.deepEqual(rerun.map(e => e.direction), ["A", "B"]);
  assert.deepEqual(events.map(e => e.direction), ["B", "A"]);
  assert.deepEqual(crossingsForGate(tracks, {a:{x:.1,y:0}, b:{x:.1,y:1}}, run), []);
});

test("same-class paths keep their velocities through an overlap despite detections changing order", () => {
  const run = video([object(20), object(80)], [object(65), object(35)],
    [object(49), object(51)], [object(37), object(63)], [object(78), object(22)]);
  const {tracks, events} = analyzeMotion(run, {gate});
  assert.deepEqual(tracks.map(t => t.points.map(p => p.x)), [[.2,.35,.49,.63,.78], [.8,.65,.51,.37,.22]]);
  assert.deepEqual(events.map(e => [e.trackId,e.direction]), [[1,"B"],[2,"A"]]);
});

test("one detection can only extend one path and changing class starts a new path", () => {
  const {tracks, events} = analyzeMotion(video([object(41), object(39)], 54, [object(47, 50, "person")]), {gate});
  assert.deepEqual(tracks.map(t => t.points.length), [2,1,1]);
  assert.deepEqual(events.map(e => e.trackId), [1]);
});

test("walking around the endpoint or across the infinite extension cannot register a crossing", () => {
  const roundEnd = video(...[[42,22], [49,16], [51,16], [58,22]].map(([x,y]) => [object(x,y)]));
  assert.deepEqual(analyzeMotion(roundEnd, {gate}).events, []);
  const onEnd = video([object(42,20)], [object(58,20)]);
  assert.equal(analyzeMotion(onEnd, {gate}).events.length, 1);
  const slide = video(...[42,49,51,49,51,60].map((x,i) => [object(x, i < 3 ? 24 : 16)]));
  assert.deepEqual(analyzeMotion(slide, {gate}).events, []);
});

test("jitter, a touch followed by retreat, and an unresolved side change stay uncounted", () => {
  for (const path of [[49,51,49,51,49], [40,50,50,40], [60,53,49,51,49], [50,50,55]]) {
    assert.deepEqual(analyzeMotion(video(...path), {gate}).events, []);
  }
  const path = video(45,49,50,51,54,51,49,52,50,45);
  const {events} = analyzeMotion(path, {gate});
  assert.deepEqual(events.map(e => [e.direction,e.seq]), [["B",2],["A",8]]);
});

test("diagonal gates work with non-square frames, normalized coordinates and pixel boxes", () => {
  const run = video([object(100, 43)], [object(100, 61)]);
  run.width = 200;
  const diagonal = {a:{x:.15,y:.15}, b:{x:.85,y:.85}};
  const {events} = analyzeMotion(run, {gate:diagonal});
  assert.equal(events.length, 1);
  assert.equal(events[0].direction, "A");
  assert.equal(events[0].x, .5);
  assert.ok(Math.abs(events[0].y - .5) < 1e-12);
  assert.equal(events[0].seq, 0);
});

test("cuts, failed, missing and obscured samples break tracks and reduce coverage", () => {
  for (const changed of [{cut:true}, {cameraCut:true}, {status:"failed"}, {status:"missing"},
    {status:"occluded"}, {occluded:true}, {detections:null}, {seq:-1}]) {
    const run = video(44,49,57);
    Object.assign(run.observations[1], changed);
    assert.equal(isUsableSample(run.observations[1]), false);
    const {usable, tracks, events} = analyzeMotion(run, {gate});
    assert.equal(usable, 2);
    assert.equal(tracks.length, 2);
    assert.deepEqual(events, []);
  }
});

test("sample gaps, clock discontinuities and frame-size changes split trajectories", () => {
  for (const changed of [{seq:2}, {timeUs:0}, {timeUs:-1}, {timeUs:400000}, {width:102}]) {
    const run = video(44,57);
    Object.assign(run.observations[1], changed);
    assert.equal(analyzeMotion(run, {gate}).tracks.length, 2);
  }
  assert.deepEqual(analyzeMotion(video(43,[],57), {gate}).events, []);
});

test("label and confidence filters apply before tracking without changing usable coverage", () => {
  const run = video([object(36), object(40, 70, "dog")], [object(48,50,"car",.35), object(60,70,"dog")], 58);
  assert.equal(analyzeMotion(run, {gate}).events.length, 2);
  const filtered = analyzeMotion(run, {gate, label:"car", confidence:.36});
  assert.equal(filtered.usable, 3);
  assert.equal(filtered.tracks.length, 2);
  assert.equal(filtered.events.length, 0);
  assert.equal(analyzeMotion(run, {gate, label:"dog", confidence:.8}).events.length, 1);
});

test("implausible jumps and size changes do not join unrelated objects", () => {
  assert.equal(analyzeMotion(video(10,90), {gate}).tracks.length, 2);
  assert.equal(analyzeMotion(video([object(48)], [object(55,50,"car",.8,60)]), {gate}).tracks.length, 2);
});

test("malformed detections and gate coordinates cannot generate invalid events", () => {
  const bad = [null, {}, {label:"car",confidence:.9}, object(-10), object(90, -4), object(91, 30, ""),
    object(70,50,"cat",Infinity), object(80,50,"cat",.9,-1), object(NaN), object(50,90,"dog",1.2)];
  const run = video(bad, [object(44)], [object(56)]);
  const {tracks} = analyzeMotion(run, {gate});
  assert.equal(tracks.length, 1);
  for (const candidate of [undefined, {}, {a:gate.a,b:gate.a}, {a:gate.a,b:{x:Infinity,y:1}},
    {a:gate.a,b:{x:.5,y:2}}]) {
    assert.deepEqual(crossingsForGate(tracks, candidate, run), []);
  }
  assert.deepEqual(analyzeMotion(null, {gate}), {tracks:[],events:[],usable:0});
});

test("bench camera pan counts visible bottle movements on each side of the obstruction", () => {
  const run = JSON.parse(readFileSync(new URL("../static/samples/bench.json", import.meta.url)));
  const {tracks, events, usable} = analyzeMotion(run, {label:"bottle", gate:{a:{x:.25,y:.1}, b:{x:.25,y:.9}}});
  assert.equal(usable, 184);
  assert.deepEqual(tracks.map(t => [t.points[0].seq,t.points.at(-1).seq]), [[0,96],[123,209]]);
  assert.deepEqual(events.map(e => e.direction), ["B","A","B","A","B","A","B","A"]);
  assert.ok(events.every(e => run.observations[e.seq].timeUs === e.timeUs));
});

test("partially clipped arrivals keep a path while unrelated inland size jumps break it", () => {
  const cropped = width => ({label:"bus", confidence:.9, box:{x:0,y:30,width,height:15}});
  const run = video([cropped(1)], [cropped(10)], [cropped(20)], [object(13,37.5,"bus")]);
  const {tracks} = analyzeMotion(run, {gate});
  assert.equal(tracks.length, 1);
  assert.deepEqual(tracks[0].points.map(p => p.x), [.005,.05,.1,.13]);
});

test("densely overlapping stationary boxes maintain one path each", () => {
  const objects = Array.from({length:40}, () => object(47));
  const {tracks, events} = analyzeMotion(video(objects, objects, objects), {gate});
  assert.equal(tracks.length, objects.length);
  assert.ok(tracks.every(t => t.points.length === 3));
  assert.deepEqual(events, []);
});
