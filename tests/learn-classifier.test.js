import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { decodeFlowers, ENCODER } from "../static/learn/features.js";
import {
  LEARN_LIMITS, evaluateClassifier, parseModel, predict, splitSamples, trainClassifier,
} from "../static/learn/classifier.js";

const vectors = {left:[-1,0], right:[1,0], up:[0,1]};
const samples = Object.entries(vectors).flatMap(([label,vector]) =>
  Array.from({length:10}, (_,i) => ({
    id:label+"-"+i, group:label+"-"+i, label, vector:Float32Array.from(vector),
  })));

function groups(list) {
  return list.flatMap((labels,i) => labels.map((label,j) =>
    ({group:String(i), id:i+"-"+j, label, vector:vectors[label]})));
}

function separated({train,test}) {
  const fit = new Set(train.map(s => s.group));
  assert.ok(test.every(s => !fit.has(s.group)));
  assert.deepEqual(new Set(train.map(s => s.label)),new Set(test.map(s => s.label)));
}

test("whole source groups stay on one side with a reproducible, order-independent split", () => {
  const a = splitSamples(samples);
  assert.deepEqual(a,splitSamples([...samples].reverse(),{seed:42, holdout:.2}));
  assert.notDeepEqual(a,splitSamples(samples,{seed:77}));
  separated(a);
  assert.equal(a.test.length,6);
  for (const label of Object.keys(vectors)) {
    assert.equal(a.test.filter(s => s.label === label).length,2);
  }
});

test("same-class groups can combine to reach the target even with unequal batch sizes", () => {
  const data = groups(["left","right"].flatMap(label => [2,4,5,19].map(n => Array(n).fill(label))));
  const result = splitSamples(data);
  separated(result);
  assert.equal(result.test.length,12);
  assert.equal(new Set(result.test.map(s => s.group)).size,4);
});

test("multi-label crops are stratified together and impossible group constraints fail closed", () => {
  const data = groups([["left","right"],["left","up"],["up","right"],["left","up","right"]]);
  const result = splitSamples(data);
  separated(result);
  assert.deepEqual(result,splitSamples(data.slice().reverse()));
  // A triangle cannot put both colours on the ends of every edge.
  assert.throws(() => splitSamples(data.slice(0,6)), /separate these groups/);
  assert.throws(() => splitSamples(groups([["left","left"],["right"],["right"]])), /second independent/);
  assert.throws(() => splitSamples(groups([["right"],["right"]])), /two classes/);
});

test("invalid identities, split settings and class limits are rejected before fitting", () => {
  for (const patch of [{id:""}, {id:samples[1].id}, {group:null}, {label:"\u0000"}, {label:"x".repeat(65)}]) {
    assert.throws(() => splitSamples([{...samples[0],...patch},...samples.slice(1)]));
  }
  assert.throws(() => splitSamples(groups(Array.from({length:17},(_,i) => ["label"+i]))),/16 classes/);
  assert.throws(() => splitSamples(Array(501).fill(samples[0])), /500/);
  for (const seed of [NaN,2.5,2**32,-1]) assert.throws(() => splitSamples(samples,{seed}), /seed/);
  for (const holdout of [.01,.51,Infinity,".2"]) assert.throws(() => splitSamples(samples,{holdout}), /Hold out/);
});

test("fitting is deterministic and scale invariant with live epoch statistics", async () => {
  const log = [];
  const result = await trainClassifier(samples,{onEpoch:async row => {
    await Promise.resolve();
    assert.equal(row.epoch,log.length+1);
    log.push({...row});
    row.trainLoss = -1;
  }});
  const {model,train,test,baseline,history} = result;
  assert.deepEqual(log,history);
  assert.equal(history.length,50);
  assert.equal(test.accuracy,1);
  assert.equal(test.macroF1,1);
  assert.equal(baseline.accuracy,1);
  assert.ok(history[0].trainLoss > train.loss);
  assert.equal(history.at(-1).testLoss,test.loss);
  assert.deepEqual(evaluateClassifier(model,result.split.test),test);
  const other = await trainClassifier([...samples].reverse().map(s => ({...s, vector:Array.from(s.vector,v => 20*v)})));
  assert.deepEqual(other.model,model);
  assert.deepEqual(other.history,history);
  assert.deepEqual(predict(model,[Number.MAX_VALUE,0]),predict(model,[Number.MIN_VALUE,0]));
  assert.equal(predict(model,[1,0]).label,"right");
  assert.equal(predict(model,[1,0]).scores.length,model.labels.length);
});

test("changing only holdout features changes scores but never weights or training history", async () => {
  const first = await trainClassifier(samples);
  const changed = samples.map(s => first.split.test.includes(s) ?
    {...s,vector:s.label === "left" ? vectors.right : vectors.left} : s);
  const second = await trainClassifier(changed);
  assert.deepEqual(first.model,second.model);
  assert.deepEqual(first.train,second.train);
  assert.deepEqual(first.history.map(h => h.trainLoss),second.history.map(h => h.trainLoss));
  assert.equal(second.test.accuracy,0);
  assert.equal(second.baseline.accuracy,0);
});

