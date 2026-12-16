import { $, $$, h, downloadBlob, fileStamp } from "../core/dom.js";
import { colorForLabel } from "../colors.js";
import { letterbox } from "../overlay.js";
import { timestamp } from "../review/evidence.js";
import { searchCSV, searchVTT } from "./export.js";
import { facets, searchPhotos, searchVideo } from "./query.js";
import { exampleLink, readExample } from "./links.js";
import { createThumbnails } from "./thumbnails.js";

const perPage = 9;
const el = key => $("#find" + key);
const percent = n => Math.round(n * 100) + "%";
const plural = (n, name) => n + " " + name + (n === 1 ? "" : "s");
const action = (text, onClick) => h("button", {class:"find-action", onClick}, text);
const dot = label => h("i", {style:{"--swatch":colorForLabel(label)}});
const interval = hit => timestamp(hit.startUs) + " – " + timestamp(hit.endUs);

export async function loadGallery(scenes) {
  const photos = await Promise.allSettled(Object.entries(scenes).map(async ([id, scene]) => {
    const response = await fetch(scene.src.replace(/\.jpg$/, ".json"));
    if (!response.ok) throw new Error("Sample unavailable");
    const {detections, width, height, sha256, engine} = await response.json();
    if (!Array.isArray(detections)) throw new Error("Sample data unavailable");
    return {id, ...scene, detections, width, height, sha256, engine};
  }));
  return photos.filter(p => p.status === "fulfilled").map(p => p.value);
}

// Paint small previews on demand. Coordinates refer to the detection frame,
// which may be smaller than the decoded media. Never persist these pixels.
function mark(canvas, hit, run) {
  const w = run?.width || hit.photo.frame_width || hit.photo.width;
  const h = run?.height || hit.photo.frame_height || hit.photo.height;
  const fit = letterbox(canvas.width, canvas.height, w, h);
  const ctx = canvas.getContext("2d");
  ctx.lineWidth = 3;
  ctx.shadowColor = "#0009";
  ctx.shadowBlur = 4;
  for (const {box, label} of hit.items) {
    if (!box) continue;
    ctx.strokeStyle = colorForLabel(label);
    ctx.strokeRect(fit.x + box.x * fit.scale, fit.y + box.y * fit.scale, box.width * fit.scale, box.height * fit.scale);
  }
}

