import assert from "node:assert/strict";
import test from "node:test";

import { clipClock, clipDuration, loadLocalVideo } from "../static/local-video.js";

function mockVideo(t) {
  const video = Object.assign(new EventTarget(), {
    videoWidth: 640,
    videoHeight: 360,
    setAttribute() {},
    removeAttribute() {},
    pause() {},
    remove() {},
    load() {},
  });
  t.mock.method(URL, "createObjectURL", () => "blob:clip");
  const revoke = t.mock.method(URL, "revokeObjectURL", () => {});
  globalThis.document = { createElement: () => video };
  t.after(() => { delete globalThis.document; });
  return { video, revoke };
}

test("a superseded video load releases its file and cannot complete on a late frame", async (t) => {
  const { video, revoke } = mockVideo(t);
  const request = new AbortController();
  const loading = loadLocalVideo({ name: "clip.webm" }, request.signal);
  request.abort();
  video.dispatchEvent(new Event("loadeddata"));
  await assert.rejects(loading, { name: "AbortError" });
  assert.equal(revoke.mock.callCount(), 1);
});

test("a loaded clip keeps its file until detached and disposes it only once", async (t) => {
  const { video, revoke } = mockVideo(t);
  const request = new AbortController();
  const loading = loadLocalVideo({ name: "clip.webm" }, request.signal);
  video.dispatchEvent(new Event("loadeddata"));
  const clip = await loading;
  request.abort();
  assert.equal(clip.element, video);
  assert.equal(revoke.mock.callCount(), 0);
  clip.dispose();
  clip.dispose();
  assert.equal(clip.events.aborted, true);
  assert.equal(revoke.mock.callCount(), 1);
});

test("a decode failure releases the selected file", async (t) => {
  const { video, revoke } = mockVideo(t);
  const loading = loadLocalVideo({ name: "broken.mp4" }, new AbortController().signal);
  video.dispatchEvent(new Event("error"));
  await assert.rejects(loading, /could not be decoded/);
  assert.equal(revoke.mock.callCount(), 1);
});

test("clip timing handles long recordings and unfinalized media durations", () => {
  assert.equal(clipClock(3662.9), "1:01:02");
  assert.equal(clipClock(62), "1:02");
  assert.equal(clipDuration({ duration: 2.5 }), 2.5);
  assert.equal(clipDuration({ duration: Infinity, seekable: { length: 1, end: () => 4 } }), 4);
  assert.equal(clipDuration({ duration: NaN, seekable: { length: 0 } }), 0);
});
