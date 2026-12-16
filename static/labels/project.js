// Edits use immutable item lists. Source predictions never become editor state.
const limit = 500;
const format = "realtime-detection.labels/1";
const rounded = n => Math.round(n * 100) / 100;

export function cleanLabel(text) {
  if (typeof text !== "string" || /[\p{Cc}\p{Cf}]/u.test(text)) return "";
  const value = text.trim().normalize("NFC").replace(/\s+/g, " ");
  return value.length > 64 ? "" : value;
}

export function boundedBox({width:w, height:h}, box) {
  if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) return null;
  const x = rounded(Math.max(0, box.x)), y = rounded(Math.max(0, box.y));
  const width = rounded(Math.min(w, box.x + box.width) - x);
  const height = rounded(Math.min(h, box.y + box.height) - y);
  if (width < 1 || height < 1) return null;
  return {x, y, width, height};
}

export function seed(frame) {
  return frame.predictions.filter(p => p.confidence >= frame.threshold)
    .map(({id, label, box}) => ({id, label, box:{...box}}));
}

export function newFrame(source, threshold) {
  const {width, height, id, name, engine, detections} = source;
  if (![width, height].every(value => Number.isInteger(value) && value > 0)) throw new Error("Invalid image dimensions.");
  const predictions = [];
  for (const d of detections) {
    if (!d) continue;
    const box = boundedBox(source, d.box);
    const label = cleanLabel(d.label);
    if (box && label && Number.isFinite(d.confidence) && d.confidence >= 0 && d.confidence <= 1) {
      predictions.push({id:"p" + predictions.length, label, box, confidence:d.confidence});
    }
  }
  const frame = {id, name, width, height, engine, threshold, predictions, reviewed:false, undo:[], redo:[]};
  frame.items = seed(frame);
  if (frame.items.length > limit) throw new Error("Over 500 boxes in this frame. Raise confidence to start with fewer boxes.");
  return frame;
}

export function hasDraft(frame) {
  return Boolean(frame && (frame.reviewed || frame.undo.length || frame.redo.length || frame.transferred));
}

function snapshot(frame) {
  return {items:frame.items, reviewed:frame.reviewed};
}

export function commit(frame, items, reviewed = false) {
  if (items.length > limit) throw new Error("Each image supports up to " + limit + " boxes.");
  if (reviewed === frame.reviewed && JSON.stringify(items) === JSON.stringify(frame.items)) return;
  frame.undo.push(snapshot(frame));
  if (frame.undo.length > 60) frame.undo.shift();
  frame.redo = [];
  Object.assign(frame, {items, reviewed});
}

export function undoEdit(frame, redo = false) {
  const source = redo ? frame.redo : frame.undo;
  if (source.length) {
    (redo ? frame.undo : frame.redo).push(snapshot(frame));
    Object.assign(frame, source.pop());
  }
}

export function addBox(frame, label, box) {
  label = cleanLabel(label);
  box = boundedBox(frame, box);
  if (!box || !label) throw new Error("Enter a label and a box at least one pixel wide and high.");
  let n = frame.items.length;
  while (frame.items.some(item => item.id === "m" + n)) n++;
  const id = "m" + n;
  commit(frame, [...frame.items, {id, label, box}]);
  return id;
}

export function editBox(frame, id, patch) {
  const item = frame.items.find(item => item.id === id);
  if (!item) return;
  const box = boundedBox(frame, patch.box ?? item.box);
  const label = cleanLabel(patch.label ?? item.label);
  if (!box || !label) throw new Error("Use a valid label and keep the box inside the image.");
  if (item.label === label && JSON.stringify(item.box) === JSON.stringify(box)) return;
  commit(frame, frame.items.map(d => d === item ? {id, label, box} : d));
}

// Fingerprints are supplied by the media adapter. Import never hydrates HTML,
// paths, remote URLs, pixels, model outputs or source metadata from a project.
export function projectFile(frames, keys) {
  return JSON.stringify({format, frames:frames.map(({width, height, items, reviewed}, i) =>
    ({key:keys[i], width, height, items:items.map(({id,label,box}) => ({id,label,box:{x:box.x,y:box.y,width:box.width,height:box.height}})), reviewed}))}, null, 2);
}

function readItem(item, frame, index) {
  const label = cleanLabel(item?.label);
  const box = boundedBox(frame, item?.box);
  if (!box || !label || Object.keys(box).some(key => Math.abs(box[key] - item.box[key]) > 0.005)) {
    throw new Error("The project contains an invalid label or rectangle.");
  }
  const id = frame.predictions.some(p => p.id === item.id) ? item.id : "m" + index;
  return {id, label, box};
}

export function restoreProject(frames, keys, data) {
  if (data?.format !== format || !Array.isArray(data.frames) || data.frames.length !== frames.length) {
    throw new Error("Choose a label project saved for this set of images.");
  }
  // Support reordering and repeated copies of the same photo.
  const groups = new Map();
  frames.forEach((frame, i) => {
    const key = keys[i];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(frame);
  });
  const updates = data.frames.map(row => {
    const frame = groups.get(row?.key)?.shift();
    if (!frame || row.width !== frame.width || row.height !== frame.height) {
      throw new Error("The source images or dimensions differ. Open the original files and try again.");
    }
    if (typeof row.reviewed !== "boolean" || !Array.isArray(row.items) || row.items.length > limit) {
      throw new Error("The project contains an invalid frame.");
    }
    const items = row.items.map((item, index) => readItem(item, frame, index));
    if (new Set(items.map(item => item.id)).size !== items.length) throw new Error("Duplicate box in the project.");
    return {frame, items, reviewed:row.reviewed};
  });
  // Validate every row before mutating anything.
  for (const {frame, items, reviewed} of updates) commit(frame, items, reviewed);
}
