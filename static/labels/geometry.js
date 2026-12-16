import { letterbox } from "../overlay.js";

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

export function nativePoint(view, point) {
  return {x:(point.x - view.x) / view.scale, y:(point.y - view.y) / view.scale};
}

// Compute a CSS-pixel viewport from an image-space anchor. Each axis either
// stays centred in the available space or covers the viewport completely.
export function viewport(frame, screen, zoom = 1, anchor, position) {
  zoom = clamp(zoom, 1, 12);
  const scale = letterbox(screen.width, screen.height, frame.width, frame.height).scale * zoom;
  const width = frame.width * scale;
  const height = frame.height * scale;
  const origin = (extent, space, pixel, target) => {
    if (extent <= space || pixel == null) return (space - extent) / 2;
    return clamp((target ?? space / 2) - pixel * scale, space - extent, 0);
  };
  return {
    x:origin(width, screen.width, anchor?.x, position?.x),
    y:origin(height, screen.height, anchor?.y, position?.y),
    width, height, scale, zoom,
  };
}

export function drawnBox(frame, start, end) {
  const axis = (a, b, end) => [a, b].map(n => clamp(Math.round(n), 0, end));
  const [x1, x2] = axis(start.x, end.x, frame.width);
  const [y1, y2] = axis(start.y, end.y, frame.height);
  if (x1 === x2 || y1 === y2) return null;
  return {x:Math.min(x1, x2), y:Math.min(y1, y2), width:Math.abs(x2 - x1), height:Math.abs(y2 - y1)};
}

// All deltas are relative to pointer-down. Preserve the opposite edge even
// when the original detection has fractional coordinates or a subpixel width.
function changeAxis(start, size, limit, delta, low, high, move) {
  const end = start + size;
  const min = Math.min(1, size);
  const offset = Math.round(delta);
  if (move) return [clamp(start + offset, 0, limit - size), size];
  if (low && offset) {
    const next = clamp(start + offset, 0, end - min);
    return [next, end - next];
  }
  if (high && offset) return [start, clamp(size + offset, min, limit - start)];
  return [start, size];
}

export function editBox(frame, box, grip, dx, dy) {
  const move = grip === "move";
  const [x, width] = changeAxis(box.x, box.width, frame.width, dx, grip.includes("w"), grip.includes("e"), move);
  const [y, height] = changeAxis(box.y, box.height, frame.height, dy, grip.includes("n"), grip.includes("s"), move);
  return {x, y, width, height};
}

export function grips({x, y, width, height}) {
  const right = x + width;
  const bottom = y + height;
  const points = [
    {x, y, grip:"nw"}, {x:right, y, grip:"ne"},
    {x, y:bottom, grip:"sw"}, {x:right, y:bottom, grip:"se"},
  ];
  if (width >= 36) points.push({x:x + width / 2, y, grip:"n"}, {x:x + width / 2, y:bottom, grip:"s"});
  if (height >= 36) points.push({x, y:y + height / 2, grip:"w"}, {x:right, y:y + height / 2, grip:"e"});
  return points;
}

export function gripAt(box, point, radius) {
  // Leave a draggable centre even on small boxes with overlapping hit targets.
  let nearest = Math.min(radius, Math.hypot(point.x - box.x - box.width / 2, point.y - box.y - box.height / 2));
  let found = null;
  for (const {x, y, grip} of grips(box)) {
    const distance = Math.hypot(point.x - x, point.y - y);
    if (distance < nearest) {
      nearest = distance;
      found = grip;
    }
  }
  return found;
}

// Prefer the smallest enclosed object when predictions overlap.
export function itemAt(items, point) {
  let target = null;
  for (const item of items) {
    const {x, y, width, height} = item.box;
    if (point.x < x || point.y < y || point.x > x + width || point.y > y + height) continue;
    if (!target || width * height < target.box.width * target.box.height) target = item;
  }
  return target;
}
