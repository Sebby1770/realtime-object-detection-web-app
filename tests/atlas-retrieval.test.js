import { test } from "node:test";
import { readFileSync } from "node:fs";
import { decodeAtlas } from "../static/learn/features.js";
import { restoreQuery } from "../static/atlas/session.js";
import assert from "node:assert/strict";
import { colors, createIndex, dominant, palette } from "../static/atlas/retrieval.js";

const image = (id,vector,tone = [1,0]) => ({id,vector,palette:tone});
const names = rows => rows.map(row => row.sample.id);
const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-6, a+" vs "+b);
const bytes = (...pixels) => new Uint8ClampedArray(pixels.flat());
const red = [255,0,0,255], green = [0,255,0,255], blue = [0,0,255,255];

test("palette captures colour proportions independent of spatial order", () => {
  const first = colors(bytes(red,red,green,blue));
  assert.equal(first.palette.length,125);
  assert.equal(first.dominant,"#ff0000");
  assert.deepEqual(first,colors(bytes(blue,red,green,red)));
  close(Math.hypot(...first.palette),1);
  const {query} = createIndex([image("mixed",[1],first.palette)]);
  const anchor = image("red",[1],palette(bytes(red)));
  close(query({anchor,color:1})[0].score,Math.sqrt(.5));
});

test("soft colour bins are continuous and yield precise solid-colour swatches", () => {
  for (const pixel of [green,[0,0,0,255],[255,255,255,255],[128,49,117,255]]) {
    const expected = "#" + pixel.slice(0,3).map(c => c.toString(16).padStart(2,"0")).join("");
    assert.equal(dominant(bytes(pixel)),expected);
  }
  const anchor = image("a",[1],palette(bytes([127,128,56,255])));
  const {query} = createIndex([image("b",[1],palette(bytes([128,128,56,255])))]);
  assert.ok(query({anchor})[0].color > .99);
  assert.equal(dominant(bytes([0,0,0,0])),"#ffffff");
  assert.throws(() => palette(bytes([0,1,2])),/RGBA/);
  assert.throws(() => colors(bytes()),/RGBA/);
});

test("query trades off the two cosines and supports photos outside the index", () => {
  const self = image("a",[3,0],[0,2]);
  const look = image("look",[2,0],[1,0]);
  const tint = image("tint",[0,1],[0,1]);
  const {query} = createIndex([self,look,tint]);
  assert.deepEqual(names(query({anchor:self})),["look","tint"]);
  assert.deepEqual(names(query({anchor:self,color:1})),["tint","look"]);
  const [winner,second] = query({anchor:self,color:.25});
  assert.equal(winner.sample,look);
  assert.equal(winner.score,.75);
  assert.equal(second.score,.25);
  assert.equal(winner.semantic,1);
  assert.equal(winner.color,0);
  const outside = image("external",[3,0],[0,2]);
  assert.deepEqual(names(query({anchor:outside,color:.5})),["a","look","tint"]);
  assert.deepEqual(createIndex([]).query({anchor:outside}),[]);
});

test("feedback removes marked examples and moves both directions by class means", () => {
  const anchor = image("a",[1,0,0],[1,0,0]);
  const yes = image("yes",[0,2,0],[0,0,1]);
  const more = image("more",[0,1,0],[0,0,1]);
  const no = image("no",[0,0,1],[0,1,0]);
  const x = image("x",[1,0,0],[1,0,0]);
  const y = image("y",[0,1,0],[0,1,0]);
  const z = image("z",[0,0,1],[0,0,1]);
  const samples = [anchor,yes,no,x,more,y,z];
  const {query} = createIndex(samples);
  const before = query({anchor});
  const options = {anchor,positive:[yes,more],negative:[no]};
  const ranked = query(options);
  assert.deepEqual(names(ranked),["x","y","z"]);
  close(ranked[1].score,2/3);
  close(ranked[2].score,-1/3);
  assert.deepEqual(names(query({...options,color:1})),["x","z","y"]);
  close(ranked[1].color,-1/3);
  assert.deepEqual(query({anchor}),before);
});

