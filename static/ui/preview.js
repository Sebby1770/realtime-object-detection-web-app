import { h } from "../core/dom.js";
import { colorForLabel, drawOverlay, letterbox, snapshotComposite } from "../overlay.js";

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

export function detectionRow(detection, onSelect) {
  const { label, confidence, track_id } = detection;
  const score = Math.round(confidence * 100) + "%";
  const content = h(onSelect ? "button" : "div",
    onSelect ? { class:"object-row", type:"button", "aria-pressed":"false", onClick:onSelect } : { class:"object-row" },
    h("span", { class:"object-icon" }, pictogram(label)),
    h("span", { class:"object-name" }, label, track_id ? h("span", { class:"track" }, " #" + track_id) : null),
    h("span", { class:"score num" }, score),
    h("span", { class:"meter", "aria-hidden":"true" }, h("i", { style:{width:score} })),
  );
  return h("li", {style:{"--swatch":colorForLabel(label)}}, content);
}

// Prepared results never enter an active source, server queue or session history.
export function createPreview({ stage, image, overlay, list, count, note, getSettings, getBoxes, isIdle }) {
  let data, pending, selected, hovered;
  let items = [];

  function toggle(detection) {
    selected = selected === detection ? null : detection;
    hovered = null;
    paint();
  }

  function hit(event) {
    if (!data || !isIdle()) return null;
    const rect = stage.getBoundingClientRect();
    const fitted = letterbox(rect.width, rect.height, data.width, data.height);
    const x = (event.clientX - rect.left - fitted.x) / fitted.scale;
    const y = (event.clientY - rect.top - fitted.y) / fitted.scale;
    return items.find(({box}) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height);
  }

  stage.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse" || !isIdle()) return;
    const target = hit(event);
    if (hovered !== target) {
      hovered = target;
      stage.classList.toggle("can-inspect", Boolean(target));
      paint();
    }
  });
  stage.addEventListener("pointerleave", () => {
    stage.classList.remove("can-inspect");
    if (hovered) { hovered = null; paint(); }
  });
  stage.addEventListener("click", event => {
    if (data && isIdle()) toggle(hit(event));
  });
  list.addEventListener("keydown", event => {
    if (event.key === "Escape" && isIdle()) toggle(null);
  });

  function paint() {
    if (!isIdle() || !data) return;
    const active = hovered ?? selected;
    const options = getSettings();
    if (items.length) {
      const description = selected
        ? "Selected " + selected.label + " · Select again to clear"
        : "Saved sample detections · EfficientDet-Lite0";
      if (note.textContent !== description) note.textContent = description;
    }
    drawOverlay({
      stage, overlay, source:image, frameSize:data,
      items:active ? items.map(d => d === active ? d : {...d, alpha:0.18}) : items,
      privacyItems:data.detections,
      options:{...options, showBoxes:getBoxes()},
    });
    for (const [index, row] of [...list.children].entries()) {
      row.firstChild.setAttribute("aria-pressed", String(items[index] === selected));
      row.classList.toggle("highlighted", items[index] === active);
    }
  }

  function refresh() {
    if (!isIdle() || !data) return;
    const { confidence, selectedClasses } = getSettings();
    items = data.detections.filter(d => d.confidence >= confidence &&
      (!selectedClasses.length || selectedClasses.includes(d.label)));
    selected = hovered = null;
    count.textContent = items.length;
    list.replaceChildren(...items.map(detection => {
      const row = detectionRow(detection, () => toggle(detection));
      row.addEventListener("pointerenter", event => {
        if (event.pointerType !== "mouse") return;
        hovered = detection;
        paint();
      });
      row.addEventListener("pointerleave", () => { hovered = null; paint(); });
      return row;
    }));
    if (!items.length) note.textContent = "No sample objects match. Lower the threshold or clear the class filter.";
    paint();
  }

  async function load() {
    if (!pending) {
      pending = Promise.all([image.decode(), fetch(new URL("../samples/boulevard.json", import.meta.url))
        .then(response => response.json())]).then(([, sample]) => {
        if (sample.width !== image.naturalWidth || sample.height !== image.naturalHeight) {
          throw new Error("Preview dimensions changed");
        }
        data = sample;
      });
    }
    try {
      await pending;
      refresh();
    } catch {
      pending = null;
      note.textContent = "Sample preview unavailable. Open an image or run detection to start.";
    }
  }

  new ResizeObserver(paint).observe(stage);
  return {
    load, refresh, paint,
    get ready() { return Boolean(data); },
    snapshot() {
      if (!data) return;
      const rect = stage.getBoundingClientRect();
      const fit = letterbox(rect.width, rect.height, data.width, data.height);
      return snapshotComposite(image, overlay, rect.width, rect.height, fit);
    },
    report() {
      if (!data) return;
      return {
        schema_version:1, source:"Boulevard sample", prepared:true, sha256:data.sha256,
        engine:data.engine, confidence_threshold:getSettings().confidence,
        frame_width:data.width, frame_height:data.height, detections:items,
      };
    },
  };
}
