import test from "node:test";
import assert from "node:assert/strict";
import { mapBox } from "../static/overlay.js";
import { drawnBox, editBox, gripAt, grips, itemAt, nativePoint, viewport } from "../static/labels/geometry.js";

const frame = {width:1000, height:600};
const screen = {width:500, height:500};
const box = {x:130, y:240, width:200, height:60};

test("image pixels round-trip through a tall letterboxed viewport", () => {
  const view = viewport(frame, screen);
  assert.deepEqual(view, {x:0, y:100, width:500, height:300, zoom:1, scale:.5});
  const mapped = mapBox(box, view);
  assert.deepEqual(mapped, {x:65, y:220, width:100, height:30});
  assert.deepEqual(nativePoint(view, mapped), {x:box.x, y:box.y});
});

test("zoom preserves a pointer anchor and bounds panning on each axis", () => {
  const pointer = {x:150, y:220};
  const anchor = nativePoint(viewport(frame, screen), pointer);
  const zoomed = viewport(frame, screen, 4, anchor, pointer);
  assert.deepEqual(nativePoint(zoomed, pointer), anchor);
  const edge = viewport(frame, screen, 2, anchor, {x:2000, y:-2000});
  assert.deepEqual(edge, {x:0, y:-100, width:1000, height:600, scale:1, zoom:2});
  assert.equal(viewport(frame, screen, 30).zoom, 12);
  assert.deepEqual(viewport(frame, screen, .01, anchor, pointer), viewport(frame, screen));
  const rotated = viewport(frame, {width:1500, height:300}, 2, {x:300, y:150});
  assert.deepEqual(rotated, {x:250, y:0, width:1000, height:600, scale:1, zoom:2});
});

test("drawing handles backwards, clamped and zero-area drags", () => {
  assert.deepEqual(drawnBox(frame, {x:750, y:500}, {x:100.4, y:299.7}), {x:100, y:300, width:650, height:200});
  assert.deepEqual(drawnBox(frame, {x:-1, y:-100}, {x:2200, y:725}), {x:0, y:0, ...frame});
  assert.equal(drawnBox(frame, {x:50, y:20}, {x:50.1, y:50}), null);
  assert.equal(drawnBox(frame, {x:0, y:-3}, {x:400, y:-1}), null);
});

test("movement preserves size and does not mutate the original prediction", () => {
  const frozen = Object.freeze({...box});
  assert.deepEqual(editBox(frame, frozen, "move", -200, 9999), {...box, x:0, y:540});
  assert.deepEqual(editBox(frame, frozen, "move", 1091, -300), {...box, x:800, y:0});
  assert.deepEqual(editBox(frame, frozen, "move", 100.1, .51), {...box, x:230, y:241});
});

test("resizing clips all eight handles and preserves the fixed edges", () => {
  for (const {grip} of grips(box)) {
    for (const delta of [-1200, -10, 0, 30, 1200]) {
      const result = editBox(frame, box, grip, delta, delta);
      const {x, y, width, height} = result;
      assert.ok(x >= 0 && y >= 0 && width >= 1 && height >= 1);
      assert.ok(x + width <= frame.width && y + height <= frame.height);
      if (!grip.includes("w")) assert.equal(x, box.x);
      if (!grip.includes("e")) assert.equal(x + width, box.x + box.width);
      if (!grip.includes("n")) assert.equal(y, box.y);
      if (!grip.includes("s")) assert.equal(y + height, box.y + box.height);
    }
  }
  const tiny = {x:0, y:0, width:.5, height:.8};
  assert.deepEqual(editBox(frame, tiny, "nw", 1, 1), tiny);
});

test("selected handles keep a draggable centre, with a larger radius for touch", () => {
  assert.equal(grips(box).length, 8);
  assert.equal(gripAt(box, {x:230, y:241}, 9), "n");
  assert.equal(gripAt(box, {x:342, y:300}, 9), null);
  assert.equal(gripAt(box, {x:342, y:300}, 16), "se");
  const tiny = {x:0, y:0, width:8, height:8};
  assert.equal(grips(tiny).length, 4);
  assert.equal(gripAt(tiny, {x:4, y:4}, 16), null);
  assert.equal(gripAt(tiny, {x:2, y:7}, 16), "sw");
});

test("a small item nested inside a larger item remains selectable in either order", () => {
  const small = {id:"a", box};
  const large = {id:"b", box:{x:0, y:0, ...frame}};
  for (const list of [[small, large], [large, small]]) {
    assert.equal(itemAt(list, {x:200, y:250}), small);
    assert.equal(itemAt(list, {x:690, y:120}), large);
    assert.equal(itemAt(list, {x:-10, y:150}), null);
  }
});