test("ties break by ID independently of input order and labels", () => {
  const rows = ["b","z","a","Z"].map(id => image(id,[1,0]));
  for (const item of rows) {
    Object.defineProperty(item,"label",{get() { throw new Error("Ground truth accessed!"); }});
  }
  const options = {anchor:image("outside",[1,0])};
  const first = names(createIndex(rows).query(options));
  assert.deepEqual(first,["Z","a","b","z"]);
  assert.deepEqual(names(createIndex(rows.reverse()).query(options)),first);
});

test("opposite examples can exactly cancel without creating NaN or unstable ranks", () => {
  const anchor = image("a",[1,0]);
  const opposite = image("o",[-1,0]);
  const {query} = createIndex([anchor,opposite,image("b",[-1,0])]);
  assert.equal(query({anchor,positive:[opposite]})[0].score,-1);
  assert.equal(query({anchor,negative:[opposite]})[0].score,-1);
});

test("validation rejects conflicting IDs, unusable descriptors and invalid mixes", () => {
  const anchor = image("a",[1,0]), other = image("b",[0,1]);
  assert.throws(() => createIndex([anchor,anchor]),/unique/);
  assert.throws(() => createIndex([image("",[1])]),/ID/);
  assert.throws(() => createIndex([anchor,image("c",[2])]),/features/);
  assert.throws(() => createIndex([image("c",[1,NaN])]),/finite/);
  assert.throws(() => createIndex([image("c",[1],[0,0])]),/nonzero/);
  const {query} = createIndex([anchor,other]);
  assert.throws(() => query({anchor,positive:[other],negative:[other]}),/once/);
  assert.throws(() => query({anchor,positive:[anchor]}),/once/);
  assert.throws(() => query({anchor:image("outside",[2],[1,2])}),/features/);
  for (const color of [NaN,-1,1.5]) assert.throws(() => query({anchor,color}),/weight/);
});

const read = path => JSON.parse(readFileSync(new URL("../"+path,import.meta.url),"utf8"));
const benchmark = read("docs/atlas-benchmark.json");

// Recheck the semantic benchmark without a browser, network or JPEG decoder.
// The colour weight is zero for the original ranking and both feedback arms.
for (const name of ["flowers","earth"]) {
  test(name+" search replays the benchmark and the public feedback links", () => {
    const data = benchmark[name];
    const metadata = read("static/learn/"+name+".json");
    const vectors = read("static/learn/"+(name === "flowers" ? "" : "earth-")+"vectors.json");
    const samples = decodeAtlas(metadata,vectors).map(s => ({...s,palette:[1]}));
    const {query} = createIndex(samples);
    const depth = benchmark.feedbackDepth;
    assert.equal(depth,5);
    assert.equal(data.queries,samples.length);
    const counts = samples.map(anchor => {
      const matches = sample => anchor.label === sample.label;
      const original = query({anchor});
      const shown = original.slice(0,depth).map(row => row.sample);
      const positive = shown.filter(matches), negative = shown.filter(s => !matches(s));
      const remaining = original.slice(depth);
      const adjusted = query({anchor,positive,negative});
      assert.deepEqual(new Set(remaining.map(r => r.sample.id)),new Set(adjusted.map(r => r.sample.id)));
      const top = ranking => ranking.slice(0,5).filter(r => matches(r.sample)).length;
      return {id:anchor.id,relevantShown:positive.length,before:top(remaining),after:top(adjusted)};
    });
    assert.deepEqual(counts,data.feedbackHits);
    const precision = key => counts.reduce((sum,row) => sum+row[key],0)/(5*samples.length);
    close(precision("relevantShown"),data.semantic.precisionAt5);
    close(precision("before"),data.unchanged.precisionAt5);
    close(precision("after"),data.feedback.precisionAt5);
    for (const example of data.examples) {
      for (const [url,total] of [[example.originalURL,example.relevantShown],[example.feedbackURL,example.after]]) {
        const state = restoreQuery(samples,new URL(url).hash);
        assert.equal(state.anchor.id,example.id);
        const top = query(state).slice(0,5).filter(row => row.sample.label === example.label);
        assert.equal(top.length,total);
      }
    }
  });
}
