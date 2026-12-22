import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFlowers, DIM, ENCODER } from "../static/learn/features.js";
import { evaluateClassifier, parseModel, splitSamples, trainClassifier } from "../static/learn/classifier.js";

const json = path => JSON.parse(readFileSync(new URL("../"+path,import.meta.url),"utf8"));
const index = json("static/learn/flowers.json");
const samples = decodeFlowers(index,json("static/learn/vectors.json"));
const report = json("docs/flower-benchmark.json");
const cli = fileURLToPath(new URL("../scripts/train-flowers.mjs",import.meta.url));

test("all benchmark splits keep photos and Flickr accounts separate", () => {
  const tested = new Set();
  assert.equal(new Set(samples.map(s => s.group)).size,150);
  assert.equal(new Set(samples.map(s => s.id)).size,150);
  assert.deepEqual(report.trials.map(r => r.seed),Array.from({length:10},(_,i) => 42+i));
  for (const {seed} of report.trials) {
    const {train,test} = splitSamples(samples,{seed,holdout:report.options.holdout});
    assert.equal(train.length,120);
    assert.equal(test.length,30);
    const seen = new Set(train.map(s => s.group));
    for (const s of test) {
      assert.ok(!seen.has(s.group));
      tested.add(s.id);
    }
    for (const label of report.dataset.labels) {
      assert.equal(test.filter(s => s.label===label).length,6);
      assert.equal(train.filter(s => s.label===label).length,24);
    }
  }
  assert.equal(tested.size,report.summary.testedPhotos);
});

test("offline CLI reproduces both reports and exports the same model as browser training", async t => {
  const dir = mkdtempSync(join(tmpdir(),"flower-classifier-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,"model.json");
  execFileSync(process.execPath,[cli,"--check","--model",path],{cwd:dir});
  const model = parseModel(readFileSync(path,"utf8"),{encoder:ENCODER,dimensions:DIM});
  const direct = await trainClassifier(samples,{encoder:ENCODER,seed:42,holdout:.2,epochs:50});
  assert.deepEqual(model,direct.model);
  const evaluation = evaluateClassifier(model,direct.split.test);
  assert.deepEqual(evaluation.confusion,report.defaultSplit.confusion);
  for (const [i,prediction] of evaluation.predictions.entries()) {
    const saved = report.defaultSplit.predictions[i];
    assert.equal(prediction.id,saved.id);
    assert.equal(saved.label,direct.split.test[i].label);
    assert.equal(saved.predicted,prediction.label);
    assert.ok(Math.abs(prediction.confidence-saved.confidence) < 1e-8);
    assert.equal(saved.baseline,direct.baseline.predictions[i].label);
  }
});

test("the saved benchmark reports paired differences and sample standard deviations", () => {
  const {trials,summary} = report;
  const average = numbers => numbers.reduce((sum,v) => sum + v,0) / numbers.length;
  const differences = trials.map(t => t.classifier.accuracy - t.baseline.accuracy);
  assert.ok(Math.abs(average(differences) - summary.pairedAccuracyDifference.mean) < 1e-7);
  assert.equal(summary.wins,differences.filter(v => v>0).length);
  assert.equal(summary.losses,differences.filter(v => v<0).length);
  assert.equal(summary.ties,differences.filter(v => v===0).length);
  for (const method of ["classifier","baseline"]) {
    const scores = trials.map(t => t[method].accuracy);
    const mean = average(scores);
    const sd = Math.sqrt(scores.reduce((sum,v) => sum + (v-mean)**2,0)/(scores.length-1));
    assert.ok(Math.abs(summary[method].accuracy.mean-mean)<1e-7);
    assert.ok(Math.abs(summary[method].accuracy.sd-sd)<1e-7);
  }
});
