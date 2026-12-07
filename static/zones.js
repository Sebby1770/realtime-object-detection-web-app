/**
 * Zones: areas that alert when something stays inside, and lines that count
 * what crosses them in each direction.
 *
 * Pure module: coordinates are normalised (0-1) in storage and converted to
 * frame pixels by the caller's frame size. Time is passed in, never read.
 */

export const MAX_AREAS = 3;
export const MAX_LINES = 3;
export const AREA_COOLDOWN_MS = 1200;
export const DWELL_CHOICES = [0, 1, 3, 5, 10];

export const CLASS_GROUPS = {
  any: { label: "Anything", classes: null },
  people: { label: "People", classes: ["person"] },
  vehicles: { label: "Vehicles", classes: ["bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat"] },
  animals: { label: "Animals", classes: ["bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe"] },
  filter: { label: "Classes in the filter", classes: [] },
};

const clamp01 = (value) => Math.min(1, Math.max(0, Number(value) || 0));

function cleanName(value, fallback) {
  const text = String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 32);
  return text || fallback;
}

/** Validate one stored zone. Returns null for anything unusable. */
export function normalizeZone(raw, index = 0) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const classes = Object.hasOwn(CLASS_GROUPS, raw.classes) ? raw.classes : "any";
  if (raw.kind === "line") {
    const zone = {
      id: typeof raw.id === "string" && /^[a-z0-9-]{1,24}$/.test(raw.id) ? raw.id : `line-${index + 1}`,
      kind: "line",
      name: cleanName(raw.name, `Line ${index + 1}`),
      x1: clamp01(raw.x1),
      y1: clamp01(raw.y1),
      x2: clamp01(raw.x2),
      y2: clamp01(raw.y2),
      classes,
      chime: raw.chime === true,
    };
    return Math.hypot(zone.x2 - zone.x1, zone.y2 - zone.y1) >= 0.03 ? zone : null;
  }
  const x = clamp01(raw.x);
  const y = clamp01(raw.y);
  const zone = {
    id: typeof raw.id === "string" && /^[a-z0-9-]{1,24}$/.test(raw.id) ? raw.id : `zone-${index + 1}`,
    kind: "area",
    name: cleanName(raw.name, `Zone ${index + 1}`),
    x,
    y,
    width: Math.min(clamp01(raw.width), 1 - x),
    height: Math.min(clamp01(raw.height), 1 - y),
    classes,
    dwell: DWELL_CHOICES.includes(Number(raw.dwell)) ? Number(raw.dwell) : 0,
    chime: raw.chime !== false,
    notify: raw.notify === true,
    still: raw.still !== false,
    clip: raw.clip === true,
  };
  return zone.width >= 0.02 && zone.height >= 0.02 ? zone : null;
}

/** Up to three areas and three lines, unique ids, everything validated. */
export function sanitizeZones(list) {
  if (!Array.isArray(list)) {
    return [];
  }
  const out = [];
  const seen = new Set();
  let areas = 0;
  let lines = 0;
  list.forEach((raw) => {
    const isLine = raw?.kind === "line";
    // Unnamed zones are numbered within their own kind: two lines are Line 1 and Line 2.
    const zone = normalizeZone(raw, isLine ? lines : areas);
    if (!zone) {
      return;
    }
    if (zone.kind === "area" ? areas >= MAX_AREAS : lines >= MAX_LINES) {
      return;
    }
    let id = zone.id;
    for (let n = 2; seen.has(id); n += 1) {
      id = `${zone.id}-${n}`;
    }
    seen.add(id);
    zone.id = id;
    if (zone.kind === "area") {
      areas += 1;
    } else {
      lines += 1;
    }
    out.push(zone);
  });
  return out;
}

export function nextZoneName(zones, kind) {
  const prefix = kind === "line" ? "Line" : "Zone";
  const used = new Set(zones.map((zone) => zone.name));
  for (let n = 1; ; n += 1) {
    if (!used.has(`${prefix} ${n}`)) {
      return `${prefix} ${n}`;
    }
  }
}

export function nextZoneId(zones, kind) {
  const prefix = kind === "line" ? "line" : "zone";
  const used = new Set(zones.map((zone) => zone.id));
  for (let n = 1; ; n += 1) {
    if (!used.has(`${prefix}-${n}`)) {
      return `${prefix}-${n}`;
    }
  }
}

