import assert from "node:assert/strict";
import test from "node:test";
import { createPlayback } from "../static/search/playback.js";

const results = [
  {firstSeq:1, bestSeq:3, lastSeq:4, startUs:200000, endUs:1000000},
  {firstSeq:8, bestSeq:8, lastSeq:8, startUs:1600000, endUs:1800000},
  {firstSeq:10, bestSeq:11, lastSeq:12, startUs:2000000, endUs:2500000},
];
const query = {include:["cup"], confidence:0.5};

class Clip extends EventTarget {
  currentTime = 0;
  paused = true;
  ended = false;
  seeking = false;
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  seek(seq) {
    this.pause();
    this.ended = false;
    this.seeking = true;
    this.currentTime = seq / 5 + 0.000001;
  }
  decode() {
    this.dispatchEvent(new Event("seeking"));
    this.seeking = false;
    this.dispatchEvent(new Event("seeked"));
  }
}

function fixture() {
  const video = new Clip();
  const states = [];
  const seeks = [];
  const controller = createPlayback({
    seek(seq) { seeks.push(seq); video.seek(seq); },
    changed(snapshot) { states.push(snapshot); },
  });
  return {video, controller, states, seeks};
}

test("activation and wrapped steps seek the strongest frame and remain paused", () => {
  const {video, controller, states, seeks} = fixture();
  controller.step(1);
  controller.toggle(video);
  controller.activate([], query, 0);
  assert.equal(controller.current, null);
  controller.activate(results, query);
  controller.step(-1);
  controller.step(1);
  assert.deepEqual(seeks, [3, 11, 3]);
  assert.deepEqual(states, [0, 2, 0].map(index => ({results, query, index, playing:false})));
  assert.ok(video.paused);
  controller.clear();
  assert.equal(states.at(-1), null);
});

test("play starts at the first sample, skips gaps, honours a one-slot hit and ends on the last sample", () => {
  const {video, controller, states, seeks} = fixture();
  controller.activate(results, query);
  controller.toggle(video);
  assert.equal(controller.tick(video), false);
  video.decode();
  video.currentTime = 0.999999;
  assert.equal(controller.tick(video), false);
  video.currentTime = 1;
  assert.equal(controller.tick(video), true);
  assert.equal(controller.current.index, 1);
  assert.equal(controller.tick(video), false);
  video.decode();
  video.currentTime = 1.8;
  assert.equal(controller.tick(video), true);
  video.decode();
  video.currentTime = 2.5;
  video.ended = true;
  video.pause();
  video.dispatchEvent(new Event("ended"));
  assert.ok(video.paused);
  assert.deepEqual(seeks, [3, 1, 8, 10, 12]);
  assert.deepEqual(states.map(s => [s.index, s.playing]), [[0,false], [0,true], [1,true], [2,true], [2,false]]);
  controller.toggle(video);
  assert.equal(seeks.at(-1), 1);
  assert.equal(controller.current.index, 0);
});

test("manual pause and stepping interrupt the playlist without hijacking normal playback", () => {
  const {video, controller, seeks} = fixture();
  controller.activate(results, query, 1);
  controller.toggle(video);
  video.decode();
  video.pause();
  assert.equal(controller.current.playing, false);
  video.play();
  video.currentTime = 2.1;
  assert.equal(controller.tick(video), false);
  controller.toggle(video);
  controller.step(-1);
  assert.equal(controller.current.index, 0);
  assert.equal(controller.current.playing, false);
  assert.ok(video.paused);
  assert.deepEqual(seeks, [8, 8, 8, 3]);
  video.play();
  controller.clear();
  assert.equal(video.paused, false);
});

test("queued internal pauses are ignored and a later external seek releases automatic skipping", () => {
  const {video, controller} = fixture();
  controller.activate(results, query);
  controller.toggle(video);
  video.dispatchEvent(new Event("pause"));
  video.decode();
  assert.equal(controller.current.playing, true);
  video.currentTime = 2;
  video.seeking = true;
  video.decode();
  assert.equal(controller.current.playing, false);
  assert.equal(controller.tick(video), false);
  assert.equal(video.paused, false);
});

test("toggle pauses, clearing stops active media and discarded clips cannot advance a replacement", () => {
  const {video, controller, seeks} = fixture();
  controller.activate(results, query, 1);
  controller.toggle(video);
  controller.toggle(video);
  assert.ok(video.paused);
  assert.equal(controller.current.playing, false);
  controller.toggle(video);
  assert.equal(controller.tick({...video, ended:true}), false);
  controller.clear();
  assert.ok(video.paused);
  video.dispatchEvent(new Event("ended"));
  assert.equal(controller.current, null);
  assert.deepEqual(seeks, [8, 8, 8]);
});

test("rejected playback resets state only for the current segment", async () => {
  const {video, controller} = fixture();
  const pending = [];
  video.play = () => new Promise((resolve, reject) => pending.push(reject));
  controller.activate(results, query);
  controller.toggle(video);
  controller.step(1);
  controller.toggle(video);
  pending[0](new Error("cancelled"));
  await Promise.resolve();
  assert.equal(controller.current.playing, true);
  pending[1](new Error("blocked"));
  await Promise.resolve();
  assert.equal(controller.current.playing, false);
  assert.equal(controller.current.index, 1);
});

test("the overlay uses matching boxes only, respects vetoes and distinguishes inactive from a miss", () => {
  const {controller} = fixture();
  const cup = {label:"cup", confidence:0.5};
  const row = {status:"ok", detections:[cup, cup, {label:"fork", confidence:0.9}]};
  assert.equal(controller.filter(row), null);
  controller.activate(results, {...query, minCount:2, exclude:["person"]});
  assert.deepEqual(controller.filter(row), [cup, cup]);
  assert.deepEqual(controller.filter({...row, detections:[cup]}), []);
  assert.deepEqual(controller.filter({...row, detections:[...row.detections, {label:"person", confidence:1}]}), []);
  assert.deepEqual(controller.filter({...row, occluded:true}), []);
  assert.deepEqual(controller.filter(undefined), []);
  controller.clear();
  assert.equal(controller.filter(row), null);
});
