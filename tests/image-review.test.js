import assert from "node:assert/strict";
import test from "node:test";
import { createImageQueue, imageReviewReport } from "../static/image-review.js";

const file = (name) => ({ name });
const options = { engineId: "server", confidence: 0.45, classes: ["cup"] };
const result = {
  engine: "server-mock",
  payload: {
    frame_width: 720, frame_height: 480, class_counts: { cup: 1 },
    detections: [{ label: "cup", confidence: 0.9, box: { x: 4, y: 8, width: 11, height: 10 } }],
  },
};

test("one unreadable file does not hide later results, and retry preserves successes", async () => {
  const failedFile = file("photo.jpg");
  const second = file("photo.jpg"); // A name is not an identifier.
  const analyzed = [];
  const queue = createImageQueue(async (entry) => {
    analyzed.push(entry.file);
    if (entry.file === failedFile && analyzed.length === 1) throw new Error("Could not decode");
    return result;
  }, () => {});
  await queue.open([failedFile, second], options);
  const report = imageReviewReport(queue);
  assert.deepEqual(report.images[0], { filename: "photo.jpg", status: "error", error: "Could not decode" });
  assert.equal(report.images[1].engine, "server-mock");
  assert.deepEqual(report.images[1].detections, result.payload.detections);
  assert.deepEqual(report.class_filter, ["cup"]);
  assert.equal(report.confidence_threshold, 0.45);

  await queue.recheck(options, true);
  assert.deepEqual(analyzed, [failedFile, second, failedFile]);
  assert.ok(queue.entries.every((entry) => entry.status === "ready"));
});

test("replacement and engine changes abort old work and serialize new analysis", async () => {
  const pending = [];
  const calls = [];
  const queue = createImageQueue((entry, config, signal) => new Promise((resolve) => {
    calls.push([entry.file.name, config.engineId, signal]);
    pending.push(resolve);
  }), () => {});
  const work = queue.open([file("old.png"), file("stale.png")], options);
  queue.open([file("new.png")], options);
  queue.recheck({ ...options, engineId: "efficientdet-lite2" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2].aborted, true);
  pending.shift()(result);
  await new Promise(setImmediate);
  assert.deepEqual(calls.map(([name, engine]) => [name, engine]), [
    ["old.png", "server"], ["new.png", "efficientdet-lite2"],
  ]);
  assert.equal(queue.entries[0].status, "checking");
  queue.clear();
  assert.equal(calls[1][2].aborted, true);
  pending.shift()(result);
  await work;
  assert.deepEqual(queue.entries, []);
});
