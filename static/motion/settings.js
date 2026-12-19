export const clamp = (n, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export function clock(seconds) {
  const tenths = Math.round(seconds * 10);
  return Math.floor(tenths / 600) + ":" + String(Math.floor(tenths / 10) % 60).padStart(2, "0") + "." + tenths % 10;
}

export function initialLine(source) {
  const x = source === "bench" ? .25 : .5;
  return {a:{x, y:.12}, b:{x, y:.88}};
}

export function validLine({a, b}) {
  return [a.x, a.y, b.x, b.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
    && Math.hypot(a.x - b.x, a.y - b.y) >= .055;
}

export function rotateLine({a, b}) {
  const dx = (b.y - a.y) / 2, dy = (a.x - b.x) / 2;
  const x = clamp((a.x + b.x) / 2, Math.abs(dx), 1 - Math.abs(dx));
  const y = clamp((a.y + b.y) / 2, Math.abs(dy), 1 - Math.abs(dy));
  return {a:{x:x - dx, y:y - dy}, b:{x:x + dx, y:y + dy}};
}

export function examplesLink(href, data) {
  if (!["junction", "bench"].includes(data.source)) return null;
  const url = new URL(href);
  url.search = url.hash = "";
  const {a, b} = data.gate;
  url.searchParams.set("motion", data.source);
  const params = new URLSearchParams({
    line:[a.x, a.y, b.x, b.y].join(","), object:data.label, min:Math.round(data.confidence * 100),
    from:data.startSeq, to:data.endSeq, frame:data.seq, layer:data.layer,
  });
  url.hash = params.toString();
  return url.href;
}

// Only built-in clips take parameters from shared URLs. Nothing from the URL
// can request the camera, start a scan, or supply a remote recording.
export function configuration(source, run, labels, hash = "") {
  const p = new URLSearchParams(["junction", "bench"].includes(source) ? hash.slice(1) : "");
  const read = (key, max, fallback) => {
    const s = p.get(key);
    return /^\d{1,7}$/.test(s) && Number(s) <= max ? Number(s) : fallback;
  };
  const values = p.get("line")?.split(",") || [];
  const [x, y, u, v] = values.map(Number);
  const gate = {a:{x,y}, b:{x:u,y:v}};
  const last = run.total - 1;
  let startSeq = read("from", last, 0), endSeq = read("to", last, last);
  if (startSeq > endSeq) { startSeq = 0; endSeq = last; }
  const preferred = source === "bench" ? "bottle" : "";
  const label = p.has("object") && (labels.includes(p.get("object")) || !p.get("object")) ? p.get("object") : preferred;
  const min = Math.max(.05, run.floor || 0);
  return {
    gate:values.length === 4 && values.every(v => v.trim()) && validLine(gate) ? gate : initialLine(source),
    startSeq, endSeq, seq:read("frame", last, source === "junction" ? 60 : startSeq),
    layer:["paths", "density"].includes(p.get("layer")) ? p.get("layer") : "tracks",
    confidence:source === "junction" ? 0 : Math.max(min, read("min", 100, 35) / 100), label,
  };
}

export function selectRange(events, {startSeq, endSeq}) {
  return events.filter(e => e.seq >= startSeq && e.seq <= endSeq);
}

// Give the map and the printed report the same direction semantics.
export function directionsFor(events) {
  const result = new Map();
  for (const {trackId, direction} of events) {
    const previous = result.get(trackId);
    result.set(trackId, previous && previous !== direction ? "both" : direction);
  }
  return result;
}

export function timelineBins(events, total, columns) {
  const bins = Array.from({length:columns}, () => ({A:0, B:0}));
  for (const event of events) {
    const i = Math.min(columns - 1, Math.floor(event.seq / Math.max(1, total - 1) * columns));
    bins[i][event.direction]++;
  }
  return bins;
}
