import { createPlayback } from "../search/playback.js";
import { h, downloadBlob, downloadUrl } from "../core/dom.js";
import { createClipPreview, recordingFormat } from "./clip.js";
import { COCO_CLASSES } from "../runtime-browser.js";
import { evaluateRule, coverageRanges } from "./rules.js";
import { scanVideo, fingerprint, isUniform } from "./indexer.js";
import { estimateRunBytes, saveRun, listRuns, loadRun, deleteRun, storageEstimate } from "./storage.js";
import { RECIPE, initialRule, verdicts, timestamp, recipe, compare, decisionFor, record, undo,
  pack, readPack, renderReport } from "./evidence.js";

const el = key => document.getElementById("rv" + key);
const write = (key, value) => { el(key).textContent = value; };
const on = (key, fn, type = "click") => el(key).addEventListener(type, fn);
const secs = us => (us / 1e6).toFixed(1);
const json = (data, name) => downloadBlob(new Blob([JSON.stringify(data)], {type:"application/json"}), name + ".json");
const percent = n => Math.round(100 * n) + "%";
const clickable = (name, onClick) => h("button", {class:"text-button", onClick}, name);

export function createReview({ openVideo, detect, show, version, engine, mock, privacy, draw, invalidate, camera, error }) {
  const section = document.getElementById("reviewTimeline");
  const clips = createClipPreview(el("ClipPreview"), privacy);
  let source, run, pending, scan, selected, lastFrame, contextEnd, live, drawing, saved, generation = 0;
  let rules = [initialRule], events = [], history = [], gaps = [], ring = [];
  let saves = Promise.resolve(), lastRender = 0;
  const rule = () => rules.at(-1);
  const file = () => source?.file;
  const isCamera = () => ["camera", "synthetic"].includes(source?.kind);
  const report = e => { if (e.name !== "AbortError") { write("Message", e.message); error(e.message); } };
  const guarded = fn => (...args) => Promise.resolve().then(() => fn(...args)).catch(report);
  const savedState = () => ({rules, history});
  const probe = h("canvas", {width:16, height:9}).getContext("2d", {willReadFrequently:true});
  const opts = () => ({ ...rule(), runId: run.id, width: run.width, height: run.height, total:run.total,
    durationUs:run.durationUs, sampleHz:run.fps, live:Boolean(run.live), finalized:run.status === "complete" });
  const mode = () => run?.fixture ? "Prepared example" : run?.live ? "Live review" : "Bench review";
  const profile = () => {
    if (!run) return "Index a clip to measure coverage and speed.";
    const p = run.profile || {};
    return [run.engineId + (run.simulated ? " · SIMULATED" : "") + " · " + (p.version || "") + " · " + run.width + " × " + run.height,
      [p.path, p.delegate, p.fallback].filter(Boolean).join(" · "),
      "Minimum stored score " + percent(run.floor) + " · " + (p.detectorCalls ?? "—") + " calls",
      "Decode " + Math.round(p.decodeMs || 0) + " ms · inference " + Math.round(p.inferenceMs || 0) + " ms · storage " + Math.round(p.storageMs || 0) + " ms",
      "Inference p50 / p95  " + Math.round(p.p50Ms || 0) + " / " + Math.round(p.p95Ms || 0) + " ms",
      "Estimated timestamps " + (p.estimated || 0) + " · queue limit 1",
      "Model " + (p.modelHash || "hash unavailable"), "Source " + run.source.fingerprint, "Run " + run.id,
      ...gaps.slice(0, 20).map(g => timestamp(g.startUs) + " – " + timestamp(g.endUs) + " · " + g.kind)].join("\n");
  };

  function showScore(confidence) {
    const value = percent(confidence);
    write("Percent", value);
    el("Score").setAttribute("aria-valuetext", value);
  }

  function controls() {
    const current = rule();
    document.getElementById("workspaceTitle").textContent = run ? "Bench review" : "Object detection";
    document.getElementById("workspaceLead").textContent = run ?
      "Inspect a visit or change the time limit to compare results." : "Drop images or a video onto the monitor, or start your camera.";
    write("Mode", mode());
    write("Rev", "Rule " + current.revision);
    el("Welcome").hidden = Boolean(file() || isCamera()) && !run?.fixture;
    el("Demo").hidden = Boolean(run?.fixture);
    el("Capture").hidden = !isCamera() || Boolean(source.disconnected);
    el("ScanOptions").hidden = !file();
    el("ScanOptions").open = !run || Boolean(scan) || run.status !== "complete";
    el("Scan").hidden = Boolean(scan);
    el("Cancel").hidden = !scan;
    el("Progress").hidden = !scan;
    el("Persist").disabled = Boolean(scan);
    el("Keep").hidden = !file() || !run || saved;
    const resume = run && run.observations.length < run.total;
    el("Scan").textContent = resume ? "Resume scan" : run ? "Re-index video" : "Index video";
    el("Fresh").hidden = !resume || Boolean(scan);
    el("Evidence").hidden = !run?.total || Boolean(scan || live);
    write("Handoff", "JSON includes the source name, fingerprint, candidates, rules and decisions. Media stays separate. " +
      (run?.live ? "This session has no recorded video." : "Relink the original file to replay."));
    for (const key of ["X", "Y", "Width", "Height"]) {
      el(key).value = Math.round(current.zone[key.toLowerCase()] * 1000) / 10;
    }
    if (scan || live || !selected) el("Detail").hidden = true;
    el("Draw").disabled = !(file() || isCamera());
    el("Rule").hidden = !(file() || isCamera());
    el("Class").value = current.label;
    el("Limit").value = current.thresholdSec;
    el("Five").setAttribute("aria-pressed", current.thresholdSec === 5);
    el("Eight").setAttribute("aria-pressed", current.thresholdSec === 8);
    el("Score").value = current.confidence * 100;
    showScore(current.confidence);
    write("Zone", current.zone.width === 1 && current.zone.height === 1 ? "Full frame" : "Zone 1");
    write("Live", live ? "Finish review" : "Start live review");
    write("Info", run ? (run.simulated ? "Simulated · " : "") + run.engineId + " · " + run.fps +
      " samples/s · " + (1/run.fps).toFixed(2) + " s between samples" +
      (run.fixture ? ". Staged video with a deliberate obstruction." : "") :
      file() ? "Index the whole clip at 5 samples/s. Playback is independent." :
      isCamera() ? "Review class occupancy for up to 10 minutes. Pauses leave gaps. Export before closing the source." :
      "Measure how long an object occupies a zone. Try a prepared example or open a recording.");
    if (file()) {
      const mb = (estimateRunBytes(Math.ceil(source.element.duration * 5)) / 1e6).toFixed(2);
      write("Estimate", "About " + mb + " MB for an index. " + (run && run.engineId !== engine() ?
        "Switching to " + engine() + " needs a fresh scan." : "Video stays separate."));
    }
    write("Profile", profile());
    el("Versions").replaceChildren(...rules.slice(-10).reverse().map(r =>
      clickable("r" + r.revision + " · " + r.label + " > " + r.thresholdSec + " s · " + percent(r.confidence),
        guarded(() => updateRule(r)))));
    section.hidden = !run;
    el("Find").hidden = !file() || Boolean(scan || matches.current);
    el("Results").hidden = !run;
    el("Seek").disabled = !file();
    el("Context").hidden = !file();
  }

  function save() {
    if (!run) return;
    run.review = savedState();
    if (!saved || scan) return;
    const target = run;
    saves = saves.then(() => saveRun(target)).catch(err => {
      if (target !== run) return;
      saved = false;
      controls();
      report(err);
    });
  }

  const matches = createPlayback({
    seek: seq => seek(seq, true),
    changed(snapshot) {
      lastFrame = null;
      el("Matches").hidden = !snapshot;
      el("Find").hidden = Boolean(snapshot) || !file() || Boolean(scan);
      if (!snapshot) return;
      const {query, results, index, playing} = snapshot;
      const labels = query.include.join(query.mode === "all" ? " + " : " or ") || "All objects";
      write("SearchLabels", labels + (query.exclude.length ? " − " + query.exclude.join(", ") : ""));
      write("HitNumber", (index + 1) + " / " + results.length);
      write("PlayHits", playing ? "Pause matches" : "Play matches");
      el("PrevHit").disabled = el("NextHit").disabled = results.length === 1;
    },
  });
  on("PrevHit", () => matches.step(-1));
  on("NextHit", () => matches.step(1));
  on("PlayHits", () => matches.toggle(source.element));
  on("ClearHits", () => { matches.clear(); el("Find").focus(); });

  function attach(next, prepared) {
    matches.clear();
    generation++;
    clips.close();
    if (el("Preview").open) el("Preview").close("cancel");
    scan?.abort();
    clearTimeout(live?.timer);
    scan = live = contextEnd = drawing = selected = lastFrame = null;
    source = next;
    ring = [];
    pending = null;
    el("Relink").hidden = true;
    el("Ring").checked = false;
    run = prepared?.run;
    saved = Boolean(prepared?.saved);
    el("Persist").checked = saved;
    const carry = el("KeepRule").checked;
    rules = prepared?.rules || [carry ? { ...recipe(rule()), revision:1 } : initialRule];
    if (file() || isCamera()) el("KeepRule").checked = false;
    history = prepared?.history || [];
    events = gaps = [];
    write("Diff", "");
    write("Message", "");
    controls();
    if (file() || isCamera()) show();
    if (run) refresh();
  }

  function initialSelection() {
    if (matches.current) return;
    choose(events.find(e => e.status === "match") || events[0]);
  }

  async function demo() {
    const token = ++generation;
    const button = document.getElementById("openBench");
    button.disabled = true;
    try {
      const [clip, index] = await Promise.all(["mp4", "json"].map(ext => fetch(new URL("../samples/bench." + ext, import.meta.url))));
      if (!clip.ok || !index.ok) throw new Error("The example could not load. Check the connection or open a local video.");
      const run = await index.json();
      const file = new File([await clip.blob()], "bench.mp4", { type: "video/mp4" });
      if (await fingerprint(file) !== run.source.fingerprint) throw new Error("Example video and index do not match. Refresh the offline files.");
      if (token === generation) await openVideo(file, { run, rules: [{ ...recipe(run.rule), revision: 1 }] });
    } finally { button.disabled = false; }
  }

  function updateRule(value) {
    matches.clear();
    const previous = events;
    const start = performance.now();
    const next = recipe({ ...rule(), ...value }, run?.floor ?? 0.05);
    if (!COCO_CLASSES.includes(next.label)) throw new Error("Choose a class supported by this detector.");
    if (el("Message").textContent.includes("zone must fit")) write("Message", "");
    if (JSON.stringify(recipe(rule())) === JSON.stringify(next)) return;
    rules = [...rules, { ...next, revision: rules.length + 1 }];
    controls();
    if (!run) return;
    lastFrame = null;
    refresh();
    save();
    const revision = rule().revision;
    const delta = compare(previous, events);
    const removed = delta.removed.slice(0, 4).map(e => secs(e.durationUs) + " s").join(", ");
    const prefix = delta.before + " → " + delta.after + (delta.after === 1 ? " match" : " matches") + (removed ? " · Removed " + removed : "");
    write("Diff", prefix);
    requestAnimationFrame(() => {
      if (revision !== rule().revision || !run) return;
      write("Diff", prefix + " · " + Math.round(performance.now() - start) + " ms · 0 scan calls" +
        (history.length ? ". Earlier decisions need review." : ""));
    });
  }

  function refresh() {
    events = evaluateRule(run.observations, opts());
    gaps = coverageRanges(run.observations, opts());
    selected = events.find(e => e.id === selected?.id);
    const counts = status => events.filter(e => e.status === status).length;
    write("Count", counts("match") + " matched · " + counts("review") + " to review");
    write("Title", rule().label + " > " + rule().thresholdSec + " s · " + mode());
    const valid = run.observations.filter(s => s.status === "ok" && !s.occluded).length;
    const p = run.profile || {};
    write("Stats", valid + "/" + run.total + " usable · " + Math.floor(1000 * valid / Math.max(1, run.total)) / 10 + "%" +
      (run.live ? " · " + (p.skipped || 0) + " skipped · paint p95 " + (p.paintP95 || "—") + " ms" :
        " · " + ((p.wallMs || 0)/1000).toFixed(1) + " s scan · " + (p.throughput || 0).toFixed(2) + "×"));
    el("Seek").max = Math.max(0, run.total - 1);
    write("Last", timestamp(run.durationUs));
    const mark = (item, kind) => h("b", { class: "rv-" + kind, style: {
      left: percentPrecise(item.startUs), width: percentPrecise(Math.max(1, item.endUs - item.startUs)) } });
    el("Marks").replaceChildren(...events.map(e => mark(e, e.status)), ...gaps.map(g => mark(g, "missing")));
    drawList();
    detail();
    write("Profile", profile());
  }
  const percentPrecise = us => (100 * us / Math.max(1, run.durationUs)).toFixed(4) + "%";
  function drawList() {
    const remaining = events.filter(event => !decisionFor(history, event)).length;
    el("Queue").hidden = !events.length || Boolean(live || scan);
    el("Next").disabled = !remaining;
    const count = (events.length - remaining) + " / " + events.length + " reviewed";
    if (el("Pending").textContent !== count) write("Pending", count);
    const list = el("Events");
    const active = document.activeElement?.dataset?.visit;
    list.replaceChildren(...events.map(event => {
      const decision = decisionFor(history, event);
      return h("button", { class: "rv-event rv-" + event.status, "aria-pressed": String(selected === event),
        dataset: {visit:event.id}, onClick: () => choose(event) },
        h("span", {}, timestamp(event.startUs)), h("b", {}, secs(event.durationUs) + " s"),
        h("strong", {}, verdicts[event.status]), decision && h("small", {}, decision.status + " · " + (decision.note || "Reviewed")));
    }));
    if (!events.length) list.textContent = "No confirmed visits in the observed samples.";
    if (active) [...list.children].find(node => node.dataset.visit === active)?.focus({ preventScroll: true });
  }
  function choose(event) {
    selected = event;
    drawList();
    detail();
    if (event && file()) seek(event.firstSeq);
  }
  function detail() {
    el("Clip").hidden = !file() || !recordingFormat();
    el("Clip").disabled = !selected;
    el("Detail").hidden = !selected || Boolean(scan || live);
    if (el("Detail").hidden) return;
    const d = decisionFor(history, selected);
    write("Reason", selected.reason + " " + timestamp(selected.startUs) + " – " + timestamp(selected.endUs) +
      " · " + selected.gaps.length + " gaps");
    el("From").value = (d || selected).startUs / 1e6;
    el("To").value = (d || selected).endUs / 1e6;
    el("Note").value = d?.note || "";
    if (!d && document.activeElement === el("Undo")) el("Detail").querySelector("[data-verdict=Accepted]").focus();
    el("Undo").disabled = !d;
  }
  function revealMonitor(control) {
    if (!matchMedia("(max-width: 800px)").matches) return;
    control.focus({preventScroll:true});
    document.getElementById("monitor").scrollIntoView({block:"start"});
  }
  function seek(seq, fromSearch = false) {
    if (!fromSearch) matches.clear();
    if (!file() || !run) return;
    const row = run.observations[seq];
    contextEnd = null;
    source.element.pause();
    const requested = row?.requestedUs ?? seq * 1e6 / run.fps;
    source.element.currentTime = Math.min(run.durationUs - 1, requested + 1) / 1e6;
    lastFrame = null;
  }

  function playback(video, apply) {
    if (!run || !file() || video.seeking || video.readyState < 2) return;
    if (matches.tick(video)) return;
    if (contextEnd && video.currentTime >= contextEnd) { video.pause(); contextEnd = null; }
    const seq = Math.min(run.total - 1, Math.floor(video.currentTime * run.fps + 0.00001));
    const row = run.observations[seq];
    el("Cursor").style.left = percentPrecise(video.currentTime * 1e6);
    if (lastFrame === seq) return;
    lastFrame = seq;
    const detections = matches.filter(row) ?? (row?.detections || []).filter(d => d.label === rule().label && d.confidence >= rule().confidence);
    const label = !row ? "unprocessed" : row.occluded ? "obstructed" : row.status !== "ok" ? row.status :
      detections.length ? detections.map(d => d.label + " " + percent(d.confidence)).join(", ") : "no qualifying objects";
    const text = timestamp(row?.timeUs ?? seq * 1e6 / run.fps) + " · sample " + (seq + 1) + " · " + label;
    el("Seek").value = seq;
    el("Seek").setAttribute("aria-valuetext", text);
    // The focused slider already announces seeks. Keep continuous playback quiet.
    el("Point").setAttribute("aria-live", video.paused && document.activeElement !== el("Seek") ? "polite" : "off");
    write("Point", text);
    apply({ type:"detections", detections, frame_width:run.width, frame_height:run.height, confidence_threshold:matches.current?.query.confidence ?? rule().confidence,
      sampled:{search:matches.current?.query, runId:run.id, seq, timeUs:row?.timeUs, requestedUs:row?.requestedUs, status:row?.status || "unprocessed",
        fingerprint: run.source.fingerprint, engine:run.simulated && run.engineId === "server" ? "server-mock" : run.engineId, revision:rule().revision} }, { replay:true, privacyItems:row?.detections || [] });
  }

  async function index(fresh = false) {
    if (!file() || scan) return;
    const resume = !fresh && run?.observations.length < run?.total ? run : null;
    const engineId = engine();
    if (resume && (resume.engineId !== engineId || Boolean(resume.simulated) !== mock())) {
      throw new Error("Choose the original engine to resume, or select New scan.");
    }
    if (engineId === "server" && privacy()) throw new Error("Server indexing sends original frames. Use a browser engine while privacy blur is on.");
    if (run && !resume && !confirm("Start a new index? Export any unsaved decisions first. This replaces the in-memory review.")) return;
    matches.clear();
    const persist = el("Persist").checked;
    const job = scan = new AbortController();
    const video = source.element;
    video.pause();
    invalidate();
    controls();
    write("Message", "Checking the source and available storage…");
    el("Progress").removeAttribute("value");
    try {
      await saves;
      const space = persist && await storageEstimate();
      if (space && space.available < estimateRunBytes(Math.ceil(video.duration * 5))) {
        throw new Error("Storage is low. Delete a saved run or index in memory.");
      }
      job.signal.throwIfAborted();
      const result = await scanVideo({file:file(), engineId, resume, signal:job.signal, detect, persist,
        onProgress(next) {
          if (job !== scan) return;
          if (run !== next) {
            if (!resume) {
              rules = [{ ...recipe(rule()), revision:1 }];
              history = [];
              selected = null;
            }
            run = next;
            write("Diff", "");
            lastFrame = null;
            saved = persist;
            run.simulated = mock();
            run.review = savedState();
            controls();
          }
          if (next.completed && performance.now() - lastRender < 180) return;
          lastRender = performance.now();
          el("Progress").max = run.total;
          el("Progress").value = run.completed;
          write("Message", "Indexing " + run.completed + " / " + run.total + " samples");
          lastFrame = null;
          refresh();
        },
      });
      if (job !== scan) return;
      run = result;
      run.review = savedState();
      saved = persist && Boolean(run.storageRevision) && !run.error;
      write("Message", run.error || (run.status === "cancelled" ? "Paused. Resume from the next sample." :
        "Scan complete. " + (saved ? "Saved on this device." : "Temporary session.")));
    } finally {
      if (job === scan) {
        scan = lastFrame = null;
        if (!run) invalidate();
        controls();
        if (run) {
          refresh();
          if (run.status === "complete") choose(events.find(e => e.status === "match") || events[0]);
          if (el("Library").open) library().catch(report);
        }
      }
    }
  }

  async function library() {
    const records = await listRuns();
    el("Saved").replaceChildren(...records.map(row => h("div", {},
      h("p", {}, row.source.name + " · " + row.completed + "/" + row.total + " · expires " + new Date(row.expiresAt).toLocaleDateString()),
      h("div", {class:"rv-row"},
        clickable("Reopen", guarded(async () => {
          const copy = await loadRun(row.id);
          if (!copy) throw new Error("This run expired. Choose another.");
          relink({run:copy, ...copy.review, saved:true});
        })),
        clickable("Delete", guarded(async () => {
          if (scan && run?.id === row.id) throw new Error("Cancel the scan before deleting this run.");
          if (!confirm("Delete this device’s saved observations and decisions for " + row.source.name + "?")) return;
          await saves;
          await deleteRun(row.id);
          if (pending?.run.id === row.id) { pending = null; el("Relink").hidden = true; }
          if (run?.id === row.id) {
            saved = false;
            delete run.storageRevision;
            el("Persist").checked = false;
            controls();
            write("Message", "Local copy deleted. Current review remains in memory.");
          }
          await library();
        }))))));
    if (!records.length) write("Saved", "No reviews saved on this device.");
  }

  function relink(data) {
    pending = data;
    el("Relink").hidden = false;
    write("Message", "Relink the original recording for " + data.run.source.name + ".");
    el("Video").click();
  }
  const input = (key, callback) => on(key, guarded(async () => {
    const file = el(key).files[0];
    el(key).value = "";
    if (file) await callback(file);
  }), "change");
  input("Upload", async upload => {
    if (upload.size > 128 * 1024 * 1024) throw new Error("Report exceeds the 128 MB import limit.");
    const input = JSON.parse(await upload.text());
    if (input.format === RECIPE) {
      updateRule(input.rule);
      if (!file() && !isCamera()) el("KeepRule").checked = true;
      write("Message", "Rule loaded. " + (file() || isCamera() ? "Check the zone on this source." : "Open a video or camera to apply it."));
      return;
    }
    const data = readPack(input);
    if (data.run.live) throw new Error("Live reviews have no source file. Open the HTML report to inspect decisions.");
    relink(data);
  });
  input("Video", async video => {
    const data = pending;
    if (!data || await fingerprint(video) !== data.run.source.fingerprint) throw new Error("Fingerprint mismatch. Choose the original recording.");
    if (data === pending) await openVideo(video, data);
  });

  function startLive() {
    if (live) {
      clearTimeout(live.timer);
      const elapsed = Math.round((performance.now() - live.start) * 1000);
      run.durationUs = Math.min(600e6, Math.max(1, elapsed, run.durationUs));
      run.total = Math.max(run.total, Math.ceil(run.durationUs / 200000));
      run.profile.skipped = run.total - run.observations.length;
      run.profile.coverage = run.observations.filter(row => row.status === "ok").length / run.total;
      run.profile.wallMs = run.durationUs / 1000;
      live = null;
      write("Message", "Review finished. Export before closing the source.");
      run.status = "complete";
      controls();
      refresh();
      choose(events.at(-1));
      invalidate();
      return;
    }
    if (run && !confirm("Start another live review? Export the current one first.")) return;
    const id = crypto.randomUUID();
    run = { id, live:true, source:{name:source.label, fingerprint:"live:" + id}, status:"live",
      width:source.element.videoWidth || source.element.width, height:source.element.videoHeight || source.element.height,
      engineId:engine(), simulated:mock(), fps:5, floor:0.05, durationUs:1, total:0, observations:[],
      profile:{skipped:0, detectorCalls:0, path:"live"} };
    live = {start:performance.now(), next:0, paints:[], timer:setTimeout(startLive, 600000)};
    history = [];
    ring = [];
    rules = [{ ...recipe(rule()), revision:1 }];
    selected = null;
    events = gaps = [];
    write("Diff", "");
    el("Point").setAttribute("aria-live", "off");
    write("Point", "");
    invalidate();
    controls();
    refresh();
    write("Message", "Collecting observations. Stop to edit decisions.");
  }
  function observe(frame, payload) {
    if (!live || frame.captured < live.start) return;
    const timeUs = Math.round((frame.captured - live.start) * 1000);
    run.profile.detectorCalls++;
    const slot = Math.floor(timeUs / 200000);
    if (slot < live.next) return;
    if (slot >= 3000) { startLive(); return; }
    run.profile.skipped += slot - live.next;
    live.next = slot + 1;
    const seq = run.observations.length;
    const blocked = source.element.srcObject?.getVideoTracks()[0]?.muted || isUniform(frame.pixels, probe);
    run.observations.push({seq, timeUs, requestedUs:timeUs, status:blocked ? "occluded" : "ok",
      detections:blocked ? [] : payload.detections,
      width:payload.frame_width, height:payload.frame_height, frameId:frame.id});
    run.total = slot + 1;
    run.durationUs = Math.max(1, timeUs);
    if (el("Ring").checked && !privacy()) {
      ring.push({timeUs, url:frame.pixels.toDataURL("image/jpeg", 0.8)});
      if (ring.length > 20) ring.shift();
    }
    const session = live;
    requestAnimationFrame(() => {
      if (session !== live) return;
      live.paints.push(performance.now() - frame.captured);
      const times = [...live.paints].sort((a,b) => a-b);
      run.profile.paintP95 = Math.round(times[Math.ceil(times.length * 0.95) - 1]);
    });
    refresh();
    el("Cursor").style.left = "100%";
    write("Point", timestamp(timeUs) + " · " + (events.at(-1)?.open ? secs(events.at(-1).durationUs) + " s inside" : "Observing"));
  }

  function preview() {
    if (privacy()) throw new Error("Original still export is unavailable while privacy blur is on.");
    const bounds = selected && (decisionFor(history, selected) || selected);
    let still = bounds ? ring.findLast(item => item.timeUs >= bounds.startUs && item.timeUs <= bounds.endUs) : ring.at(-1);
    if (file()) {
      const video = source.element;
      video.pause();
      if (video.seeking || video.readyState < 2) throw new Error("Wait for the selected frame to load.");
      const canvas = h("canvas", { width: video.videoWidth, height:video.videoHeight });
      let frame;
      try { frame = new VideoFrame(video); } catch { /* Playhead fallback. */ }
      try {
        canvas.getContext("2d").drawImage(frame || video, 0, 0);
        still = {url:canvas.toDataURL("image/jpeg", 0.92), timeUs:frame?.timestamp ?? Math.round(video.currentTime * 1e6)};
      } finally { frame?.close(); }
    }
    if (!still) throw new Error("No retained still for this visit. Only the last 20 opted-in live frames are kept.");
    const dialog = el("Preview");
    dialog.querySelector("img").src = still.url;
    write("Caption", run.source.name + " · " + timestamp(still.timeUs) + " · unblurred JPEG without overlays");
    dialog.onclose = () => {
      if (dialog.returnValue === "save" && !privacy()) downloadUrl(still.url, "review-" + still.timeUs + ".jpg");
      dialog.querySelector("img").removeAttribute("src");
      dialog.onclose = null;
    };
    dialog.returnValue = "";
    dialog.showModal();
  }

  const exportData = () => pack(run, rules, history, events, version);
  on("JSON", () => json(exportData(), "bench-review"));
  on("HTML", () => downloadBlob(new Blob([renderReport(exportData())], {type:"text/html"}), "bench-review.html"));
  on("Still", guarded(preview));
  on("Clip", guarded(() => {
    if (!selected || !file()) return;
    source.element.pause();
    return clips.preview(file(), decisionFor(history, selected) || selected, run.durationUs);
  }));
  on("Next", () => {
    const pos = events.indexOf(selected) + 1;
    const next = [...events.slice(pos), ...events.slice(0, pos)].find(e => !decisionFor(history, e));
    if (next) {
      choose(next);
      el("Events").querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest"});
    }
  });
  on("ApplyZone", guarded(() => {
    const value = Object.fromEntries(["X", "Y", "Width", "Height"].map(key =>
      [key.toLowerCase(), el(key).valueAsNumber / 100]));
    updateRule({zone:value});
  }));
  on("Ticket", () => {
    const data = exportData();
    const lines = ["Bench review · " + rule().label + " > " + rule().thresholdSec + " s", "",
      "Run " + run.id + " · rule " + rule().revision + " · " + run.engineId, "Source fingerprint " + run.source.fingerprint,
      run.live ? "Live session without a recorded source." : "Attach the matching JSON and relink the original recording.", ""];
    if (run.simulated) lines.unshift("SIMULATED DETECTIONS");
    for (const event of data.events) {
      const d = event.decision || event;
      lines.push(timestamp(d.startUs) + " – " + timestamp(d.endUs) + " · " + verdicts[event.status] +
        " · " + (event.decision?.status || "Pending") + " · " + (d.note || event.reason));
    }
    downloadBlob(new Blob([lines.join("\n")], {type:"text/plain"}), "bench-issue.txt");
  });
  on("Recipe", () => json({format:RECIPE, rule:recipe(rule())}, "bench-rule"));
  on("Keep", guarded(async () => {
    if (!run || saved || scan || !file()) return;
    const target = run;
    // Save an independent copy. Imported reports can have the same run ID
    // as a local checkpoint. Remap the audit keys with the new run ID.
    const id = crypto.randomUUID();
    const edits = history.map(edit => ({...edit, eventId:edit.eventId.replace(run.id + "/", id + "/")}));
    const copy = {...target, id, review:{rules, history:edits}};
    delete copy.storageRevision;
    el("Keep").disabled = true;
    try {
      await saveRun(copy);
      if (run !== target) return;
      run = copy;
      saved = true;
      history = edits;
      lastFrame = null;
      const seq = selected?.firstSeq;
      controls();
      refresh();
      choose(events.find(e => e.firstSeq === seq) || events[0]);
      write("Message", "Saved on this device for 7 days. Later edits update this copy.");
      if (el("Library").open) await library();
    } finally { el("Keep").disabled = false; }
  }));
  on("Import", () => el("Upload").click());
  on("Relink", () => el("Video").click());
  on("Library", guarded(() => el("Library").open && library()), "toggle");
  on("Live", guarded(startLive));
  on("Ring", () => { ring = []; }, "change");
  on("Camera", camera);
  on("Demo", guarded(demo));
  document.getElementById("openBench").addEventListener("click", guarded(demo));
  on("Jump", () => {
    show();
    document.getElementById("tab-review").focus({preventScroll:true});
    document.getElementById("inspector").scrollIntoView({block:"start"});
  });
  on("Scan", guarded(() => index()));
  on("Fresh", guarded(() => index(true)));
  on("Cancel", () => scan?.abort());
  on("Seek", () => seek(Number(el("Seek").value)), "input");
  on("Track", event => {
    if (!run || run.live) return;
    const bounds = el("Track").getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const us = Math.round(fraction * run.durationUs);
    const visit = events.find(e => us >= e.startUs && us <= e.endUs);
    const gap = gaps.find(g => us >= g.startUs && us < g.endUs);
    const text = gap?.kind || (visit ? verdicts[visit.status] + " · " + secs(visit.durationUs) + " s" : "No visit");
    write("Hover", timestamp(us) + " · " + text);
    el("Hover").hidden = false;
    el("Hover").style.left = Math.min(bounds.width - 96, Math.max(96, fraction * bounds.width)) + "px";
  }, "pointermove");
  on("Track", () => { el("Hover").hidden = true; }, "pointerleave");
  on("Draw", () => {
    drawing = true;
    draw();
    revealMonitor(document.getElementById("zoneButton"));
  });
  on("Clear", () => updateRule({zone:initialRule.zone}));
  on("Five", () => updateRule({thresholdSec:5}));
  on("Eight", () => updateRule({thresholdSec:8}));
  on("Limit", guarded(() => {
    if (!el("Limit").checkValidity() || el("Limit").value === "") {
      controls();
      throw new Error("Enter a duration in tenths of a second.");
    }
    updateRule({thresholdSec:el("Limit").valueAsNumber});
  }), "change");
  for (const label of [...COCO_CLASSES].sort()) el("Class").add(new Option(label, label));
  on("Class", () => updateRule({label:el("Class").value}), "change");
  on("Score", () => showScore(el("Score").valueAsNumber / 100), "input");
  on("Score", guarded(() => {
    try { updateRule({confidence:el("Score").valueAsNumber / 100}); }
    finally { controls(); }
  }), "change");
  on("Start", () => { seek(selected.firstSeq); revealMonitor(el("Seek")); });
  on("End", () => { seek(selected.lastSeq); revealMonitor(el("Seek")); });
  on("Play", guarded(async () => {
    const video = source.element;
    matches.clear();
    video.currentTime = Math.max(0, selected.startUs / 1e6 - 2);
    contextEnd = selected.endUs / 1e6 + 2;
    revealMonitor(document.getElementById("pauseButton"));
    await video.play();
  }));
  on("Undo", () => { history = undo(history, selected); save(); drawList(); detail(); });
  for (const button of document.querySelectorAll("[data-verdict]")) {
    button.addEventListener("click", guarded(() => {
      history = record(history, selected, { status:button.dataset.verdict, note:el("Note").value,
        startUs:Math.round(el("From").valueAsNumber * 1e6), endUs:Math.round(el("To").valueAsNumber * 1e6) }, run.durationUs);
      save();
      drawList();
      detail();
    }));
  }
  controls();
  return {
    attach, initialSelection, playback, demo:guarded(demo), observe,
    finish() { if (live) startLive(); else controls(); },
    get indexed() { return Boolean((run || scan) && file()); },
    get active() { return Boolean(live); },
    get searchSource() {
      if (!run || scan || !file()) return {kind:"unindexed", busy:Boolean(scan)};
      return {kind:"video", run, file:file(), identity:run, floor:run.floor, name:file().name};
    },
    openHit(indexed, results, query, index) {
      if (file() && indexed === run && !scan) matches.activate(results, query, index);
    },
    get zone() { return !matches.current && (isCamera() || file()) && !el("Rule").hidden ? rule().zone : null; },
    get drawing() { return drawing; },
    drawZone() { drawing = true; draw(); },
    setZone(zone) { drawing = false; if (zone) updateRule({zone}); },
    resetFrame() { lastFrame = null; },
    changeEngine() { scan?.abort(); if (live) startLive(); controls(); },
    forgetStills() { clips.close(); ring = []; el("Ring").checked = false; },
  };
}
