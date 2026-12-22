import { cleanLabel } from "../labels/project.js";
import { ENCODER } from "./features.js";

export const LEARN_LIMITS = Object.freeze({
  samples:500, classes:16, dimensions:2048, epochs:200, label:64, modelBytes:1_500_000,
});
const FORMAT = "realtime-detection/classifier@1";

const validName = value => typeof value === "string" && value.length <= 1024 && value.trim() &&
  !/[\p{Cc}\p{Cf}]/u.test(value);
const validLabel = value => validName(value) && cleanLabel(value) === value;
const validSize = n => Number.isInteger(n) && n >= 1 && n <= LEARN_LIMITS.dimensions;
const zeros = n => Array(n).fill(0);
const matrix = (rows, cols) => Array.from({length:rows}, () => zeros(cols));

function classes(samples) {
  if (!Array.isArray(samples) || !samples.length || samples.length > LEARN_LIMITS.samples) {
    throw new Error("Choose 1–500 labelled samples.");
  }
  const ids = new Set(), names = new Set();
  for (const sample of samples) {
    if (!validName(sample?.id) || ids.has(sample.id)) throw new Error("Every sample needs a unique ID.");
    if (!validLabel(sample.label)) throw new Error("Choose a valid class name up to 64 characters.");
    ids.add(sample.id);
    names.add(sample.label);
  }
  if (names.size > LEARN_LIMITS.classes) throw new Error("Choose up to 16 classes.");
  return [...names].sort();
}

// Fisher–Yates with Mulberry32. Sorting before shuffling keeps file selection
// order and the browser's locale out of the split.
function shuffle(groups, seed) {
  for (let i = groups.length - 1; i > 0; i--) {
    seed += 0x6D2B79F5;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const j = Math.floor(((t ^ (t >>> 14)) >>> 0) / 4294967296 * (i + 1));
    [groups[i], groups[j]] = [groups[j], groups[i]];
  }
}

// Pick a subset of whole same-class groups closest to the target sample
// count. The first way to reach each count wins the seeded tie break.
function singleClassSplit(groups, total, target) {
  const paths = Array(total);
  paths[0] = [];
  for (const group of groups) {
    const count = group.counts.values().next().value;
    for (let n = total - 1; n >= count; n--) {
      if (!paths[n] && paths[n-count]) paths[n] = [...paths[n-count], group];
    }
  }
  let best = 0;
  for (let n = 1; n < total; n++) {
    if (paths[n] && (!best || Math.abs(n-target) < Math.abs(best-target))) best = n;
  }
  for (const group of paths[best]) group.test = true;
}

// Multi-label source groups couple the class quotas. First find a feasible
// partition with every label on both sides, then improve the deviations by
// moving whole groups. This never falls back to splitting a source.
function mixedSplit(groups, totals, targets) {
  const held = zeros(totals.length);
  function move(group, delta) {
    group.test = delta === 1;
    for (const [k, count] of group.counts) held[k] += delta * count;
  }
  function cost(group, delta) {
    let change = 0;
    for (const [k, count] of group.counts) {
      const n = held[k] + delta * count;
      if (n <= 0 || n >= totals[k]) return Infinity;
      change += ((n-targets[k]) ** 2 - (held[k]-targets[k]) ** 2) / (totals[k] ** 2);
    }
    return change;
  }
  const pools = totals.map((_, k) => groups.filter(g => g.counts.has(k)))
    .sort((a,b) => a.length - b.length);
  let budget = 10_000;
  function cover() {
    if (--budget < 0) return false;
    const pool = pools.find(list => !list.some(g => g.test));
    if (!pool) return true;
    // At this stage feasibility depends only on which labels a group has.
    const seen = new Set();
    const choices = pool.map(group => ({group, change:cost(group, 1)}))
      .filter(c => Number.isFinite(c.change)).sort((a,b) => a.change - b.change);
    for (const {group} of choices) {
      if (seen.has(group.mask)) continue;
      seen.add(group.mask);
      move(group, 1);
      if (cover()) return true;
      move(group, -1);
    }
    return false;
  }
  if (!cover()) throw new Error("Could not separate these groups. Add independent sources for each class.");
  for (let i = 0; i < groups.length; i++) {
    let next, best = -1e-12;
    for (const group of groups) {
      const change = cost(group, group.test ? -1 : 1);
      if (change < best) { next = group; best = change; }
    }
    if (!next) break;
    move(next, next.test ? -1 : 1);
  }
}

