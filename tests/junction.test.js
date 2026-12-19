import assert from "node:assert/strict";
import test from "node:test";
import {createJunction} from "../static/motion/junction.js";
import {analyzeMotion} from "../static/motion/analysis.js";
import {initialLine} from "../static/motion/settings.js";

test("Junction provides exactly 30 seconds of reproducible, independent samples", () => {
  const first = createJunction();
  const second = createJunction();
  assert.deepEqual(first.run, second.run);
  first.dispose();
  first.dispose();
  const {run} = second;
  assert.equal(run.simulated, true);
  assert.equal(run.durationUs, 30e6);
  assert.equal(run.total, 300);
  assert.equal(run.fps, 10);
  assert.equal(run.observations.length, run.total);
  for (const [seq, row] of run.observations.entries()) {
    assert.equal(row.seq, seq);
    assert.equal(row.status, "ok");
    assert.equal(row.timeUs, seq * 100_000);
    assert.equal(row.requestedUs, row.timeUs);
  }
  assert.notEqual(first.run.observations[0].detections[0].box, run.observations[0].detections[0].box);
});

test("Junction clips edge detections and keeps all traffic and pedestrians separated", () => {
  const {run} = createJunction();
  assert.equal(run.width, 1280);
  assert.equal(run.height, 720);
  for (const {seq, detections} of run.observations) {
    for (const [i, {box,confidence}] of detections.entries()) {
      assert.equal(confidence, 1);
      assert.ok(box.x >= 0 && box.width > 0 && box.x + box.width <= run.width);
      assert.ok(box.y >= 0 && box.height > 0 && box.y + box.height <= run.height);
      for (let j = 0; j < i; j++) {
        const other = detections[j].box;
        assert.ok(box.x >= other.x + other.width || other.x >= box.x + box.width ||
          box.y >= other.y + other.height || other.y >= box.y + box.height, "Overlap at sample " + seq);
      }
    }
  }
});

test("the central gate counts the known traffic in both directions and the road-only gate excludes walkers", () => {
  const {run} = createJunction();
  const gate = initialLine("junction");
  const {events, usable} = analyzeMotion(run, {gate});
  assert.equal(usable, 300);
  assert.equal(events.length, 40);
  assert.equal(new Set(events.map(e => e.trackId)).size, 40);
  for (const [label, a, b] of [["car",14,13], ["truck",1,2], ["bus",1,1], ["person",4,4]]) {
    assert.equal(events.filter(e => e.label === label && e.direction === "A").length, a);
    assert.equal(events.filter(e => e.label === label && e.direction === "B").length, b);
  }
  const road = analyzeMotion(run, {gate:{a:{x:.5, y:.25}, b:{x:.5, y:.75}}});
  assert.equal(road.events.length, 32);
  assert.ok(road.events.every(e => e.label !== "person"));
});
