import { h, downloadBlob, fileStamp } from "../core/dom.js";
import { analyzeMotion, crossingsForGate } from "./analysis.js";
import { motionCSV, motionJSON, motionReport } from "./report.js";
import { clock, configuration, examplesLink, selectRange } from "./settings.js";
import { openMedia } from "./media.js";
import { createPlayer } from "./player.js";
import { drawTimeline } from "./visuals.js";
import { wireGate } from "./gate.js";

const rows = 6;
const el = name => document.getElementById("flow" + name);
const percent = number => Math.round(number * 100) + "%";
const layers = [...document.querySelectorAll("#motionLab [data-layer]")];

export function createMotionLab({current, canRead}) {
  const dialog = document.getElementById("motionLab");
  const downloads = el("Downloads");
  const picker = el("Source");
  let data, request, saved, shown = [], filtered = [], page = 0, notice;
  const player = createPlayer(el, {message, onFocus});
  const editor = wireGate(el, {
    state:() => data, pause:player.pause, paint:player.paint, message,
    commit(gate) {
      data.gate = gate;
      data.analysis.events = crossingsForGate(data.analysis.tracks, gate, data.run);
      updateRange();
    },
  });

  function message(text) {
    clearTimeout(notice);
    el("Message").hidden = false;
    el("Message").textContent = text;
    notice = setTimeout(() => el("Message").hidden = true, 5500);
  }

  function changeLayer(name) {
    data.layer = name;
    for (const button of layers) button.setAttribute("aria-pressed", button.dataset.layer === name);
    player.clearFocus();
    updateNote();
  }

  function updateNote() {
    const {analysis, source, run, simulated, layer} = data;
    const origin = source === "junction" ? "Simulation · Boxes come from the scene geometry." :
      source === "bench" || run.fixture ? "Camera pan · These objects are stationary. The camera creates the crossings." :
        simulated ? "Simulated detector · Results are illustrative." :
          "Estimated tracks · Camera motion and missed detections can change counts.";
    const description = layer === "density" ? "Warmer areas have more object samples." :
      layer === "paths" ? "Gray paths cross both ways or have no crossing." :
        "Counts include repeat crossings.";
    el("Note").textContent = origin + " " + analysis.usable + "/" + run.total + " samples usable. " + description;
  }

  function onFocus(event) {
    el("Focus").hidden = !event;
    el("Selected").textContent = event ? "Replay #" + event.trackId : "";
    for (const btn of el("List").querySelectorAll("button")) {
      btn.setAttribute("aria-pressed", filtered[Number(btn.dataset.index)] === event);
    }
  }
  function select(index) {
    if (index < 0 || index >= filtered.length) return;
    const event = filtered[index];
    if (Math.floor(index / rows) !== page) { page = Math.floor(index / rows); drawLog(); }
    if (event === player.selected) player.clearFocus();
    else {
      player.jump(event.seq, event);
      if (matchMedia("(max-width:900px)").matches) {
        dialog.scrollTop = 0;
        el("Replay").focus({preventScroll:true});
      }
    }
  }
  function skip(direction) {
    if (!filtered.length) return;
    let index = filtered.indexOf(player.selected);
    if (index !== -1) index = (index + filtered.length + direction) % filtered.length;
    else if (direction === 1) {
      index = filtered.findIndex(e => e.seq > data.seq);
      if (index === -1) index = 0;
    } else {
      index = filtered.findLastIndex(e => e.seq < data.seq);
      if (index === -1) index = filtered.length - 1;
    }
    if (filtered[index] !== player.selected) select(index);
  }

  function drawLog() {
    const buttons = filtered.slice(page*rows, (page+1)*rows).map((event,i) => {
      const index = page*rows+i;
      const dir = event.direction;
      return h("button", {class:"flow-event", dataset:{index}, "aria-pressed":event === player.selected ? "true":"false",
        onClick:() => select(index)},
        h("span",{class:"flow-dir flow-" + dir.toLowerCase()},dir),
        h("span",{class:"flow-class"},event.label), h("span",{class:"flow-id"},"#" + event.trackId),
        h("time",{},clock(event.timeUs/1e6)),
        h("span",{class:"flow-score"},data.simulated ? "›" : percent(event.confidence)));
    });
    el("List").replaceChildren(...buttons);
    if (!buttons.length) el("List").append(h("p",{class:"flow-empty"}, shown.length ?
      "No crossings in this direction. Choose Both ways." :
      "No crossings in this range. Move the line across a path or change the filter."));
    el("Paging").hidden = filtered.length <= rows;
    el("Page").textContent = (page+1) + " / " + Math.ceil(filtered.length / rows);
    el("Back").disabled = page === 0;
    el("Forward").disabled = (page+1)*rows >= filtered.length;
    el("Prev").disabled = el("Next").disabled = !filtered.length;
  }

  function filterLog() {
    page = 0;
    const direction = el("Direction").value;
    filtered = shown.filter(e => !direction || direction === e.direction);
    player.clearFocus();
    drawLog();
  }
  function updateRange() {
    const {run,analysis,startSeq,endSeq} = data;
    shown = selectRange(analysis.events, data);
    filterLog();
    const full = startSeq === 0 && endSeq === run.total - 1;
    const label = full ? "Full clip" : clock(startSeq/run.fps) + " – " + clock(Math.min(run.durationUs/1e6, (endSeq+1)/run.fps));
    el("Range").textContent = label;
    el("Window").textContent = full ? "Full clip" : "Selection";
    el("Clear").hidden = full;
    el("Before").style.width = percentOfTrack(startSeq);
    el("After").style.width = percentOfTrack(run.total-1-endSeq);
    const a = shown.filter(e => e.direction === "A").length;
    el("Total").textContent = shown.length;
    el("A").textContent = a;
    el("B").textContent = shown.length - a;
    el("Split").style.width = shown.length ? percent(a / shown.length) : "0%";
    el("Split").parentElement.classList.toggle("empty",!shown.length);
    drawTimeline(el("Bars"), analysis.events, run);
    function percentOfTrack(n) { return n / Math.max(1,run.total-1) * 100 + "%"; }
  }
  function setEdge(edge) {
    const {seq, startSeq, endSeq, run} = data;
    player.pause();
    data.startSeq = edge === "in" ? seq : !edge || seq < startSeq ? 0 : startSeq;
    data.endSeq = edge === "out" ? seq : !edge || seq > endSeq ? run.total-1 : endSeq;
    updateRange();
  }

  function filterObjects() {
    player.pause();
    data.label = el("Label").value;
    data.confidence = data.source === "junction" ? 0 : el("Confidence").valueAsNumber / 100;
    data.analysis = analyzeMotion(data.run,data);
    player.update();
    updateRange();
    updateNote();
  }

  function show(source, media, hash) {
    const {run,name,simulated} = media;
    const types = new Set();
    for (const row of run.observations) {
      for (const item of row?.detections || []) if (typeof item?.label === "string") types.add(item.label);
    }
    const labels = [...types].sort();
    const options = configuration(source,run,labels,hash);
    const analysis = analyzeMotion(run,options);
    data = {...options, run, name, source, simulated, analysis};
    el("Direction").value = "";
    el("Speed").value = "1";
    el("ConfidenceWrap").hidden = source === "junction";
    el("Confidence").min = Math.max(5,Math.round(run.floor*100) || 5);
    el("Confidence").value = Math.round(data.confidence*100);
    el("Threshold").textContent = percent(data.confidence);
    el("Label").replaceChildren(new Option("All classes",""), ...labels.map(s => new Option(s,s)));
    el("Label").value = data.label;
    el("Share").hidden = !["junction","bench"].includes(source);
    if (source === "local") {
      picker.querySelector("[value=local]")?.remove();
      picker.add(new Option(media.name, "local"));
    }
    picker.value = source;
    el("Focus").hidden = true;
    player.configure(data,media);
    editor.cancel();
    changeLayer(data.layer);
    updateRange();
    if (source === "junction" && !hash && !matchMedia("(prefers-reduced-motion: reduce)").matches) player.start();
  }


  function loading(active) {
    el("Loading").hidden = !active;
    dialog.querySelector(".flow-body").inert = active;
    dialog.querySelector(".flow-top").inert = active;
    if (active) el("Cancel").focus({preventScroll:true});
    else if (dialog.open) el("Play").focus({preventScroll:true});
  }
  function cancelLoad() {
    request?.abort();
    request = null;
    loading(false);
    if (!data) dialog.close();
    else picker.value = data.source;
  }
  async function load(source, file, hash = "") {
    if (request) return;
    if (["current","local"].includes(source) && !canRead()) {
      picker.value = data?.source || "junction";
      return message("Turn off privacy blur and Studio effects to use personal video.");
    }
    player.pause();
    editor.cancel();
    el("Message").hidden = true;
    const job = request = new AbortController();
    const local = source === "local" && file;
    el("ProgressTitle").textContent = local ? "Scanning on this device" : "Opening " + picker.selectedOptions[0].textContent;
    el("ProgressText").textContent = local ? "EfficientDet-Lite0 · 5 samples per second. The first scan downloads the model. Closing the lab clears the scan." : "Preparing the timeline…";
    el("Progress").removeAttribute("value");
    loading(true);
    let media;
    try {
      media = await openMedia(source, {
        current:current(), signal:job.signal, file, saved,
        progress(run) {
          if (job.signal.aborted) return;
          el("Progress").max = run.total;
          el("Progress").value = run.completed;
          el("ProgressText").textContent = run.completed + " / " + run.total + " samples · EfficientDet-Lite0 · on device";
        },
      });
      if (job.signal.aborted || !dialog.open) { media.dispose(); return; }
      show(source, media, hash);
      if (source === "local" && file) saved = {file, run:media.run};
    } catch (error) {
      media?.dispose();
      if (job.signal.aborted) return;
      if (!data) {
        const fallback = await openMedia("junction",{signal:job.signal});
        if (job.signal.aborted || !dialog.open) { fallback.dispose(); return; }
        show("junction",fallback,"");
      }
      picker.value = data.source;
      message(error.message || "Could not open the source. Choose another recording.");
    } finally {
      if (job === request) { request = null; loading(false); }
    }
  }

  function open(example, hash) {
    if (dialog.open) return;
    if (data || request) clear();
    const active = current();
    const available = canRead() && active?.kind === "video" && active.run.status === "complete";
    picker.querySelector("[value=current]")?.remove();
    picker.querySelector("[value=local]")?.remove();
    if (available) picker.add(new Option("Review · " + active.file.name, "current"));
    picker.value = ["junction","bench"].includes(example) ? example : available ? "current" : "junction";
    el("Upload").disabled = !canRead();
    el("Upload").title = !canRead() ? "Disable privacy blur and Studio effects to scan your video" : "Scan a video on this device";
    el("Message").hidden = true;
    dialog.showModal();
    dialog.scrollTop = 0;
    load(picker.value, null, hash);
  }
  function clear() {
    request?.abort();
    request = null;
    clearTimeout(notice);
    player.stop();
    saved = data = null;
    shown = filtered = [];
    editor.cancel();
    el("List").replaceChildren();
    el("Label").replaceChildren();
    el("File").value = "";
    picker.querySelector("[value=current]")?.remove();
    picker.querySelector("[value=local]")?.remove();
    el("Bars").width = 0;
    el("Message").textContent = "";
    el("ProgressTitle").textContent = el("ProgressText").textContent = "";
    el("ExportSummary").textContent = "";
    loading(false);
  }
  dialog.addEventListener("close", () => { if (!dialog.open) clear(); });
  dialog.addEventListener("cancel", e => {
    if (request) { e.preventDefault(); cancelLoad(); }
    else if (editor.cancel()) e.preventDefault();
  });
  el("Close").onclick = () => dialog.close();
  el("Cancel").onclick = cancelLoad;
  el("Upload").onclick = () => { player.pause(); el("File").click(); };
  el("File").onchange = () => {
    const file = el("File").files[0];
    el("File").value = "";
    if (file) load("local",file);
  };
  picker.onchange = () => load(picker.value);
  el("Confidence").oninput = () => el("Threshold").textContent = el("Confidence").value + "%";
  el("Confidence").onchange = el("Label").onchange = filterObjects;
  el("Direction").onchange = filterLog;
  el("Replay").onclick = player.replay;
  el("Unpin").onclick = () => { player.clearFocus(); el("Play").focus({preventScroll:true}); };
  el("Prev").onclick = () => skip(-1);
  el("Next").onclick = () => skip(1);
  el("Forward").onclick = () => { page++; drawLog(); };
  el("Back").onclick = () => { page--; drawLog(); };
  el("In").onclick = () => setEdge("in");
  el("Out").onclick = () => setEdge("out");
  el("Clear").onclick = () => setEdge();
  for (const button of layers) button.onclick = () => changeLayer(button.dataset.layer);
  dialog.addEventListener("keydown", e => {
    if (!data || request || e.altKey || e.ctrlKey || e.metaKey || e.target.matches("input,select")) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const step = e.key === "ArrowLeft" ? -1 : 1;
      if (e.shiftKey) skip(step);
      else player.jump(data.seq + step);
    } else if (e.key.toLowerCase() === "i") setEdge("in");
    else if (e.key.toLowerCase() === "o") setEdge("out");
    else if (e.key === " " && !e.target.closest("button")) el("Play").click();
    else return;
    e.preventDefault();
  });

  el("Still").onclick = () => {
    player.pause();
    if (player.seeking) return message("Still seeking. Wait for the frame and try again.");
    const source = data;
    el("Canvas").toBlob(blob => {
      if (!dialog.open || source !== data) return;
      if (blob) downloadBlob(blob, "motion-" + fileStamp() + ".png");
      else message("Could not save this frame.");
    });
  };
  el("Share").onclick = async () => {
    player.pause();
    const url = examplesLink(location.href,data);
    if (!url) return;
    try { await navigator.clipboard.writeText(url); message("Example link copied with this line, view and time range."); }
    catch { window.prompt("Copy this example link", url); }
  };
  el("Export").onclick = () => {
    player.pause();
    el("ExportSummary").textContent = shown.length + " crossings · Both directions · " + el("Range").textContent;
    downloads.showModal();
  };
  el("Dismiss").onclick = () => downloads.close();
  for (const [key, build, format, type] of [
    ["Report",motionReport,"html","text/html"], ["CSV",motionCSV,"csv","text/csv"], ["JSON",motionJSON,"json","application/json"],
  ]) el(key).onclick = () => {
    const blob = new Blob([build(data)], {type:type + ";charset=utf-8"});
    downloadBlob(blob, "motion-" + fileStamp() + "." + format);
  };
  function followLink(source, hash) {
    if (request || downloads.open || saved || data?.source === "current") return;
    if (dialog.open) load(source, null, hash);
    else open(source, hash);
  }
  return {open, followLink};
}