export function splitSamples(samples, {seed = 42, holdout = .2} = {}) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Use an unsigned 32-bit seed.");
  if (!Number.isFinite(holdout) || holdout < .05 || holdout > .5) throw new Error("Hold out 5–50% of samples.");
  const labels = classes(samples);
  if (labels.length < 2) throw new Error("Add examples of at least two classes.");
  const ordered = [...samples].sort((a,b) => a.id === b.id ? 0 : a.id < b.id ? -1 : 1);
  const byGroup = new Map();
  const totals = zeros(labels.length);
  for (const sample of ordered) {
    if (!validName(sample.group)) throw new Error("Every sample needs a source group.");
    if (!byGroup.has(sample.group)) byGroup.set(sample.group, {counts:new Map(), mask:0, test:false});
    const group = byGroup.get(sample.group);
    const k = labels.indexOf(sample.label);
    group.counts.set(k, (group.counts.get(k) || 0) + 1);
    group.mask |= 1 << k;
    totals[k]++;
  }
  const groups = [...byGroup.keys()].sort().map(name => byGroup.get(name));
  shuffle(groups,seed);
  const targets = totals.map(n => Math.max(1, Math.round(n * holdout)));
  for (const [k, label] of labels.entries()) {
    if (groups.filter(group => group.counts.has(k)).length < 2) {
      throw new Error("Add a second independent source for “" + label + "”.");
    }
  }
  if (groups.some(g => g.counts.size > 1)) mixedSplit(groups, totals, targets);
  else totals.forEach((n,k) => singleClassSplit(groups.filter(g => g.counts.has(k)), n, targets[k]));

  const train = [], test = [];
  for (const sample of ordered) {
    (byGroup.get(sample.group).test ? test : train).push(sample);
  }
  return {train, test};
}

function normalize(vector, dimensions) {
  if (!(Array.isArray(vector) || vector instanceof Float32Array || vector instanceof Float64Array) ||
      !validSize(dimensions) || vector.length !== dimensions) throw new Error("Incompatible embedding dimensions.");
  // Divide by the largest component first to avoid overflow/underflow.
  let scale = 0;
  for (const v of vector) {
    if (!Number.isFinite(v)) throw new Error("Embedding values must be finite numbers.");
    scale = Math.max(scale, Math.abs(v));
  }
  if (!scale) throw new Error("An empty embedding cannot identify an image.");
  const x = new Float64Array(dimensions);
  let norm = 0;
  for (let i = 0; i < dimensions; i++) {
    x[i] = vector[i] / scale;
    norm += x[i] * x[i];
  }
  norm = Math.sqrt(norm);
  for (let i = 0; i < dimensions; i++) x[i] /= norm;
  return x;
}

function blankModel(labels, dimensions, encoder) {
  if (!validSize(dimensions)) throw new Error("Expected 1–2048 embedding dimensions.");
  if (!validName(encoder)) throw new Error("Specify the feature encoder.");
  return {format:FORMAT, encoder, labels, dimensions, weights:matrix(labels.length, dimensions), bias:zeros(labels.length)};
}

function coefficients(values, n) {
  if (!Array.isArray(values) || values.length !== n) throw new Error("Invalid model size.");
  return Array.from(values, value => {
    if (!Number.isFinite(value) || Math.abs(value) > 1000) throw new Error("Invalid model coefficient.");
    return value;
  });
}