export function matchesClass(zone, label, selectedClasses = []) {
  const group = CLASS_GROUPS[zone.classes] || CLASS_GROUPS.any;
  if (zone.classes === "filter") {
    return !selectedClasses.length || selectedClasses.includes(label);
  }
  return !group.classes || group.classes.includes(label);
}

// ---------------------------------------------------------------- lines ---

/** Signed side of point p relative to the directed line a->b (screen coords, y down). */
export function side(p, a, b) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

/**
 * +1 when the movement prev->curr crosses segment a-b toward the left of a->b
 * on screen (the "in" side, marked by the arrow), -1 the other way, 0 for no
 * crossing. `deadBand` (pixels) ignores jitter right on the line.
 */
export function crossingDirection(prev, curr, a, b, deadBand = 0) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length === 0) {
    return 0;
  }
  const before = side(prev, a, b) / length;
  const after = side(curr, a, b) / length;
  if (Math.abs(before) <= deadBand || Math.abs(after) <= deadBand || Math.sign(before) === Math.sign(after)) {
    return 0;
  }
  // The movement must cross the segment itself, not the infinite line through it.
  const ends = side(a, prev, curr) * side(b, prev, curr);
  if (ends > 0) {
    return 0;
  }
  return after > 0 ? 1 : -1;
}

export function lineEndpoints(zone, frame) {
  return {
    a: { x: zone.x1 * frame.width, y: zone.y1 * frame.height },
    b: { x: zone.x2 * frame.width, y: zone.y2 * frame.height },
  };
}

/**
 * Count crossings for one line from the newest step of each track's trail.
 * `memory` (per line) remembers each track's last counted direction so a box
 * shivering across the line is not counted again and again.
 */
export function lineCrossings(zone, detections, frame, memory, { selectedClasses = [] } = {}) {
  const { a, b } = lineEndpoints(zone, frame);
  const deadBand = Math.hypot(frame.width, frame.height) * 0.006;
  const events = [];
  for (const detection of detections || []) {
    const trail = detection.trail;
    if (detection.track_id == null || !trail || trail.length < 2 || !matchesClass(zone, detection.label, selectedClasses)) {
      continue;
    }
    const direction = crossingDirection(trail[trail.length - 2], trail[trail.length - 1], a, b, deadBand);
    if (!direction || memory.get(detection.track_id) === direction) {
      continue;
    }
    memory.set(detection.track_id, direction);
    events.push({ trackId: detection.track_id, label: detection.label, direction });
  }
  return events;
}

// ---------------------------------------------------------------- areas ---

export function centerInArea(detection, zone, frame) {
  const cx = detection.box.x + detection.box.width / 2;
  const cy = detection.box.y + detection.box.height / 2;
  const left = zone.x * frame.width;
  const top = zone.y * frame.height;
  return cx >= left && cx <= left + zone.width * frame.width && cy >= top && cy <= top + zone.height * frame.height;
}

export function createAreaMemory() {
  return { inside: new Map(), alerted: new Set(), lastAlertAt: -Infinity };
}

/**
 * Advance one area. An object alerts once it has stayed `dwell` seconds,
 * once per visit, and the zone as a whole waits AREA_COOLDOWN_MS between
 * alerts so a crowd arriving does not flood the screen.
 */
export function updateArea(zone, detections, frame, now, memory, { selectedClasses = [] } = {}) {
  const present = new Map();
  (detections || []).forEach((detection, index) => {
    if (!matchesClass(zone, detection.label, selectedClasses) || !centerInArea(detection, zone, frame)) {
      return;
    }
    present.set(detection.track_id != null ? `t${detection.track_id}` : `${detection.label}:${index}`, detection);
  });
  for (const key of [...memory.inside.keys()]) {
    if (!present.has(key)) {
      memory.inside.delete(key);
      memory.alerted.delete(key);
    }
  }
  const alerts = [];
  for (const [key, detection] of present) {
    if (!memory.inside.has(key)) {
      memory.inside.set(key, now);
    }
    const stayed = now - memory.inside.get(key);
    if (!memory.alerted.has(key) && stayed >= zone.dwell * 1000 && now - memory.lastAlertAt >= AREA_COOLDOWN_MS) {
      memory.alerted.add(key);
      memory.lastAlertAt = now;
      alerts.push(detection);
    }
  }
  return { count: present.size, alerts };
}
