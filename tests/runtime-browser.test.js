import assert from "node:assert/strict";
import test from "node:test";
import { createBrowserSession } from "../static/runtime-browser.js";

const scene = { width: 640, height: 480 };
const object = (label) => ({ label, confidence: 0.8, box: { x: 10, y: 12, width: 40, height: 60 } });
const engine = { detect: async () => [object("cup")] };

test("one-off stills neither inherit live tracks nor inflate live counters", async () => {
  const session = createBrowserSession();
  const first = await session.detect(engine, scene);
  const photo = await session.detect(engine, scene, { track: false });
  assert.equal(photo.detections[0].track_id, undefined);
  assert.equal(photo.session, undefined);
  assert.deepEqual(photo.class_counts, { cup: 1 });
  assert.deepEqual(session.snapshot(), first.session);
  const next = await session.detect(engine, scene);
  assert.equal(next.detections[0].hits, 2);
  assert.equal(next.session.frames_processed, 2);
});

test("a result arriving after a source reset cannot add a hit or a session frame", async () => {
  const session = createBrowserSession();
  const { promise, resolve } = Promise.withResolvers();
  const obsolete = session.detect({ detect: () => promise }, scene);
  session.resetTracks();
  const first = await session.detect(engine, scene);
  resolve([object("cup"), object("person")]);
  assert.equal(await obsolete, null);
  assert.deepEqual(session.snapshot(), first.session);
  const next = await session.detect(engine, scene);
  assert.equal(next.detections[0].hits, 2);
  assert.deepEqual(next.session.classes_seen, ["cup"]);
});
