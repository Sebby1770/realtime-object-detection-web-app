import assert from "node:assert/strict";
import test from "node:test";
import {
  addBox, boundedBox, cleanLabel, commit, editBox, newFrame, projectFile, restoreProject, seed, undoEdit,
} from "../static/labels/project.js";

const box = (x = 12, y = 8, width = 24, height = 15) => ({x, y, width, height});
const detection = (label = "dog", confidence = 0.75, region = box()) => ({label, confidence, box:region});
const source = (id, detections = [detection()]) => ({
  id, name:id + ".jpeg", width:100, height:80, engine:"test-engine", detections,
});
const photo = (id, detections) => newFrame(source(id, detections), 0.35);
const pack = (frames, keys) => JSON.parse(projectFile(frames, keys));

test("labels normalize whitespace and Unicode while rejecting controls and overlong names", () => {
  assert.equal(cleanLabel("  Cafe\u0301   au  lait "), "Café au lait");
  assert.equal(cleanLabel("雨傘"), "雨傘");
  assert.equal(cleanLabel("a".repeat(64)), "a".repeat(64));
  for (const value of ["", "  ", "a".repeat(65), "a\tb", "a\n", "c\u0000", "dog\u202e", 35, {}, null]) {
    assert.equal(cleanLabel(value), "");
  }
});

test("box clipping preserves visible extent, rounds to hundredths and requires a visible pixel", () => {
  const image = source("test");
  assert.deepEqual(boundedBox(image, box(-4, -6, 10, 15)), box(0, 0, 6, 9));
  assert.deepEqual(boundedBox(image, box(99, 79, 40, 20)), box(99, 79, 1, 1));
  assert.deepEqual(boundedBox(image, box(-10, -10, 500, 500)), box(0, 0, 100, 80));
  assert.deepEqual(boundedBox(image, box(1.234, 4.567, 2, 8)), box(1.23, 4.57, 2, 8));
  for (const region of [null, {}, box(NaN), box(2, Infinity), box(2, 2, "8"), box(-10, 5, 10),
    box(0, 0, -3), box(0, 0, 8, 0), box(1, 79.5), box(100, 3), box(5, 80)]) {
    assert.equal(boundedBox(image, region), null);
  }
});

test("invalid source dimensions cannot enter the project", () => {
  for (const value of [0, 1.2, "20", -2, NaN, Infinity]) {
    for (const field of ["width", "height"]) {
      assert.throws(() => newFrame({...source("bad"), [field]:value}, 0.35), /dimensions/);
    }
  }
});

test("seeding retains low scores for evaluation and detaches editable boxes from predictions and sources", () => {
  const input = source("seed", [
    detection("lower", 0.349), detection("  cup ", 0.35, box(-2, 1, 8, 5)),
    null, detection("bad", NaN), detection("   ", 1), detection("other", 1.1),
    detection("invisible", 1, box(100)), detection("invalid", -0.1), detection("dog", 1),
  ]);
  const original = structuredClone(input);
  const frame = newFrame(input, 0.35);
  assert.deepEqual(frame.predictions.map(p => p.label), ["lower", "cup", "dog"]);
  assert.deepEqual(frame.items.map(item => item.id), ["p1", "p2"]);
  assert.deepEqual(frame.items[0], {id:"p1", label:"cup", box:box(0, 1, 6, 5)});
  assert.equal(frame.reviewed, false);
  const snapshot = seed(frame);
  assert.deepEqual(snapshot, frame.items);
  frame.items[1].box.x = 42;
  assert.equal(snapshot[1].box.x, 12);
  assert.equal(frame.predictions[2].box.x, 12);
  assert.deepEqual(input, original);
  assert.deepEqual(seed(frame), snapshot);
});

test("the box limit applies to visible suggestions, preserving lower scores for later evaluation", () => {
  const input = source("dense", [...Array(500).fill(detection()), detection("rare", 0.2)]);
  const frame = newFrame(input, 0.35);
  assert.equal(frame.items.length, 500);
  assert.equal(frame.predictions.length, 501);
  assert.throws(() => newFrame(input, 0.2), /500/);
});

test("editing a reviewed photo reopens review and undo and redo restore both boxes and status", () => {
  const frame = photo("edit");
  commit(frame, frame.items, true);
  editBox(frame, "p0", {label:"  dog "});
  editBox(frame, "missing", {label:"cat"});
  commit(frame, structuredClone(frame.items), true);
  assert.equal(frame.undo.length, 1);
  assert.equal(frame.reviewed, true);
  editBox(frame, "p0", {label:" small   cat ", box:box(90, 10)});
  const edited = [{id:"p0", label:"small cat", box:box(90, 10, 10, 15)}];
  assert.deepEqual(frame.items, edited);
  assert.equal(frame.reviewed, false);
  undoEdit(frame);
  assert.deepEqual(frame.items, seed(frame));
  assert.equal(frame.reviewed, true);
  undoEdit(frame, true);
  assert.deepEqual(frame.items, edited);
  assert.equal(frame.reviewed, false);
  undoEdit(frame);
  const id = addBox(frame, "New  class", box(-2, 8));
  assert.equal(frame.redo.length, 0);
  undoEdit(frame, true);
  assert.equal(frame.items[1].id, id);
  assert.equal(frame.items[1].label, "New class");
  assert.equal(frame.items[1].box.width, 22);
  assert.equal(frame.predictions.length, 1);
  assert.equal(frame.predictions[0].label, "dog");
});

test("adding after a deletion never reuses another box's ID", () => {
  const frame = photo("manual", []);
  const first = addBox(frame, "first", box());
  const second = addBox(frame, "second", box());
  commit(frame, frame.items.filter(d => d.id !== first));
  const third = addBox(frame, "third", box());
  assert.notEqual(second, third);
  assert.deepEqual(frame.items.map(item => item.id), [second, third]);
  undoEdit(frame);
  undoEdit(frame);
  assert.deepEqual(frame.items.map(item => item.id), [first, second]);
});

