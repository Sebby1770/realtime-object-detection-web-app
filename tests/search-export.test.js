import assert from "node:assert/strict";
import test from "node:test";
import { searchCSV, searchVTT } from "../static/search/export.js";

const query = { include:["cup", "book"], exclude:["person"], mode:"any", minCount:1, confidence:.35 };
const items = [{label:"cup"}, {label:"book"}, {label:"cup"}];
const moment = { startUs:123456, endUs:1000001, firstSeq:0, bestSeq:2, lastSeq:3, samples:4, score:.80625, items };
const data = { results:[moment], video:true, sourceName:"table.mp4", query };

test("search CSV keeps precise video bounds, one-based sample numbers, counts and filters", () => {
  const [header, row, end] = searchCSV(data).split("\r\n");
  assert.match(header, /start_s,end_exclusive_s,duration_s,first_sample,last_sample,best_sample,samples/);
  assert.match(header, /best_sample_labels,best_confidence_pct/);
  assert.equal(row, "table.mp4,0.123456,1.000001,0.876545,1,4,3,4,3,2 × cup · 1 × book,80.63,any,cup | book,person,1,35.00");
  assert.equal(end, "");
  assert.equal(searchCSV({...data,results:[]}), header + "\r\n");
});

test("photo CSV preserves Unicode and quotes, blocking formulas after whitespace and format characters", () => {
  const names = [' café, "table"\n📷.jpg', '=1+1', ' \ufeff@cmd', '\tfile', ' -1', '＋4'];
  const results = names.map(name => ({photo:{name}, items, score:.7}));
  const csv = searchCSV({ video:false, results, query:{...query, exclude:["=bad"]} });
  assert.ok(csv.startsWith("source,objects,labels,best_confidence_pct,"));
  assert.ok(csv.includes('" café, ""table""\n📷.jpg",3,'));
  for (const name of names.slice(1)) assert.ok(csv.includes("\r\n'" + name + ","));
  assert.ok(csv.includes(",'=bad,"));
  assert.ok(!csv.includes("start_s"));
});

test("VTT sorts by source time without mutating results and emits only object counts", () => {
  const late = {...moment, startUs:3661000999, endUs:3661999555, items:[{label:"laptop"}]};
  const results = [late, moment];
  assert.equal(searchVTT({...data, results}),
    "WEBVTT\n\n00:00:00.123 --> 00:00:01.000\n2 × cup · 1 × book\n\n" +
    "01:01:01.001 --> 01:01:02.000\n1 × laptop\n\n");
  assert.equal(results[0], late);
  assert.equal(searchVTT({...data, video:false}), "WEBVTT\n\n");
});

test("VTT escapes cue injection, preserves sub-millisecond hits and skips invalid spans", () => {
  const results = [
    {...moment, startUs:0, endUs:1, items:[{label:"<b>cup</b> &\n\n00 --> 01"}]},
    {...moment, endUs:0}, {...moment, startUs:-1}, {...moment, endUs:NaN}, {...moment, items:[]},
  ];
  assert.equal(searchVTT({...data, results}),
    "WEBVTT\n\n00:00:00.000 --> 00:00:00.001\n1 × &lt;b&gt;cup&lt;/b&gt; &amp; 00 --&gt; 01\n\n");
});
