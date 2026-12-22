// Compute the first two principal components without forming a D x D
// covariance matrix. Labels, predictions and held-out vectors are excluded
// from both the centre and the fit.
function dot(x, y) {
  let total = 0;
  for (let i = 0; i < x.length; i++) total += x[i] * y[i];
  return total;
}

function addScaled(target, vector, weight) {
  for (let i = 0; i < target.length; i++) target[i] += vector[i] * weight;
}

function normalize(vector, previous, tolerance) {
  if (previous) addScaled(vector, previous, -dot(vector, previous));
  const norm = Math.sqrt(dot(vector, vector));
  if (norm <= tolerance) return false;
  for (let i = 0; i < vector.length; i++) vector[i] /= norm;
  return true;
}

// Power iteration on XᵀX. A fixed mixture of the training rows breaks
// symmetries that would defeat a constant initial vector. If that mixture
// cancels out, fall back to the largest residual training row.
function axis(rows, energy, previous) {
  let vector = new Float64Array(rows[0].length);
  let next = vector.slice();
  let state = 37;
  for (const row of rows) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    addScaled(vector, row, state / 4294967296 - .5);
  }
  if (!normalize(vector, previous, Math.sqrt(energy) * 1e-10)) {
    let best = 0;
    for (const row of rows) {
      next.set(row);
      if (previous) addScaled(next, previous, -dot(next, previous));
      const size = dot(next, next);
      if (size > best) {
        best = size;
        vector.set(next);
      }
    }
    if (!normalize(vector, previous, Math.sqrt(energy) * 1e-10)) return null;
  }
  for (let n = 0; n < 60; n++) {
    next.fill(0);
    for (const row of rows) addScaled(next, row, dot(row, vector));
    if (!normalize(next, previous, energy * 1e-12)) return null;
    if (dot(next, vector) > 1 - 1e-11) return next;
    [vector, next] = [next, vector];
  }
  return vector;
}

// Diagonalize the 2 x 2 covariance within the fitted plane. This keeps
// the axes uncorrelated even when the two leading eigenvalues nearly tie.
function align(rows, x, y) {
  let xx = 0, xy = 0, yy = 0;
  for (const row of rows) {
    const u = dot(row, x), v = dot(row, y);
    xx += u*u;
    xy += u*v;
    yy += v*v;
  }
  const angle = .5 * Math.atan2(2*xy, xx-yy);
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let i = 0; i < x.length; i++) {
    const u = x[i], v = y[i];
    x[i] = c*u + s*v;
    y[i] = c*v - s*u;
  }
}

function orient(vector) {
  // Eigenvector signs are arbitrary. Orient the largest loading positively.
  let largest = 0;
  for (const value of vector) if (Math.abs(value) > Math.abs(largest)) largest = value;
  if (largest < 0) for (let i = 0; i < vector.length; i++) vector[i] *= -1;
}

/** Return centred, unscaled PCA scores in input order. Explained variance
 * fractions are calculated on the training rows and are zero for a missing
 * dimension. Fitting on fewer than two distinct rows yields a collapsed map. */
export function projectFeatures(samples, trainIds) {
  const dimensions = samples[0]?.vector?.length;
  const seen = new Set();
  const points = [];
  const train = [];
  for (const {id, vector} of samples) {
    if (seen.has(id)) throw new Error("Feature map needs unique example IDs.");
    seen.add(id);
    if (!dimensions || vector?.length !== dimensions || !vector.every(Number.isFinite)) {
      throw new Error("Feature vectors must have matching dimensions and finite values.");
    }
    const training = trainIds.has(id);
    points.push({id, training, x:0, y:0});
    if (training) train.push({id,vector});
  }
  const explained = [0,0];
  if (train.length < 2) return {points, explained};
  train.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const mean = new Float64Array(dimensions);
  train.forEach(({vector}, i) => {
    for (let j = 0; j < dimensions; j++) mean[j] += (vector[j] - mean[j]) / (i+1);
  });
  const rows = train.map(({vector}) => Float64Array.from(vector, (v,j) => v - mean[j]));
  const energy = rows.reduce((total,row) => total + dot(row,row), 0);
  if (!energy) return {points, explained};
  const x = axis(rows, energy);
  if (!x) return {points, explained};
  const y = axis(rows, energy, x);
  if (y) align(rows, x, y);
  orient(x);
  if (y) orient(y);
  const centered = new Float64Array(dimensions);
  samples.forEach(({vector}, i) => {
    const point = points[i];
    for (let j = 0; j < dimensions; j++) centered[j] = vector[j] - mean[j];
    point.x = dot(centered, x);
    point.y = y ? dot(centered, y) : 0;
    if (point.training) {
      explained[0] += point.x ** 2;
      explained[1] += point.y ** 2;
    }
  });
  for (const i of [0,1]) explained[i] = Math.min(1, explained[i] / energy);
  return {points, explained};
}
