import { clamp, directionsFor, selectRange, timelineBins } from "./settings.js";
import { isUsableSample } from "./analysis.js";

const A = "#4ff0cf", B = "#b59aff", lime = "#ceff70", ink = "#10171b";

export function drawTimeline(canvas, events, run) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const columns = Math.max(1, Math.floor(w / 6));
  const step = w / columns;
  const bins = timelineBins(events, run.total, columns);
  const peak = Math.max(1, ...bins.map(b => Math.max(b.A, b.B)));
  const baseline = h / 2;
  ctx.fillStyle = "#ffffff18";
  ctx.fillRect(0, baseline, w, 1);
  for (let i = 0; i < run.total; i++) {
    if (isUsableSample(run.observations[i])) continue;
    ctx.fillStyle = "#ffb9723b";
    ctx.fillRect(w * i / run.total, 0, w / run.total, h);
  }
  bins.forEach((bin, i) => {
    const x = i * step + 1;
    ctx.fillStyle = "#ffffff24";
    ctx.fillRect(x, baseline - 2, 1, 5);
    for (const dir of ["A", "B"]) {
      if (!bin[dir]) continue;
      ctx.fillStyle = dir === "A" ? A : B;
      const size = 5 + bin[dir] / peak * (baseline - 9);
      ctx.fillRect(x, dir === "A" ? baseline - size : baseline + 1, step - 2, size);
    }
  });
}

// Build a small occupancy raster once per selection, not once per paint.
// Log scaling keeps less travelled routes visible beside long stationary stops.
function density(tracks, start, end, ratio) {
  const canvas = document.createElement("canvas");
  const w = canvas.width = Math.max(1, Math.round(Math.min(280, 200 * ratio)));
  const h = canvas.height = Math.max(1, Math.min(1280, Math.round(w / ratio)));
  const ctx = canvas.getContext("2d");
  const bins = new Float32Array(w * h);
  for (const t of tracks) for (const p of t.points) {
    if (p.seq >= start && p.seq <= end) bins[Math.min(h - 1, Math.floor(p.y * h)) * w + Math.min(w - 1, Math.floor(p.x * w))]++;
  }
  const field = new Float32Array(bins.length);
  let peak = 0;
  const r = 6;
  for (let i = 0; i < bins.length; i++) {
    if (!bins[i]) continue;
    const x = i % w, y = Math.floor(i / w);
    for (let u = Math.max(0, x - r); u <= Math.min(w - 1, x + r); u++) {
      for (let v = Math.max(0, y - r); v <= Math.min(h - 1, y + r); v++) {
        const f = Math.max(0, 1 - ((u-x)**2 + (v-y)**2) / (r*r));
        const value = field[v*w + u] += bins[i] * f*f;
        peak = Math.max(peak, value);
      }
    }
  }
  const stops = [[44,60,209],[40,165,255],[52,243,206],[241,251,118],[255,135,38],[255,67,93]];
  const pixels = ctx.createImageData(w,h);
  for (let i = 0; i < field.length && peak; i++) {
    if (!field[i]) continue;
    const v = Math.log1p(field[i]) / Math.log1p(peak);
    const n = v * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(n));
    for (let j = 0; j < 3; j++) pixels.data[i*4+j] = stops[k][j] + (stops[k+1][j] - stops[k][j]) * (n-k);
    pixels.data[i*4+3] = Math.min(172, 330 * v);
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

function line(ctx, points, w, h, color, weight, start, end) {
  ctx.beginPath();
  let n = 0;
  for (const p of points) {
    if (p.seq < start || p.seq > end) continue;
    ctx.lineTo(p.x*w, p.y*h);
    n++;
  }
  if (n < 2) return;
  ctx.lineWidth = weight;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function pill(ctx, text, x, y, color, font) {
  ctx.font = "bold " + font + "px system-ui";
  const width = ctx.measureText(text).width + font * 1.15;
  const height = font * 1.7;
  const left = clamp(x - width / 2, 3, ctx.canvas.width - width - 3);
  const top = clamp(y - height / 2, 3, ctx.canvas.height - height - 3);
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, font * .4);
  ctx.fillStyle = ink;
  ctx.fill();
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(text, left + font * .56, top + height * .48);
}

function gateOverlay(ctx, {a,b}, w,h, unit) {
  const x = w*a.x, y = h*a.y, u = w*b.x, v = h*b.y;
  const length = Math.hypot(u-x,v-y);
  if (!length) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x,y);
  ctx.lineTo(u,v);
  ctx.lineWidth = 6 * unit;
  ctx.strokeStyle = "#121923bc";
  ctx.stroke();
  ctx.lineWidth = 3 * unit;
  ctx.strokeStyle = lime;
  ctx.setLineDash([10 * unit, 6 * unit]);
  ctx.stroke();
  ctx.restore();
  for (const sign of [1,-1]) {
    const dx = (y - v) * sign / length, dy = (u - x) * sign / length;
    const color = sign === 1 ? A : B;
    const mx = x + (u-x)*.5, my = y + (v-y)*.5;
    ctx.save();
    ctx.translate(mx,my);
    ctx.rotate(Math.atan2(dy,dx));
    ctx.scale(unit,unit);
    ctx.fillStyle = color;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(7,-3); ctx.lineTo(22,-3);ctx.lineTo(22,-9);ctx.lineTo(34,0);
    ctx.lineTo(22,9);ctx.lineTo(22,3);ctx.lineTo(7,3);
    ctx.closePath();ctx.stroke();ctx.fill();
    ctx.restore();
    pill(ctx, sign === 1 ? "A" : "B", mx + dx*52*unit, my + dy*52*unit, color, 17*unit);
  }
  for (const [cx,cy] of [[x,y], [u,v]]) {
    ctx.beginPath();ctx.arc(cx,cy,9*unit,0,2*Math.PI);
    ctx.fillStyle = ink;ctx.fill();ctx.strokeStyle = lime;ctx.lineWidth = 4*unit;ctx.stroke();
  }
}

