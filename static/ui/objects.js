import { h, downloadBlob, fileStamp } from "../core/dom.js";
import { createTour } from "./tour.js";
import { colorForLabel, letterbox } from "../overlay.js";

// Simple line pictograms. Keep a generic box for any class without a dedicated icon.
const icons = {
  car: "M4 11l2-5h12l2 5M3 11h18v7H3zM5 18v2m14-2v2M6 14h2m8 0h2",
  person: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
  dog: "M7 5a1.5 2 0 1 0 3 0 1.5 2 0 1 0-3 0Zm7 0a1.5 2 0 1 0 3 0 1.5 2 0 1 0-3 0ZM2 10a1.5 2 0 1 0 3 0 1.5 2 0 1 0-3 0Zm17 0a1.5 2 0 1 0 3 0 1.5 2 0 1 0-3 0ZM5 18c0-2 4-8 7-8s7 6 7 8c0 5-5 1-7 1s-7 4-7-1Z",
  cup: "M3 8h14v6a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6ZM17 9h2a3 3 0 0 1 0 6h-2M6 3v2m4-2v2m4-2v2",
  laptop: "M4 17V5h16v12M2 17h20l-1 3H3z",
  bottle: "M10 3h4v5l2 3v10H8V11l2-3zM8 13h8m-8 5h8",
  object: "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5m-9 5v10",
};

function pictogram(label) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", Object.hasOwn(icons, label) ? icons[label] : icons.object);
  svg.append(path);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

// Detector coordinates may be fractional, extend past a frame, or refer to a
// smaller inference canvas. Always export only pixels present in the source.
export function pixelBox(box, frame, width, height) {
  if (!box || !(frame.width > 0 && frame.height > 0 && box.width > 0 && box.height > 0)) return null;
  const x = Math.max(0, Math.floor(box.x * width / frame.width));
  const y = Math.max(0, Math.floor(box.y * height / frame.height));
  const right = Math.min(width, Math.ceil((box.x + box.width) * width / frame.width));
  const bottom = Math.min(height, Math.ceil((box.y + box.height) * height / frame.height));
  if (!(x < right && y < bottom)) return null;
  return { x, y, width:right - x, height:bottom - y };
}

export function hitDetection(items, x, y) {
  // A cup should remain selectable even inside a larger dining table.
  let found = null;
  for (const item of items) {
    const b = item.box;
    if (x < b.x || y < b.y || x >= b.x + b.width || y >= b.y + b.height) continue;
    if (!found || b.width * b.height < found.box.width * found.box.height) found = item;
  }
  return found;
}

function crop(source, box, edge = Infinity) {
  const scale = Math.min(1, edge / Math.max(box.width, box.height));
  const width = Math.max(1, Math.round(box.width * scale));
  const height = Math.max(1, Math.round(box.height * scale));
  const canvas = h("canvas", { width, height, "aria-hidden":"true" });
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, width, height);
  return canvas;
}

function stroke(d) {
  const node = pictogram("object");
  node.firstChild.setAttribute("d", d);
  return node;
}

const pinIcon = () => stroke("M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z");
const saveIcon = () => stroke("M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4");

function row(item, thumbnail, select, pin) {
  const { label, confidence, track_id } = item;
  const score = Math.round(confidence * 100) + "%";
  const content = h(select ? "button" : "div",
    select ? { class:"object-row", type:"button", "aria-pressed":"false", onClick:select } : { class:"object-row" },
    h("span", { class:"object-icon" }, thumbnail || pictogram(label)),
    h("span", { class:"object-name" }, label, track_id != null ? h("span", { class:"track" }, " #" + track_id) : null),
    h("span", { class:"score num" }, score),
    h("span", { class:"meter", "aria-hidden":"true" }, h("i", { style:{width:score} })),
  );
  return h("li", {style:{"--swatch":colorForLabel(label)}}, content,
    pin && h("button", { class:"pin-object icon-button", type:"button", title:"Pin " + label + " to collection",
      "aria-label":"Pin " + label + " to collection", onClick:pin }, pinIcon()));
}