test("duplicating identical examples from one class cannot dominate the class-balanced update", async () => {
  const fit = async multiplier => trainClassifier(groups([
    Array(multiplier).fill("left"),Array(multiplier).fill("left"),["right"],["right"],
  ]),{holdout:.5});
  const balanced = await fit(1), uneven = await fit(8);
  const p = predict(balanced.model,vectors.left), q = predict(uneven.model,vectors.left);
  assert.ok(Math.abs(p.confidence-q.confidence) < 1e-8);
});

test("metrics use actual labels as rows and finite cross-entropy for extreme wrong predictions", async () => {
  const {model} = await trainClassifier(samples,{epochs:1});
  model.bias = [1000,-1000,-1000];
  const report = evaluateClassifier(model,samples);
  assert.deepEqual(report.confusion,[[10,0,0],[10,0,0],[10,0,0]]);
  assert.ok(Number.isFinite(report.loss) && report.loss > 1200);
  assert.deepEqual(report.perClass[0],{label:"left",precision:1/3,recall:1,f1:.5,support:10});
  assert.deepEqual(report.perClass[1],{label:"right",precision:0,recall:0,f1:0,support:10});
  assert.equal(report.macroF1,1/6);
  assert.throws(() => evaluateClassifier(model,groups([["unexpected"]])),/missing/);
});

test("reject bad input dimensions, values, or training parameters", async () => {
  const {model} = await trainClassifier(samples,{epochs:1});
  for (const vector of [[0,0],[NaN,1],[1,Infinity],[1,"2"],undefined,[],[1],[1,2,3],new Uint8Array([1,2])]) {
    await assert.rejects(trainClassifier([{...samples[0],vector},...samples.slice(1)]), /embedding/i);
    assert.throws(() => predict(model,vector),/embedding/i);
  }
  for (const epochs of [0,201,NaN,1.5]) await assert.rejects(trainClassifier(samples,{epochs}), /epochs/);
});

test("an aborted training job never resolves to a half-fitted model, even when cancelled in the final callback", async () => {
  const controller = new AbortController();
  const seen = [];
  await assert.rejects(trainClassifier(samples, {
    epochs:3,signal:controller.signal,
    async onEpoch(row) {
      await Promise.resolve();
      seen.push(row.epoch);
      if (row.epoch === 3) controller.abort();
    },
  }),{name:"AbortError"});
  assert.deepEqual(seen,[1,2,3]);
  await assert.rejects(trainClassifier(samples,{signal:controller.signal}),{name:"AbortError"});
});

test("portable classifiers contain only encoder identity, labels and learned parameters", async () => {
  const {model} = await trainClassifier(samples,{encoder:"sample/2"});
  const text = JSON.stringify(model);
  const saved = parseModel(text,{encoder:"sample/2", dimensions:2});
  assert.deepEqual(saved,model);
  assert.deepEqual(Object.keys(saved).sort(),["bias","dimensions","encoder","format","labels","weights"]);
  assert.deepEqual(predict(saved,[.6,.8]),predict(model,[.6,.8]));
  assert.throws(() => parseModel(text,{encoder:"another"}), /encoder/);
  assert.throws(() => parseModel(text,{dimensions:3}), /encoder/);
  assert.throws(() => parseModel("㊙".repeat(LEARN_LIMITS.modelBytes/2)), /large/);
  assert.throws(() => parseModel("[]"));
  assert.throws(() => parseModel("["), /JSON/);
  for (const patch of [
    {format:"other"}, {encoder:null}, {dimensions:99999}, {samples}, {labels:["a","b","a"]},
    {labels:["a","b","x\u202e"]}, {labels:Array(3)}, {bias:[0,0,"1"]}, {bias:[-1001,0,0]},
    {weights:[]}, {weights:[[1,0],[0,0],[NaN,1]]}, {weights:[Array(2),[0,0],[0,1]]},
  ]) assert.throws(() => parseModel({...model,...patch}));
  model.weights[0][1] = 100;
  assert.notDeepEqual(model.weights,saved.weights);
});

test("published flower vectors reproduce the reference run with no photographer leakage", async () => {
  const read = name => JSON.parse(readFileSync(new URL("../static/learn/"+name,import.meta.url)));
  const dataset = decodeFlowers(read("flowers.json"),read("vectors.json"));
  assert.equal(dataset.length,150);
  assert.equal(new Set(dataset.map(s => s.group)).size,150);
  const {model,split,test,baseline} = await trainClassifier(dataset);
  assert.equal(model.encoder,ENCODER);
  separated(split);
  assert.equal(split.train.length,120);
  assert.equal(split.test.length,30);
  assert.equal(test.accuracy,21/30);
  assert.equal(baseline.accuracy,21/30);
  assert.equal(test.perClass.every(c => c.support === 6),true);
  assert.deepEqual(evaluateClassifier(parseModel(JSON.stringify(model)),split.test),test);
});
