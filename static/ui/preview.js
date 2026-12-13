import { loadImage } from "../core/dom.js";
import { drawOverlay, letterbox, snapshotComposite } from "../overlay.js";

// The gallery never enters the live source, inference queue or session history.
// Commit the image and detections together, even when a user flips through scenes.
export function createPreview({ stage, image, overlay, count, note, title, size, objects,
  scenes, getSettings, getBoxes, isIdle }) {
  let data;
  let id = "boulevard";
  let items = [];

  function paint() {
    if (!isIdle() || !data) return;
    drawOverlay({
      stage, overlay, source:image, frameSize:data, items:objects.drawItems(),
      privacyItems:data.detections, options:{...getSettings(), showBoxes:getBoxes(), accentCorners:true},
    });
  }

  function refresh() {
    if (!isIdle() || !data) return;
    const { confidence, selectedClasses } = getSettings();
    items = data.detections.filter(d => d.confidence >= confidence &&
      (!selectedClasses.length || selectedClasses.includes(d.label)));
    count.textContent = items.length;
    objects.render(items, {source:image, title:scenes[id].label, width:data.width, height:data.height});
    note.textContent = items.length ? "Saved detections · EfficientDet-Lite0" :
      "No matches. Lower the threshold or clear the class filter.";
    paint();
  }

  async function load(next, current) {
    if (!data || next !== id) {
      const scene = scenes[next];
      const [photo, response] = await Promise.all([
        next === id ? image.decode().then(() => image) : loadImage(scene.src),
        fetch(scene.src.replace(/\.jpg$/, ".json")),
      ]);
      if (!response.ok) throw new Error("Sample predictions are unavailable.");
      const sample = await response.json();
      if (!current()) return;
      if (sample.width !== photo.naturalWidth || sample.height !== photo.naturalHeight) {
        throw new Error("Preview dimensions changed.");
      }
      if (photo !== image) {
        photo.id = "previewImage";
        photo.alt = scene.alt;
        image.replaceWith(photo);
        image = photo;
      }
      data = sample;
      id = next;
      title.textContent = scene.name;
      size.textContent = data.width + " × " + data.height;
    }
    stage.style.setProperty("--stage-ratio", data.width + " / " + data.height);
    refresh();
  }

  new ResizeObserver(paint).observe(stage);
  return {
    load, refresh, paint,
    get id() { return id; },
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
        schema_version:1, source:scenes[id].label, prepared:true, sha256:data.sha256,
        engine:data.engine, confidence_threshold:getSettings().confidence,
        frame_width:data.width, frame_height:data.height, detections:items,
      };
    },
  };
}