// Only stable, unmasked stills receive a source. Never sample a moving frame
// with coordinates from an earlier detection, or recover raw pixels under a mask.
export function createObjects({ stage, list, detail, jump, scale, collection, repaint, canInspect, reveal }) {
  const tour = createTour({pin});
  let frame = null;
  let items = [];
  let selected = null;
  let hovered = null;

  function highlight() {
    const active = hovered || selected;
    for (const [index, el] of [...list.children].entries()) {
      el.firstChild.setAttribute("aria-pressed", String(items[index] === selected));
      el.classList.toggle("highlighted", items[index] === active);
    }
    repaint();
  }

  function pin(item) {
    if (!frame || !canInspect()) return;
    const box = frame.boxes.get(item);
    if (box) return collection.add({ canvas:crop(frame.source, box, 1280), source:frame.title, box,
      label:item.label, confidence:item.confidence });
  }

  function resetDetail() {
    selected = hovered = null;
    stage.classList.remove("can-inspect");
    detail.hidden = jump.hidden = true;
    detail.replaceChildren();
  }

  function select(item, restore = false) {
    const previous = selected;
    resetDetail();
    if (restore && previous) list.children[items.indexOf(previous)]?.firstChild.focus({preventScroll:true});
    if (item && item !== previous && frame && canInspect()) {
      const box = frame.boxes.get(item);
      if (!box) return;
      selected = item;
      const image = crop(frame.source, box);
      const save = () => image.toBlob(blob => {
        if (blob && selected === item && canInspect()) downloadBlob(blob, item.label + "-" + fileStamp() + ".png");
      });
      const close = h("button", { class:"icon-button", type:"button", "aria-label":"Close detail",
        onClick:() => select(null, true) }, stroke("m6 6 12 12M6 18 18 6"));
      detail.replaceChildren(
        h("div", { class:"detail-head" }, h("strong", {}, item.label),
          h("span", {}, box.width + " × " + box.height + " px"), close),
        image,
        h("div", { class:"detail-actions" },
          h("button", { type:"button", class:"button", onClick:save }, saveIcon(), "Save crop"),
          h("button", { type:"button", class:"button button-primary", onClick:() => pin(item) }, pinIcon(), "Pin to collection")),
      );
      detail.hidden = jump.hidden = false;
      jump.textContent = "Inspect " + item.label + " ↗";
    }
    highlight();
  }

  jump.addEventListener("click", () => {
    reveal();
    detail.querySelector("button")?.focus({preventScroll:true});
    detail.scrollIntoView({block:"nearest"});
  });
  function hit(event) {
    const rect = stage.getBoundingClientRect();
    const fit = letterbox(rect.width, rect.height, frame.width, frame.height);
    return hitDetection(items, (event.clientX - rect.left - fit.x) / fit.scale,
      (event.clientY - rect.top - fit.y) / fit.scale);
  }
  function hover(item) {
    if (item === hovered) return;
    hovered = item;
    highlight();
  }
  stage.addEventListener("pointermove", event => {
    if (!frame || !canInspect() || event.pointerType !== "mouse") return;
    const target = hit(event);
    stage.classList.toggle("can-inspect", Boolean(target));
    hover(target);
  });
  stage.addEventListener("pointerleave", () => {
    stage.classList.remove("can-inspect");
    hover(null);
  });
  stage.addEventListener("click", event => {
    if (!frame || !canInspect() || event.target.closest("button")) return;
    const target = hit(event);
    if (target && !list.offsetParent) reveal();
    select(target);
  });

  function render(detections, still = null) {
    resetDetail();
    items = [...detections].sort((a, b) => b.confidence - a.confidence);
    frame = still && canInspect() ? { ...still, boxes:new Map() } : null;
    list.replaceChildren(...items.map(item => {
      if (!frame) return row(item);
      const src = frame.source;
      const box = pixelBox(item.box, frame, src.naturalWidth || src.width, src.naturalHeight || src.height);
      if (!box) return row(item);
      frame.boxes.set(item, box);
      const thumbnail = crop(src, box, 180);
      thumbnail.style.objectPosition = item.label === "person" ? "center top" : "center";
      const el = row(item, thumbnail, () => select(item), () => pin(item));
      el.addEventListener("pointerenter", event => {
        if (event.pointerType === "mouse") hover(item);
      });
      el.addEventListener("pointerleave", () => hover(null));
      return el;
    }));
    tour.setFrame(frame);
    // Little index marks show where the current objects fall along the threshold scale.
    scale.replaceChildren(...(still ? items : []).map(d => h("i", {
      title:d.label + " " + Math.round(d.confidence * 100) + "%",
      style:{ left:Math.min(100, Math.max(0, (d.confidence - .05) / .9 * 100)) + "%", background:colorForLabel(d.label) },
    })));
  }

  return {
    render,
    clear() { if (selected || hovered) select(null, detail.contains(document.activeElement)); },
    drawItems() {
      const active = hovered || selected;
      return active ? items.map(item => item === active ? item : { ...item, alpha:.17 }) : items;
    },
  };
}
