import test from "node:test";
import assert from "node:assert/strict";
import { createImageIndex, createImageQueue, imageReviewReport } from "../static/image-review.js";
import { exampleLink, readExample } from "../static/search/links.js";

const labels = ["person", "traffic light", "dog"].map(label => ({label}));
const gallery = {kind:"gallery"};
const query = {include:["person", "traffic light"], exclude:["dog"], minCount:2, mode:"any", confidence:0.28};
const url = "https://example.com/subpath/?engine=server&secret=data#other";

test("share only example filters and strip existing URL parameters", () => {
  const link = new URL(exampleLink(url, gallery, query));
  assert.equal(link.search, "");
  assert.equal(link.pathname, "/subpath/");
  assert.deepEqual(readExample(link.hash, labels), query);
  for (const source of [{kind:"still"}, {kind:"batch"}, {kind:"video", run:{source:"private.mp4"}}]) {
    assert.equal(exampleLink(url, source, query), null);
  }
  const demo = new URL(exampleLink(url, {kind:"video", run:{fixture:true}}, {...query, include:[]}));
  assert.equal(demo.search, "?demo=bench");
  assert.deepEqual(readExample(demo.hash, labels), {...query, include:[]});
});

test("shared filters never import a foreign label or unsupported range", () => {
  assert.deepEqual(readExample("#find=dog&find=unknown&without=dog&score=99&count=-1&match=bad", labels),
    {include:["dog"], exclude:[], mode:"all", confidence:0.35, minCount:1});
  assert.equal(readExample("#other", labels), null);
  assert.equal(readExample("#find=" + "a".repeat(4096), labels), null);
});

test("filter a photo batch without another inference and retain full privacy masks", async () => {
  let calls = 0;
  const masks = new WeakMap();
  const detections = [{label:"person", confidence:0.29}, {label:"dog", confidence:0.77}];
  const index = createImageIndex(async (entry, options) => {
    calls++;
    assert.deepEqual(options.classes, []);
    assert.equal(options.confidence, 0.05);
    return {engine:options.engineId, payload:{detections}};
  }, (result, all) => masks.set(result, all));
  const queue = createImageQueue(index.analyze, () => {});
  const config = {engineId:"browser", classes:[], confidence:0.35};
  await queue.open([{name:"test"}], config);
  const [entry] = queue.entries;
  const payload = entry.result.payload;
  assert.deepEqual(payload.detections, [detections[1]]);
  assert.equal(masks.get(payload), detections);
  await queue.recheck({...config, confidence:0.25, classes:["person"]});
  assert.equal(calls, 1);
  assert.deepEqual(entry.result.payload.class_counts, {person:1});
  assert.deepEqual(imageReviewReport(queue).images[0].detections, [detections[0]]);
  assert.equal(index.raw(entry, config).payload.detections, detections);
  assert.equal(index.raw(entry, {engineId:"other"}), null);
  await queue.recheck({...config, engineId:"other"});
  assert.equal(calls, 2);
  await queue.open([entry.file], config);
  assert.equal(calls, 3);
});

test("an aborted inference cannot become the next filter's cache", async () => {
  const controller = new AbortController();
  const entry = {};
  const config = {classes:[], confidence:0.45, engineId:"local"};
  const index = createImageIndex(async () => {
    controller.abort();
    return {payload:{detections:[]}};
  }, () => {});
  await assert.rejects(index.analyze(entry, config, controller.signal), {name:"AbortError"});
  assert.equal(index.raw(entry, config), null);
});
