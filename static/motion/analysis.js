import { iou } from "../tracker.js";

// Only compare detections in adjacent usable samples. A lost detection
// breaks a path, even if the next box reappears close to its old position.
export function isUsableSample(row) {
  return row?.status === "ok" && Number.isSafeInteger(row.seq) && row.seq >= 0 &&
    !row.cut && !row.cameraCut && !row.occluded && Array.isArray(row.detections);
}

const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;
const size = value => Number.isFinite(value) && value > 0;
const timeAt = (row, step) => row.timeUs ?? row.requestedUs ?? Math.round(row.seq * step);

function candidates(row, width, height, label, threshold) {
  const result = [];
  for (const detection of row.detections) {
    if (typeof detection?.label !== "string" || !detection.label.trim() ||
        (label && label !== detection.label) || !unit(detection.confidence) || detection.confidence < threshold) continue;
    const {box, confidence} = detection;
    if (!size(box?.width) || !size(box.height) || !Number.isFinite(box.x) || !Number.isFinite(box.y)) continue;
    const x = (box.x + box.width / 2) / width;
    const y = (box.y + box.height / 2) / height;
    // Some detectors return partially clipped boxes. Preserve those whose
    // centres are still on screen, in the original pixel coordinate space.
    if (!unit(x) || !unit(y) || box.width > 2 * width || box.height > 2 * height) continue;
    result.push({label:detection.label, point:{seq:row.seq, x, y, box, confidence}});
  }
  return result;
}

// A vehicle entering the frame might grow from a two-pixel sliver to a
// twenty-pixel crop. Only relax the constraint on the shared clipped edge.
function scaleRatio(x, span, u, size, extent) {
  if ((x <= 0 && u <= 0) || (x + span >= extent && u + size >= extent)) return 1;
  return Math.min(span / size, size / span);
}

// Rank possible links globally, so a weak first detection cannot steal
// a much better match later in the same sample. At most eight alternatives
// per path enter the sort, even for dense groups of the same class.
function link(previous, items, width, height) {
  const pairs = [];
  for (const track of previous) {
    const last = track.points.at(-1);
    const before = track.points.at(-2) ?? last;
    const dx = (last.x - before.x) * .85;
    const dy = (last.y - before.y) * .85;
    const box = last.box;
    const predicted = {...box, x:box.x + dx * width, y:box.y + dy * height};
    // Wider boxes allow bigger movements at low sample rates. Never
    // connect centres more than a third of a frame apart in one step.
    const radius = Math.min(.34, .09 + 1.25 * Math.max(box.width / width, box.height / height));
    const best = [];
    for (const item of items) {
      if (item.track || track.label !== item.label) continue;
      const {x, y, box:next} = item.point;
      const mx = x - last.x, my = y - last.y;
      const travel = mx * mx + my * my;
      if (travel > radius * radius) continue;
      const shape = Math.min(scaleRatio(box.x, box.width, next.x, next.width, width),
        scaleRatio(box.y, box.height, next.y, next.height, height));
      if (shape < .4) continue;
      const residual = (mx - dx) ** 2 + (my - dy) ** 2;
      const cost = (.7 * residual + .3 * travel) / (radius * radius) +
        .25 * (1 - iou(predicted, next)) + .1 * (1 - shape);
      // A stationary exact match cannot lose the global ranking.
      if (cost === 0) {
        item.track = track;
        best.length = 0;
        break;
      }
      if (best.length === 8 && cost >= best[7].cost) continue;
      let index = best.length;
      while (index && cost < best[index - 1].cost) index--;
      best.splice(index, 0, {cost, item, track});
      if (best.length > 8) best.pop();
    }
    pairs.push(...best);
  }
  const assigned = new Set();
  for (const {item, track} of pairs.sort((a, b) => a.cost - b.cost)) {
    if (item.track || assigned.has(track)) continue;
    item.track = track;
    assigned.add(track);
  }
}

/** Track and count in normalized screen space. A camera pan can move a
 * centre across a gate even when the object is stationary in the world. */
export function analyzeMotion(run, {label = "", confidence = .35, gate} = {}) {
  const tracks = [];
  let usable = 0;
  if (!Array.isArray(run?.observations) || !size(run.fps) || !unit(confidence)) return {tracks, events:[], usable};
  const step = 1e6 / run.fps;
  let active = [], prev;
  for (const row of run.observations) {
    if (!isUsableSample(row)) {
      active = [];
      continue;
    }
    usable++;
    const width = row.width ?? run.width, height = row.height ?? run.height;
    if (!size(width) || !size(height)) {
      active = [];
      continue;
    }
    const items = candidates(row, width, height, label, confidence);
    const time = timeAt(row, step);
    if (active.length && items.length && row.seq === prev.seq + 1 && prev.width === width && prev.height === height &&
        prev.time >= 0 && time > prev.time && time - prev.time <= 1.5 * step) {
      link(active, items, width, height);
    }
    active = items.map(({point, label, track}) => {
      if (!track) {
        track = {id:tracks.length + 1, label, points:[]};
        tracks.push(track);
      }
      track.points.push(point);
      return track;
    });
    prev = {seq:row.seq, width, height, time};
  }
  return {tracks, events:crossingsForGate(tracks, gate, run), usable};
}

// Ignore jitter within 1.25% of the frame on either side of the line.
// Distances and the segment test are both in normalized image coordinates.
const BAND = .0125;

/** Recount an edited gate without reassociating detections. A ends on the
 * positive cross-product side of a → b (left of a downward gate). B ends on
 * the negative side. Coordinates are interpolated, replay uses the closer
 * sample and confidence is the weaker of the two bracketing detections. */
export function crossingsForGate(tracks, gate, run) {
  const events = [];
  const {a, b} = gate ?? {};
  if (![a?.x, a?.y, b?.x, b?.y].every(unit)) return events;
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-8) return events;
  const step = 1e6 / run.fps;
  for (const {id, label, points} of tracks) {
    let side = 0, last, distance = 0, pending;
    for (const point of points) {
      const d = (dx * (point.y - a.y) - dy * (point.x - a.x)) / length;
      // Remember the actual intersecting edge, even when it takes several
      // more samples to clear the band. Crossing an extension doesn't count.
      if (side && d * side < 0 && distance * side >= 0) {
        const t = distance / (distance - d);
        const x = last.x + t * (point.x - last.x), y = last.y + t * (point.y - last.y);
        const along = ((x - a.x) * dx + (y - a.y) * dy) / (length * length);
        pending = null;
        if (along >= -1e-9 && along <= 1 + 1e-9) {
          const seq = t < .5 - 1e-9 ? last.seq : point.seq;
          const row = run.observations[seq];
          const timeUs = row?.seq === seq ? timeAt(row, step) : Math.round(seq * step);
          pending = {seq, timeUs, trackId:id, label, direction:side < 0 ? "A" : "B",
            x, y, confidence:Math.min(last.confidence, point.confidence)};
        }
      }
      if (Math.abs(d) >= BAND) {
        if (pending && d * side < 0) events.push(pending);
        side = Math.sign(d);
        pending = null;
      }
      distance = d;
      last = point;
    }
  }
  return events.sort((a, b) => a.seq - b.seq || a.trackId - b.trackId);
}
