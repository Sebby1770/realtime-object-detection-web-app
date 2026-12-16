import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateLabels, thresholdSweep } from "../static/labels/metrics.js";

const box = (x = 0, width = 12, y = 0, height = 10) => ({x, y, width, height});
const truth = (id, label = "cup", region = box()) => ({id, label, box:region});
const pred = (id, confidence, label, region) => ({...truth(id, label, region), confidence});
const photo = (id, predictions, items, reviewed = true) => ({id, predictions, items, reviewed});
const counts = ({tp, fp, fn}) => [tp, fp, fn];

test("unreviewed frames never contribute positives or negatives", () => {
  const pending = photo("draft", [pred("p", 1)], [truth("t")], false);
  const result = evaluateLabels([pending]);
  assert.deepEqual(result, {reviewed:0, tp:0, fp:0, fn:0, precision:null, recall:null, f1:null,
    meanIoU:null, classes:[], images:[]});
  const empty = evaluateLabels([pending, photo("empty", [], [])]);
  assert.equal(empty.reviewed, 1);
  assert.equal(empty.images[0].id, "empty");
  assert.equal(empty.f1, null);
  assert.equal(empty.meanIoU, null);
});

test("different frames cannot satisfy each other's targets, and undefined rates stay null", () => {
  const result = evaluateLabels([photo("negative", [pred("p", 1)], []), photo("miss", [], [truth("t")])]);
  assert.deepEqual(counts(result), [0, 1, 1]);
  assert.equal(result.f1, 0);
  assert.equal(result.meanIoU, null);
  const [negative, miss] = result.images;
  assert.equal(negative.precision, 0);
  assert.equal(negative.recall, null);
  assert.deepEqual(negative.extraIds, ["p"]);
  assert.equal(miss.precision, null);
  assert.equal(miss.recall, 0);
  assert.deepEqual(miss.missedIds, ["t"]);
});

test("greedy matching ranks by confidence before IoU and counts duplicates as extras", () => {
  const frame = photo("test", [
    pred("perfect", 0.7),
    pred("first", 0.9, "cup", box(0, 6)),
    pred("duplicate", 0.9),
  ], [truth("t")]);
  const result = evaluateLabels([frame]);
  assert.deepEqual(counts(result), [1, 2, 0]);
  assert.equal(result.meanIoU, 0.5);
  assert.deepEqual(result.images[0].matches, [{predictionId:"first", itemId:"t", iou:0.5}]);
  assert.deepEqual(result.images[0].extraIds, ["duplicate", "perfect"]);
});

test("highest remaining IoU wins, with input order breaking ties between items", () => {
  const targets = [truth("a"), truth("b", "cup", box(2)), truth("c", "cup", box(2))];
  const frame = photo("test", [pred("one", 0.7, "cup", box(2)), pred("two", 0.5, "cup", box(2))], targets);
  const image = evaluateLabels([frame]).images[0];
  assert.deepEqual(image.matches.map(match => match.itemId), ["b", "c"]);
  assert.deepEqual(image.missedIds, ["a"]);
  assert.deepEqual(counts(image), [2, 0, 1]);
});

test("micro rates and mean overlap use totals, including classes found in only one set", () => {
  const result = evaluateLabels([
    photo("one", [pred("a", 1), pred("b", 0.7, "dish")], [truth("a"), truth("b", "plate")]),
    photo("two", [pred("c", 1), pred("d", 0.35, "cup", box(4)), pred("e", 0.34)],
      [truth("c"), truth("d"), truth("e"), truth("f")]),
  ]);
  assert.deepEqual(counts(result), [3, 1, 3]);
  assert.deepEqual(result.classes.map(c => [c.label, ...counts(c)]),
    [["cup", 3, 0, 2], ["dish", 0, 1, 0], ["plate", 0, 0, 1]]);
  assert.equal(result.precision, 3 / 4);
  assert.equal(result.recall, 3 / 6);
  assert.equal(result.f1, 6 / 10);
  assert.equal(result.meanIoU, 2.5 / 3);
  assert.equal(result.images[1].meanIoU, 0.75);
});

