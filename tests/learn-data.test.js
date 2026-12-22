import assert from "node:assert/strict";
import test from "node:test";
import { LEARN_LIMITS } from "../static/learn/classifier.js";
import { addSamples, flowers, nearest, reviewedInputs } from "../static/learn/data.js";
import { decodeFlowers, DIM, ENCODER, SIZE } from "../static/learn/features.js";
import { EMBEDDER, TASKS_VERSION } from "../static/offline-assets.js";

// A tiny RGBA stub keeps the real pixel digest and duplicate checks in the loop.
function input(red, label = "rose", group = "photo") {
  const data = Uint8ClampedArray.of(red,0,0,255);
  const image = {getContext:() => ({getImageData:() => ({data})})};
  return {image,group,label};
}

const signal = new AbortController().signal;
const vector = Float32Array.of(1,0);
const encoder = () => ({encode:() => vector});
const skip = () => {};

test("pixel duplicates within and across imports are skipped before inference, regardless of source", async () => {
  const original = input(1," rose  ", "original");
  const copy = input(1,"rose","other-file");
  const progress = [], encoded = [], other = input(2);
  const record = () => ({encode(image) { encoded.push(image); return vector; }});
  const {added,duplicates} = await addSamples([original,copy,other],[],record,signal,n => progress.push(n));
  assert.deepEqual(encoded,[original.image,other.image]);
  assert.equal(duplicates,1);
  assert.deepEqual(progress,[1,2]);
  assert.equal(added[0].group,"original");
  assert.equal(added[0].label,"rose");
  assert.equal(added[0].vector,vector);
  assert.notEqual(added[0].id,added[1].id);
  const repeat = await addSamples([copy],added,assert.fail,signal,assert.fail);
  assert.deepEqual(repeat,{added:[],duplicates:1});
});

test("conflicting labels reject the batch without changing previously accepted examples", async () => {
  const rose = input(9), tulip = input(9,"tulip","other");
  const {added} = await addSamples([rose],[],encoder,signal,skip);
  await assert.rejects(addSamples([rose,tulip],[],encoder,signal,skip),/different label/);
  await assert.rejects(addSamples([input(7),tulip],added,encoder,signal,skip),/different label/);
  assert.equal(added.length,1);
  assert.equal(added[0].label,"rose");
});

test("invalid labels and class or sample overflow are rejected before requesting the encoder", async () => {
  const previous = Array.from({length:LEARN_LIMITS.samples},(_,i) => ({
    id:String(i),label:"label "+(i % LEARN_LIMITS.classes),
  }));
  const full = previous.slice(0,LEARN_LIMITS.classes);
  const reject = (label,rows) => addSamples([input(0,label)],rows,assert.fail,signal,assert.fail);
  for (const label of ["  ","a".repeat(65),"a\u0000b"]) {
    await assert.rejects(reject(label,[]),/1 to 64/);
  }
  await assert.rejects(reject("new class",full),/16 classes/);
  await assert.rejects(reject("label 0",previous),/500 images/);
  const {added} = await addSamples([input(1,"label 0")],previous.slice(1),encoder,signal,skip);
  assert.equal(added.length,1);
});

test("aborting during encoder loading or after the last progress event never publishes a partial import", async () => {
  const loading = new AbortController();
  const load = async () => {
    loading.abort();
    return {encode:assert.fail};
  };
  await assert.rejects(addSamples([input(1)],[],load,loading.signal,assert.fail),{name:"AbortError"});
  const finishing = new AbortController();
  await assert.rejects(addSamples([input(1)],[],encoder,finishing.signal,() => finishing.abort()),{name:"AbortError"});
});

test("reviewed crops share their photo group and all frames of one video stay together", async t => {
  t.after(() => { delete globalThis.document; });
  globalThis.document = {createElement:() => ({getContext:() => ({fillRect:skip,drawImage:skip})})};
  const item = label => ({label,box:{x:0,y:0,width:10,height:10}});
  const frames = [
    {reviewed:false,items:[item("skip")]}, {reviewed:true,items:[]},
    {reviewed:true,items:[item("rose"),item("daisy")]}, {reviewed:true,items:[item("tulip")]},
  ];
  const media = {keys:async () => ["a","b","c","d"], read:async frame => {
    assert.ok(frame.reviewed && frame.items.length);
    return {};
  }};
  const collect = source => Array.fromAsync(reviewedInputs({frames,media,source},signal), s => [s.label,s.group]);
  assert.deepEqual(await collect({kind:"photos"}),[["rose","c"],["daisy","c"],["tulip","d"]]);
  assert.deepEqual(await collect({kind:"video",run:{source:{fingerprint:"v"}}}),
    [["rose","v"],["daisy","v"],["tulip","v"]]);
});

test("nearest excludes every crop from the query source before ranking and limiting matches", () => {
  const training = [
    {group:"own",vector:[1,0]}, {group:"a",vector:[0,1]}, {group:"own",vector:[.8,.6]},
    {group:"b",vector:[.6,.8]}, {group:"c",vector:[-1,0]},
  ];
  assert.deepEqual(nearest(vector,training,"own",2),[
    {sample:training[3],similarity:.6},{sample:training[1],similarity:0},
  ]);
  assert.deepEqual(nearest(vector,[],"own"),[]);
});

function bytes(first) {
  const data = Buffer.alloc(DIM*4);
  data.writeFloatLE(first);
  return data.toString("base64");
}

const index = {sha256:"atlas",size:SIZE,samples:[{id:"a"},{id:"b"}]};
const features = {
  atlas:index.sha256,encoder:ENCODER,dimensions:DIM,version:TASKS_VERSION,model:EMBEDDER.sha256,
  vectors:[["a",bytes(1)],["b",bytes(-1)]],
};

test("flower features must match the exact atlas, encoder, sample order and unique IDs", () => {
  assert.equal(decodeFlowers(index,features)[1].vector[0],-1);
  for (const patch of [{encoder:"other"},{dimensions:1},{version:"old"},{model:"wrong"},{atlas:"wrong"},{vectors:[]}]) {
    assert.throws(() => decodeFlowers(index,{...features,...patch}),/different releases/);
  }
  assert.throws(() => decodeFlowers({...index,size:1},features),/different releases/);
  assert.throws(() => decodeFlowers(index,{...features,vectors:features.vectors.toReversed()}),/out of order/);
  assert.throws(() => decodeFlowers({...index,samples:[{id:"a"},{id:"a"}]},
    {...features,vectors:[features.vectors[0],features.vectors[0]]}),/duplicated/);
});

test("short, non-unit and non-finite vectors are rejected", () => {
  const decode = data => decodeFlowers(index,{...features,vectors:[["a",data],features.vectors[1]]});
  assert.throws(() => decode("AAAA"),/feature length/);
  for (const value of [0,.99,2,NaN,Infinity]) assert.throws(() => decode(bytes(value)),/feature norm/);
});

test("mismatched atlas bytes are rejected before decoding photos", async t => {
  t.mock.method(globalThis,"fetch",async url => {
    if (url.pathname.endsWith("flowers.jpg")) return new Response("wrong image");
    return Response.json(url.pathname.endsWith("flowers.json") ? index : features);
  });
  await assert.rejects(flowers(signal),/image atlas has changed/);
});
