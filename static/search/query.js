/** Search existing detector outputs without changing the index or invoking a model. */
function usable(row) {
  return Array.isArray(row?.detections) && !row.occluded && !row.cut && !row.cameraCut &&
    (row.status == null || row.status === "ready" || row.status === "ok");
}

function qualifies(item, threshold) {
  return typeof item?.label === "string" && item.label.length > 0 &&
    Number.isFinite(item.confidence) && item.confidence >= threshold;
}

/** Count photos or sampled frames containing each label, not individual boxes. */
export function facets(rows, threshold = 0.35) {
  const counts = new Map();
  const seen = new Set();
  for (const row of rows) {
    if (!usable(row)) continue;
    seen.clear();
    for (const item of row.detections) {
      if (!qualifies(item, threshold) || seen.has(item.label)) continue;
      seen.add(item.label);
      counts.set(item.label, (counts.get(item.label) || 0) + 1);
    }
  }
  return Array.from(counts, ([label, count]) => ({label, count}))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "en"));
}

// Counts are per label and per row. One excluded detection vetoes a row even
// when the minimum for a requested label is higher.
function matcher({include, exclude, mode = "all", minCount = 1, confidence = 0.35} = {}) {
  const wanted = new Set(include);
  const blocked = new Set(exclude);
  const counts = new Map();
  const minimum = Math.max(1, Math.floor(minCount));
  const required = mode === "any" ? 1 : Math.max(1, wanted.size);
  return detections => {
    counts.clear();
    let satisfied = 0;
    for (const item of detections) {
      if (!qualifies(item, confidence)) continue;
      if (blocked.has(item.label)) return null;
      if (wanted.size && !wanted.has(item.label)) continue;
      const count = (counts.get(item.label) || 0) + 1;
      counts.set(item.label, count);
      if (count === minimum) satisfied++;
    }
    if (satisfied < required) return null;

    // Preserve detector order. In "any" mode other labels may fall short.
    const items = [];
    let score = 0;
    for (const item of detections) {
      if (qualifies(item, confidence) && counts.get(item.label) >= minimum) {
        items.push(item);
        score = Math.max(score, item.confidence);
      }
    }
    return {items, score};
  };
}

export function searchPhotos(photos, query) {
  const match = matcher(query);
  const hits = [];
  for (const photo of photos) {
    if (!usable(photo)) continue;
    const result = match(photo.detections);
    if (result) hits.push({photo, ...result});
  }
  return hits;
}

/** Return half-open spans on the sample grid. The first highest-scoring frame
 * represents each span. No interpolation across lost or obstructed slots. */
export function searchVideo(run, query) {
  const {observations, durationUs, fps, total} = run;
  if (!(fps > 0 && durationUs > 0)) return [];
  const match = matcher(query);
  const hits = [];
  let current = null;
  for (const row of observations) {
    if (!usable(row) || row.status !== "ok") {
      current = null;
      continue;
    }
    const { seq } = row;
    // Live sequence numbers are dense even after a pause. Use the capture
    // slot in that case. For files, presentation time may differ from the grid.
    const slot = run.live ? Math.floor(row.timeUs * fps / 1e6) : seq;
    const startUs = Math.round(slot * 1e6 / fps);
    const endUs = Math.min(durationUs, Math.round((slot + 1) * 1e6 / fps));
    const result = slot >= 0 && slot < total && endUs > startUs && match(row.detections);
    if (!result) {
      current = null;
      continue;
    }
    if (!current || seq !== current.lastSeq + 1 || startUs !== current.endUs) {
      current = {startUs, endUs, firstSeq:seq, lastSeq:seq, bestSeq:seq, ...result, samples:1};
      hits.push(current);
      continue;
    }
    current.endUs = endUs;
    current.lastSeq = seq;
    current.samples++;
    if (result.score > current.score) {
      current.bestSeq = seq;
      current.items = result.items;
      current.score = result.score;
    }
  }
  return hits;
}
