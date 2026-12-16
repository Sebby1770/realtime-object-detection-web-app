import { $, h } from "../core/dom.js";
import { loadGallery } from "../search/workspace.js";

// Each card represents one image. The weakest visible proposal is a starting
// point for inspection, never an automatic decision about the correct class.
function candidate(photo, previous, threshold) {
  const draft = previous?.engine === photo.engine ? previous : null;
  const options = draft?.predictions ?? photo.detections;
  const cutoff = draft?.threshold ?? threshold;
  const low = options.reduce((min, d) =>
    d.confidence >= cutoff && (!min || d.confidence < min.confidence) ? d : min, null);
  const item = draft?.items.find(box => box.id === low?.id) || draft?.items[0];
  return {photo, reviewed:draft?.reviewed, low, item, empty:draft && !draft.items.length};
}

function crop(photo, box) {
  const w = photo.width || photo.frame_width;
  const h = photo.height || photo.frame_height;
  if (!box || !w || !h) return {};
  const scale = Math.max(1 / w, 1 / h, .84 / Math.max(box.width, box.height));
  const origin = (offset, span, full) => Math.min(0, Math.max(1 - full * scale, .5 - (offset + span / 2) * scale));
  return {position:"absolute", width:w * scale * 100 + "%", maxWidth:"none", height:h * scale * 100 + "%",
    left:origin(box.x, box.width, w) * 100 + "%", top:origin(box.y, box.height, h) * 100 + "%"};
}

export function createQueue(studio, getSource, getThreshold) {
  const region = $("#labelQueue"), cards = $("#labelSuggestions");
  let pending, generation = 0, library;
  function open(id, scores) {
    if (region.hidden || $("#openLabels").disabled) return;
    const source = getSource();
    if (source.kind !== "gallery" && source.kind !== "batch") return;
    studio.open({...source, start:id, scores}, getThreshold());
  }
  async function render(token) {
    const source = getSource();
    if (source.kind !== "gallery" && source.kind !== "batch") return;
    let photos = source.photos;
    if (source.kind === "gallery") {
      library ??= loadGallery(source.scenes);
      photos = await library;
      if (photos.length !== Object.keys(source.scenes).length) {
        library = null;
        return;
      }
    }
    if (token !== generation || !photos.length) return;
    const entries = photos.map(photo => candidate(photo, studio.lookup(source.identity, photo.id), getThreshold()));
    const done = entries.filter(item => item.reviewed).length;
    const sorted = entries.sort((a, b) => Number(!!a.reviewed) - Number(!!b.reviewed) ||
      (a.low?.confidence ?? 0) - (b.low?.confidence ?? 0));
    const action = $("#labelSummary");
    action.textContent = done + " / " + entries.length + " reviewed" + (done ? " · Scorecard ↗" : " · Start ↗");
    action.onclick = () => open(sorted[0].photo.id, done > 0);
    cards.replaceChildren(...sorted.slice(0, 5).map(({photo, item, low, reviewed, empty}) => {
      const label = empty ? "No boxes" : item?.label || low?.label || "Check image";
      const changed = item && item.label !== low?.label;
      const score = reviewed ? "✓" : changed || empty ? "Edited" : low ? Math.round(low.confidence * 100) + "%" : "";
      const box = empty ? null : item?.box || low?.box;
      return h("button", {title:"Annotate " + photo.name, "aria-haspopup":"dialog",
        "aria-label":"Annotate " + photo.name + " · " + label + " " + score, onClick:() => open(photo.id, false)},
        h("span", {class:"label-crop"}, h("img", {src:photo.src, style:crop(photo, box), alt:"", loading:"lazy"})),
        h("span", {class:"label-info"}, h("strong", {}, label), h("small", {}, photo.name)),
        h("span", {class:reviewed ? "label-done" : ""}, score));
    }));
    region.hidden = false;
  }
  return function sync(enabled) {
    cancelAnimationFrame(pending);
    const token = ++generation;
    if (!enabled) {
      region.hidden = true;
      cards.replaceChildren();
      $("#labelSummary").onclick = null;
    } else pending = requestAnimationFrame(() => render(token));
  };
}