export function createSearch({getSource, pixelsAvailable, openPhoto, openVideoHit, demo, goToIndex, annotate}) {
  const dialog = $("#searchDialog");
  const saved = new WeakMap();
  let source, thumbs, labels, query, results, page, token = 0;
  let include, exclude, refreshHandle;
  const video = () => source.kind === "video";
  const rows = () => video() ? source.run.observations : source.photos;
  const threshold = () => el("Score").valueAsNumber / 100;
  const term = () => el("Term").value.trim().toLowerCase();
  const identity = () => source.identity;
  const active = () => dialog.open && source && getSource().identity === identity();

  function release() {
    ++token;
    cancelAnimationFrame(refreshHandle);
    thumbs?.dispose();
    source = thumbs = results = null;
    el("Cards").replaceChildren();
    el("Strip").replaceChildren();
    el("Labels").replaceChildren();
    el("Scope").textContent = "";
  }
  function close() {
    dialog.close();
    release();
  }
  function status(message, button) {
    el("Body").hidden = true;
    el("Status").hidden = false;
    el("Status").replaceChildren(h("p", {}, message), ...(button ? [button] : []));
  }

  async function open(shared = false) {
    if (dialog.open) {
      if (shared !== true) return;
      close();
    }
    const session = ++token;
    source = getSource();
    el("Scope").textContent = "";
    status("Reading detections…");
    dialog.showModal();
    if (source.kind === "unindexed") {
      if (source.busy) return status("Indexing is in progress. Open search when the scan pauses or finishes.");
      return status("Index this video in Review to search its sampled frames.",
        action("Open indexing controls", () => { close(); goToIndex(); }));
    }
    if (source.kind === "live") return status("Search works on photos and indexed videos. Close the current source to browse the sample library.");
    if (source.kind === "gallery") {
      const sceneList = source.scenes;
      const photos = await loadGallery(sceneList);
      if (token !== session || !dialog.open) return;
      if (!active()) return close();
      if (!photos.length) return status("No sample data available. Check your connection and reopen search.");
      source.photos = photos;
      source.failed = Object.keys(sceneList).length - photos.length;
    }
    el("Status").hidden = true;
    el("Body").hidden = false;
    el("Demo").hidden = source.kind !== "gallery";
    el("VTT").hidden = !video();
    el("Annotate").hidden = !video() || !pixelsAvailable();
    el("Units").textContent = video() ? "Frames per label" : "Photos per label";
    el("Scope").textContent = video() ? source.name : source.kind === "gallery" ? "Scene library" : "My photos";
    el("Score").min = Math.max(5, Math.round((source.floor || 0) * 100));
    el("Score").max = Math.max(95, Number(el("Score").min));
    el("Share").hidden = source.kind !== "gallery" && !(video() && source.run.fixture);
    const initial = shared === true && !el("Share").hidden && readExample(location.hash, facets(rows(), 0.05));
    configure(initial || saved.get(identity()));
    if (matchMedia("(min-width: 761px)").matches) el("Term").focus();
    else el("Close").focus();
  }

  function configure(state = {}) {
    include = new Set(state.include);
    exclude = new Set(state.exclude);
    el("Mode").value = state.mode || "all";
    el("Count").value = state.minCount || 1;
    el("Score").value = Math.round((state.confidence ?? 0.35) * 100);
    el("Term").value = "";
    refresh();
  }

  function toggle(label, negative) {
    const set = negative ? exclude : include;
    (negative ? include : exclude).delete(label);
    if (set.has(label)) set.delete(label);
    else set.add(label);
    el("Term").value = "";
    render();
  }

  function refresh() {
    labels = facets(rows(), threshold());
    el("Threshold").textContent = percent(threshold());
    render();
  }

  function renderLabels(visible) {
    const focus = document.activeElement;
    const previous = focus.closest("#findLabels") ? focus.getAttribute("aria-label") : null;
    el("Labels").replaceChildren(...visible.map(({label, count}) => {
      const checked = include.has(label);
      const blocked = exclude.has(label);
      return h("div", {class:"find-label"},
        h("button", {"aria-label":"Include " + label, "aria-pressed":String(checked), onClick:() => toggle(label, false)},
          dot(label), h("span", {}, label), h("small", {}, count), checked ? "✓" : "+"),
        h("button", {"aria-label":"Exclude " + label, title:"Exclude " + label, "aria-pressed":String(blocked),
          onClick:() => toggle(label, true)}, "−"));
    }));
    if (!visible.length) el("Labels").append(h("p", {}, term() ? "No matching labels" : "No labels at this score"));
    if (previous) $$("button", el("Labels")).find(b => b.getAttribute("aria-label") === previous)?.focus({preventScroll:true});
    el("Chips").replaceChildren(...[...include, ...exclude].map(label => {
      const negative = exclude.has(label);
      return h("button", {"data-negative":String(negative), "aria-label":"Remove " + label, onClick:() => {
        toggle(label, negative);
        el("Term").focus();
      }}, (negative ? "Without " : "") + label + "  ×");
    }));
  }

  function render() {
    el("URL").hidden = true;
    el("Share").textContent = "Copy link";
    el("Share").disabled = Boolean(term() && !labels.some(x => x.label.toLowerCase().includes(term())));
    page = 0;
    const visible = labels.filter(x => x.label.toLowerCase().includes(term()));
    renderLabels(visible);
    query = {include:[...include], exclude:[...exclude], mode:el("Mode").value,
      minCount:Number(el("Count").value), confidence:threshold()};
    saved.set(identity(), query);
    // Typing previews the first matching label. Enter fixes it in the query.
    if (term() && visible.length) {
      const first = visible[0].label;
      query = {...query, include:[...new Set([...include, first])], exclude:[...exclude].filter(x => x !== first)};
    }
    results = term() && !visible.length ? [] : video() ? searchVideo(source.run, query) : searchPhotos(source.photos, query);
    const info = [];
    if (term() && visible.length) info.push("Previewing “" + visible[0].label + "” · Enter to include");
    if (source.kind === "batch") info.push(source.photos.length + " of " + source.total + " checked");
    if (source.failed) info.push(source.failed + " unavailable");
    if (source.floor > 0.05 || source.classes?.length) info.push("Limited to detections from the current scan");
    if (!pixelsAvailable()) info.push("Thumbnails hidden by privacy or Studio settings");
    if (video()) {
      const seconds = results.reduce((sum, hit) => sum + hit.endUs - hit.startUs, 0) / 1e6;
      info.push(seconds.toFixed(1) + " s matched across " + source.run.observations.length + " samples");
      if (source.run.observations.length < source.run.total) info.push("Partial index");
      if (source.run.simulated) info.push("Simulated detections");
    }
    el("Info").textContent = info.join("  ·  ");
    el("Summary").textContent = plural(results.length, video() ? "moment" : "photo");
    el("CSV").disabled = el("VTT").disabled = el("Annotate").disabled = !results.length;
    el("Annotate").textContent = results.length > perPage ? "Label this page" : "Label frames";
    el("Strip").hidden = !video() || !results.length;
    if (video() && results.length) renderStrip();
    showPage();
  }

  function select(index) {
    if (!active()) return close();
    const {run} = source;
    const hits = results;
    saved.set(identity(), query);
    close();
    if (run) openVideoHit(run, hits, query, index);
    else openPhoto(hits[index].photo, hits[index]);
  }

  function renderStrip() {
    const scale = 100 / source.run.durationUs;
    // A bounded overview even for long, fragmented scans.
    const map = h("canvas", {width:1600, height:14, "aria-hidden":"true"});
    const ctx = map.getContext("2d");
    ctx.fillStyle = getComputedStyle(dialog).getPropertyValue("--accent").trim();
    for (const hit of results) {
      ctx.fillRect(hit.startUs * scale * 16, 0, Math.max(1, (hit.endUs - hit.startUs) * scale * 16), 14);
    }
    el("Strip").replaceChildren(h("span", {}, "0:00"), map, h("span", {}, timestamp(source.run.durationUs)));
  }


  async function paint(canvas, hit) {
    const session = token;
    let ready = false;
    try {
      if (video()) {
        thumbs ??= createThumbnails(source.file, source.run);
        ready = await thumbs.draw(canvas, hit.bestSeq);
      } else {
        const img = hit.photo.canvas || new Image();
        if (!hit.photo.canvas) {
          img.src = hit.photo.src;
          await img.decode();
        }
        if (session !== token || !canvas.isConnected || !pixelsAvailable()) return;
        const fit = letterbox(canvas.width, canvas.height, img.naturalWidth || img.width, img.naturalHeight || img.height);
        canvas.getContext("2d").drawImage(img, fit.x, fit.y, fit.width, fit.height);
        ready = true;
      }
    } catch { /* A missing preview must not block the result. */ }
    if (session !== token || !canvas.isConnected) return;
    if (!ready || !pixelsAvailable()) {
      canvas.replaceWith(h("span", {}, "Preview unavailable"));
      return;
    }
    mark(canvas, hit, source.run);
    canvas.hidden = false;
  }

  function card(hit, index) {
    const title = video() ? interval(hit) : hit.photo.name;
    const counts = new Map();
    for (const {label} of hit.items) counts.set(label, (counts.get(label) || 0) + 1);
    const preview = h("div", {class:"find-preview"});
    if (pixelsAvailable()) {
      const canvas = h("canvas", {width:560, height:315, hidden:true});
      preview.append(canvas);
      void paint(canvas, hit);
    } else preview.append("Preview hidden");
    const details = Array.from(counts, ([label, count]) => (count > 1 ? count + " × " : "") + label);
    const score = percent(hit.score);
    return h("button", {class:"find-card", title:title + " · " + details.join(", "), onClick:() => select(index)},
      preview, h("div", {class:"find-caption"}, h("strong", {}, title), h("b", {class:"num", title:"Highest confidence"}, score)),
      h("div", {class:"find-tags"}, ...[...counts.keys()].slice(0, 3).map((label, i) =>
        h("span", {}, dot(label), details[i])), details.length > 3 ? "+" + (details.length - 3) : ""));
  }

  function showPage() {
    thumbs?.cancel();
    const start = page * perPage;
    const pages = Math.ceil(results.length / perPage);
    el("Pages").hidden = pages <= 1;
    el("Back").disabled = page === 0;
    el("Next").disabled = page >= pages - 1;
    el("Page").textContent = (page + 1) + " / " + pages;
    el("Cards").replaceChildren(...results.slice(start, start + perPage).map((hit, i) => card(hit, start + i)));
    el("Scroll").scrollTop = 0;
    el("Empty").hidden = Boolean(results.length);
    if (!results.length) {
      el("Empty").replaceChildren(h("strong", {}, "No matches"),
        h("p", {}, "Try another label or lower the confidence threshold."), action("Clear filters", () => configure()));
    }
  }

  function download(vtt) {
    const data = {results, query, video:video(), sourceName:source.name};
    const blob = new Blob([vtt ? searchVTT(data) : searchCSV(data)], {type:vtt ? "text/vtt" : "text/csv;charset=utf-8"});
    downloadBlob(blob, "matches-" + fileStamp() + (vtt ? ".vtt" : ".csv"));
  }

  $$("[data-search]").forEach(button => button.addEventListener("click", open));
  dialog.addEventListener("close", () => { if (!dialog.open) release(); });
  el("Close").onclick = close;
  el("Reset").onclick = () => configure();
  el("Mode").onchange = el("Count").onchange = el("Term").oninput = render;
  el("Term").onkeydown = event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    const first = labels.find(x => x.label.toLowerCase().includes(term()));
    if (!first) return;
    include.add(first.label);
    exclude.delete(first.label);
    el("Term").value = "";
    render();
  };
  el("Score").oninput = refresh;
  el("Back").onclick = () => { page--; showPage(); };
  el("Next").onclick = () => { page++; showPage(); };
  el("Share").onclick = async () => {
    const link = exampleLink(location.href, source, query);
    if (!link) return;
    const previous = query;
    try {
      await navigator.clipboard.writeText(link);
      if (previous === query) el("Share").textContent = "Copied ✓";
    } catch {
      if (previous !== query || !dialog.open) return;
      el("URL").value = link;
      el("URL").hidden = false;
      el("URL").select();
    }
  };
  el("Annotate").onclick = () => {
    if (!active() || !pixelsAvailable() || !video()) return close();
    const segment = {...source, hits:results.slice(page * perPage, (page + 1) * perPage)};
    close();
    annotate(segment, query.confidence);
  };
  el("CSV").onclick = () => download(false);
  el("VTT").onclick = () => download(true);
  el("Demo").onclick = async () => {
    if (!active()) return close();
    status("Opening the indexed example…");
    const session = token;
    await demo();
    if (session !== token || !dialog.open) return;
    if (!getSource().run?.fixture) return status("The example is unavailable. Check your connection and try again.");
    close();
    open();
  };

  function refreshBatch() {
    if (!dialog.open || source?.kind !== "batch") return;
    cancelAnimationFrame(refreshHandle);
    refreshHandle = requestAnimationFrame(() => {
      if (!active()) return close();
      source = getSource();
      const scroll = el("Scroll").scrollTop;
      const currentPage = page;
      refresh();
      if (currentPage && currentPage * perPage < results.length) { page = currentPage; showPage(); }
      el("Scroll").scrollTop = scroll;
    });
  }
  return {open, refreshBatch};
}
