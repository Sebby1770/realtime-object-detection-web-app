import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {decodeAtlas, DIM, ENCODER} from "../static/learn/features.js";
import {splitSamples, trainClassifier, parseModel} from "../static/learn/classifier.js";

const read = path => readFileSync(new URL("../"+path,import.meta.url));
const digest = data => createHash("sha256").update(data).digest("hex");
const index = JSON.parse(read("static/learn/earth.json"));
const vectors = read("static/learn/earth-vectors.json");
const samples = decodeAtlas(index,JSON.parse(vectors));
const report = JSON.parse(read("docs/earth-benchmark.json"));

test("Earth tiles have distinct sources, matching features and a portable licence notice", () => {
  assert.equal(index.sha256,digest(read("static/learn/earth.jpg")));
  assert.equal(report.dataset.atlasSHA256,index.sha256);
  assert.equal(report.dataset.featuresSHA256,digest(vectors));
  assert.equal(index.notice,read("static/learn/earth-license.txt").toString().replaceAll("\r\n","\n"));
  assert.match(index.attribution,/Contains modified Copernicus Sentinel data/);
  assert.equal(samples.length,240);
  assert.equal(new Set(samples.map(s => s.file)).size,240);
  assert.equal(new Set(samples.map(s => digest(s.vector))).size,240);
  assert.equal(report.dataset.groups,240);
  assert.equal(report.dataset.labels.length,10);
  for (const {id,label,file,group} of samples) {
    const [,name,number] = id.match(/^earth-([a-zA-Z]+)-(\d+)$/);
    assert.equal(file,"EuroSAT_RGB/"+name+"/"+name+"_"+number+".jpg");
    assert.equal(group,id);
    assert.equal(label,name === "SeaLake" ? "sea or lake" : name.replace(/([a-z])([A-Z])/g,"$1 $2").toLowerCase());
  }
});

test("each Earth split keeps 19 tiles per class in training and 5 in the holdout", () => {
  assert.deepEqual(report.trials.map(t => t.seed),Array.from({length:10},(_,i) => 42+i));
  const tested = new Set();
  for (const trial of report.trials) {
    const {train,test} = splitSamples(samples,{seed:trial.seed, holdout:.2});
    const seen = new Set(train.map(s => s.file));
    assert.equal(trial.trainCount,train.length);
    assert.equal(trial.testCount,test.length);
    for (const sample of test) {
      assert.ok(!seen.has(sample.file));
      tested.add(sample.id);
    }
    for (const label of report.dataset.labels) {
      assert.equal(train.filter(s => s.label === label).length,19);
      assert.equal(test.filter(s => s.label === label).length,5);
    }
  }
  assert.equal(report.summary.testedPhotos,tested.size);
  for (const method of ["classifier","baseline"]) {
    const mean = report.trials.reduce((sum,t) => sum+t[method].accuracy,0)/report.trials.length;
    assert.ok(Math.abs(report.summary[method].accuracy.mean-mean) < 1e-8);
  }
});

test("Earth CLI reproduces the published results and exports the browser model", async t => {
  const temp = mkdtempSync(join(tmpdir(),"earth-classifier-"));
  t.after(() => rmSync(temp,{recursive:true,force:true}));
  const cli = fileURLToPath(new URL("../scripts/train-flowers.mjs",import.meta.url));
  const path = join(temp,"model.json");
  execFileSync(process.execPath,[cli,"--earth","--check","--model",path],{cwd:temp});
  const model = parseModel(readFileSync(path,"utf8"),{encoder:ENCODER,dimensions:DIM});
  const run = await trainClassifier(samples,{seed:42,holdout:.2,epochs:50});
  assert.deepEqual(model,run.model);
  assert.deepEqual(report.defaultSplit.confusion,run.test.confusion);
  assert.equal(run.test.accuracy,44/50);
  assert.equal(run.baseline.accuracy,43/50);
  for (const [i,p] of report.defaultSplit.predictions.entries()) {
    assert.equal(p.id,run.split.test[i].id);
    assert.equal(p.label,run.split.test[i].label);
    assert.equal(p.predicted,run.test.predictions[i].label);
    assert.equal(p.baseline,run.baseline.predictions[i].label);
  }
});
