/** Offline exports. Keep a small allowlist so neither media nor the scan log travels with a report. */
import { csvCell } from "../analytics.js";
import { isUsableSample } from "./analysis.js";
import { directionsFor, selectRange } from "./settings.js";

const MAX_ROWS = 250;
const MAX_ROUTES = 80;
const MAX_POINTS = 56;
const MAX_CLASSES = 80;

const percent = fraction => Math.round(fraction * 100) + "%";
const seconds = us => (us / 1e6).toFixed(6);
const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const count = n => n.toLocaleString("en-US");

function clock(us) {
  const ms = Math.round(us / 1000);
  const fraction = String(ms % 1000).padStart(3, "0").replace(/0{1,2}$/, "");
  return Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0") + "." + fraction;
}

function coordinate({x, y}) {
  if (![x, y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw new Error("Invalid gate coordinate.");
  return {x, y};
}

// startSeq and endSeq refer to the zero-based sample indices, inclusive. Only
// filter by seq here. The analysis already accounts for the chosen detector floor.
function selection(data) {
  const { run, analysis, gate, label = "", confidence = 0, startSeq = 0, endSeq = run.total - 1 } = data;
  const { total, fps, width, height, durationUs } = run;
  if (![fps, width, height, durationUs].every(n => Number.isFinite(n) && n > 0) ||
      ![startSeq, endSeq, total].every(Number.isSafeInteger) || startSeq < 0 || endSeq < startSeq || endSeq >= total ||
      !Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error("Invalid motion report range.");
  const name = String(data.name || "").split(/[\\/]/).pop() || "Video";
  const range = {
    startSeq, endSeq,
    startUs:Math.round(startSeq * 1e6 / fps),
    endExclusiveUs:Math.min(durationUs, Math.round((endSeq + 1) * 1e6 / fps)),
  };
  const settings = {gate:{a:coordinate(gate.a), b:coordinate(gate.b)}, label, confidence, width, height, fps};
  const events = selectRange(analysis.events, range).map(({seq, timeUs, trackId, label, direction, x, y, confidence}) =>
    ({seq, timeUs, trackId, label, direction, x, y, confidence}));
  events.sort((a, b) => a.timeUs - b.timeUs || a.trackId - b.trackId);
  const simulated = Boolean(data.simulated || run.simulated || data.source === "junction");
  const sourceKind = data.source === "junction" ? "junction" : simulated ? "simulated-detector" :
    data.source === "bench" || run.fixture ? "camera-pan" : "video";
  return {name, sourceKind, simulated, settings, range, events};
}

function summarize(data) {
  const report = selection(data);
  const { startSeq, endSeq } = report.range;
  const total = endSeq - startSeq + 1;
  let usable = 0;
  for (const row of data.run.observations) {
    if (isUsableSample(row) && row.seq >= startSeq && row.seq <= endSeq) usable++;
  }
  const coverage = {usable, total, fraction:usable / total};
  const totals = {A:0, B:0, crossings:report.events.length};
  const byLabel = new Map();
  for (const {label, direction} of report.events) {
    if (direction !== "A" && direction !== "B") throw new Error("Unknown crossing direction.");
    const row = byLabel.get(label) || {label, A:0, B:0, crossings:0};
    row[direction]++;
    row.crossings++;
    totals[direction]++;
    byLabel.set(label, row);
  }
  const classes = [...byLabel.values()].sort((a, b) => b.crossings - a.crossings);
  return {format:"realtime-detection/motion@1", ...report, coverage, totals, classes};
}

export function motionJSON(data) {
  return JSON.stringify(summarize(data), null, 2);
}

// Neutralize formula prefixes even when a spreadsheet discards leading spaces
// or Unicode formatting before reading a field. Quote according to RFC 4180.
function cell(value) {
  const text = String(value);
  return csvCell(/^(?:[\t\r\n]|[\s\p{Cf}\p{Cc}]*[=+@\-＝＋＠－])/u.test(text) ? "'" + text : text);
}

export function motionCSV(data) {
  const {name, sourceKind, simulated, settings, range, events} = selection(data);
  const rows = ["source,simulated,time_s,sample,track_id,label,direction,x_fraction,y_fraction,confidence_pct," +
    "range_start_s,range_end_exclusive_s,class_filter,min_confidence_pct,source_kind"];
  const source = [cell(name), simulated].join(",");
  const filter = [seconds(range.startUs), seconds(range.endExclusiveUs), cell(settings.label),
    (settings.confidence * 100).toFixed(2), sourceKind].join(",");
  for (const e of events) {
    rows.push([source, seconds(e.timeUs), e.seq + 1, cell(e.trackId), cell(e.label), cell(e.direction),
      e.x.toFixed(6), e.y.toFixed(6), (e.confidence * 100).toFixed(2), filter].join(","));
  }
  return rows.join("\r\n") + "\r\n";
}

const fixed = n => n.toFixed(1);

// A positive cross product places A on the left of a top-to-bottom gate.
// Convert coordinates to image pixels first so the angle respects aspect ratio.
function normal({gate:{a, b}, width, height}) {
  return Math.atan2((b.x - a.x) * width, (a.y - b.y) * height);
}

function directionArrows(settings) {
  const angle = normal(settings);
  const octant = (Math.round(angle * 4 / Math.PI) + 8) % 8;
  const arrows = "→↘↓↙←↖↑↗";
  return {A:arrows[octant], B:arrows[(octant + 4) % 8]};
}

function routeMap({events, settings, range}, tracks) {
  const {width, height, gate} = settings;
  const scale = Math.min(660 / width, 380 / height);
  const w = width * scale, h = height * scale;
  const x = p => fixed((700 - w) / 2 + p.x * w);
  const y = p => fixed((420 - h) / 2 + p.y * h);
  const xy = p => x(p) + "," + y(p);
  const selected = directionsFor(events);
  // Leave repeated crossings in the counts. A route with crossings in both
  // directions stays neutral. Draw only points inside the chosen window.
  const routes = [];
  let mixed = false;
  for (const track of tracks) {
    if (!selected.has(track.id)) continue;
    const points = track.points.filter(p => p.seq >= range.startSeq && p.seq <= range.endSeq &&
      Number.isFinite(p.x) && Number.isFinite(p.y));
    if (points.length < 2) continue;
    const length = Math.min(points.length, MAX_POINTS);
    const path = Array.from({length}, (_, i) =>
      xy(points[Math.round(i * (points.length - 1) / (length - 1))])).join(" ");
    const color = selected.get(track.id);
    if (color === "both") mixed = true;
    routes.push(`<polyline points="${path}" stroke="var(--line-${color})" marker-end="url(#end-${color})"/>`);
    if (routes.length === MAX_ROUTES) break;
  }
  const note = !selected.size ? "No crossings in this range." : !routes.length ?
    "A path needs two positions inside the selection." :
    `${count(routes.length)} of ${count(selected.size)} crossing tracks shown. ${mixed ? "Gray paths cross both ways." : "Repeated paths can overlap."}`;
  const {a, b} = gate;
  const angle = normal(settings);
  const mx = 350 + ((a.x + b.x - 1) * w) / 2, my = 210 + ((a.y + b.y - 1) * h) / 2;
  const sides = [1, -1].map(sign => {
    const cx = fixed(Math.min(682, Math.max(18, mx + sign * 44 * Math.cos(angle))));
    const cy = fixed(Math.min(402, Math.max(18, my + sign * 44 * Math.sin(angle))));
    const side = sign === 1 ? "A" : "B";
    return `<g transform="translate(${cx} ${cy})" fill="var(--line-${side})">
      <circle r="15" fill="#142024" stroke="var(--line-${side})"/>
      <text text-anchor="middle" y="6" font-size="18" font-weight="bold">${side}</text></g>`;
  }).join("");
  const markers = ["A", "B", "both"].map(c =>
    `<marker id="end-${c}" viewBox="0 0 10 10" markerWidth="4" markerHeight="4" refX="9" refY="5" orient="auto">
      <path d="M0 0L10 5 0 10Z" fill="var(--line-${c})"/></marker>`).join("");
  return `<figure>
    <svg class="map" viewBox="0 0 700 420" role="img" aria-label="Frame coordinates with the counting gate and sampled tracks">
      <defs>${markers}
        <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
          <path d="M32 0H0V32" fill="none" stroke="#38474c"/>
        </pattern>
      </defs>
      <rect width="700" height="420" fill="#142024"/>
      <rect x="${fixed((700-w)/2)}" y="${fixed((420-h)/2)}" width="${fixed(w)}" height="${fixed(h)}" fill="url(#grid)" stroke="#68797e"/>
      <g stroke-width="3" fill="none" stroke-linejoin="round" opacity=".89">${routes.join("")}</g>
      <g stroke="#cdfb66" stroke-width="4" fill="#142024">
        <path d="M${xy(a)}L${xy(b)}" stroke-dasharray="9 5"/>
        <circle cx="${x(a)}" cy="${y(a)}" r="7" fill="#cdfb66"/>
        <circle cx="${x(b)}" cy="${y(b)}" r="7"/>
      </g>
      ${sides}
    </svg>
    <figcaption>${note}</figcaption>
  </figure>`;
}

function histogram({range, settings, coverage, events}, observations) {
  // Equal groups of samples, with the last group shortened at the end of the window.
  const size = Math.ceil(coverage.total / 30);
  const bins = Array.from({length:Math.ceil(coverage.total / size)}, (_, i) => {
    const start = range.startSeq + i * size;
    const length = Math.min(size, range.endSeq + 1 - start);
    return {start, length, usable:0, A:0, B:0};
  });
  const at = seq => bins[Math.floor((seq - range.startSeq) / size)];
  for (const e of events) at(e.seq)[e.direction]++;
  for (const row of observations) {
    if (isUsableSample(row) && row.seq >= range.startSeq && row.seq <= range.endSeq) at(row.seq).usable++;
  }
  const max = Math.max(1, ...bins.map(b => Math.max(b.A, b.B)));
  const peak = bins.reduce((a, b) => a.A + a.B >= b.A + b.B ? a : b);
  const span = b => clock(Math.round(b.start * 1e6 / settings.fps)) + "–" +
    clock(Math.min(range.endExclusiveUs, Math.round((b.start + b.length) * 1e6 / settings.fps)));
  const summary = events.length ? `Peak of ${count(peak.A + peak.B)} · ${span(peak)}` : "No crossings";
  const bars = bins.map((b, i) => {
    const dx = 900 / bins.length;
    const width = Math.min(64, dx * .72);
    const x = fixed((i + .5) * dx - width / 2);
    const a = b.A * 46 / max, d = b.B * 46 / max;
    return `<g><title>${span(b)} · A ${b.A} · B ${b.B} · ${b.usable} of ${b.length} usable</title>
      ${b.usable < b.length ? `<rect x="${fixed(i * dx)}" width="${fixed(dx)}" height="100" fill="url(#missing)"/>` : ""}
      <rect x="${x}" y="${fixed(49-a)}" width="${fixed(width)}" height="${fixed(a)}" rx="3" fill="var(--a)"/>
      <rect x="${x}" y="51" width="${fixed(width)}" height="${fixed(d)}" rx="3" fill="var(--b)"/>
    </g>`;
  }).join("");
  return `<section class="timeline">
    <div class="spread"><h2>Crossings over time</h2><strong>${summary}</strong></div>
    <div class="plot"><div><b class="a">A</b><b class="b">B</b></div>
      <svg role="img" aria-label="A above the line, B below. Peak ${max} per direction." viewBox="0 0 900 100" preserveAspectRatio="none">
        <defs><pattern id="missing" width="8" height="8" patternUnits="userSpaceOnUse">
          <path d="M0 8L8 0" stroke="#c8cfd1" stroke-width="2"/>
        </pattern></defs>
        <path d="M0 50H900" stroke="#99a2a7"/><path d="M0 3H900M0 97H900" stroke="#d6ddde" stroke-dasharray="3 6"/>
        ${bars}
      </svg>
    </div>
    <div class="axis"><span>${clock(range.startUs)}</span><span>Scale 0–${count(max)} · ${size} sample${size === 1 ? "" : "s"} per group</span><span>${clock(range.endExclusiveUs)}</span></div>
    ${coverage.usable < coverage.total ? "<p>Hatching marks groups with missing or unusable samples. Crossings there may be missed.</p>" : ""}
  </section>`;
}

function breakdown({classes, totals}) {
  if (!totals.crossings) return "<p>No crossing tracks in this range. Try a wider range or move the gate.</p>";
  const rows = classes.slice(0, MAX_CLASSES);
  if (classes.length > MAX_CLASSES) rows.push(classes.slice(MAX_CLASSES).reduce((other, {A, B}) =>
    ({label:"Remaining classes", A:other.A + A, B:other.B + B, crossings:other.crossings + A + B}),
    {A:0, B:0, crossings:0}));
  return `<div class="split" aria-hidden="true"><i style="width:${totals.A / totals.crossings * 100}%"></i></div>
    <table aria-label="Crossings by class">
      <thead><tr><th>Class</th><th class="a">A</th><th class="b">B</th><th>Total</th></tr></thead>
      <tbody>${rows.map(row => `<tr><th scope="row">${escape(row.label)}</th>
        <td>${count(row.A)}</td><td>${count(row.B)}</td><td><strong>${count(row.crossings)}</strong></td></tr>`).join("")}</tbody>
    </table>`;
}

function log({events, simulated}, arrows) {
  if (!events.length) return "";
  const rows = events.slice(0, MAX_ROWS).map(e => `<tr>
    <td>${clock(e.timeUs)}<small>Sample ${count(e.seq + 1)}</small></td>
    <td>${escape(e.label)}<small>Track ${escape(e.trackId)}</small></td>
    <td><strong class="${e.direction === "A" ? "a" : "b"}">${e.direction} ${arrows[e.direction]}</strong></td>
    <td>${percent(e.x)}, ${percent(e.y)}</td>
    ${simulated ? "" : `<td>${percent(e.confidence)}</td>`}
  </tr>`).join("");
  const note = events.length > MAX_ROWS
    ? `Showing the first ${MAX_ROWS} of ${count(events.length)} crossings. Export CSV or JSON in Motion Lab for the full list.`
    : "Times are relative to the source. Positions run from the top left as a percentage of frame width and height.";
  return `<section class="log">
    <h2>Crossing log</h2><p>${note}</p>
    <table aria-label="Crossings in time order">
      <thead><tr><th>Time</th><th>Object</th><th>Side</th><th>X, Y</th>${simulated ? "" : "<th>Score</th>"}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </section>`;
}

export function motionReport(data) {
  const report = summarize(data);
  const {name, sourceKind, simulated, settings, range, coverage, totals} = report;
  const arrows = directionArrows(settings);
  const [badge, caveat] = {
    junction:["Simulated scene", "The simulator supplies known object positions. The tracker links them across samples."],
    "simulated-detector":["Simulated detector", "This video uses synthetic detections. The counts illustrate how the tracker works."],
    "camera-pan":["Camera pan", "In this example the objects are stationary. The camera pan moves them across the gate on screen."],
    video:["Tracked estimates", "Camera motion, missed detections and track changes can alter these estimates. Check important moments against the video."],
  }[sourceKind];
  const share = coverage.fraction >= .995 && coverage.fraction < 1 ? "&gt;99%" :
    coverage.fraction > 0 && coverage.fraction < .005 ? "&lt;1%" : percent(coverage.fraction);
  const {a, b} = settings.gate;
  const point = p => "(" + percent(p.x) + ", " + percent(p.y) + ")";
  const filter = escape(settings.label || "All classes") + (simulated ? "" : " · " + percent(settings.confidence) + " minimum score");
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'">
<title>Motion Lab · ${escape(name)}</title>
<style>${styles}</style></head>
<body><header class="spread">
  <div class="brand"><svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#c7f85d"/>
    <path d="M7 11H24L20 7M25 21H8L12 25" fill="none" stroke="#121b1e" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>Motion Lab</div><span class="badge">${badge}</span>
</header>
<main>
  <div class="title"><h1>Gate crossings</h1><p><bdi>${escape(name)}</bdi> · ${clock(range.startUs)} – ${clock(range.endExclusiveUs)} · ${filter}</p></div>
  <dl>
    <div><dt>Total crossings</dt><dd>${count(totals.crossings)}</dd></div>
    <div><dt class="a">Direction A ${arrows.A}</dt><dd>${count(totals.A)}</dd></div>
    <div><dt class="b">Direction B ${arrows.B}</dt><dd>${count(totals.B)}</dd></div>
    <div><dt>Usable samples</dt><dd>${share} <small>${count(coverage.usable)} / ${count(coverage.total)}</small></dd></div>
  </dl>
  <div class="overview">
    <section><div class="spread"><h2>Track map</h2><span class="key">Counting gate</span></div>${routeMap(report, data.analysis.tracks)}</section>
    <section><h2>Direction by class</h2>${breakdown(report)}
      <p>Each pass across the gate counts, including return trips. Tracks follow the center of each box.</p>
      <p>${caveat}</p>
    </section>
  </div>
  ${histogram(report, data.run.observations)}
  <div class="settings">
    <span>${settings.width} × ${settings.height} · ${settings.fps} samples/s</span>
    <span>Gate from ${point(a)} to ${point(b)}</span>
  </div>
  ${log(report, arrows)}
</main>
<footer class="spread"><b>Realtime Detection</b><span>Motion Lab · Offline report</span></footer>
</body></html>`;
}

const styles = `
:root{--a:#007365;--b:#6546b7;--line-A:#49e2c2;--line-B:#bca6ff;--line-both:#cdd6dc;--hair:#d9dfdf;--ink:#131d21;--muted:#526269}
*{box-sizing:border-box}
body{margin:0 auto;padding:32px clamp(16px,4vw,48px);max-width:1140px;color:var(--ink);background:#fdfefb;font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
h1,h2,p,figure,dl,dd{margin:0}
h1,h2,dd,.brand{font-weight:680;line-height:1.12;letter-spacing:-.04em}
h1{font-size:clamp(36px,5vw,64px);letter-spacing:-.055em}
h2{font-size:21px;letter-spacing:-.03em}
p,figcaption,small,.axis,.settings,footer,.key{color:var(--muted)}
.spread,.settings,.axis,.brand{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.brand{justify-content:start;font-size:22px}
.badge,.key,dt{font-size:13px;font-weight:660}
.badge{border:1px solid #a9b6ac;border-radius:20px;padding:4px 12px}
.title{margin:38px 0 24px}
.title p{margin-top:10px}
dl{display:grid;grid-template-columns:repeat(3,1fr) 1.25fr;gap:20px;padding:20px 0;border-block:1px solid var(--ink)}
dd{font-size:clamp(30px,4vw,44px);margin-top:5px}
dd small{font-size:14px;letter-spacing:0;font-weight:500;white-space:nowrap}
.a{color:var(--a)}.b{color:var(--b)}
.overview{display:grid;grid-template-columns:1.35fr 1fr;gap:36px;align-items:start;margin:30px 0}
.key::before{content:"";display:inline-block;width:24px;margin:0 6px 3px 0;border-top:3px dashed #739b1f}
.map{display:block;width:100%;border-radius:12px;margin:16px 0 8px}
figcaption,.axis,.settings,footer{font-size:13px}
.split{height:9px;border-radius:6px;overflow:hidden;background:var(--b);margin:20px 0 10px}
.split i{display:block;background:var(--a);height:100%}
table{width:100%;border-collapse:collapse;text-align:right;font-size:14px}
th,td{padding:8px 0 8px 8px;border-bottom:1px solid var(--hair)}
th:first-child,td:first-child,.log :is(th,td):nth-child(2){text-align:left}
th:first-child,td:first-child{padding-left:0}
thead th{color:var(--muted);font-weight:600;font-size:13px}
section p{font-size:14px;margin-top:14px}
.timeline{border-top:1px solid var(--hair);padding-top:22px}
.timeline strong{font-size:14px}
.plot{display:grid;grid-template-columns:20px 1fr;align-items:center;margin:18px 0 5px}
.plot svg{width:100%;height:100px}
.plot b{display:block;line-height:50px}
.axis{margin-left:20px;font-size:12px}
.settings{margin-top:20px;padding:14px 16px;border-radius:8px;background:#eef2eb;color:#344043}
.log{margin:34px 0 0}
.log p{margin:8px 0 12px}
.log small{display:block;font-size:12px}
footer{margin-top:32px;padding-top:12px;border-top:1px solid var(--ink)}
@media screen and (max-width:740px){
  body{padding-top:20px}
  .brand{font-size:19px}.badge{font-size:12px;padding-inline:9px}
  .title{margin:28px 0 18px}
  dl{grid-template-columns:repeat(2,1fr);gap:16px}
  .overview{grid-template-columns:100%;gap:24px}
  .axis span:nth-child(2){order:3;width:100%;text-align:center}
  .log table,.log thead th{font-size:12px}
  .log td,.log th{padding-left:4px}
  .log small{font-size:11px}
  .settings{display:grid;gap:3px;font-size:12px}
}
@page{margin:13mm}
@media print{
  body{padding:0;background:white;font-size:10pt;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  .brand{font-size:15pt}.title{margin:6mm 0 4mm}h1{font-size:28pt}
  h2{font-size:14pt;break-after:avoid}dd{font-size:22pt}
  dl{padding:3mm 0;gap:4mm;break-inside:avoid}
  .overview{gap:6mm;margin:6mm 0}
  .overview:has(tr:nth-child(n+8)){display:block}
  .overview:has(tr:nth-child(n+8)) figure{width:70%;margin:0 auto 5mm}
  .map{margin:3mm 0 2mm}.split{margin:3mm 0 1mm}
  table,thead th,section p,.timeline strong{font-size:9pt}
  section p{margin-top:3mm}th,td{padding:1.5mm}
  figure,.timeline,.settings,tr{break-inside:avoid}
  .timeline{padding-top:4mm}.plot{margin:3mm 0 1mm}
  figcaption,.axis,.settings,footer,.key,dt,dd small,.log small{font-size:8pt}
  .settings{margin-top:4mm;padding:3mm}
  .log{break-before:page;margin-top:0}
  .log td small{font-size:8pt}
}`;
