// An image's colour distribution is independent of its MobileNet embedding.
// Soft bins avoid hard discontinuities for colours on opposite sides of a bin
// edge. The square roots turn a dot product into a histogram affinity.
const LEVELS = 5, STEP = 255 / (LEVELS - 1);
const bin = value => Math.min(LEVELS - 2, Math.floor(value / STEP));
const clamp = score => Math.max(-1, Math.min(1,score));

export function colors(rgba) {
  if (!(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array) || !rgba.length || rgba.length % 4) {
    throw new TypeError("Use a non-empty RGBA byte array.");
  }
  const histogram = new Float64Array(LEVELS ** 3);
  for (let i = 0; i < rgba.length; i += 4) {
    // Composite onto white, matching the crop used by MobileNet.
    const a = rgba[i+3]/255;
    const r = 255 - (255-rgba[i])*a, g = 255 - (255-rgba[i+1])*a, b = 255 - (255-rgba[i+2])*a;
    const x = bin(r), y = bin(g), z = bin(b);
    const u = r/STEP-x, v = g/STEP-y, w = b/STEP-z;
    const lo = (x*LEVELS + y)*LEVELS + z, hi = lo + LEVELS ** 2;
    histogram[lo]             += (1-u)*(1-v)*(1-w);
    histogram[lo+1]           += (1-u)*(1-v)*w;
    histogram[lo+LEVELS]      += (1-u)*v*(1-w);
    histogram[lo+LEVELS+1]    += (1-u)*v*w;
    histogram[hi]             += u*(1-v)*(1-w);
    histogram[hi+1]           += u*(1-v)*w;
    histogram[hi+LEVELS]      += u*v*(1-w);
    histogram[hi+LEVELS+1]    += u*v*w;
  }
  // Average the pixels contributing to the modal bin for a continuous swatch.
  const peak = histogram.indexOf(Math.max(...histogram));
  const centre = [Math.floor(peak / LEVELS ** 2), Math.floor(peak / LEVELS) % LEVELS, peak % LEVELS];
  let red = 0, green = 0, blue = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i+3]/255;
    const r = 255 - (255-rgba[i])*a, g = 255 - (255-rgba[i+1])*a, b = 255 - (255-rgba[i+2])*a;
    const weight = Math.max(0, 1-Math.abs(r/STEP-centre[0])) *
      Math.max(0, 1-Math.abs(g/STEP-centre[1])) * Math.max(0, 1-Math.abs(b/STEP-centre[2]));
    red += weight*r;
    green += weight*g;
    blue += weight*b;
  }
  return {
    palette:Float32Array.from(histogram, count => Math.sqrt(count/(rgba.length/4))),
    dominant:"#" + [red,green,blue].map(value =>
      Math.round(value/histogram[peak]).toString(16).padStart(2,"0")).join(""),
  };
}

export const palette = rgba => colors(rgba).palette;
export const dominant = rgba => colors(rgba).dominant;

function unit(input, dimensions) {
  if (!input?.length || (dimensions !== undefined && input.length !== dimensions)) {
    throw new Error("Mismatched or missing image features.");
  }
  let sum = 0;
  for (let i = 0; i < input.length; i++) {
    if (!Number.isFinite(input[i])) throw new Error("Image features must be finite.");
    sum += input[i]*input[i];
  }
  if (!(sum > 0 && Number.isFinite(sum))) throw new Error("Image features must have a finite nonzero norm.");
  const norm = Math.sqrt(sum);
  return Float64Array.from(input, value => value/norm);
}

function similarity(a,b) {
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i]*b[i];
  return clamp(score);
}

// Rocchio feedback keeps the original query and adds a vote for the mean
// relevant example and a half vote against the mean rejected example.
function prototype(key, anchor, positive, negative) {
  const original = anchor[key];
  if (!positive.length && !negative.length) return original;
  const target = original.slice();
  for (const [examples,weight] of [[positive,1],[negative,-.5]]) {
    for (const item of examples) {
      const vector = item[key];
      for (let i = 0; i < target.length; i++) target[i] += weight*vector[i]/examples.length;
    }
  }
  // Opposite vectors can cancel. Tiny residuals carry no useful direction.
  return Math.hypot(...target) < 1e-10 ? original : unit(target);
}

function compareIDs(a,b) {
  return a.sample.id < b.sample.id ? -1 : a.sample.id > b.sample.id ? 1 : 0;
}

export function createIndex(samples) {
  const rows = new Map();
  const dimensions = samples[0]?.vector?.length;
  const bins = samples[0]?.palette?.length;
  function row(sample) {
    if (typeof sample?.id !== "string" || !sample.id) throw new Error("Each image needs an ID.");
    return {sample, vector:unit(sample.vector,dimensions), palette:unit(sample.palette,bins)};
  }
  for (const sample of samples) {
    const entry = row(sample);
    if (rows.has(sample.id)) throw new Error("Each image needs a unique ID.");
    rows.set(sample.id,entry);
  }

  function query({anchor,positive=[],negative=[],color=0}) {
    if (!Number.isFinite(color) || color < 0 || color > 1) throw new Error("Choose a colour weight from 0 to 1.");
    const used = new Set();
    function take(sample) {
      const id = sample?.id;
      if (used.has(id)) throw new Error("Use each image only once per query.");
      used.add(id);
      return rows.get(id) || row(sample);
    }
    // Equal feedback sets accumulate in the same order, irrespective of the
    // order in which the user marked them.
    const start = take(anchor), yes = positive.map(take).sort(compareIDs), no = negative.map(take).sort(compareIDs);
    const target = prototype("vector",start,yes,no);
    const tint = prototype("palette",start,yes,no);
    const ranked = [];
    for (const [id,entry] of rows) {
      if (used.has(id)) continue;
      const semantic = similarity(entry.vector,target);
      const affinity = similarity(entry.palette,tint);
      ranked.push({sample:entry.sample,semantic,color:affinity,score:(1-color)*semantic+color*affinity});
    }
    return ranked.sort((a,b) => b.score-a.score || compareIDs(a,b));
  }

  return {query};
}
