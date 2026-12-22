import assert from "node:assert/strict";
import { test } from "node:test";
import { projectFeatures } from "../static/learn/projection.js";

const examples = vectors => vectors.map((v,i) => ({id:String(i), vector:Float32Array.from(v)}));
const ids = samples => new Set(samples.map(p => p.id));
const near = (actual, expected, epsilon = 1e-5) =>
  assert.ok(Math.abs(actual - expected) < epsilon, `Expected ${expected}, got ${actual}`);

test("PCA recovers the two largest directions and accounts for excluded variance", () => {
  const data = examples([[3,0,0],[-3,0,0],[0,2,0],[0,-2,0],[0,0,1],[0,0,-1]]);
  const {points,explained} = projectFeatures(data,ids(data));
  near(explained[0],9/14);
  near(explained[1],4/14);
  points.forEach(({x,y,training},i) => {
    near(x,data[i].vector[0]);
    near(y,data[i].vector[1]);
    assert.equal(training,true);
  });
});

test("changing held-out samples cannot move the training centre, axes or variance", () => {
  const train = examples([[11,8,0],[7,8,0],[9,7,0],[9,9,0]]);
  const training = ids(train);
  const expected = projectFeatures(train,training);
  const data = train.concat({id:"a",vector:[10,8,0]},{id:"b",vector:[1,2,99999]});
  const projected = projectFeatures(data,training);
  assert.deepEqual(projected.explained,expected.explained);
  assert.deepEqual(projected.points.slice(0,4),expected.points);
  assert.equal(projected.points[4].training,false);
  near(projected.points[4].x,1);
  near(projected.points[4].y,0);
});

test("reordering and relabelling examples leaves coordinates stable without mutating input", () => {
  const data = examples([[.1,2,4,6],[-.7,.5,0,1],[0,.2,1,3],[6,.3,2,0],[0,.9,.3,1]]);
  const original = structuredClone(data);
  const training = ids(data.slice(1));
  const first = projectFeatures(data,training);
  const second = projectFeatures([...data].reverse().map(p => ({...p,label:"new"})),training);
  assert.deepEqual(first.points,second.points.reverse());
  assert.deepEqual(first.explained,second.explained);
  assert.deepEqual(data,original);
});

test("one-dimensional, constant and absent training data avoid invented directions", () => {
  const identical = examples([[.1,.3],[.1,.3],[.1,.3],[.1,.3]]);
  for (const training of [new Set(),new Set(["1"]),ids(identical)]) {
    const result = projectFeatures(identical.concat({id:"test",vector:[0,9]}),training);
    assert.deepEqual(result.explained,[0,0]);
    assert.ok(result.points.every(p => p.x === 0 && p.y === 0));
  }
  const collinear = examples([[1,2,3],[2,4,6],[3,6,9]]);
  const {points,explained} = projectFeatures(collinear,ids(collinear));
  near(explained[0],1);
  assert.equal(explained[1],0);
  assert.ok(points.every(p => p.y === 0));
  near(points[0].x,-Math.sqrt(14));
  near(points[2].x,Math.sqrt(14));
  assert.deepEqual(projectFeatures([],new Set()),{points:[],explained:[0,0]});
});

test("tied principal directions stay independent and preserve planar distances", () => {
  const data = examples([[1,0],[-1,0],[0,1],[0,-1]]);
  const {points,explained} = projectFeatures(data,ids(data));
  near(explained[0],.5);
  near(explained[1],.5);
  near(points.reduce((sum,p) => sum + p.x*p.y,0),0);
  near(Math.hypot(points[0].x - points[2].x,points[0].y - points[2].y),Math.SQRT2);
});

test("rejects duplicate IDs, invalid dimensions and nonfinite held-out vectors", () => {
  for (const v of [[],[0,1,2],[1,Infinity],[NaN,0]]) {
    assert.throws(() => projectFeatures(examples([[1,2],v]),new Set(["0"])),/vectors/);
  }
  const [row] = examples([[1,2]]);
  assert.throws(() => projectFeatures([row,row],new Set(["0"])),/unique/);
});