export function createView(canvas, run, analysis) {
  const ctx = canvas.getContext("2d", {alpha:false});
  const ratio = run.width / run.height;
  const w = canvas.width = Math.max(1, Math.round(Math.min(1280, 1280 * ratio)));
  const h = canvas.height = Math.max(1, Math.min(1280, Math.round(w / ratio)));
  const frames = new Map();
  for (const track of analysis.tracks) {
    for (const point of track.points) {
      if (!frames.has(point.seq)) frames.set(point.seq, []);
      frames.get(point.seq).push({track,point});
    }
  }
  let map;
  let pulses;
  let events;
  let signature;
  const empty = [];
  const unit = Math.min(w,h) / 720;
  return function draw(media, data, t, focus, draft) {
    const {gate, seq, startSeq, endSeq, layer} = data;
    const items = frames.get(seq) || empty;
    const mobile = canvas.clientWidth < 550;
    const marker = Math.max(unit, Math.min(2.1, .61*w / Math.max(1,canvas.clientWidth)));
    if (events !== analysis.events) {
      events = analysis.events;
      pulses = new Map();
      for (const event of events) {
        if (!pulses.has(event.seq)) pulses.set(event.seq, []);
        pulses.get(event.seq).push(event);
      }
    }
    ctx.save();
    ctx.lineJoin = ctx.lineCap = "round";
    media.draw(ctx,t);
    ctx.fillStyle = layer === "tracks" ? "#05090f17" : layer === "paths" ? "#05090f92" : "#05090f5e";
    ctx.fillRect(0, 0, w, h);
    const key = layer === "density" ? [layer,startSeq,endSeq].join() :
      [layer,startSeq,endSeq,gate.a.x,gate.a.y,gate.b.x,gate.b.y].join();
    if (layer !== "tracks" && key !== signature) {
      signature = key;
      if (layer === "density") map = density(analysis.tracks, startSeq, endSeq, ratio);
      else {
        map = document.createElement("canvas");
        map.width = w; map.height = h;
        const paths = map.getContext("2d");
        paths.lineJoin = paths.lineCap = "round";
        const byTrack = directionsFor(selectRange(analysis.events, data));
        const colors = {A:A+"bc", B:B+"bc", both:"#e5ecffbd"};
        for (const track of analysis.tracks) {
          line(paths, track.points,w,h,colors[byTrack.get(track.id)] || "#c8d2e265",3*unit,startSeq,endSeq);
        }
      }
    }
    if (layer !== "tracks") ctx.drawImage(map, 0, 0, w, h);
    if (layer === "density") {
      const font = 14*marker;
      const left = Math.max(4, w - 12.4*font), top = h - 2.6*font;
      ctx.fillStyle = "#0c1017dd";
      ctx.beginPath();
      ctx.roundRect(left,top,11.8*font,2*font,.5*font);
      ctx.fill();
      ctx.font = "600 " + font + "px system-ui";
      ctx.fillStyle = "#ffffff";
      ctx.fillText("Low",left+.7*font,top+1.34*font);
      ctx.fillText("High",left+8.8*font,top+1.34*font);
      const scale = ctx.createLinearGradient(left+3.3*font,top,left+8.2*font,top);
      ["#2c3cd1","#28a5ff","#34f3ce","#f1fb76","#ff8726","#ff435d"].forEach((c,i) => scale.addColorStop(i/5,c));
      ctx.fillStyle = scale;
      ctx.fillRect(left+3.3*font,top+.78*font,4.9*font,.5*font);
    }
    if (layer === "tracks" || focus) {
      const scaleX = w / run.width, scaleY = h / run.height;
      for (const {track, point} of items) {
        const active = track.id === focus?.trackId;
        if (focus && !active) continue;
        const index = point.seq - track.points[0].seq;
        const next = track.points[index+1] || point;
        const fraction = data.source === "junction" ? clamp(t * run.fps - seq) : 0;
        const moveX = (next.x-point.x)*fraction*w, moveY = (next.y-point.y)*fraction*h;
        const box = point.box;
        const x = box.x * scaleX + moveX, y = box.y * scaleY + moveY;
        const bw = box.width * scaleX, bh = box.height * scaleY;
        const recent = track.points.slice(Math.max(0, index - run.fps * 1.4), index+1);
        const color = active ? (focus.direction === "A" ? A : B) : lime;
        line(ctx, active ? track.points : recent,w,h,"#071523a8",6*unit,startSeq,endSeq);
        line(ctx, active ? track.points : recent,w,h,color,3*unit,startSeq,endSeq);
        ctx.strokeStyle = "#0d1319af";ctx.lineWidth = 4*unit;ctx.strokeRect(x,y,bw,bh);
        ctx.strokeStyle = color;ctx.lineWidth = 2*unit;ctx.strokeRect(x,y,bw,bh);
        ctx.beginPath();ctx.arc(point.x*w+moveX,point.y*h+moveY,4*unit,0,Math.PI*2);ctx.fillStyle = color;ctx.fill();
        if (active || (!mobile && (items.length < 12 || bw > w*.05))) {
          pill(ctx, (active ? track.label + " " : "") + "#" + track.id,x+bw/2,y-12*marker,color,15*marker);
        }
      }
    }
    if (!draft) {
      // A brief pulse connects the current frame to its event on the timeline.
      for (let i = seq; i >= Math.max(startSeq, seq - Math.ceil(run.fps*.45)); i--) {
        if (i > endSeq) continue;
        const age = clamp((t - i/run.fps)/.45);
        for (const event of pulses.get(i) || empty) {
          if (focus && event !== focus) continue;
          ctx.save();
          ctx.globalAlpha = (1 - age) * .92;
          ctx.strokeStyle = event.direction === "A" ? A : B;
          ctx.lineWidth = 4*marker;
          ctx.beginPath();
          ctx.arc(event.x*w, event.y*h, (13+age*34)*marker, 0, Math.PI*2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    gateOverlay(ctx, draft || gate,w,h,marker);
    if (!isUsableSample(run.observations[seq])) pill(ctx,"Gap · no tracking",w/2,h*.85,"#ffbd69",20*marker);
    ctx.restore();
    return items.length;
  };
}
