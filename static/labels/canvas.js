import { colorForLabel, inkFor } from "../colors.js";
import { mapBox, placeTag } from "../overlay.js";
import { drawnBox, editBox, gripAt, grips, itemAt, nativePoint, viewport } from "./geometry.js";

const accent = "#c3f45a";
const center = ({width, height}) => ({x:width / 2, y:height / 2});
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a, b) => ({x:(a.x + b.x) / 2, y:(a.y + b.y) / 2});

function outline(ctx, box, color, strong, fill) {
  const {x, y, width, height} = box;
  if (fill) {
    ctx.fillStyle = color + "21";
    ctx.fillRect(x, y, width, height);
  }
  ctx.strokeStyle = "#0007";
  ctx.lineWidth = strong ? 4 : 3;
  ctx.strokeRect(x, y, width, height);
  ctx.strokeStyle = color;
  ctx.lineWidth = strong ? 2.5 : 1.5;
  ctx.strokeRect(x, y, width, height);
}

function drawGrips(ctx, box, color) {
  for (const {x, y} of grips(box)) {
    ctx.fillStyle = "#0c1015";
    ctx.fillRect(x - 5, y - 5, 10, 10);
    ctx.fillStyle = "#fff";
    ctx.fillRect(x - 4, y - 4, 8, 8);
    ctx.fillStyle = color;
    ctx.fillRect(x - 2, y - 2, 4, 4);
  }
}

function tag(ctx, box, color, text) {
  const {x, y, width, height} = box;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 4);
  ctx.fill();
  ctx.textBaseline = "middle";
  ctx.fillStyle = inkFor(color);
  ctx.fillText(text, x + 7, y + height / 2, width - 14);
}

function fitCaption(ctx, label, limit) {
  if (ctx.measureText(label).width <= limit) return label;
  // Preserve the font size on narrow screens. The inspector has the full name.
  const chars = Array.from(label);
  let low = 0, high = chars.length;
  while (low + 1 < high) {
    const mid = Math.floor((low + high) / 2);
    if (ctx.measureText(chars.slice(0, mid).join("") + "…").width > limit) high = mid;
    else low = mid;
  }
  return chars.slice(0, low).join("") + "…";
}

function drawGuides(ctx, screen, point, box) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, point.y);
  ctx.lineTo(screen.width, point.y);
  ctx.moveTo(point.x, 0);
  ctx.lineTo(point.x, screen.height);
  ctx.strokeStyle = "#10131699";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1;
  ctx.stroke();
  if (box) {
    const text = Math.round(box.width) + " × " + Math.round(box.height) + " px";
    ctx.font = "600 12px ui-monospace, monospace";
    const width = Math.ceil(ctx.measureText(text).width) + 14;
    const x = Math.max(0, Math.min(point.x + 12, screen.width - width));
    const y = Math.max(0, Math.min(point.y - 38, screen.height - 22));
    tag(ctx, {x, y, width, height:22}, "#101316", text);
  }
  ctx.restore();
}