test("history is capped at 60 entries and edits only affect the selected image", () => {
  const frame = photo("many");
  const other = photo("other");
  const snapshot = structuredClone(other);
  for (let i = 1; i <= 65; i++) editBox(frame, "p0", {label:"dog " + i});
  assert.equal(frame.undo.length, 60);
  for (let i = 0; i < 70; i++) undoEdit(frame);
  assert.equal(frame.items[0].label, "dog 5");
  assert.equal(frame.redo.length, 60);
  assert.deepEqual(other, snapshot);
});

test("invalid additions, edits and excess boxes leave every history entry untouched", () => {
  const frame = photo("invalid");
  commit(frame, frame.items, true);
  editBox(frame, "p0", {label:"chair"});
  undoEdit(frame);
  const snapshot = structuredClone(frame);
  assert.throws(() => addBox(frame, " ", box()));
  assert.throws(() => addBox(frame, "chair", box(101)));
  assert.throws(() => editBox(frame, "p0", {label:"bad\u0000name"}));
  assert.throws(() => editBox(frame, "p0", {box:box(0, 0, NaN)}));
  const limit = Array.from({length:500}, (_, i) => ({id:"m" + i, label:"dot", box:box()}));
  assert.throws(() => commit(frame, [...limit, frame.items[0]]), /500/);
  assert.deepEqual(frame, snapshot);
  commit(frame, limit);
  assert.throws(() => addBox(frame, "too many", box()), /500/);
  assert.equal(frame.items.length, 500);
});

test("project JSON only contains fingerprints, dimensions, reviewed state and current annotations", () => {
  const frame = newFrame({...source("private", [
    {...detection("old label", 0.68), trackId:18, thumbnail:"data:image/png,private"},
    detection("other prediction", 0.15),
  ]), src:"blob:private"}, 0.35);
  editBox(frame, "p0", {label:"camper"});
  commit(frame, frame.items, true);
  // Ignore fields a renderer or another tool might append to a live item.
  frame.items[0].thumbnail = "private crop";
  frame.items[0].box.extra = "private source path";
  assert.deepEqual(pack([frame], ["sha256-sample"]), {
    format:"realtime-detection.labels/1",
    frames:[{key:"sha256-sample", width:100, height:80, reviewed:true,
      items:[{id:"p0", label:"camper", box:box()}]}],
  });
});

test("restoration pairs fingerprint occurrences in order and preserves the current media and detector", () => {
  const original = [photo("first"), photo("other"), photo("second")];
  editBox(original[0], "p0", {label:"first copy"});
  commit(original[0], original[0].items, true);
  commit(original[1], [], true);
  addBox(original[2], "second copy", box(3, 3));
  const saved = pack(original, ["a", "b", "a"]);
  Object.assign(saved.frames[0], {name:"untrusted", engine:"foreign", predictions:[], src:"https://invalid.test/"});
  Object.assign(saved.frames[0].items[0], {confidence:1, thumbnail:"data:image/png,private"});
  const current = [photo("negative"), photo("renamed", [detection("fresh", 0.6)]), photo("duplicate")];
  const before = structuredClone(current);
  restoreProject(current, ["b", "a", "a"], saved);
  assert.deepEqual(current[0].items, []);
  assert.equal(current[0].reviewed, true);
  assert.deepEqual(current[1].items, [{id:"p0", label:"first copy", box:box()}]);
  assert.equal(current[1].reviewed, true);
  assert.deepEqual(current[2].items, original[2].items);
  assert.equal(current[2].reviewed, false);
  assert.deepEqual(current[1].predictions, before[1].predictions);
  assert.equal(current[1].name, "renamed.jpeg");
  assert.equal(current[1].engine, "test-engine");
  assert.equal("src" in current[1], false);
  saved.frames[0].items[0].box.x = 99;
  assert.equal(current[1].items[0].box.x, 12);
  undoEdit(current[1]);
  assert.deepEqual(current[1].items, before[1].items);
  assert.equal(current[1].reviewed, false);
  assert.equal(current[0].reviewed, true);
});

test("a bad final row rejects the entire project, including when one repeated fingerprint is missing", () => {
  const frames = [photo("a"), photo("b"), photo("c")];
  editBox(frames[0], "p0", {label:"local"});
  commit(frames[0], [], true);
  undoEdit(frames[0]);
  const snapshot = structuredClone(frames);
  const keys = ["one", "two", "one"];
  const saved = pack(frames, keys);
  saved.frames[0].items[0].label = "incoming";
  saved.frames[0].reviewed = true;
  const lastItem = saved.frames[2].items[0];
  for (const patch of [
    {key:"unknown"}, {key:"two"}, {width:101}, {height:79}, {reviewed:1}, {items:null},
    {items:[null]}, {items:[{...lastItem, label:""}]}, {items:[{...lastItem, box:box(-2)}]},
    {items:[{...lastItem, box:box(88)}]}, {items:[{...lastItem, box:box(3, 8, 0.5)}]},
    {items:[lastItem, lastItem]}, {items:Array(501).fill(lastItem)},
  ]) {
    const data = structuredClone(saved);
    Object.assign(data.frames[2], patch);
    assert.throws(() => restoreProject(frames, keys, data));
    assert.deepEqual(frames, snapshot);
  }
  for (const data of [null, {}, {...saved, format:"unknown"}, {...saved, frames:saved.frames.slice(1)}]) {
    assert.throws(() => restoreProject(frames, keys, data));
    assert.deepEqual(frames, snapshot);
  }
});