test("custom class names compare exactly and cannot collide with object properties", () => {
  const names = ["__proto__", "constructor", "Café", "café", "茶"];
  const result = evaluateLabels([photo("x", names.map(label => pred(label, 1, label)),
    [truth("1", "__proto__"), truth("2", "constructor"), truth("3", "café"), truth("4", "茶")])]);
  assert.deepEqual(counts(result), [4, 1, 0]);
  assert.equal(result.classes.length, names.length);
  assert.deepEqual(result.images[0].extraIds, ["Café"]);
});

test("exact cutoffs are inclusive, and zero-area intersections never match", () => {
  const frame = photo("edge", [pred("p", 0.35, "cup", box(0, 12, 0, 5))], [truth("t")]);
  assert.deepEqual(counts(evaluateLabels([frame])), [1, 0, 0]);
  assert.deepEqual(counts(evaluateLabels([frame], {iou:0.5001})), [0, 1, 1]);
  assert.deepEqual(counts(evaluateLabels([frame], {confidence:0.3501})), [0, 0, 1]);
  for (const region of [box(12), box(0, 0), box(0, 12, 10)]) {
    const adjacent = photo("none", [pred("p", 1, "cup", region)], [truth("t")]);
    assert.deepEqual(counts(evaluateLabels([adjacent], {iou:0})), [0, 1, 1]);
  }
  const region = box(98.275, 0.001, 3.777, 1.125);
  const exact = photo("tiny", [pred("p", 1, "cup", region)], [truth("t", "cup", region)]);
  assert.equal(evaluateLabels([exact], {iou:1}).meanIoU, 1);
});

test("invalid cutoffs are rejected and invalid prediction scores are excluded", () => {
  for (const value of [NaN, Infinity, -0.1, 1.01, "0.5"]) {
    assert.throws(() => evaluateLabels([], {confidence:value}), RangeError);
    assert.throws(() => thresholdSweep([], value), RangeError);
  }
  const frame = photo("x", [NaN, Infinity, -1, 1.01, "0.5"].map((c, i) => pred(i, c)), []);
  assert.deepEqual(counts(evaluateLabels([frame])), [0, 0, 0]);
});

test("Coast correction records a wrong class as one extra and one missed object", () => {
  const {detections} = JSON.parse(readFileSync(new URL("../static/samples/coast.json", import.meta.url)));
  const items = detections.filter(p => p.confidence >= 0.35).map(({label, box}, i) =>
    truth(i, label === "truck" ? "camper" : label, box));
  const frames = [photo("coast", detections.map((p, id) => ({...p, id})), items)];
  assert.deepEqual(counts(evaluateLabels(frames)), [3, 1, 1]);
  assert.deepEqual(counts(evaluateLabels(frames, {confidence:0.45})), [3, 0, 1]);
});

test("sweep matches all 19 independent evaluations without mutating frame data", () => {
  const predictions = Array.from({length:19}, (_, i) => pred(i, (i + 1) / 20, "cup", box(2 * i)));
  const frames = [
    photo("a", [...predictions, pred("low", 0.04999), pred("high", 1, "extra")],
      [truth("t1"), truth("t2", "cup", box(8)), truth("t3", "cup", box(11))]),
    photo("b", [pred("noise", 0.65)], []),
    photo("c", [pred("ignore", 0.95)], [truth("truth")], false),
  ];
  const original = structuredClone(frames);
  for (const iou of [0.5, 0.8, 1]) {
    const sweep = thresholdSweep(frames, iou);
    assert.equal(sweep.length, 19);
    sweep.forEach((point, i) => {
      const confidence = (i + 1) / 20;
      const {tp, fp, fn, precision, recall, f1} = evaluateLabels(frames, {confidence, iou});
      assert.deepEqual(point, {confidence, tp, fp, fn, precision, recall, f1});
    });
  }
  assert.deepEqual(frames, original);
  assert.ok(thresholdSweep([]).every(p => !p.tp && !p.fp && !p.fn && p.f1 === null));
});