// Only the current frame and in-progress gesture are owned by the canvas.
// Source-pixel boxes reach history through create/change on pointer release.
export function createLabelCanvas(canvas, {select, create, change, zoomed}) {
  const ctx = canvas.getContext("2d");
  const events = new AbortController();
  const points = new Map();
  const originalTouch = canvas.style.touchAction;
  const originalCursor = canvas.style.cursor;
  canvas.style.touchAction = "none";
  let frame, screen, view, gesture, pointer, hover, drawRequest;
  let captions = [];

  function paint() {
    drawRequest = null;
    if (!frame || !view) return;
    ctx.clearRect(0, 0, screen.width, screen.height);
    ctx.drawImage(frame.image, view.x, view.y, view.width, view.height);
    const placed = [];
    let selection;
    captions = [];
    for (const item of frame.items) {
      const selected = item.id === frame.selected;
      const proposal = gesture && item.id === gesture.id ? gesture.proposal : null;
      const box = mapBox(proposal ?? item.box, view);
      if (box.x + box.width < 0 || box.y + box.height < 0 || box.x > screen.width || box.y > screen.height) continue;
      const color = colorForLabel(item.label);
      const entry = {id:item.id, label:item.label, color, box};
      if (selected) selection = entry;
      else {
        outline(ctx, box, color, item.id === hover, item.id === hover);
        placed.push(entry);
      }
    }
    if (selection) {
      outline(ctx, selection.box, selection.color, true, true);
      placed.unshift(selection);
    }
    if (frame.labels && screen.width > 48 && screen.height > 32) {
      const compact = screen.width < 520;
      ctx.font = compact ? '600 11px "Saira", system-ui' : '600 13px "Saira", system-ui';
      const bounds = {x:0, y:0, ...screen};
      const height = compact ? 19 : 23;
      const occupied = [];
      for (const {id, label, box, color} of placed) {
        const text = fitCaption(ctx, label, Math.min(176, screen.width - 18));
        const width = Math.ceil(ctx.measureText(text).width) + 14;
        const position = {x:box.x + 1, y:Math.max(3, box.y - 4)};
        const slot = placeTag(width, height, position, bounds, occupied);
        slot.y = Math.min(slot.y, screen.height - height - 2);
        // At high density leave crowded labels to the inspector. The active
        // selection claims its slot first and always stays legible.
        if (occupied.some(r => slot.x < r.x + r.width && slot.x + width > r.x &&
          slot.y < r.y + r.height && slot.y + height > r.y)) continue;
        occupied.push(slot);
        captions.push({id, box:slot});
        tag(ctx, slot, color, text);
      }
    }
    if (selection && frame.tool === "select") drawGrips(ctx, selection.box, selection.color);
    if (gesture?.mode === "draw" && gesture.proposal) outline(ctx, mapBox(gesture.proposal, view), accent, true, true);
    if (pointer && (gesture?.mode === "draw" || (!gesture && frame.tool === "draw") ||
      (gesture?.proposal && gesture.mode !== "move"))) drawGuides(ctx, screen, pointer, gesture?.proposal);
  }

  function schedule() {
    drawRequest ??= requestAnimationFrame(paint);
  }

  function hit(point, touch) {
    const active = frame.items.find(item => item.id === frame.selected);
    const grip = active && gripAt(mapBox(active.box, view), point, touch ? 16 : 9);
    if (grip) return {item:active, grip};
    const caption = itemAt(captions, point);
    const item = caption ? frame.items.find(item => item.id === caption.id) : itemAt(frame.items, nativePoint(view, point));
    return {item, grip:item ? "move" : null};
  }

  function cursor(point) {
    const target = point && frame?.tool === "select" && !gesture && view ? hit(point, false) : null;
    const next = target?.item?.id;
    if (next !== hover || frame?.tool === "draw") schedule();
    hover = next;
    const mode = gesture?.mode ?? target?.grip ?? frame?.tool;
    if (mode === "pan" || mode === "pinch") canvas.style.cursor = gesture ? "grabbing" : "grab";
    else if (mode === "draw") canvas.style.cursor = "crosshair";
    else if (mode === "move") canvas.style.cursor = "move";
    else if (target?.grip || gesture) canvas.style.cursor = mode + "-resize";
    else canvas.style.cursor = "default";
  }

  function setView(next) {
    const old = view?.zoom;
    view = next;
    if (next.zoom !== old) zoomed(next.zoom);
    schedule();
  }

  function local(event) {
    const {left, top} = canvas.getBoundingClientRect();
    return {x:event.clientX - left, y:event.clientY - top};
  }

  function down(event) {
    if (!view || event.button > 1 || points.size > 1) return;
    if (gesture && (event.pointerType !== "touch" || !gesture.touch)) return;
    const point = local(event);
    canvas.setPointerCapture(event.pointerId);
    points.set(event.pointerId, point);
    if (points.size === 2) {
      // A second touch turns a provisional edit into a two-finger gesture.
      const [a, b] = points.values();
      gesture = {mode:"pinch", view, start:midpoint(a, b), span:Math.max(1, distance(a, b))};
    } else {
      const touch = event.pointerType === "touch";
      const mode = event.button === 1 ? "pan" : frame.tool;
      const {item, grip} = mode === "select" ? hit(point, touch) : {};
      gesture = {mode:grip || mode, id:item?.id, box:item?.box, touch, start:point, view};
      if (mode === "select") {
        if (!item) gesture.mode = "pan";
        if (frame.selected !== (item?.id ?? null)) select(item?.id ?? null);
      }
    }
    pointer = point;
    cursor(null);
    schedule();
  }

  function move(event) {
    if (!view || (gesture && !points.has(event.pointerId))) return;
    pointer = local(event);
    if (!gesture) return cursor(pointer);
    points.set(event.pointerId, pointer);
    const {mode, start, view:initial, box} = gesture;
    if (mode === "pan" || mode === "pinch") {
      const [a, b] = points.values();
      const zoom = b ? initial.zoom * distance(a, b) / gesture.span : initial.zoom;
      setView(viewport(frame, screen, zoom, nativePoint(initial, start), b ? midpoint(a, b) : a));
    } else {
      // Guard against small involuntary movement when tapping to select.
      const threshold = gesture.touch ? 4 : 2;
      const from = nativePoint(initial, start);
      const to = nativePoint(initial, pointer);
      if (distance(start, pointer) < threshold) gesture.proposal = null;
      else if (mode === "draw") gesture.proposal = drawnBox(frame, from, to);
      else gesture.proposal = editBox(frame, box, mode, to.x - from.x, to.y - from.y);
      schedule();
    }
  }

  function cancel() {
    if (!gesture) return false;
    gesture = null;
    for (const id of points.keys()) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    }
    points.clear();
    pointer = null;
    cursor(null);
    schedule();
    return true;
  }

  function finish(event) {
    if (!points.has(event.pointerId)) return;
    move(event);
    const {mode, box, proposal, id} = gesture;
    cancel();
    if (!proposal) return;
    if (mode === "draw") create(proposal);
    else if (Object.keys(proposal).some(key => proposal[key] !== box[key])) change(id, proposal);
  }

  function zoom(factor, point = screen && center(screen)) {
    if (!view || !Number.isFinite(factor) || factor <= 0) return;
    cancel();
    setView(viewport(frame, screen, view.zoom * factor, nativePoint(view, point), point));
  }

  function onWheel(event) {
    if (!view) return;
    event.preventDefault();
    if (gesture) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? screen.height : 1;
    const delta = Math.max(-240, Math.min(240, event.deltaY * unit));
    zoom(Math.exp(-delta * (event.ctrlKey ? .012 : .003)), local(event));
  }

  function layout() {
    if (!frame) return;
    const {width, height} = canvas.getBoundingClientRect();
    if (!width || !height) return;
    if (width !== screen?.width || height !== screen?.height) cancel();
    const anchor = view && nativePoint(view, center(screen));
    screen = {width, height};
    // Cap the backing store for very large or high-DPR displays.
    const ratio = Math.min(devicePixelRatio || 1, 8192 / width, 8192 / height, Math.sqrt(16e6 / (width * height)));
    const w = Math.max(1, Math.round(width * ratio));
    const h = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
    setView(viewport(frame, screen, view?.zoom, anchor));
  }

  function render(next) {
    if (events.signal.aborted) return;
    if (next.image !== frame?.image || next.width !== frame?.width || next.height !== frame?.height) {
      cancel();
      hover = pointer = view = null;
      captions = [];
    }
    if (gesture && next.tool !== frame?.tool) cancel();
    if (gesture?.id) {
      // An undo or keyboard edit during a drag must win over that stale gesture.
      const item = next.items.find(item => item.id === gesture.id);
      if (next.selected !== gesture.id || !item || Object.keys(gesture.box).some(k => gesture.box[k] !== item.box[k])) cancel();
    }
    frame = next;
    layout();
    cursor(pointer);
  }

  function fit() {
    if (!view) return;
    cancel();
    setView(viewport(frame, screen));
  }

  const observer = new ResizeObserver(layout);
  observer.observe(canvas);
  const listen = (type, fn) => canvas.addEventListener(type, fn, {signal:events.signal, passive:false});
  listen("pointerdown", down);
  listen("pointermove", move);
  listen("pointerup", finish);
  listen("pointerleave", () => { if (!gesture) { pointer = null; cursor(null); } });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    listen(type, event => { if (points.has(event.pointerId)) cancel(); });
  }
  listen("wheel", onWheel);
  window.addEventListener("blur", cancel, {signal:events.signal});
  window.addEventListener("resize", layout, {signal:events.signal});

  function dispose() {
    events.abort();
    observer.disconnect();
    cancel();
    cancelAnimationFrame(drawRequest);
    canvas.style.touchAction = originalTouch;
    canvas.style.cursor = originalCursor;
    frame = view = screen = pointer = null;
    captions = [];
    canvas.width = canvas.height = 1;
  }

  return {render, fit, zoom, cancel, dispose};
}
