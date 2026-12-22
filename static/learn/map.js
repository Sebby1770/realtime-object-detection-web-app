import { projectFeatures } from "./projection.js";

function grid(ctx, w, h, origin, explained) {
  ctx.fillStyle = "#101418";
  ctx.fillRect(0, 0, w, h);
  const step = Math.max(18, Math.min(32, Math.round(w/20)));
  ctx.beginPath();
  for (let x = Math.round(origin.x) % step + .5; x < w; x += step) {
    ctx.moveTo(x,0); ctx.lineTo(x,h);
  }
  for (let y = Math.round(origin.y) % step + .5; y < h; y += step) {
    ctx.moveTo(0,y); ctx.lineTo(w,y);
  }
  ctx.strokeStyle = "#c5d7ef0d";
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(origin.x, 0); ctx.lineTo(origin.x, h);
  ctx.moveTo(0, origin.y); ctx.lineTo(w, origin.y);
  ctx.setLineDash([3,5]);
  ctx.strokeStyle = "#c5d7ef4d";
  ctx.stroke();
  ctx.setLineDash([]);
  if (w < 140 || h < 90) return;
  const pct = n => Number((n*100).toFixed(1)) + "%";
  ctx.font = '11px "SFMono-Regular", Consolas, monospace';
  ctx.fillStyle = "#aeb9c6";
  ctx.textAlign = "left";
  ctx.fillText("↑ PC2 · " + pct(explained[1]), 12, 17);
  ctx.textAlign = "right";
  ctx.fillText("PC1 · " + pct(explained[0]) + " →", w-12, h-10);
}

function mark(ctx, p, r) {
  ctx.beginPath();
  if (p.training) ctx.arc(p.left, p.top, r, 0, 2*Math.PI);
  else {
    const s = r * 1.45;
    ctx.moveTo(p.left,p.top-s);
    ctx.lineTo(p.left+s,p.top);
    ctx.lineTo(p.left,p.top+s);
    ctx.lineTo(p.left-s,p.top);
    ctx.closePath();
  }
}

function point(ctx, p, r, active) {
  const color = p.color;
  ctx.fillStyle = color;
  ctx.globalAlpha = active ? .26 : .095;
  mark(ctx, p, active ? 3*r : 1.8*r);
  ctx.fill();
  mark(ctx, p, r);
  ctx.globalAlpha = active ? 1 : .88;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = p.training ? 1.1 : 1.4;
  ctx.strokeStyle = p.training ? "#101418bf" : "#fff";
  ctx.stroke();
  if (active) {
    ctx.beginPath();
    ctx.arc(p.left, p.top, r*1.55+3, 0, Math.PI*2);
    ctx.strokeStyle = "#0d1014";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

function scale(values, start, end) {
  const min = Math.min(...values), max = Math.max(...values);
  if (max === min) return () => (start + end) / 2;
  return value => start + (value - min) * (end - start) / (max - min);
}

/** The parent supplies a CSS-sized canvas, class legend and sample inspector.
 * Only projected positions and labels survive fitting, never the embeddings. */
export function createFeatureMap(canvas, {onSelect, onHover} = {}) {
  const ctx = canvas.getContext("2d");
  let points = [], explained = [0,0], selected = null, hovered = null;
  let width = 0, height = 0, radius = 0, origin;

  function paint() {
    if (!points.length || !width || !height) return;
    grid(ctx, width, height, origin, explained);
    for (const p of points) {
      if (p !== selected && p !== hovered) point(ctx,p,radius,false);
    }
    if (selected && selected !== hovered) point(ctx,selected,radius+1,true);
    if (hovered) point(ctx,hovered,radius+1,true);
  }

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height || !points.length) return;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(width*ratio);
    canvas.height = Math.round(height*ratio);
    ctx.setTransform(canvas.width/width, 0, 0, canvas.height/height, 0, 0);
    radius = Math.max(2.6, Math.min(5, Math.sqrt(width*height/points.length) * .125));
    const padX = Math.min(24,width*.1), padY = Math.min(34,height*.22);
    // Fit all samples on screen without changing the training-only basis.
    const x = scale(points.map(p => p.x), padX, width-padX);
    const y = scale(points.map(p => p.y), height-padY, padY);
    for (const p of points) {
      p.left = x(p.x);
      p.top = y(p.y);
    }
    origin = {x:x(0),y:y(0)};
    paint();
  }
  const observer = new ResizeObserver(resize);

  function locate(e) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = (e.clientX-rect.left) * width/rect.width;
    const y = (e.clientY-rect.top) * height/rect.height;
    let nearest = null, distance = e.pointerType === "touch" ? 21 : 13;
    for (const p of points) {
      const d = Math.hypot(x-p.left,y-p.top);
      if (d < distance) { nearest = p; distance = d; }
    }
    return nearest;
  }

  function hover(p) {
    if (p === hovered) return;
    hovered = p;
    canvas.style.cursor = hovered ? "pointer" : "";
    paint();
    onHover?.(hovered?.id ?? null);
  }

  function select(id) {
    selected = points.find(p => p.id === id) ?? null;
    const index = selected ? points.indexOf(selected) + 1 : 0;
    canvas.setAttribute("aria-valuenow", String(index));
    const text = selected ? [selected.label, selected.training ? "training" : "held out",
      index + " of " + points.length].join(", ") : "No example selected";
    canvas.setAttribute("aria-valuetext", text);
    paint();
  }
  function choose(p) {
    if (!p) return;
    select(p.id);
    onSelect?.(p.id);
  }

  canvas.setAttribute("role", "slider");
  if (!canvas.hasAttribute("aria-label") && !canvas.hasAttribute("aria-labelledby")) {
    canvas.setAttribute("aria-label", "Feature map. Use arrow keys to inspect examples.");
  }
  canvas.setAttribute("aria-valuemin", "0");
  canvas.addEventListener("pointermove", e => { if (e.pointerType !== "touch") hover(locate(e)); });
  canvas.addEventListener("pointerleave", () => hover(null));
  canvas.addEventListener("click", e => choose(locate(e)));
  canvas.addEventListener("keydown", e => {
    if (!points.length || e.altKey || e.metaKey || e.ctrlKey) return;
    const i = points.indexOf(selected);
    const index = {
      ArrowUp:i+1, ArrowRight:i+1, ArrowDown:i-1, ArrowLeft:i-1,
      Home:0, End:points.length-1, PageUp:i+10, PageDown:i-10,
    }[e.key];
    if (!Number.isInteger(index)) return;
    e.preventDefault();
    e.stopPropagation();
    hover(null);
    choose(points[Math.max(0,Math.min(points.length-1,index))]);
  });

  function clear() {
    observer.disconnect();
    points = [];
    selected = null;
    hover(null);
    canvas.width = canvas.width;
    canvas.tabIndex = -1;
    canvas.setAttribute("aria-valuemax", "0");
    select(null);
  }
  clear();
  return {
    clear, select,
    setData(samples,trainIds,colors) {
      clear();
      const projection = projectFeatures(samples,trainIds);
      explained = projection.explained;
      points = projection.points.map((p,i) => ({
        ...p, label:samples[i].label, color:colors.get(samples[i].label) || "#e2e9f0",
      }));
      if (points.length) {
        canvas.tabIndex = 0;
        canvas.setAttribute("aria-valuemax", String(points.length));
        observer.observe(canvas);
        resize();
      }
      return {explained:explained.slice()};
    },
  };
}
