import assert from "node:assert/strict";
import test from "node:test";
import { fingerprint, sampleGrid, scanVideo } from "../static/review/indexer.js";
import { estimateRunBytes } from "../static/review/storage.js";

const file = new File(["abc"], "test.mp4");

function setup(t, { duration = 1, pts, occluded = -1 } = {}) {
  const video = Object.assign(new EventTarget(), {
    videoWidth: 1280, videoHeight: 720, readyState: 2, duration,
    pause() {}, load() {}, remove() {}, removeAttribute() {}, setAttribute() {},
  });
  let time = 0;
  let released = 0;
  const seq = () => Math.round(time * 5);
  Object.defineProperties(video, {
    src: { set() { queueMicrotask(() => video.dispatchEvent(new Event("loadeddata"))); } },
    currentTime: {
      get() { return time; },
      set(seconds) { time = seconds; queueMicrotask(() => video.dispatchEvent(new Event("seeked"))); },
    },
  });
  globalThis.document = {
    createElement(kind) {
      if (kind === "video") return video;
      return { getContext() {
        return { canvas: this, drawImage() {}, getImageData() {
          return { data: [0, 0, 0, 255, seq() === occluded ? 0 : 255, 0, 0, 255] };
        } };
      } };
    },
  };
  globalThis.VideoFrame = class {
    timestamp = pts?.[seq()] ?? seq() * 200_000;
    close() { released++; }
  };
  const revoke = t.mock.method(URL, "revokeObjectURL");
  t.after(() => {
    delete globalThis.document;
    delete globalThis.VideoFrame;
  });
  return { revoke, released: () => released };
}

test("sample keys are deterministic, half open and bounded", () => {
  const tenMinutes = sampleGrid(600_000_000, 5);
  assert.equal(tenMinutes.total, 3000);
  assert.equal(tenMinutes.requestedUs(2999), 599_800_000);
  assert.equal(sampleGrid(600_000_001, 5).total, 3001);
  assert.equal(sampleGrid(1_000_000, 3).requestedUs(2), 666_667);
  assert.throws(() => sampleGrid(Infinity, 5), /finite/);
  assert.throws(() => sampleGrid(1e6, 0), /samples/);
  assert.throws(() => sampleGrid(100_000e6, 5), /60,000/);
  assert.ok(estimateRunBytes(3000, 40) > estimateRunBytes(3000));
});

test("fingerprints verify bytes including the interior of multi-block files", async () => {
  assert.equal(await fingerprint(file), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const bytes = new Uint8Array(8 * 1024 * 1024 + 1);
  const before = await fingerprint(new Blob([bytes]));
  bytes[4 * 1024 * 1024] = 1;
  assert.match(before, /^sha256-tree-8m:[a-f0-9]{64}$/);
  assert.notEqual(await fingerprint(new Blob([bytes])), before);
  await assert.rejects(fingerprint(file, AbortSignal.abort()), { name: "AbortError" });
});

test("decoded timestamps, repeated pixels, obstruction, failure and empty scenes are distinct", async (t) => {
  const { revoke, released } = setup(t, { pts: [0, 143000, 143000, 600000, 800000], occluded: 3 });
  const run = await scanVideo({ file, useWorker: false, detect: async (canvas, { token, confidence }) => {
    assert.ok(Object.isFrozen(token));
    assert.deepEqual([canvas.width, canvas.height, confidence], [640, 360, 0.05]);
    if (token.seq === 4) throw new Error("Detector busy");
    return [];
  } });
  assert.deepEqual(run.observations.map(o => o.status), ["ok", "ok", "missing", "missing", "failed"]);
  assert.equal(run.observations[1].requestedUs, 200000);
  assert.equal(run.observations[1].timeUs, 143000);
  assert.equal(run.observations[3].occluded, true);
  assert.equal(run.observations[4].error, "Detector busy");
  assert.equal(run.profile.coverage, 0.4);
  assert.equal(run.profile.detectorCalls, 3);
  assert.equal(revoke.mock.callCount(), 1);
  assert.equal(released(), 5);
});

test("cancel and resume verify the source and settings and never replay completed slots", async (t) => {
  setup(t);
  const controller = new AbortController();
  const seen = [];
  const options = { file, useWorker: false, detect: async (_, { token }) => { seen.push(token.seq); return []; } };
  const partial = await scanVideo({ ...options, signal: controller.signal, onProgress(run) {
    if (run.completed === 2) controller.abort();
  } });
  assert.equal(partial.status, "cancelled");
  assert.equal(partial.completed, 2);
  await assert.rejects(scanVideo({ ...options, resume: partial, file: new File(["xyz"], file.name) }), /fingerprint/);
  await assert.rejects(scanVideo({ ...options, resume: partial, fps: 4 }), /different fps/);
  const complete = await scanVideo({ ...options, resume: partial });
  assert.equal(complete.status, "complete");
  assert.equal(complete.id, partial.id);
  assert.equal(complete.profile.covered, 5);
  assert.equal(partial.observations.length, 2);
  assert.deepEqual(seen, [0, 1, 2, 3, 4]);
});

test("late detector replies cannot append to a cancelled generation", async (t) => {
  setup(t);
  const controller = new AbortController();
  let reply;
  const run = await scanVideo({ file, useWorker: false, signal: controller.signal, detect: () => new Promise(resolve => {
    reply = resolve;
    queueMicrotask(() => controller.abort());
  }) });
  reply([{ label: "late" }]);
  await Promise.resolve();
  assert.equal(run.status, "cancelled");
  assert.deepEqual(run.observations, []);
});

test("worker startup failure keeps the browser engine selected without unbounded retries", async (t) => {
  setup(t);
  let closed = 0;
  globalThis.createImageBitmap = async () => ({ close() {} });
  globalThis.Worker = class {
    postMessage() { queueMicrotask(() => this.onerror({ message: "Worker blocked" })); }
    terminate() { closed++; }
  };
  t.after(() => { delete globalThis.Worker; delete globalThis.createImageBitmap; });
  const run = await scanVideo({ file, detect: (_, { engineId }) => {
    assert.equal(engineId, "efficientdet-lite0");
    return [];
  } });
  assert.equal(closed, 1);
  assert.equal(run.profile.path, "main");
  assert.equal(run.profile.fallback, "Worker blocked");
  assert.equal(run.profile.covered, 5);
});

test("an unavailable local store preserves the in-memory result", async (t) => {
  setup(t);
  const run = await scanVideo({ file, persist: true, useWorker: false, detect: () => [] });
  assert.equal(run.status, "interrupted");
  assert.equal(run.completed, 5);
  assert.match(run.error, /storage is unavailable/);
});

test("server provenance is recorded and a changed model cannot consume the next slot", async (t) => {
  setup(t);
  const detect = (_, { token }) => ({
    detections: [], version: "test-server", delegate: "cpu", modelHash: token.seq ? "B" : "A",
  });
  const run = await scanVideo({ file, engineId: "server", detect });
  assert.equal(run.status, "interrupted");
  assert.equal(run.completed, 1);
  assert.equal(run.profile.modelHash, "A");
  assert.equal(run.profile.delegate, "cpu");
  assert.equal(run.profile.path, "server");
  assert.match(run.error, /server model changed/);
  const resumed = await scanVideo({ file, resume: run, detect: () => ({
    detections: [], version: "test-server", delegate: "cpu", modelHash: "A",
  }) });
  assert.equal(resumed.status, "complete");
  assert.equal(resumed.completed, 5);
});
