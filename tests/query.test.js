import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { facets, searchPhotos, searchVideo } from "../static/search/query.js";

const detection = (label, confidence = 0.8) => ({label, confidence, box:{x:0, y:0, width:12, height:10}});
const photo = (...detections) => ({detections});
const sample = (seq, confidence, overrides) => ({
  seq, status:"ok", detections:[detection("cup", confidence)], ...overrides,
});
const clip = observations => ({fps:5, total:20, durationUs:4_000_000, observations});

test("photo matches preserve source order, item identity and exact threshold", () => {
  const cup = detection("cup", 0.5);
  const first = photo(detection("table"), cup, detection("cup", 0.49));
  const last = photo(detection("cup", 0.9));
  const photos = [first, photo(), last];
  const original = structuredClone(photos);
  const hits = searchPhotos(photos, {include:["cup"], confidence:0.5});
  assert.deepEqual(hits, [{photo:first, items:[cup], score:0.5}, {photo:last, items:last.detections, score:0.9}]);
  assert.equal(hits[0].photo, first);
  assert.equal(hits[0].items[0], cup);
  assert.deepEqual(photos, original);
});

test("all and any apply minimum counts to each label, with no partial items or unrelated scores", () => {
  const cups = [detection("cup", 0.5), detection("cup", 0.6)];
  const scene = photo(...cups, detection("fork", 0.95), detection("bottle", 0.99));
  const query = {include:["cup", "fork"], minCount:2};
  assert.deepEqual(searchPhotos([scene], query), []);
  assert.deepEqual(searchPhotos([scene], {...query, mode:"any"}), [{photo:scene, score:0.6, items:cups}]);
  assert.deepEqual(searchPhotos([scene], {minCount:2})[0].items, cups);
  const both = photo(...cups, detection("fork"), detection("fork"));
  assert.deepEqual(searchPhotos([both], query)[0].items, both.detections);
  assert.deepEqual(searchPhotos([scene], {include:["cup", "cup"]})[0].items, cups);
});

test("one excluded instance vetoes an otherwise complete row at the cutoff", () => {
  const pair = [detection("cup"), detection("cup")];
  const first = photo(...pair, detection("fork", 0.49));
  const second = photo(...pair, detection("fork", 0.5));
  const query = {exclude:["fork"], confidence:0.5, minCount:2};
  assert.deepEqual(searchPhotos([first, second], query).map(hit => hit.photo), [first]);
  assert.deepEqual(searchPhotos([second], {...query, include:["cup"]}), []);
  assert.deepEqual(searchPhotos([first], {include:["cup"], exclude:["cup"]}), []);
});

test("facets count rows once per label, ignore bad slots and break ties by name", () => {
  const rows = [
    photo(detection("cup"), detection("cup"), detection("fork"), detection("apple", 0.4)),
    {...photo(detection("cup", 0.5), detection("bowl")), status:"ready"},
    sample(2, 0.8, {status:"failed"}), sample(3, 0.8, {occluded:true}),
    sample(4, 0.8, {cameraCut:true}), sample(5, 0.8, {status:"missing"}),
    photo(null, detection("cup", NaN)), null,
  ];
  assert.deepEqual(facets(rows, 0.5), [
    {label:"cup", count:2}, {label:"bowl", count:1}, {label:"fork", count:1},
  ]);
});

test("video moments split at all unusable, absent and below-threshold slots", () => {
  const observations = [
    sample(0, 0.8), sample(1, 0.9), sample(2, 0.9), sample(3, 0.5, {status:"failed"}),
    sample(4, 0.7), sample(5, 0.9, {occluded:true}), sample(6, 0.5), sample(7, 0.49),
    sample(8, 0.9), sample(10, 0.8), sample(11, 0.9, {cut:true}), sample(12, 0.9),
    sample(13, 0.9, {status:"missing"}), sample(14, 0.9),
  ];
  const original = structuredClone(observations);
  const hits = searchVideo(clip(observations), {include:["cup"], confidence:0.5});
  assert.deepEqual(hits[0], {firstSeq:0, lastSeq:2, bestSeq:1, startUs:0, endUs:600000,
    samples:3, score:0.9, items:observations[1].detections});
  assert.deepEqual(hits.slice(1).map(hit => hit.firstSeq), [4, 6, 8, 10, 12, 14]);
  assert.ok(hits.slice(1).every(hit => hit.samples === 1));
  assert.deepEqual(observations, original);
});

test("video matches use the requested grid and clamp the last fractional slot to duration", () => {
  const run = {fps:3, durationUs:875000, total:3, observations:[
    sample(1, 0.6, {timeUs:330000, requestedUs:333333}),
    sample(2, 0.8, {timeUs:660000, requestedUs:666667}),
  ]};
  assert.deepEqual(searchVideo(run, {}), [{firstSeq:1, lastSeq:2, bestSeq:2, startUs:333333, endUs:875000,
    samples:2, score:0.8, items:run.observations[1].detections}]);
  assert.deepEqual(searchVideo({...run, observations:[]}, {}), []);
});

test("a pause between consecutively numbered live samples still splits the result", () => {
  const run = {...clip([sample(0, 0.9, {timeUs:10000}), sample(1, 0.7, {timeUs:850000})]), live:true};
  assert.deepEqual(searchVideo(run, {}).map(hit => [hit.startUs, hit.endUs]), [[0, 200000], [800000, 1000000]]);
});

test("the prepared bench index never matches across the 5.2 second obstruction", () => {
  const run = JSON.parse(readFileSync(new URL("../static/samples/bench.json", import.meta.url), "utf8"));
  const hits = searchVideo(run, {include:["bottle","cup"], confidence:0.35});
  assert.deepEqual(hits.map(hit => [hit.startUs, hit.endUs, hit.samples]), [
    [0, 19_400_000, 97], [24_600_000, 42_000_000, 87],
  ]);
  assert.ok(hits.every(hit => hit.items.every(item => item.label === "cup" || item.label === "bottle")));
});
