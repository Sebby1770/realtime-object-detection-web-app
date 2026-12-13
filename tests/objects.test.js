import assert from "node:assert/strict";
import test from "node:test";
import { hitDetection, pixelBox } from "../static/ui/objects.js";
import { tourView } from "../static/ui/tour.js";

test("pixel crops scale from detection coordinates and round outward", () => {
  const box = {x:2.25, y:1.125, width:3.5, height:7.75};
  assert.deepEqual(pixelBox(box, {width:10, height:10}, 20, 40), {x:4, y:4, width:8, height:32});
});

test("boxes stop at the photo edge and never produce empty canvases", () => {
  const frame = {width:1100, height:720};
  const table = {x:21, y:129, width:1094, height:595};
  assert.deepEqual(pixelBox(table, frame, 1100, 720), {x:21, y:129, width:1079, height:591});
  assert.deepEqual(pixelBox({...table,x:-20,y:-20}, frame, 1100, 720), {x:0, y:0, width:1074, height:575});
  for (const invalid of [{x:1100}, {x:-1200}, {y:721}, {width:0}, {height:-1}, {x:NaN}]) {
    assert.equal(pixelBox({...table, ...invalid}, frame, 1100, 720), null);
  }
});

test("the smaller object in an overlapping pair is reachable in either order", () => {
  const table = {box:{x:10,y:5,width:90,height:60}};
  const cup = {box:{x:50,y:8,width:10,height:14}};
  assert.equal(hitDetection([table, cup], 53, 12), cup);
  assert.equal(hitDetection([cup, table], 53, 12), cup);
  assert.equal(hitDetection([cup, table], 60, 12), table);
  assert.equal(hitDetection([cup, table], 4, 10), null);
});

test("the tour keeps every subject in view, including edge crops on mobile", () => {
  for (const [w,h] of [[390,390], [1100,619], [812,240]]) {
    for (const box of [
      {x:0, y:0, width:10, height:25},
      {x:655, y:150, width:56, height:205},
      {x:21, y:129, width:1079, height:591},
      {x:0, y:0, width:1100, height:720},
    ]) {
      const {x,y,scale} = tourView(w,h,1100,720,box);
      assert.ok(x + box.x * scale >= -1e-6 && y + box.y * scale >= -1e-6);
      assert.ok(x + (box.x + box.width) * scale <= w + 1e-6);
      assert.ok(y + (box.y + box.height) * scale <= h + 1e-6);
      assert.ok(scale <= 4 * Math.min(w/1100,h/720));
    }
  }
});