/** Read data only. The encoder field is an identity check, never a URL to fetch. */
export function parseModel(input, expected = {}) {
  if (typeof input === "string") {
    if (input.length > LEARN_LIMITS.modelBytes || new TextEncoder().encode(input).length > LEARN_LIMITS.modelBytes) {
      throw new Error("Model file is too large.");
    }
    try { input = JSON.parse(input); } catch { throw new Error("Could not read the model JSON."); }
  }
  if (!input || input.format !== FORMAT || !validName(input.encoder) || !validSize(input.dimensions) ||
      Object.keys(input).some(key => !["format","encoder","dimensions","labels","weights","bias"].includes(key))) {
    throw new Error("Invalid classifier format.");
  }
  const {labels, encoder, dimensions, weights, bias} = input;
  if ((expected.encoder !== undefined && encoder !== expected.encoder) ||
      (expected.dimensions !== undefined && dimensions !== expected.dimensions)) {
    throw new Error("This model belongs to another feature encoder.");
  }
  if (!Array.isArray(labels) || labels.length < 2 || labels.length > LEARN_LIMITS.classes ||
      !Array.from(labels).every(validLabel) || new Set(labels).size !== labels.length) {
    throw new Error("Invalid or duplicate class names.");
  }
  if (!Array.isArray(weights) || weights.length !== labels.length) throw new Error("Invalid model size.");
  return {format:FORMAT, encoder, dimensions, labels:[...labels], bias:coefficients(bias,labels.length),
    weights:Array.from(weights, row => coefficients(row,dimensions))};
}

function rows(samples, model) {
  return samples.map(({id,label,vector}) => {
    const y = model.labels.indexOf(label);
    if (y < 0) throw new Error("This class is missing from the model.");
    return {id, y, x:normalize(vector,model.dimensions)};
  });
}

// Subtract the largest logit before exponentiation. Keep the negative log
// probability in log space, even for scores that underflow to zero.
function forward({labels,weights,bias}, x, target) {
  const scores = [...bias];
  let best = 0;
  for (let k = 0; k < scores.length; k++) {
    const w = weights[k];
    let sum = scores[k];
    for (let j = 0; j < x.length; j++) sum += x[j] * w[j];
    scores[k] = sum;
    if (sum > scores[best]) best = k;
  }
  const max = scores[best];
  const gap = max - scores[target ?? best];
  let total = 0;
  for (let k = 0; k < scores.length; k++) {
    scores[k] = Math.exp(scores[k] - max);
    total += scores[k];
  }
  for (let k = 0; k < scores.length; k++) scores[k] /= total;
  return {best, loss:gap + Math.log(total), result:{label:labels[best],confidence:scores[best],scores}};
}

/** Accept a trained or parseModel-validated classifier and one raw embedding. */
export function predict(model, vector) {
  return forward(model,normalize(vector,model.dimensions)).result;
}

function metrics(model, examples) {
  const {labels} = model;
  const confusion = matrix(labels.length,labels.length);
  let correct = 0, loss = 0;
  const predictions = examples.map(({id,x,y}) => {
    const output = forward(model,x,y);
    confusion[y][output.best]++;
    if (output.best === y) correct++;
    loss += output.loss;
    return {id,...output.result};
  });
  const perClass = labels.map((label,k) => {
    const hits = confusion[k][k];
    const support = confusion[k].reduce((a,b) => a+b, 0);
    const predicted = confusion.reduce((sum,row) => sum+row[k], 0);
    const precision = predicted ? hits/predicted : 0;
    const recall = support ? hits/support : 0;
    const f1 = support + predicted ? 2*hits/(support+predicted) : 0;
    return {label,precision,recall,f1,support};
  });
  return {accuracy:correct/examples.length, macroF1:perClass.reduce((sum,c) => sum+c.f1, 0)/labels.length,
    loss:loss/examples.length, confusion, perClass, predictions};
}

