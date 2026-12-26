import assert from "node:assert/strict";
import {test} from "node:test";
import {createSession,shareURL,restoreQuery,trainingSet} from "../static/atlas/session.js";
import {rankingsCSV} from "../static/atlas/report.js";

const samples = Array.from({length:12},(_,i) => ({
  id:"img"+i, group:"camera"+Math.floor(i/2), label:"photo"+i,
  vector:[Math.cos(i/4),Math.sin(i/4)], palette:[i%2,1-i%2],
}));
const external = {...samples[5],id:"private",label:"secret.txt"};
const base = "https://example.org/app/?previous=secret#another";
const order = rows => rows.map(r => r.sample.id);

test("compare uses identical candidates on either side and never scores marked images",() => {
  const s = createSession(samples);
  const original = s.ranked.slice(4,9);
  for (const row of s.ranked.slice(0,4)) s.mark(row.sample,"negative");
  const {first,second,total,marked} = s.compare();
  assert.equal(marked,4);
  assert.equal(total,samples.length-5);
  assert.deepEqual(order(first),order(original));
  assert.deepEqual(order(second),order(s.ranked.slice(0,5)));
  for (const {sample} of [...first,...second]) assert.ok(!s.state.negative.includes(sample));
});

test("unmarked comparison uses features vs colour and survives an empty result set",() => {
  const s = createSession(samples.slice(0,4));
  const {first,second} = s.compare();
  assert.deepEqual(order(first),["img1","img2","img3"]);
  assert.equal(second[0].sample.id,"img2");
  for (const row of first) s.mark(row.sample,"positive");
  assert.equal(s.compare().total,0);
  s.undo();
  assert.equal(s.ranked.length,1);
});

test("slider drags make one undo step, with no duplicate votes or lost marks",() => {
  const s = createSession(samples);
  s.mark(samples[1],"positive");
  s.mark(samples[1],"negative");
  s.mark(samples[0],"negative");
  assert.equal(s.state.positive.length,0);
  assert.deepEqual(s.state.negative,[samples[1]]);
  const before = order(s.ranked);
  s.mix(.2,true);
  s.mix(.75,false);
  s.mix(1,false);
  s.undo();
  assert.equal(s.state.color,0);
  assert.deepEqual(order(s.ranked),before);
  s.undo();
  assert.deepEqual(s.state.positive,[samples[1]]);
  s.pick(samples[4]);
  assert.equal(s.state.positive.length,0);
  s.undo();
  assert.deepEqual(s.state.positive,[samples[1]]);
  s.reset();
  assert.deepEqual(s.state,restoreQuery(samples,""));
});

test("feedback to Model Lab preserves source grouping and does not copy file labels",() => {
  const s = createSession(samples);
  s.mark(samples[1],"positive");
  s.mark(samples[2],"negative");
  const rows = trainingSet(s.state);
  assert.deepEqual(rows.map(r => [r.label,r.group]),[["Match","camera0"],["Match","camera0"],["Other","camera1"]]);
  assert.equal(rows[0].vector,samples[0].vector);
  assert.equal(rows[1].label,"Match");
  assert.equal(samples[1].label,"photo1");
});

test("public links contain only positions and mix, and reconstruct the exact query",() => {
  const s = createSession(samples);
  s.mark(samples[1],"positive");
  s.mark(samples[2],"negative");
  s.mix(.4);
  const link = shareURL(base,"earth",samples,s.state,true);
  assert.equal(link,"https://example.org/app/?atlas=earth#i=0&c=40&yes=1&no=2&view=compare");
  assert.deepEqual(restoreQuery(samples,new URL(link).hash),s.state);
  assert.equal(shareURL(base,"local",samples,s.state),null);
  s.pick(external);
  assert.equal(shareURL(base,"earth",samples,s.state),null);
  assert.equal(shareURL(base,"flowers",samples,{...s.state,anchor:samples[0],negative:[external]}),null);
});

test("invalid, oversized or ambiguous links fall back to the default example",() => {
  const fallback = restoreQuery(samples,"",samples[2]);
  for (const fragment of ["#i=55","#i=-1","#i=1&c=101","#i=1&yes=01","#i=3&yes=1&no=1","#i=3&yes=2,",
    "#i=4&c=NaN","#i=x","#i=1"+"0".repeat(2000)]) {
    assert.deepEqual(restoreQuery(samples,fragment,samples[2]),fallback);
  }
});

test("downloaded local rankings omit digests and escape formula-like filenames and newlines",() => {
  const data = samples.slice(0,3).map((s,i) => ({...s,label:['  =1+1','"test",one','a\nb'][i]}));
  const csv = rankingsCSV("local",createSession(data));
  assert.ok(csv.includes("'  =1+1"));
  assert.ok(csv.includes('"""test"",one"'));
  assert.ok(csv.includes('"a\nb"'));
  assert.doesNotMatch(csv,/camera0|img0|img1|img2/);
});
