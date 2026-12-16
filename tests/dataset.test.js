import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { crc32 } from "node:zlib";
import { datasetZip } from "../static/labels/dataset.js";

// Follow the directory offsets independently and check every file against zlib.
async function readZip(blob) {
  assert.equal(blob.type, "application/zip");
  const data = Buffer.from(await blob.arrayBuffer());
  const end = data.length - 22;
  assert.equal(data.readUInt32LE(end), 0x06054b50);
  let pos = data.readUInt32LE(end + 16);
  assert.equal(pos + data.readUInt32LE(end + 12), end);
  const files = new Map();
  while (pos < end) {
    assert.equal(data.readUInt32LE(pos), 0x02014b50);
    assert.equal(data.readUInt16LE(pos + 10), 0); // stored
    const length = data.readUInt16LE(pos + 28);
    const name = data.toString("utf8", pos + 46, pos + 46 + length);
    const offset = data.readUInt32LE(pos + 42);
    assert.equal(data.readUInt32LE(offset), 0x04034b50);
    assert.equal(data.toString("utf8", offset + 30, offset + 30 + length), name);
    const start = offset + 30 + length + data.readUInt16LE(offset + 28);
    const bytes = data.subarray(start, start + data.readUInt32LE(pos + 24));
    assert.equal(crc32(bytes), data.readUInt32LE(pos + 16));
    assert.equal(crc32(bytes), data.readUInt32LE(offset + 14));
    files.set(name, bytes);
    pos += 46 + length + data.readUInt16LE(pos + 30) + data.readUInt16LE(pos + 32);
  }
  assert.equal(pos, end);
  assert.equal(files.size, data.readUInt16LE(end + 10));
  return files;
}

const item = (label, x = 20, y = 5) => ({label, box:{x, y, width:60, height:30}});
const frame = items => ({
  id:"secret-id", name:"../../private.jpg", width:200, height:100, reviewed:true,
  predictions:[item("rejected")], items,
});

test("default dataset exports only reviewed boxes and maps COCO to YOLO consistently", async () => {
  const frames = [frame([item("犬"), item("camper van"), item("犬")]), frame([])];
  const log = [];
  const zip = await datasetZip(frames, {progress:(done, total) => log.push([done, total])});
  assert.deepEqual(log, [[1, 2], [2, 2]]);
  assert.deepEqual(await zip.arrayBuffer(), await (await datasetZip(frames)).arrayBuffer());
  assert.doesNotMatch(await zip.text(), /secret-id|private\.jpg|rejected/);
  const files = await readZip(zip);
  assert.equal(files.size, 6);
  assert.equal(files.get("classes.txt").toString(), "camper van\n犬\n");
  assert.deepEqual(JSON.parse(files.get("classes.json")), [
    {name:"camper van", yolo_id:0, coco_id:1}, {name:"犬", yolo_id:1, coco_id:2},
  ]);
  const coco = JSON.parse(files.get("annotations/instances.json"));
  assert.equal(coco.images.length, 2);
  assert.deepEqual(coco.images[1], {id:2, file_name:"images/image-0002.jpg", width:200, height:100});
  assert.deepEqual(coco.annotations[0], {id:1, image_id:1, category_id:2, bbox:[20, 5, 60, 30], area:1800, iscrowd:0});
  assert.equal(coco.categories[1].name, "犬");
  assert.equal(files.get("labels/image-0001.txt").toString(), "1 0.25 0.2 0.3 0.3\n0 0.25 0.2 0.3 0.3\n1 0.25 0.2 0.3 0.3\n");
  assert.equal(files.get("labels/image-0002.txt").length, 0);
  assert.match(files.get("README.txt").toString(), /Labels only/);
});

test("JPEGs are opt-in, processed one at a time and paired by generated name", async () => {
  const source = await readFile(new URL("../static/samples/kitchen.jpg", import.meta.url));
  const frames = [1, 2].map(() => ({...frame([]), width:1100, height:720}));
  const steps = [];
  const files = await readZip(await datasetZip(frames, {
    async jpeg(f) {
      steps.push("encode " + frames.indexOf(f));
      await Promise.resolve();
      return new Blob([source], {type:"image/jpeg"});
    },
    progress:done => steps.push("saved " + done),
  }));
  assert.deepEqual(steps, ["encode 0", "saved 1", "encode 1", "saved 2"]);
  assert.equal(files.get("classes.txt").length, 0);
  for (const {file_name} of JSON.parse(files.get("annotations/instances.json")).images) {
    assert.deepEqual(files.get(file_name), source);
  }
});

test("detector boxes are clipped consistently without mutating the reviewed data", async () => {
  const input = frame([item("__proto__", -10, 85.5)]);
  const files = await readZip(await datasetZip([input]));
  assert.deepEqual(JSON.parse(files.get("annotations/instances.json")).annotations[0].bbox, [0, 85.5, 50, 14.5]);
  assert.equal(files.get("labels/image-0001.txt").toString(), "0 0.125 0.9275 0.25 0.145\n");
  assert.equal(input.items[0].box.x, -10);
});

test("invalid and oversized datasets reject before sharing any image data", async () => {
  const jpeg = () => assert.fail("unexpected JPEG request");
  await assert.rejects(datasetZip(Array(32766), {jpeg}), /ZIP32/);
  await assert.rejects(datasetZip([frame(Array(100001))], {jpeg}), /100,000/);
  await assert.rejects(datasetZip([{...frame([]), width:0}], {jpeg}), /dimensions/);
  for (const label of ["tea\ncup", "", " ", "label\u2028name"]) {
    await assert.rejects(datasetZip([frame([item(label)])], {jpeg}), /class name/);
  }
  await assert.rejects(datasetZip([frame([item("cup", NaN)])], {jpeg}), /Invalid/);
  await assert.rejects(datasetZip([frame([item("cup", 201)])], {jpeg}), /outside/);
  await assert.rejects(datasetZip([frame([])], {jpeg:() => null}), /JPEG/);
});

test("aborted exports stop before requesting or reporting further images", async () => {
  const controller = new AbortController();
  const signal = controller.signal;
  let calls = 0;
  const jpeg = async () => { calls++; controller.abort(); };
  const progress = () => assert.fail("reported an aborted frame");
  await assert.rejects(datasetZip([frame([]), frame([])], {jpeg, progress, signal}), {name:"AbortError"});
  await assert.rejects(datasetZip([frame([])], {jpeg, progress, signal}), {name:"AbortError"});
  assert.equal(calls, 1);
});