export function evaluateClassifier(model, samples) {
  classes(samples);
  return metrics(model, rows(samples,model));
}

// Nearest training centroid by cosine similarity, with ties resolved in class
// order. A zero centroid has zero similarity to every direction.
function nearestCentroid(model, train) {
  const baseline = blankModel(model.labels,model.dimensions,model.encoder);
  for (const {x,y} of train) {
    const centre = baseline.weights[y];
    for (let j = 0; j < x.length; j++) centre[j] += x[j];
  }
  for (const centre of baseline.weights) {
    const length = Math.hypot(...centre);
    if (length) for (let j = 0; j < centre.length; j++) centre[j] /= length;
  }
  return baseline;
}

// Full-batch Adam. Each class gets equal mass regardless of its sample count.
// Only the weight matrix receives an L2 penalty. Holdout predictions are
// never used here, for checkpoint selection, or to adjust the learning rate.
function optimizer(model, train) {
  const {labels, dimensions} = model;
  const counts = zeros(labels.length);
  for (const row of train) counts[row.y]++;
  const rate = .02, penalty = .001;
  const gradients = matrix(labels.length, dimensions+1);
  const m = matrix(labels.length, dimensions+1);
  const v = matrix(labels.length, dimensions+1);
  return (epoch, predictions) => {
    for (const g of gradients) g.fill(0);
    for (let i = 0; i < train.length; i++) {
      const {x,y} = train[i];
      const scores = predictions[i].scores;
      const mass = 1 / (labels.length * counts[y]);
      for (let k = 0; k < labels.length; k++) {
        const error = (scores[k] - Number(y === k)) * mass;
        const g = gradients[k];
        for (let j = 0; j < dimensions; j++) g[j] += error * x[j];
        g[dimensions] += error;
      }
    }
    const first = 1 - .9 ** epoch, second = 1 - .999 ** epoch;
    for (let k = 0; k < labels.length; k++) {
      const w = model.weights[k];
      for (let j = 0; j <= dimensions; j++) {
        const bias = j === dimensions;
        // Avoid amplifying floating-point noise in an exactly balanced
        // gradient when both Adam moments are still close to zero.
        const derivative = gradients[k][j] + (bias ? 0 : penalty * w[j]);
        const g = Math.abs(derivative) < 64 * Number.EPSILON ? 0 : derivative;
        m[k][j] = .9 * m[k][j] + .1 * g;
        v[k][j] = .999 * v[k][j] + .001 * g*g;
        const update = rate * m[k][j] / first / (Math.sqrt(v[k][j] / second) + 1e-8);
        if (bias) model.bias[k] -= update;
        else w[j] -= update;
      }
    }
  };
}

export async function trainClassifier(samples, {
  seed = 42, holdout = .2, epochs = 50, encoder = ENCODER, signal, onEpoch,
} = {}) {
  signal?.throwIfAborted();
  if (!Number.isInteger(epochs) || epochs < 1 || epochs > LEARN_LIMITS.epochs) {
    throw new Error("Choose 1–200 training epochs.");
  }
  const split = splitSamples(samples, {seed,holdout});
  const model = blankModel(classes(split.train), split.train[0].vector?.length, encoder);
  const fit = rows(split.train,model), held = rows(split.test,model);
  const baseline = metrics(nearestCentroid(model,fit),held);
  const step = optimizer(model,fit);
  const history = [];
  let train = metrics(model,fit), test;
  let lastYield = performance.now();
  for (let epoch = 1; epoch <= epochs; epoch++) {
    signal?.throwIfAborted();
    step(epoch,train.predictions);
    train = metrics(model,fit);
    test = metrics(model,held);
    const row = {epoch,trainLoss:train.loss,testLoss:test.loss,trainAccuracy:train.accuracy,testAccuracy:test.accuracy};
    history.push(row);
    if (onEpoch) await onEpoch({...row});
    if (performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  signal?.throwIfAborted();
  return {model,history,train,test,baseline,split};
}
