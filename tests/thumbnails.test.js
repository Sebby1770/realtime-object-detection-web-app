import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { createThumbnails } from "../static/search/thumbnails.js";

function fixture(t) {
  const video = Object.assign(new EventTarget(), {
    videoWidth: 640, videoHeight: 480, readyState: 2, currentTime: 0,
    setAttribute() {}, removeAttribute() {}, pause() {}, remove() {}, load() {},
  });
  const create = t.mock.method(URL, "createObjectURL", () => "blob:local");
  const revoke = t.mock.method(URL, "revokeObjectURL", () => {});
  globalThis.document = { createElement: () => video };
  t.after(() => { delete globalThis.document; });
  const observations = [0, 1, 2].map(seq => ({
    seq, requestedUs: seq * 200000, status: "ok", occluded: seq === 2,
  }));
  const loader = createThumbnails({ name: "bench.mp4" }, { fps:5, durationUs:600000, observations });
  t.after(() => loader.dispose());
  const frames = [];
  const context = {
    clearRect() {},
    drawImage(source, ...rect) { frames.push([source.currentTime, ...rect]); },
  };
  const canvas = { width:480, height:270, getContext:() => context };
  return { draw:seq => loader.draw(canvas, seq), loader, video, frames, create, revoke };
}

test("thumbnail requests seek one at a time and preserve the source aspect ratio", async t => {
  const { draw, video, frames, loader, create, revoke } = fixture(t);
  const work = [draw(1), draw(0), draw(2), draw(-1)];
  await tick();
  video.dispatchEvent(new Event("loadeddata"));
  await tick();
  assert.equal(video.currentTime, 0.200001);
  video.dispatchEvent(new Event("seeked"));
  await tick();
  assert.equal(video.currentTime, 0.000001);
  video.dispatchEvent(new Event("seeked"));
  assert.deepEqual(await Promise.all(work), [true, true, false, false]);
  assert.deepEqual(frames, [[0.200001, 60, 0, 360, 270], [0.000001, 60, 0, 360, 270]]);
  assert.equal(create.mock.callCount(), 1);
  loader.dispose();
  loader.dispose();
  assert.equal(revoke.mock.callCount(), 1);
});

test("changing filters cancels opening, active and queued requests without repainting stale cards", async t => {
  const { draw, video, frames, loader, create, revoke } = fixture(t);
  const first = draw(0);
  await tick();
  loader.cancel();
  assert.equal(await first, false);
  video.dispatchEvent(new Event("loadeddata"));
  const stale = [draw(1), draw(0)];
  await tick();
  loader.cancel();
  assert.deepEqual(await Promise.all(stale), [false, false]);
  const fresh = draw(0);
  await tick();
  video.dispatchEvent(new Event("seeked"));
  assert.equal(await fresh, true);
  const closing = draw(1);
  await tick();
  loader.dispose();
  video.dispatchEvent(new Event("seeked"));
  assert.equal(await closing, false);
  assert.equal(await draw(0), false);
  assert.equal(frames.length, 1);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(revoke.mock.callCount(), 1);
});

test("a broken local file fails the batch and releases its URL once", async t => {
  const { draw, video, frames, create, revoke } = fixture(t);
  const work = [draw(0), draw(1)];
  await tick();
  video.dispatchEvent(new Event("error"));
  assert.deepEqual(await Promise.all(work), [false, false]);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(revoke.mock.callCount(), 1);
  assert.equal(frames.length, 0);
});
