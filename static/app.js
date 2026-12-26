import { createAtlas } from "./atlas/workspace.js";
import { createModelLab } from "./learn/lab.js";
import { createMotionLab } from "./motion/workspace.js";
import { createQueue } from "./labels/queue.js";
import { createLabelStudio } from "./labels/workspace.js";
import { createSearch } from "./search/workspace.js";
/**
 * Realtime Detection — orchestrates sources, engines, the detection loop,
 * the monitor, the studio, and the inspector panels.
 */

import { playAlertTone, playSpatialPing, resumeAudio, sonifyDetections } from "./audio.js";
import { colorForLabel } from "./colors.js";
import { createReview } from "./review/workspace.js";
import { initOffline } from "./offline.js";
import { createCopilot } from "./copilot.js";
import {
  $,
  $$,
  clockTime,
  downloadBlob,
  downloadUrl,
  fileStamp,
  fileToImage,
  h,
  isTypingTarget,
  loadImage,
  plural,
  prefersReducedMotion,
  wait,
} from "./core/dom.js";
import { loadSettings, loadTheme, nextTheme, saveSettings, saveTheme } from "./core/settings.js";
import { createPersonSegmenter } from "./engines/mediapipe.js";
import { ENGINES, FALLBACK_ENGINE_ID, SERVER_ENGINE, defaultEngineId, engineById, engineFromUrl } from "./engines/registry.js";
import { createGlide } from "./glide.js";
import { createImageIndex, createImageQueue, imageReviewReport } from "./image-review.js";
import { createImageReviewView } from "./ui/image-review.js";
import { clipClock, clipDuration, loadLocalVideo } from "./local-video.js";
import {
  ROI_COLORS,
  drawBars,
  drawHeatmap,
  drawOverlay,
  redactPeople,
  drawRadar,
  drawSparkline,
  letterbox,
  pointInRoi,
  pointerToNormalized,
  snapshotComposite,
  updateHeatmap,
} from "./overlay.js";
import { createPreview } from "./ui/preview.js";
import { createObjects } from "./ui/objects.js";
import { createCompare } from "./ui/compare.js";
import { createCollection } from "./ui/collection.js";
import { COCO_CLASSES, createBrowserSession } from "./runtime-browser.js";
import { createServerRuntime } from "./runtime-server.js";
import { countLabels, diaryDocument, diaryLine, diffCounts } from "./scene-diary.js";
import {
  MASK_EFFECTS,
  STUDIO_MAX_WIDTH,
  VIDEO_APPS,
  boxMask,
  buildPhotoStrip,
  cleanNameplate,
  compositeFrame,
  effectTargets,
  learnPlate,
  maskTrusted,
  videoAppGuide,
} from "./studio.js";
import { createCommandPalette, renderShortcutSheet } from "./ui/palette.js";
import { createTabs } from "./ui/tabs.js";
import { createToaster } from "./ui/toast.js";

const VERSION = "5.1.0";
const CAMERA_TIMEOUT_MS = 8000;
const ROI_COOLDOWN_MS = 1200;
const MAX_ROIS = 3;
const MAX_IMAGE_BYTES = 1_500_000;
const REVIEW_MAX_EDGE = 2048;

const SAMPLE_SCENES = {
  coast: { src:"static/samples/coast.jpg", label:"Coast sample", name:"Coast", alt:"Generated coastal road with a yellow camper van, a dog and a cyclist." },
  boulevard: { src: "static/samples/boulevard.jpg", label: "Boulevard sample", name:"Boulevard", alt:"Generated street scene with an orange car, a pedestrian and a dog." },
  desk: { src: "static/samples/desk.jpg", label: "Desk sample", name:"Workspace", alt:"A laptop, keyboard, coffee cup and plant on a desk." },
  kitchen: { src: "static/samples/kitchen.jpg", label: "Kitchen sample", name:"Kitchen", alt:"A kitchen table with a bottle, a bowl of apples and a cup." },
  street: { src: "static/samples/street.jpg", label: "Street sample", name:"Cyclist", alt:"A cyclist crossing a street with cars and traffic lights." },
};

const CLASS_PRESETS = {
  all: [],
  people: ["person"],
  vehicles: ["bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat"],
  kitchen: ["bottle", "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange", "broccoli", "carrot", "hot dog", "pizza", "donut", "cake"],
};

const LOOKS = {
  plain: { effect: "none", grade: "none", mirror: false, note: "Plain: the outgoing picture is untouched." },
  call: { effect: "disappear", grade: "none", mirror: false, vanishMode: "people", note: "Call: people leave the outgoing picture." },
  booth: { effect: "portrait", grade: "warm", note: "Booth: a warm portrait with a soft background." },
};

// ------------------------------------------------------------------ setup ---

const ids = [
  "tallyLamp", "osdEngine", "osdSource", "osdFps", "osdLatency", "osdObjects", "engineButton", "paletteButton",
  "themeButton", "themeLabel", "helpButton", "monitor", "tallyTag", "monitorTitle", "monitorMeta", "videoStage",
  "video", "studioCanvas", "heatmap", "overlay", "boothCountdown", "modelOverlay", "modelOverlayStatus", "emptyState",
  "frameExport", "runtimeLocation", "engineSummary", "engineSettings", "filterSummary", "demoBadge", "hudState", "invisibleChip", "maskChip", "hudStats", "cameraToggle", "cameraToggleLabel",
  "pauseButton", "pauseLabel", "snapshotButton", "uploadDetect", "zoneButton", "fullscreenButton", "classChips",
  "nowEmpty", "diaryLatest", "engineList", "engineNote", "confidenceRange", "confidenceValue", "fpsRange", "fpsValue",
  "widthRange", "widthValue", "classSearch", "classChipList", "classNote", "labelToggle", "cornerBoxToggle",
  "trailToggle", "glideToggle", "ghostToggle", "ghostOpacityRange", "ghostOpacityValue", "heatmapToggle",
  "privacyToggle", "privacyBlurRange", "privacyBlurValue", "privacyNote", "uploadDetectStatus", "studioNote",
  "maskToggle", "maskNote", "vanishMode", "padRange", "padValue", "backgroundColor", "plateNote", "gradeSelect",
  "mirrorToggle", "autoFrameToggle", "nameplateInput", "burnHudToggle", "photoBoothButton", "boothPreview",
  "downloadBooth", "cleanFeedButton", "recordButton", "virtualCamToggle", "virtualCamStatus", "videoAppSelect",
  "videoAppGuide", "roiDrawButton", "roiClearButton", "roiStatus", "zoneList", "alertSoundToggle",
  "spatialAudioToggle", "sonifyToggle", "filmstripCount", "alertFilmstrip", "exportFilmstrip", "sessionFrames",
  "sessionDetections", "sessionClasses", "roiAlerts", "latencyAvg", "latencyChart", "densityAvg", "densityChart",
  "radarCount", "proximityRadar", "diaryCount", "diaryEmpty", "diaryList", "lastUpdated", "detectionList",
  "historyCount", "historyList", "exportHistoryButton", "clearHistoryButton", "copilotModel", "copilotModels",
  "copilotKey", "copilotUseScene", "copilotAttachFrame", "copilotPrivacy", "copilotThread", "copilotInput",
  "copilotListen", "copilotAsk", "copilotStatus", "paletteDialog", "paletteInput", "paletteList", "helpDialog",
  "shortcutList", "toasts", "srSummary", "captureCanvas", "videoFile", "videoTransport", "videoSeek", "videoTime",
];
const els = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
els.stage = els.videoStage;
els.providerButtons = $$("[data-provider]");
els.providerGroup = $(".provider-switch");

const storage = (() => {
  try {
    const probe = "__rtd_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
})();

let settings = loadSettings(storage);
const toast = createToaster(els.toasts);
const browserSession = createBrowserSession();
const glide = createGlide();
const segmenter = createPersonSegmenter();
let serverRuntime = null;

const state = {
  serverAvailable: false,
  yoloStatus: "unknown",
  yoloError: "",
  engineId: "efficientdet-lite0",
  engineLoading: false,
  source: null,
  stream: null,
  demoTimer: null,
  loopTimer: null,
  paused: false,
  inFlight: false,
  frameReport: null,
  detections: [],
  privacyDetections: [],
  ghosts: [],
  frameSize: { width: 640, height: 360 },
  classCounts: {},
  latency: [],
  density: [],
  fpsFrames: 0,
  fpsStartedAt: performance.now(),
  fps: 0,
  heat: Array.from({ length: 16 * 9 }, () => 0),
  rois: [],
  roiDrawing: false,
  roiStart: null,
  roiPreview: null,
  roiOccupied: [],
  roiCooldown: [],
  zoneCounts: [],
  zoneAlerts: [],
  history: [],
  filmstrip: [],
  diary: [],
  diaryCounts: {},
  diaryReady: false,
  diaryLast: "",
  session: { frames_processed: 0, detections_total: 0, classes_seen: [], roi_alerts: 0 },
  plate: null,
  capturePlate: false,
  emptyPlateFrames: 0,
  crop: null,
  mask: null,
  maskAt: 0,
  maskStatus: "idle",
  cleanFeedWindow: null,
  studioChannel: null,
  cleanFeedSentAt: 0,
  virtualCamOn: false,
  virtualCamBusy: false,
  virtualCamSentAt: 0,
  recorder: null,
  recordChunks: [],
  boothRunning: false,
  boothStrip: null,
  lastFitted: null,
  srText: "",
  srAt: 0,
  tally: "off",
  // Bumped on every source change; a result tagged with an older generation is dropped.
  sourceGen: 0,
  sourceRequest: 0,
  stillRun: 0,
};

const apiUrl = (path) => new URL(path, document.baseURI).toString();
const reducedMotion = () => prefersReducedMotion();
const activeEngine = () => (state.engineId === "server" ? SERVER_ENGINE : engineById(state.engineId));
const isLive = () => Boolean(state.source && !state.source.disconnected && state.source.kind !== "still");

function persist() {
  saveSettings(storage, settings);
}

function update(patch) {
  const wasSafe = pixelsAvailable();
  settings = { ...settings, ...patch };
  $("#imageReview").classList.toggle("hide-previews", settings.privacyMode);
  if (patch.privacyMode) {
    atlas.clear();
    learning.clear();
    labelStudio.close();
    collection.clear();
    toast.show("Privacy on. Object crops cleared and pinning disabled.");
  }
  if (wasSafe !== pixelsAvailable() || "showLabels" in patch) syncCompare();
  if (wasSafe !== pixelsAvailable()) {
    if (!state.source) preview.refresh();
    else if (state.source.kind === "still") renderDetectionList();
  }
  persist();
  if (!state.source && ("confidence" in patch || "selectedClasses" in patch)) { preview.refresh(); syncLabels(); }
  if ("showLabels" in patch) $("#quickLabels").setAttribute("aria-pressed", String(settings.showLabels));
  if (!state.source && ("showLabels" in patch || "cornerBoxes" in patch || "privacyMode" in patch || "privacyBlur" in patch)) {
    preview.paint();
  }
}

// ----------------------------------------------------------------- theme ---

let currentTheme = "dark";

function applyTheme(theme) {
  currentTheme = theme;
  document.documentElement.dataset.theme = theme;
  const names = { system: "match system", dark: "dark", light: "light" };
  els.themeLabel.textContent = `Theme: ${names[theme]}`;
  els.themeButton.title = `Theme: ${names[theme]}`;
}

function cycleTheme() {
  const theme = nextTheme(currentTheme);
  saveTheme(storage, theme);
  applyTheme(theme);
  toast.show(`Theme: ${theme === "system" ? "match system" : theme}`);
}

// --------------------------------------------------------------- engines ---

function yoloAvailable() {
  return state.serverAvailable && state.yoloStatus !== "error";
}

const urlEngine = engineFromUrl(location.search);

function resolveEngine(id) {
  if (id === "server") {
    return yoloAvailable() ? "server" : defaultEngineId(false);
  }
  if (id && id !== "auto" && engineById(id)) {
    return id;
  }
  return defaultEngineId(false);
}

function renderEngineList() {
  const listed = state.engineId && !ENGINES.some((engine) => engine.id === state.engineId)
    ? [...ENGINES, engineById(state.engineId)]
    : ENGINES;
  els.engineList.replaceChildren(
    ...listed.map((engine) => {
      const disabled = engine.id === "server" && !yoloAvailable();
      const tags = [...(engine.tags || [])];
      let description = engine.description;
      if (engine.id === "server") {
        description = `Sends frames to ${location.origin} · ${state.yoloStatus}`;
        if (!state.serverAvailable) {
          description = "Run python -m app on this computer, then open 127.0.0.1:8000.";
          tags.push("Not running");
        } else if (state.yoloStatus === "error") {
          description = state.yoloError || "The server is running but YOLOv8 could not load.";
          tags.push("Unavailable");
        } else if (state.yoloStatus === "mock") {
          tags.push("Simulated");
        }
      }
      const input = h("input", {
        type: "radio",
        name: "engine",
        value: engine.id,
        checked: state.engineId === engine.id,
        disabled,
        onChange: () => selectEngine(engine.id, { user: true }),
      });
      return h(
        "label",
        { class: "engine" },
        input,
        h("span", { class: "engine-name" }, engine.label, ...tags.map((tag) => h("span", { class: "engine-tag" }, tag))),
        h("span", { class: "engine-desc" }, description),
      );
    }),
  );
}

function updateEngineUi() {
  const engine = activeEngine();
  const server = state.engineId === "server";
  els.osdEngine.textContent = engine?.short || "None";
  els.engineNote.textContent = server
    ? `Frames go to ${location.origin} · ${state.yoloStatus}.`
    : "This engine processes images and video in your browser.";
  els.privacyNote.textContent = server
    ? "Blur uses previous detections and can miss people. Still images go to the server unblurred. Server indexing requires blur to be off."
    : "Frames stay in this tab. Blur covers detected people only and can miss people between samples.";
  els.runtimeLocation.parentElement.dataset.server = String(server);
  els.runtimeLocation.textContent = server
    ? (state.yoloStatus === "mock" ? "Simulated server" : "Server engine")
    : state.engineId === "fake" ? "Simulated browser" : "Browser engine";
  els.engineSummary.textContent = engine?.short || "None";
  for (const input of $$('input[name="engine"]')) {
    input.checked = input.value === state.engineId;
  }
}

function setLoading(message) {
  els.modelOverlay.hidden = !message || !state.source;
  if (message) {
    els.modelOverlayStatus.textContent = message;
  }
}

const engineLoads = new Map();

/** Load the active browser engine once, however many callers ask at the same moment. */
function ensureEngine() {
  const engine = activeEngine();
  if (!engine || engine.kind === "server" || engine.ready) {
    // A download for an engine the user has since switched away from must not keep covering the monitor.
    if (!engineLoads.has(state.engineId)) {
      setLoading("");
    }
    return Promise.resolve(engine);
  }
  setLoading(`Loading ${engine.short}`);
  if (engineLoads.has(engine.id)) {
    return engineLoads.get(engine.id);
  }
  state.engineLoading = true;
  const isActive = () => state.engineId === engine.id;
  const load = engine
    .load((message) => {
      if (isActive()) {
        setLoading(message);
      }
    })
    .then(() => {
      if (isActive()) {
        toast.ok(`${engine.short} is ready`);
      }
      return engine;
    })
    .catch((error) => {
      if (!isActive()) {
        throw error;
      }
      const fallback = engineById(FALLBACK_ENGINE_ID);
      if (engine.id !== fallback.id) {
        toast.error(`${engine.short} could not start here (${error.message || "load failed"}). Using ${fallback.short}.`);
        state.engineId = fallback.id;
        updateEngineUi();
        engineLoads.delete(engine.id);
        return ensureEngine();
      }
      toast.error(error.message || "The model could not load. Check the connection and try again.");
      throw error;
    })
    .finally(() => {
      engineLoads.delete(engine.id);
      state.engineLoading = engineLoads.size > 0;
      if (!engineLoads.has(state.engineId)) {
        setLoading("");
      }
    });
  engineLoads.set(engine.id, load);
  return load;
}

async function selectEngine(id, { user = false } = {}) {
  if (id === "server" && !yoloAvailable()) {
    toast.error(state.serverAvailable ? state.yoloError || "YOLOv8 is not available on this server." : "No local server here. Run python -m app to use YOLOv8.");
    updateEngineUi();
    return;
  }
  if (id === "server" && state.engineId !== id &&
      (!user || !confirm(`Send media to ${location.origin} for ${state.yoloStatus === "mock" ? "simulated" : "YOLO"} detection? This includes images and video frames until you switch back or reload.`))) {
    updateEngineUi();
    return;
  }
  const previous = state.engineId;
  state.engineId = resolveEngine(id);
  if (user) {
    update({ engine: state.engineId });
  }
  updateEngineUi();
  if (previous !== state.engineId) {
    state.stillRun += 1;
    state.sourceGen++;
    review.changeEngine();
    browserSession.resetTracks();
    glide.reset();
  }
  if (review.indexed) { serverRuntime?.disconnect(); return; }
  if (imageQueue.entries.length) {
    serverRuntime?.disconnect();
    if (previous !== state.engineId) recheckImages();
    return;
  }
  if (state.engineId === "server") {
    if (isLive()) {
      ensureServerRuntime().connect();
    }
  } else {
    serverRuntime?.disconnect();
    if (state.source) {
      await ensureEngine().catch(() => {});
    }
  }
  if (isLive()) {
    // The loop may have stopped after a failed load; picking a working engine starts it again.
    scheduleTick(0);
  }
  if (state.source?.kind === "still") runStill();
  else refreshPausedClip();
}

// ---------------------------------------------------------------- server ---

function ensureServerRuntime() {
  if (serverRuntime) {
    return serverRuntime;
  }
  serverRuntime = createServerRuntime({
    onStatus(status) {
      if (status === "open") {
        sendDetectionConfig();
      }
      els.hudState.textContent = status === "reconnecting" && state.source ? "Reconnecting" : hudLabel();
    },
    onDetections(payload, frame) {
      // A reply for a frame grabbed before the source changed belongs to the old source.
      if (state.engineId === "server" && frame?.generation === state.sourceGen && !review.indexed) {
        acceptFrame(frame, payload);
      }
    },
    onError(message, code) {
      if (code === "model_unavailable") {
        state.yoloStatus = "error";
        state.yoloError = message;
        renderEngineList();
        toast.error(message);
        selectEngine(defaultEngineId(false));
        return;
      }
      els.lastUpdated.textContent = message;
      if (code.startsWith("close_")) {
        toast.error(message);
      }
    },
    onRoiAck(payload) {
      if (typeof payload.roi_alerts === "number") {
        state.session.roi_alerts = payload.roi_alerts;
        els.roiAlerts.textContent = String(payload.roi_alerts);
      }
    },
  });
  return serverRuntime;
}

function sendDetectionConfig() {
  if (state.engineId === "server") {
    ensureServerRuntime().sendConfig(detectionOptions());
  }
}

async function probeHealth() {
  if (location.hostname.endsWith(".github.io")) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(apiUrl("health"), { cache: "no-store", signal: controller.signal });
    if (!response.ok || response.status === 204) {
      return null;
    }
    const payload = await response.json();
    return payload?.status === "ok" ? payload : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

// --------------------------------------------------------------- sources ---

let pendingSource = new AbortController();

function beginSourceRequest({ keepImageReview = false } = {}) {
  pendingSource.abort();
  pendingSource = new AbortController();
  if (!keepImageReview) closeImageReview();
  els.cameraToggle.disabled = false;
  return ++state.sourceRequest;
}

function currentSource() {
  return state.source?.element || null;
}

function sourceSize(source) {
  return {
    width: source?.videoWidth || source?.naturalWidth || source?.width || state.frameSize.width,
    height: source?.videoHeight || source?.naturalHeight || source?.height || state.frameSize.height,
  };
}

function setStageRatio(width, height) {
  if (width > 0 && height > 0) {
    els.stage.style.setProperty("--stage-ratio", `${width} / ${height}`);
  }
}

function clearStageMedia({ keepCamera = false } = {}) {
  state.source?.clip?.dispose();
  window.clearInterval(state.demoTimer);
  state.demoTimer = null;
  for (const node of $$(".still-frame, .demo-feed", els.stage)) {
    node.remove();
  }
  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
  }
  if (!keepCamera) els.video.srcObject = null;
  els.video.hidden = false;
  els.demoBadge.hidden = true;
}

function resetSourceState() {
  state.frameReport = null;
  els.frameExport.disabled = true;
  state.detections = [];
  state.privacyDetections = [];
  state.ghosts = [];
  state.classCounts = {};
  state.roiOccupied = state.rois.map(() => false);
  state.zoneCounts = state.rois.map(() => 0);
  state.mask = null;
  segmenter.resetMask();
  state.crop = null;
  state.heat.fill(0);
  // The plate belongs to one source, and nothing is learned before that source has detections.
  state.plate = null;
  state.detectionsReady = false;
  compare.setAvailable(false);
  state.maskMissed = false;
  glide.reset();
  browserSession.resetTracks();
  serverRuntime?.resetTracks();
  // A new source starts a fresh diary baseline instead of logging everything as "left".
  state.diaryReady = false;
  state.diaryCounts = {};
  state.diaryLast = "";
  state.fpsFrames = 0;
  state.fps = 0;
  state.fpsStartedAt = performance.now();
  state.latency = [];
  state.density = [];
  els.osdFps.textContent = "—";
  els.osdLatency.textContent = "—";
  els.osdObjects.textContent = "0";
  els.hudStats.textContent = "0 objects";
  els.radarCount.textContent = "0 objects";
  els.latencyAvg.textContent = "0 ms avg";
  els.densityAvg.textContent = "0 avg";
  els.lastUpdated.textContent = "";
  els.srSummary.textContent = "";
  state.srText = "";
  renderCharts();
  renderClassChips();
  renderDetectionList();
  updateStudioChips();
}

let showBoxes = true;
const compare = createCompare({
  stage: els.stage, button: $("#compareButton"), overlays: [els.overlay, els.heatmap, $("#previewOverlay")],
});
const collection = createCollection({
  button: $("#collectionButton"), count: $("#collectionCount"), toast:toast.show,
});
const objects = createObjects({
  stage:els.stage, list:els.detectionList, detail:$("#objectDetail"), jump:$("#inspectJump"), scale:$("#scoreScale"),
  collection, repaint:() => preview.paint(), reveal:() => tabs.select("detect"),
  canInspect:() => pixelsAvailable() && !state.roiDrawing,
});
const preview = createPreview({
  stage:els.stage, image:$("#previewImage"), overlay:$("#previewOverlay"), count:els.osdObjects,
  title:$("#sampleName"), size:$("#sampleSize"), objects, note:$("#previewInfo"), scenes:SAMPLE_SCENES,
  isIdle:() => !state.source, getSettings:() => settings, getBoxes:() => showBoxes,
});

function pixelsAvailable() {
  return !settings.privacyMode && (!state.source || (settings.studioEffect === "none" &&
    !settings.mirror && !settings.autoFrame && !settings.nameplate && !settings.burnHud && settings.grade === "none"));
}

function syncCompare() {
  syncLabels();
  compare.setAvailable(pixelsAvailable() && !state.roiDrawing && (showBoxes || settings.showLabels) &&
    (state.source ? state.detectionsReady : preview.ready));
}

async function showPreview(id = preview.id) {
  const request = state.sourceRequest;
  const current = () => !state.source && request === state.sourceRequest;
  els.frameExport.disabled = els.snapshotButton.disabled = $("#runSample").disabled = true;
  compare.setAvailable(false);
  try {
    await preview.load(id, current);
  } catch {
    if (!current()) return;
    if (preview.ready) preview.refresh();
    else $("#previewInfo").textContent = "Sample unavailable. Open an image or run detection.";
    toast.error("Could not open the sample. Check your connection or run detection.");
  }
  if (!current()) return;
  $("#runSample").disabled = false;
  els.snapshotButton.disabled = !preview.ready;
  els.frameExport.disabled = !preview.ready;
  syncTransport();
  syncCompare();
}

function openScene(id) {
  // Honour explicit engine selection. The prepared gallery uses Lite0 only.
  if (state.engineId !== "efficientdet-lite0") return loadSample(id);
  if (state.source) return detachSource(id);
  beginSourceRequest();
  return showPreview(id);
}

function hudLabel() {
  if (!state.source) {
    return "Idle";
  }
  if (state.source.kind === "video" && state.source.element.ended) return "Ended";
  if (state.paused) {
    return "Paused";
  }
  return { camera: "Live", synthetic: "Synthetic", still: "Still", video: "Playing" }[state.source.kind] || "Live";
}

function attachSource(source, prepared) {
  state.sourceGen += 1;
  clearTimeout(state.loopTimer);
  state.source = source;
  source.runId = crypto.randomUUID();
  review.attach(source, prepared);
  startRendering();
  state.paused = source.kind === "video";
  resetSourceState();
  els.emptyState.hidden = true;
  const size = sourceSize(source.element);
  setStageRatio(size.width, size.height);
  els.monitorMeta.textContent = `${size.width}×${size.height}`;
  state.frameSize = { width: size.width, height: size.height };
  syncTransport();
  els.monitorTitle.textContent = source.label;
  els.osdSource.textContent = source.short || source.label;
  els.hudState.textContent = hudLabel();
  els.demoBadge.hidden = source.kind !== "synthetic";
  updateStudioChips();
  updateTally();
}

function detachSource(nextScene = preview.id) {
  beginSourceRequest();
  state.sourceGen += 1;
  clearTimeout(state.loopTimer);
  // Finish and save a running clip rather than recording a frozen picture.
  if (state.recorder && state.recorder.state !== "inactive") {
    state.recorder.stop();
  }
  serverRuntime?.disconnect();
  clearStageMedia();
  state.source = null;
  review.attach(null);
  state.paused = false;
  setLoading("");
  resetSourceState();
  stopRendering();
  els.emptyState.hidden = false;
  els.uploadDetectStatus.textContent = "";
  els.monitorTitle.textContent = "No source";
  els.monitorMeta.textContent = "";
  els.osdSource.textContent = "None";
  els.osdFps.textContent = "—";
  els.osdLatency.textContent = "—";
  els.osdObjects.textContent = "0";
  els.hudState.textContent = "Idle";
  els.hudStats.textContent = "0 objects";
  setRoiDrawing(false);
  syncTransport();
  updateTally();
  showPreview(nextScene);
}

async function requestCameraStream() {
  const mediaDevices = navigator.mediaDevices;
  if (!mediaDevices?.getUserMedia) {
    return { stream: null, reason: "This browser cannot use a camera here. Camera access needs https or localhost." };
  }
  let timedOut = false;
  const request = mediaDevices
    .getUserMedia({ audio: false, video: { facingMode: { ideal: "user" }, width: { ideal: 1280 }, height: { ideal: 720 } } })
    .then((stream) => {
      if (timedOut) {
        stream.getTracks().forEach((track) => track.stop());
        return null;
      }
      return stream;
    });
  const timeout = new Promise((resolve) => {
    window.setTimeout(() => {
      timedOut = true;
      resolve(null);
    }, CAMERA_TIMEOUT_MS);
  });
  try {
    const stream = await Promise.race([request, timeout]);
    return { stream, reason: stream ? "" : "The camera did not answer within 8 seconds." };
  } catch (error) {
    const blocked = error?.name === "NotAllowedError" || error?.name === "SecurityError";
    return {
      stream: null,
      reason: blocked
        ? "Camera access is blocked. Allow it from the address bar to go live."
        : error?.name === "NotFoundError"
          ? "No camera was found."
          : error?.message || "The camera could not start.",
    };
  }
}

async function startCamera() {
  if (state.source?.kind === "camera") {
    return;
  }
  const request = beginSourceRequest();
  resumeAudio();
  els.cameraToggle.disabled = true;
  els.cameraToggleLabel.textContent = "Starting camera";
  const camera = await requestCameraStream();
  if (request !== state.sourceRequest) {
    camera.stream?.getTracks().forEach((track) => track.stop());
    return;
  }
  els.cameraToggle.disabled = false;
  if (!camera.stream) {
    syncTransport();
    if (state.source) { toast.error(camera.reason); return; }
    toast.error(`${camera.reason} Showing the desk sample instead.`);
    await loadSample("desk");
    return;
  }
  els.video.srcObject = camera.stream;
  await els.video.play().catch(() => {});
  if (!els.video.videoWidth) {
    await new Promise((resolve) => {
      els.video.addEventListener("loadedmetadata", resolve, { once: true });
      window.setTimeout(resolve, 1500);
    });
  }
  if (request !== state.sourceRequest) {
    camera.stream.getTracks().forEach((track) => track.stop());
    if (els.video.srcObject === camera.stream) els.video.srcObject = null;
    return;
  }
  clearStageMedia({ keepCamera: true });
  state.stream = camera.stream;
  for (const track of camera.stream.getVideoTracks()) {
    track.addEventListener("ended", () => {
      if (state.stream !== camera.stream) return;
      state.source.disconnected = true;
      state.paused = true;
      review.finish();
      serverRuntime?.disconnect();
      syncTransport();
      els.hudState.textContent = "Disconnected";
      state.sourceGen++;
      clearTimeout(state.loopTimer);
      toast.error("Camera disconnected. Export your review before closing the source.");
    }, {once:true});
  }
  const trackLabel = camera.stream.getVideoTracks()[0]?.label || "Camera";
  attachSource({ kind: "camera", element: els.video, label: trackLabel, short: "Camera" });
  await startDetection();
}

function startSynthetic() {
  beginSourceRequest();
  clearStageMedia();
  const canvas = document.createElement("canvas");
  canvas.className = "demo-feed";
  canvas.width = 960;
  canvas.height = 540;
  canvas.setAttribute("aria-label", "Synthetic test feed");
  els.stage.insertBefore(canvas, els.heatmap);
  els.video.hidden = true;
  const draw = () => drawSyntheticFrame(canvas);
  draw();
  state.demoTimer = window.setInterval(draw, 1000 / 24);
  attachSource({ kind: "synthetic", element: canvas, label: "Synthetic test feed", short: "Synthetic" });
  startDetection();
}

function renderClipTime(video) {
  const duration = clipDuration(video);
  const elapsed = clipClock(video.currentTime);
  const total = duration ? clipClock(duration) : "—";
  els.videoSeek.disabled = !duration;
  els.videoSeek.max = String(duration);
  els.videoSeek.value = String(video.currentTime);
  els.videoSeek.setAttribute("aria-valuetext", duration ? `${elapsed} of ${total}` : elapsed);
  els.videoTime.textContent = `${elapsed} / ${total}`;
}

// A paused clip needs exactly one result for the displayed frame, including after a settings change.
function refreshPausedClip() {
  if (state.source?.kind !== "video" || !state.paused) return;
  state.sourceGen += 1;
  state.source.needsFrame = true;
  scheduleTick(0);
}

async function openVideo(file, prepared) {
  const request = beginSourceRequest({ keepImageReview: true });
  let clip;
  try {
    clip = await loadLocalVideo(file, pendingSource.signal);
  } catch (error) {
    if (request === state.sourceRequest) toast.error(error.message || "This video could not be opened.");
    return;
  }
  if (request !== state.sourceRequest) {
    clip.dispose();
    return;
  }
  const video = clip.element;
  closeImageReview();
  clearStageMedia();
  els.video.hidden = true;
  els.stage.insertBefore(video, els.studioCanvas);
  attachSource({ kind: "video", element: video, clip, file, label: file.name, short: "Video", needsFrame: !prepared }, prepared);
  const options = { signal: clip.events };

  const syncPlayback = () => {
    state.paused = video.paused || video.ended;
    syncTransport();
    els.hudState.textContent = hudLabel();
    if (state.paused) {
      els.osdFps.textContent = "—";
      refreshPausedClip();
    } else {
      scheduleTick(0);
    }
    renderClipTime(video);
  };
  video.addEventListener("play", syncPlayback, options);
  video.addEventListener("pause", syncPlayback, options);
  video.addEventListener("ended", syncPlayback, options);
  video.addEventListener("seeking", () => {
    // Trail, mask, heatmap and zone-entry state belong to the preceding timeline.
    state.sourceGen += 1;
    resetSourceState();
    review.resetFrame();
    state.source.zoneBaseline = true;
    state.source.needsFrame = true;
    renderZones();
    renderClipTime(video);
  }, options);
  video.addEventListener("seeked", () => {
    state.source.needsFrame = true;
    if (review.indexed) renderFrame(performance.now());
    scheduleTick(0);
    syncTransport();
    els.hudState.textContent = hudLabel();
    renderClipTime(video);
  }, options);
  video.addEventListener("timeupdate", () => renderClipTime(video), options);
  video.addEventListener("durationchange", () => renderClipTime(video), options);
  video.addEventListener("error", () => {
    detachSource();
    toast.error("This browser could not continue decoding the video.");
  }, options);

  renderClipTime(video);
  if (!prepared) await startDetection();
  else {
    serverRuntime?.disconnect();
    setLoading("");
    // Give WebKit a paint with the player attached. Shared searches must
    // not start decoding thumbnails while the initial seek is still pending.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (state.source?.element !== video || state.sourceRequest !== request) return;
    review.initialSelection();
    if (video.seeking) {
      await new Promise(resolve => {
        const events = new AbortController();
        const timer = setTimeout(finish, 5000);
        function finish() {
          clearTimeout(timer);
          events.abort();
          resolve();
        }
        clip.events.addEventListener("abort", finish, { signal: events.signal });
        video.addEventListener("seeked", finish, { signal: events.signal });
      });
    }
  }
}

function drawSyntheticFrame(canvas) {
  const context = canvas.getContext("2d");
  const { width, height } = canvas;
  const t = performance.now() / 1000;
  const bars = ["#c0c0c0", "#c0c000", "#00c0c0", "#00c000", "#c000c0", "#c00000", "#0000c0"];
  bars.forEach((color, index) => {
    context.fillStyle = color;
    context.fillRect((index * width) / bars.length, 0, width / bars.length + 1, height * 0.7);
  });
  context.fillStyle = "#121418";
  context.fillRect(0, height * 0.7, width, height * 0.3);
  const x = width * (0.5 + Math.sin(t * 0.9) * 0.32);
  context.fillStyle = "#f5f6f7";
  context.beginPath();
  context.arc(x, height * 0.85, 26, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#f5f6f7";
  context.font = '650 26px "Saira", ui-sans-serif, sans-serif';
  context.fillText("Synthetic test feed", 28, height * 0.7 + 44);
  context.font = '500 16px "Saira", ui-sans-serif, sans-serif';
  context.fillText("For checking the pipeline. The models see no real objects here.", 28, height * 0.7 + 72);
}

function showStill(image, label, short, reviewEntry = null, sampleId = null) {
  clearStageMedia();
  const canvas = image instanceof HTMLCanvasElement ? image : imageCanvas(image);
  canvas.className = "still-frame";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", label);
  els.stage.insertBefore(canvas, els.heatmap);
  els.video.hidden = true;
  attachSource({ kind: "still", element: canvas, label, short, reviewEntry, sampleId });
}

function imageCanvas(image, maxEdge = Infinity) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function loadSample(id) {
  const scene = SAMPLE_SCENES[id];
  if (!scene) {
    return;
  }
  const request = beginSourceRequest();
  // While the next sample decodes, the previous result must not look export-ready.
  els.frameExport.disabled = true;
  if (navigator.userActivation?.hasBeenActive) resumeAudio();
  try {
    const image = await loadImage(scene.src);
    if (request !== state.sourceRequest) return;
    showStill(image, scene.label, scene.label.replace(" sample", ""), null, id);
    await runStill();
  } catch (error) {
    if (request === state.sourceRequest) {
      els.frameExport.disabled = state.source ? !state.frameReport : !preview.ready;
      toast.error(error.message || "That sample could not load.");
    }
  }
}

// Keep files and tiny thumbnails in the queue. Only the monitor and the current
// inference need decoded pixels, even for a long selection of phone photos.
let selectedImage = null;
const imageIndex = createImageIndex(analyzeReviewEntry, (payload, all) => privacyBoxes.set(payload, all));
const imageQueue = createImageQueue(imageIndex.analyze, (changed) => {
  renderImageReview(imageQueue.entries, selectedImage, changed);
  search.refreshBatch();
  syncLabels();
  if (changed && state.source?.reviewEntry === changed) {
    if (changed.status === "ready") applyDetections(changed.result.payload, { replay: true });
    if (changed.status === "error") els.nowEmpty.textContent = changed.error;
  }
});
const renderImageReview = createImageReviewView($("#imageReview"), {
  select: selectReviewImage,
  retry: () => imageQueue.recheck(stillOptions(), true),
  save: () => {
    const blob = new Blob([JSON.stringify(imageReviewReport(imageQueue), null, 2)], { type: "application/json" });
    downloadBlob(blob, `image-review-${fileStamp()}.json`);
  },
  clear: () => {
    detachSource();
    document.querySelector('[data-action="source.open"]')?.focus();
  },
});

function stillOptions() {
  return { engineId: state.engineId, confidence: settings.confidence, classes: [...settings.selectedClasses] };
}

function closeImageReview() {
  if (!imageQueue.entries.length) return;
  if (state.source?.reviewEntry) state.source.reviewEntry = null;
  selectedImage = null;
  imageQueue.clear();
}

function openImages(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  detachSource();
  imageQueue.open(files, stillOptions());
}

function showReviewImage(entry, canvas) {
  selectedImage = entry;
  showStill(canvas, entry.file.name, "Image", entry);
  renderImageReview(imageQueue.entries, selectedImage);
  if (entry.result) {
    applyDetections(entry.result.payload, { replay: true });
  } else {
    els.osdObjects.textContent = "—";
    els.hudStats.textContent = "—";
    els.nowEmpty.textContent = entry.error || "Checking image…";
  }
}

async function selectReviewImage(entry) {
  if (state.source?.reviewEntry === entry) return;
  const request = beginSourceRequest({ keepImageReview: true });
  try {
    const image = await fileToImage(entry.file);
    if (request === state.sourceRequest) showReviewImage(entry, imageCanvas(image, REVIEW_MAX_EDGE));
  } catch (error) {
    if (request === state.sourceRequest) toast.error(error.message);
  }
}

async function analyzeReviewEntry(entry, options, signal) {
  const image = await fileToImage(entry.file);
  signal.throwIfAborted();
  const canvas = imageCanvas(image, REVIEW_MAX_EDGE);
  if (!entry.thumbnail) entry.thumbnail = imageCanvas(canvas, 384).toDataURL("image/jpeg", 0.8);
  if (!selectedImage) showReviewImage(entry, canvas);
  else renderImageReview(imageQueue.entries, selectedImage, entry);
  return inferStill(canvas, options, signal);
}

function recheckImages() {
  if (state.source?.reviewEntry) {
    resetSourceState();
    els.osdObjects.textContent = "—";
    els.hudStats.textContent = "—";
    els.nowEmpty.textContent = "Checking image…";
  }
  imageQueue.recheck(stillOptions());
}

// ------------------------------------------------------------- detection ---

function grabFrame() {
  const source = currentSource();
  if (!source) {
    return null;
  }
  const size = sourceSize(source);
  if (!size.width || !size.height) {
    return null;
  }
  if (source instanceof HTMLVideoElement && (source.seeking || source.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)) {
    return null;
  }
  const width = Math.min(settings.processingWidth, size.width);
  const height = Math.round(width * (size.height / size.width));
  const canvas = els.captureCanvas;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext("2d", { willReadFrequently: false });
  let frame;
  if (source instanceof HTMLVideoElement && globalThis.VideoFrame) {
    try { frame = new VideoFrame(source); } catch { /* Fall back to the playhead. */ }
  }
  const timeUs = frame?.timestamp ?? Math.round((source.currentTime ?? performance.now() / 1000) * 1e6);
  try { context.drawImage(frame || source, 0, 0, width, height); }
  finally { frame?.close(); }
  if (settings.privacyMode && state.engineId === "server") {
    cloakPeople(canvas);
  }
  return {canvas, timeUs, timing:frame ? "presentation" : "playhead"};
}

function cloakPeople(canvas) {
  const sx = canvas.width / Math.max(1, state.frameSize.width);
  const sy = canvas.height / Math.max(1, state.frameSize.height);
  const items = state.privacyDetections.map(({ label, box }) => ({
    label, box: { x: box.x * sx, y: box.y * sy, width: box.width * sx, height: box.height * sy },
  }));
  redactPeople(canvas.getContext("2d"), canvas, items,
    { x: 0, y: 0, scale: 1, width: canvas.width, height: canvas.height }, settings.privacyBlur);
}

async function startDetection() {
  if (state.engineId === "server") {
    ensureServerRuntime().connect();
  } else {
    await ensureEngine().catch(() => {});
  }
  // Always start the loop: tick skips frames until an engine is ready, so a later engine pick resumes it.
  scheduleTick(0);
}

function scheduleTick(delay) {
  clearTimeout(state.loopTimer);
  if (review.indexed) return;
  if (isLive() && (!state.paused || state.source.needsFrame)) {
    state.loopTimer = window.setTimeout(tick, delay);
  }
}

async function tick() {
  if (!isLive()) {
    return;
  }
  const started = performance.now();
  const generation = state.sourceGen;
  try {
    if ((!state.paused || state.source?.needsFrame) && !state.inFlight) await detectOnce();
  } catch (error) {
    if (generation === state.sourceGen) els.lastUpdated.textContent = error.message || "Capture interrupted.";
  } finally {
    const fps = review.active ? Math.max(5, settings.targetFps) : settings.targetFps;
    if (generation === state.sourceGen) scheduleTick(Math.max(0, 1000 / fps - (performance.now() - started)));
  }
}

let frameNumber = 0;
// Extra boxes never enter the filtered frame or batch export.
const privacyBoxes = new WeakMap();
function withPeople(classes) {
  return classes.length && !classes.includes("person") ? [...classes, "person"] : classes;
}

function detectionOptions() {
  if (review.active) return { confidence: 0.05, classes: [] };
  const { confidence, selectedClasses } = settings;
  return { confidence, classes: withPeople(selectedClasses) };
}

function acceptFrame(frame, payload) {
  if (!payload || frame.generation !== state.sourceGen || frame.engine !== state.engineId || review.indexed) return;
  const privacyItems = payload.detections;
  if (review.active) review.observe(frame, payload);
  if (review.active || settings.selectedClasses.length) {
    const detections = payload.detections.filter(d => d.confidence >= settings.confidence &&
      (!settings.selectedClasses.length || settings.selectedClasses.includes(d.label)));
    payload = { ...payload, detections, class_counts: countLabels(detections), confidence_threshold: settings.confidence };
  }
  const {pixels, ...sampled} = frame;
  sampled.engine = engineName(frame.engine);
  state.evidencePixels = pixels;
  applyDetections({ ...payload, sampled }, { privacyItems });
  state.evidencePixels = null;
}

async function detectOnce() {
  if (review.indexed || (state.engineId === "server" && serverRuntime?.busy)) return;
  const captured = performance.now();
  const sample = grabFrame();
  if (!sample) return;
  const {canvas, timeUs, timing} = sample;
  const gen = state.sourceGen;
  const frame = Object.freeze({ id:++frameNumber, generation:gen, runId:state.source.runId, engine:state.engineId,
    captured, timeUs, timing, width:canvas.width, height:canvas.height,
    pixels:canvas });
  if (state.engineId === "server") {
    const runtime = ensureServerRuntime();
    if (!runtime.isOpen || runtime.busy) {
      return;
    }
    state.inFlight = true;
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.75));
      const buffer = blob ? await blob.arrayBuffer() : null;
      if (buffer && state.engineId === "server" && gen === state.sourceGen) {
        runtime.sendFrame(buffer, frame);
      }
    } finally {
      state.inFlight = false;
    }
    return;
  }
  const engine = activeEngine();
  if (!engine?.ready) {
    return;
  }
  state.inFlight = true;
  try {
    const payload = await browserSession.detect(engine, canvas, detectionOptions());
    acceptFrame(frame, payload);
  } catch (error) {
    if (gen === state.sourceGen && state.engineId === engine.id) {
      els.lastUpdated.textContent = error.message || "Detection failed on this frame.";
    }
  } finally {
    state.inFlight = false;
  }
}

// Keep the same unfiltered candidate set for the single-image and batch
// editors. Display filters must not discard predictions from a score sweep.
const stillIndex = createImageIndex(inferStill, (payload, all) => privacyBoxes.set(payload, all));

async function inferStill(still, options, signal) {
  if (options.engineId !== "server") {
    // A review shares one engine load. A failed model download retries only on a new check.
    options.engineLoad ??= ensureEngine();
    const engine = await options.engineLoad;
    signal?.throwIfAborted();
    if (!engine || engine.kind === "server" || engine.id !== state.engineId) {
      throw new Error("The detection engine changed.");
    }
    const payload = await browserSession.detect(engine, still, { ...options, classes: withPeople(options.classes), track: false });
    return { engine: engine.id, payload };
  }

  const blob = await new Promise((resolve) => still.toBlob(resolve, "image/jpeg", 0.9));
  signal?.throwIfAborted();
  if (!blob) throw new Error("The image could not be encoded.");
  const form = new FormData();
  form.append("image", blob, "still.jpg");
  const started = performance.now();
  const response = await fetch(apiUrl(`api/detect?confidence=${options.confidence}`), { method: "POST", body: form, signal });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.detail || "The server could not check that image.");
  payload.rtt_ms = Math.round((performance.now() - started) * 10) / 10;
  return { engine: engineName("server"), payload };
}

async function runStill() {
  const source = state.source;
  if (source?.kind !== "still" || source.reviewEntry) return;
  const run = ++state.stillRun;
  const current = () => source === state.source && run === state.stillRun;
  const rechecking = state.detectionsReady;
  glide.reset();
  els.uploadDetectStatus.textContent = "";
  try {
    const options = stillOptions();
    const { payload } = await stillIndex.analyze(source.element, options, pendingSource.signal);
    if (current()) {
      source.candidates = stillIndex.raw(source.element, options);
      applyDetections(payload, { replay: rechecking });
      els.uploadDetectStatus.textContent = `${source.label} · ${plural(payload.detections.length, "object")}`;
    }
  } catch (error) {
    if (current()) {
      resetSourceState();
      els.osdObjects.textContent = "—";
      els.hudStats.textContent = "—";
      els.nowEmpty.textContent = error.message || "Detection failed.";
      els.uploadDetectStatus.textContent = els.nowEmpty.textContent;
      toast.error(els.nowEmpty.textContent);
    }
  }
}

function rerunIfStill() {
  if (imageQueue.entries.length) recheckImages();
  else if (state.source?.kind === "still") runStill();
  else refreshPausedClip();
}

function engineName(id) {
  return id === "server" && state.yoloStatus === "mock" ? "server-mock" : id;
}

function applyDetections(payload, { replay = false, privacyItems } = {}) {
  if (!payload || payload.type !== "detections" || !state.source) {
    return;
  }
  const now = performance.now();
  if (state.source.kind === "video") state.source.needsFrame = false;
  state.ghosts = settings.ghostMode ? state.detections.map((item) => ({ ...item, box: { ...item.box } })) : [];
  state.detections = payload.detections || [];
  state.privacyDetections = privacyItems ?? privacyBoxes.get(payload) ?? state.detections;
  if (!state.detectionsReady) {
    state.detectionsReady = true;
    syncCompare();
  }
  state.frameReport = {
    schema_version: 1,
    source: state.source.label,
    sampled: payload.sampled,
    engine: payload.sampled?.engine ?? state.source.reviewEntry?.result?.engine ?? engineName(state.engineId),
    confidence_threshold: payload.confidence_threshold,
    frame_width: payload.frame_width,
    frame_height: payload.frame_height,
    detections: state.detections,
    class_counts: payload.class_counts || countLabels(state.detections),
  };
  els.frameExport.disabled = false;
  if (state.source.kind === "still") syncLabels();
  state.classCounts = payload.class_counts || countLabels(state.detections);
  state.frameSize = { width: payload.frame_width || 1, height: payload.frame_height || 1 };
  glide.update(state.detections, state.frameSize, now);
  const latency = typeof payload.rtt_ms === "number" ? payload.rtt_ms : payload.latency_ms;
  if (replay && payload.sampled?.runId) state.heat.fill(0);
  updateHeatmap(state.heat, state.detections, state.frameSize);
  if (!replay) {
    noteSceneDiary(state.detections);
    if (settings.sonify) sonifyDetections(state.detections, { enabled: true, chord: true });
    state.density = [...state.density, state.detections.length].slice(-48);
    if (typeof latency === "number") state.latency = [...state.latency, latency].slice(-48);
    recordHistory(state.detections);
    updateSessionStats(payload.session);
    checkZones(state.detections);
    countFps();
  }
  renderReadouts(latency);
  renderClassChips();
  renderDetectionList();
  renderCharts();
  announce();
}

function countFps() {
  state.fpsFrames += 1;
  const elapsed = performance.now() - state.fpsStartedAt;
  if (elapsed >= 1000) {
    state.fps = Math.round((state.fpsFrames * 1000) / elapsed);
    state.fpsFrames = 0;
    state.fpsStartedAt = performance.now();
  }
}

function renderReadouts(latency) {
  const average = state.latency.length ? state.latency.reduce((sum, value) => sum + value, 0) / state.latency.length : 0;
  els.osdFps.textContent = isLive() ? `${state.paused ? 0 : state.fps} fps` : "Still";
  els.osdLatency.textContent = `${Math.round(latency ?? average)} ms`;
  els.osdObjects.textContent = String(state.detections.length);
  els.hudStats.textContent = plural(state.detections.length, "object");
  const size = state.source?.kind === "video" ? sourceSize(currentSource()) : state.frameSize;
  els.monitorMeta.textContent = `${size.width}×${size.height}`;
  els.lastUpdated.textContent = clockTime();
  els.latencyAvg.textContent = `${Math.round(average)} ms avg`;
  const density = state.density.length ? state.density.reduce((sum, value) => sum + value, 0) / state.density.length : 0;
  els.densityAvg.textContent = `${density.toFixed(1)} avg`;
  els.radarCount.textContent = plural(state.detections.length, "object");
}

function renderCharts() {
  if (els.latencyChart.offsetParent === null) {
    return;
  }
  drawSparkline(els.latencyChart, state.latency);
  drawBars(els.densityChart, state.density);
  drawRadar(els.proximityRadar, state.detections, state.frameSize);
}

function announce() {
  const now = performance.now();
  const entries = Object.entries(state.classCounts).sort((a, b) => b[1] - a[1]);
  const text = entries.length ? `In frame: ${entries.map(([label, count]) => `${count} ${label}`).join(", ")}.` : "Nothing detected.";
  if (text !== state.srText && now - state.srAt > 4000) {
    state.srText = text;
    state.srAt = now;
    els.srSummary.textContent = text;
  }
}

function renderClassChips() {
  const entries = Object.entries(state.classCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  els.nowEmpty.hidden = entries.length > 0;
  if (!state.source) {
    els.nowEmpty.textContent = "Open a source to see its objects and confidence scores.";
  } else if (!state.detectionsReady) {
    els.nowEmpty.textContent = "Waiting for a detection result.";
  } else if (!entries.length) {
    els.nowEmpty.textContent = settings.selectedClasses.length ? "Nothing from the class filter in frame." : "Nothing detected in frame.";
  }
  els.classChips.replaceChildren(
    ...entries.map(([label, count]) =>
      h("span", { class: "class-chip", style: { "--swatch": colorForLabel(label) } }, h("i"), label, h("b", {}, String(count))),
    ),
  );
}

function renderDetectionList() {
  const still = state.source?.kind === "still";
  objects.render(state.detections, still ? { ...state.frameSize, source:currentSource(), title:state.source.label } : null);
}

function recordHistory(detections) {
  if (!detections.length) {
    return;
  }
  const labels = Object.entries(countLabels(detections))
    .map(([label, count]) => (count > 1 ? `${count} ${label}` : label))
    .join(", ");
  if (state.history[0]?.labels === labels) {
    return;
  }
  state.history = [{ at: clockTime(), iso: new Date().toISOString(), labels, count: detections.length }, ...state.history].slice(0, 50);
  els.historyCount.textContent = String(state.history.length);
  els.historyList.replaceChildren(
    ...state.history.slice(0, 20).map((entry) => h("li", {}, h("time", {}, entry.at), h("span", {}, entry.labels))),
  );
  els.exportHistoryButton.disabled = false;
  els.clearHistoryButton.disabled = false;
}

function updateSessionStats(session) {
  if (!session) {
    return;
  }
  const roiAlerts = Math.max(state.session.roi_alerts || 0, session.roi_alerts || 0);
  state.session = { ...session, roi_alerts: roiAlerts };
  els.sessionFrames.textContent = String(session.frames_processed ?? 0);
  els.sessionDetections.textContent = String(session.detections_total ?? 0);
  els.sessionClasses.textContent = String(session.classes_seen?.length ?? 0);
  els.roiAlerts.textContent = String(roiAlerts);
}

// ------------------------------------------------------------ scene diary ---

function noteSceneDiary(detections) {
  const next = countLabels(detections);
  if (!state.diaryReady) {
    state.diaryCounts = next;
    state.diaryReady = true;
    return;
  }
  const line = diaryLine(diffCounts(state.diaryCounts, next));
  state.diaryCounts = next;
  if (!line || line === state.diaryLast) {
    return;
  }
  state.diaryLast = line;
  state.diary = [{ at: clockTime(), line }, ...state.diary].slice(0, 60);
  renderDiary();
}

function renderDiary() {
  els.diaryEmpty.hidden = state.diary.length > 0;
  els.diaryCount.textContent = String(state.diary.length);
  els.diaryList.replaceChildren(...state.diary.map((entry) => h("li", {}, h("time", {}, entry.at), h("span", {}, entry.line))));
  const latest = state.diary[0];
  els.diaryLatest.hidden = !latest;
  if (latest) {
    els.diaryLatest.textContent = `${latest.at}  ${latest.line}`;
  }
}

// ------------------------------------------------------------------ zones ---

function setRoiDrawing(active) {
  state.roiDrawing = active;
  if (active) objects.clear();
  syncCompare();
  els.stage.classList.toggle("is-drawing", active);
  els.zoneButton.setAttribute("aria-pressed", active ? "true" : "false");
  if (!active) {
    state.roiStart = null;
    state.roiPreview = null;
  }
}

function startZoneDraw() {
  if (tabs.current === "review" && review.zone) return review.drawZone();
  if (!state.source) {
    toast.show("Start a source first, then draw on the monitor.");
    return;
  }
  if (state.rois.length >= MAX_ROIS) {
    toast.show(`Three zones is the limit. Clear one to draw another.`);
    return;
  }
  setRoiDrawing(true);
  els.roiStatus.textContent = "Drag on the monitor to draw the zone. Esc cancels.";
  toast.show("Drag on the monitor to draw a zone.");
}

function renderZones() {
  els.roiClearButton.disabled = state.rois.length === 0;
  els.zoneList.replaceChildren(
    ...state.rois.map((roi, index) =>
      h(
        "li",
        { style: { "--swatch": ROI_COLORS[index % ROI_COLORS.length] } },
        h("i"),
        h("span", {}, `Zone ${index + 1}`),
        h("span", { class: "zone-count num" }, `${state.zoneCounts[index] || 0} inside · ${state.zoneAlerts[index] || 0} alerts`),
        h("button", { type: "button", onClick: () => removeZone(index), "aria-label": `Remove zone ${index + 1}` }, "Remove"),
      ),
    ),
  );
  if (!state.rois.length && !state.roiDrawing) {
    els.roiStatus.textContent = state.source ? "No zones yet. Press Draw zone, then drag on the monitor." : "No zones yet. Start a source, then draw on the monitor.";
  } else if (state.rois.length) {
    els.roiStatus.textContent = `${plural(state.rois.length, "zone")} armed. A zone alerts when something new enters it.`;
  }
}

function removeZone(index) {
  state.rois.splice(index, 1);
  state.roiOccupied.splice(index, 1);
  state.roiCooldown.splice(index, 1);
  state.zoneCounts.splice(index, 1);
  state.zoneAlerts.splice(index, 1);
  renderZones();
}

function clearZones() {
  state.rois = [];
  state.roiOccupied = [];
  state.roiCooldown = [];
  state.zoneCounts = [];
  state.zoneAlerts = [];
  setRoiDrawing(false);
  renderZones();
}

function checkZones(detections) {
  const afterSeek = state.source?.zoneBaseline;
  if (afterSeek) state.source.zoneBaseline = false;
  if (!state.rois.length) {
    return;
  }
  const now = performance.now();
  const inside = state.rois.map(() => []);
  for (const detection of detections) {
    const box = detection.box;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    state.rois.forEach((roi, index) => {
      if (pointInRoi(cx, cy, roi, state.frameSize.width, state.frameSize.height)) {
        inside[index].push(detection);
      }
    });
  }
  let changed = false;
  inside.forEach((items, index) => {
    const was = Boolean(state.roiOccupied[index]);
    const is = items.length > 0;
    if ((state.zoneCounts[index] || 0) !== items.length) {
      changed = true;
    }
    state.zoneCounts[index] = items.length;
    if (!afterSeek && is && !was && now - (state.roiCooldown[index] || 0) >= ROI_COOLDOWN_MS) {
      state.roiCooldown[index] = now;
      zoneAlert(items[0], index);
      changed = true;
    }
    state.roiOccupied[index] = is;
  });
  if (changed) {
    renderZones();
  }
}

function zoneAlert(detection, index) {
  state.zoneAlerts[index] = (state.zoneAlerts[index] || 0) + 1;
  state.session.roi_alerts = (state.session.roi_alerts || 0) + 1;
  els.roiAlerts.textContent = String(state.session.roi_alerts);
  toast.show(`${detection.label} entered zone ${index + 1}`);
  if (settings.alertSound) {
    playAlertTone();
  }
  if (settings.spatialAudio) {
    playSpatialPing(detection, state.frameSize.width, { enabled: true });
  }
  captureFilmstrip(`${detection.label} · zone ${index + 1}`);
  if (state.engineId === "server") {
    ensureServerRuntime().sendRoiAlert();
  } else {
    state.session.roi_alerts = browserSession.recordRoiAlert();
    els.roiAlerts.textContent = String(state.session.roi_alerts);
  }
}

function captureFilmstrip(label) {
  const source = state.evidencePixels || currentSource();
  if (!source || !state.lastFitted) {
    return;
  }
  const canvas = cloneFrame(source);
  if (settings.privacyMode) cloakPeople(canvas);
  state.filmstrip = [{ label, at: clockTime(), url: canvas.toDataURL("image/jpeg", 0.7) }, ...state.filmstrip].slice(0, 8);
  els.filmstripCount.textContent = String(state.filmstrip.length);
  els.exportFilmstrip.disabled = false;
  els.alertFilmstrip.replaceChildren(
    ...state.filmstrip.map((clip) => h("figure", {}, h("img", { src: clip.url, alt: clip.label }), h("figcaption", {}, `${clip.at}  ${clip.label}`))),
  );
}

function exportGallery() {
  if (!state.filmstrip.length) {
    return;
  }
  const escape = (value) => String(value).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  const cards = state.filmstrip
    .map((clip) => `<figure><img src="${clip.url}" alt="${escape(clip.label)}"><figcaption>${escape(clip.at)}  ${escape(clip.label)}</figcaption></figure>`)
    .join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Zone alerts</title><style>body{margin:0;padding:24px;background:#1c1f24;color:#e8eaed;font-family:system-ui,sans-serif}h1{font-size:20px}div{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}figure{margin:0;border:1px solid #373c45;border-radius:8px;overflow:hidden}img{width:100%;display:block}figcaption{padding:8px;font-size:13px;color:#a9b0b9}</style></head><body><h1>Zone alerts</h1><div>${cards}</div></body></html>`;
  downloadBlob(new Blob([html], { type: "text/html" }), `zone-alerts-${fileStamp()}.html`);
  toast.ok("Gallery saved");
}

// ------------------------------------------------------------------ studio ---

function studioOutputWanted() {
  return (
    settings.studioEffect !== "none" ||
    settings.grade !== "none" ||
    settings.mirror ||
    settings.autoFrame ||
    cleanNameplate(settings.nameplate) !== "" ||
    settings.burnHud ||
    state.virtualCamOn ||
    Boolean(state.cleanFeedWindow) ||
    Boolean(state.recorder) ||
    state.boothRunning
  );
}

function maskWanted() {
  return settings.useMask && MASK_EFFECTS.has(settings.studioEffect) && settings.vanishMode === "people" && Boolean(state.source);
}

function ensureMask() {
  if (!maskWanted() || segmenter.ready || state.maskStatus === "loading") {
    return;
  }
  if (state.maskStatus === "failed") {
    return;
  }
  state.maskStatus = "loading";
  updateStudioChips();
  segmenter
    .load()
    .then(() => {
      state.maskStatus = "ready";
      els.maskNote.textContent = `Person mask ready (${segmenter.delegate === "GPU" ? "GPU" : "CPU"}). Effects follow the body outline.`;
      updateStudioChips();
    })
    .catch(() => {
      state.maskStatus = "failed";
      els.maskNote.textContent = "The person mask could not load here, so effects use detection boxes.";
      els.maskNote.dataset.tone = "warn";
      toast.error("The person mask could not load, so the studio is using boxes.");
      updateStudioChips();
    });
}

function updateStudioChips() {
  const effect = settings.studioEffect;
  els.invisibleChip.hidden = effect !== "disappear" || !state.source;
  els.maskChip.hidden = !(maskWanted() && state.maskStatus === "ready" && studioOutputWanted());
  if (maskWanted() && state.maskStatus === "loading") {
    els.maskChip.hidden = false;
    els.maskChip.textContent = "Loading person mask";
  } else {
    els.maskChip.textContent = state.maskMissed ? "Boxes for far people" : "Person mask";
  }
}

function ensurePlate() {
  if (!state.plate) {
    state.plate = { canvas: document.createElement("canvas"), seeded: false, learned: 0, captured: false, known: null };
  }
  return state.plate;
}

function renderStudio(now) {
  const canvas = els.studioCanvas;
  const source = currentSource();
  // Review geometry is expressed in the original camera or recording space.
  // Effects may still be sent to an active studio output.
  const reviewing = tabs.current === "review" && Boolean(review.zone);
  const show = Boolean(source) && studioOutputWanted() && (!reviewing || outputsActive());
  canvas.hidden = !show || reviewing;
  els.stage.classList.toggle("studio-live", show && !reviewing);
  if (!show) {
    return null;
  }
  const size = sourceSize(source);
  const width = Math.min(STUDIO_MAX_WIDTH, size.width || 640);
  const height = Math.max(1, Math.round(width * ((size.height || 360) / (size.width || 640))));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const frameSize = state.frameSize.width ? state.frameSize : { width, height };
  const plate = ensurePlate();
  const boxes = effectTargets(state.detections, frameSize, { width, height }, {
    pad: settings.studioPad,
    vanishMode: settings.vanishMode,
    selectedClasses: settings.selectedClasses,
  });
  let mask = null;
  let maskKind = "none";
  if (maskWanted()) {
    ensureMask();
    if (segmenter.ready) {
      const interval = state.source.kind === "still" ? 400 : 33;
      if (!state.mask || now - state.maskAt > interval) {
        state.mask = segmenter.segment(source) || state.mask;
        state.maskAt = now;
      }
      // A person the mask only half covers (far away, side-on) gets a box mask instead.
      const bands = state.detections
        .filter((item) => item.label === "person")
        .map((item) => segmenter.coverageBands(item.box, state.frameSize));
      const missed = !maskTrusted(bands);
      if (missed !== state.maskMissed) {
        state.maskMissed = missed;
        updateStudioChips();
      }
      if (state.mask && !missed) {
        mask = state.mask;
        maskKind = "person";
      }
    }
  }
  if (!mask && settings.studioEffect !== "none") {
    mask = boxMask(boxes, width, height);
    maskKind = "box";
  }
  if (state.capturePlate || (settings.studioEffect === "disappear" && state.detectionsReady)) {
    learnPlate(plate, source, width, height, boxes, state.capturePlate, state.capturePlate ? null : mask);
    if (state.capturePlate) {
      toast.ok("Background captured");
    }
    state.capturePlate = false;
  }
  const rendered = compositeFrame(canvas.getContext("2d"), source, width, height, {
    effect: settings.studioEffect,
    detections: state.detections,
    frameSize,
    plate,
    mask,
    maskKind,
    pad: settings.studioPad,
    vanishMode: settings.vanishMode,
    selectedClasses: settings.selectedClasses,
    backgroundColor: settings.backgroundColor,
    grade: settings.grade,
    mirror: settings.mirror,
    autoFrame: settings.autoFrame,
    previousCrop: state.crop,
    nameplate: settings.nameplate,
    burnHud: settings.burnHud,
    hudText: settings.burnHud ? plural(state.detections.length, "object") : "",
  });
  state.crop = rendered.crop;
  if (settings.studioEffect === "disappear") {
    els.invisibleChip.textContent = rendered.plateReady ? "Invisible" : "Learning the room";
    els.plateNote.textContent = rendered.plateReady
      ? "The room behind you is learned. Move around and it stays filled in."
      : "Learning the room as you move. Step aside for a moment, or capture the background, for a clean result.";
  }
  publishStudio(canvas, now);
  return canvas;
}

function publishStudio(canvas, now) {
  if (state.cleanFeedWindow && state.studioChannel && now - state.cleanFeedSentAt > 66) {
    state.cleanFeedSentAt = now;
    canvas.toBlob((blob) => {
      if (blob && state.studioChannel) {
        state.studioChannel.postMessage(blob);
      }
    }, "image/jpeg", 0.8);
  }
  if (!state.virtualCamOn || !state.serverAvailable || state.virtualCamBusy || now - state.virtualCamSentAt < 90) {
    return;
  }
  state.virtualCamSentAt = now;
  state.virtualCamBusy = true;
  canvas.toBlob(async (blob) => {
    try {
      if (!blob) {
        return;
      }
      const response = await fetch(apiUrl("api/virtualcam/frame"), { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.detail || "The bridge rejected the frame.");
      }
      els.virtualCamStatus.textContent = payload.available
        ? `OBS Virtual Camera is live (${payload.frames} frames). Pick it in the other app.`
        : `The bridge has ${payload.frames} frames but no camera device. Install OBS and pyvirtualcam. OBS can also read ${payload.mjpeg_path}.`;
    } catch (error) {
      els.virtualCamStatus.textContent = error.message || "The virtual camera bridge did not answer.";
    } finally {
      state.virtualCamBusy = false;
    }
  }, "image/jpeg", 0.82);
}

function markEffect(effect) {
  for (const button of $$("[data-effect]")) {
    button.setAttribute("aria-pressed", button.dataset.effect === effect ? "true" : "false");
  }
  updateStudioChips();
}

function markLook(name) {
  for (const button of $$("[data-look]")) {
    button.setAttribute("aria-pressed", button.dataset.look === name ? "true" : "false");
  }
}

function setEffect(effect, { quiet = false } = {}) {
  update({ studioEffect: effect });
  markEffect(effect);
  markLook("");
  if (effect === "disappear") {
    els.studioNote.textContent = "Invisible: people leave the outgoing picture. Capture the empty room once for the cleanest result.";
  } else if (effect === "none") {
    els.studioNote.textContent = "The studio changes the outgoing picture: the clean feed, recordings, and the virtual camera.";
  } else {
    els.studioNote.textContent = "The effect is in the clean feed, recordings, and the virtual camera. The monitor shows it too.";
  }
  ensureMask();
  if (!quiet) {
    const label = $(`[data-effect="${effect}"]`)?.textContent || effect;
    toast.show(effect === "none" ? "Effect off" : `Effect: ${label}`);
  }
}

function applyLook(name) {
  const look = LOOKS[name];
  if (!look) {
    return;
  }
  const patch = { grade: look.grade };
  if ("mirror" in look) {
    patch.mirror = look.mirror;
  }
  if (look.vanishMode) {
    patch.vanishMode = look.vanishMode;
  }
  update(patch);
  syncControls();
  setEffect(look.effect, { quiet: true });
  els.studioNote.textContent = look.note;
  markLook(name);
  toast.show(look.note);
}

function goInvisible() {
  update({ vanishMode: "people" });
  els.vanishMode.value = "people";
  setEffect("disappear", { quiet: true });
  tabs.select("studio");
  if (!state.source) {
    startCamera();
  }
  toast.show("Invisible is on. Step out of frame once so it can learn the room.");
}

function cloneFrame(source) {
  const canvas = document.createElement("canvas");
  canvas.width = source.width || source.videoWidth || 640;
  canvas.height = source.height || source.videoHeight || 360;
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function photoBooth() {
  if (state.boothRunning) {
    return;
  }
  const source = currentSource();
  if (!source) {
    toast.show("Start the camera or open a sample before the photo booth.");
    return;
  }
  state.boothRunning = true;
  els.photoBoothButton.disabled = true;
  const fast = reducedMotion();
  for (const tick of fast ? ["1"] : ["3", "2", "1"]) {
    els.boothCountdown.textContent = tick;
    els.boothCountdown.hidden = false;
    await wait(fast ? 200 : 700);
  }
  const shots = [];
  for (let index = 0; index < 4; index += 1) {
    const live = els.studioCanvas.hidden ? currentSource() || source : els.studioCanvas;
    shots.push(cloneFrame(live));
    els.boothCountdown.textContent = `${index + 1}/4`;
    await wait(fast ? 120 : 520);
  }
  els.boothCountdown.hidden = true;
  state.boothStrip = buildPhotoStrip(shots, { caption: `Photo booth  ${new Date().toLocaleString()}` });
  els.boothPreview.src = state.boothStrip.toDataURL("image/png");
  els.boothPreview.hidden = false;
  els.downloadBooth.disabled = false;
  state.boothRunning = false;
  els.photoBoothButton.disabled = false;
  tabs.select("studio");
  toast.ok("Strip ready. Save it from the Studio panel.");
}

function downloadBooth() {
  if (state.boothStrip) {
    downloadUrl(state.boothStrip.toDataURL("image/png"), `photo-booth-${fileStamp()}.png`);
    toast.ok("Strip saved");
  }
}

function openCleanFeed() {
  if (state.cleanFeedWindow && !state.cleanFeedWindow.closed) {
    state.cleanFeedWindow.focus();
    return;
  }
  if (!state.studioChannel && "BroadcastChannel" in window) {
    state.studioChannel = new BroadcastChannel("detection-studio");
  }
  const popup = window.open("static/studio.html", "detection-clean-feed", "width=960,height=560");
  if (!popup) {
    toast.error("The browser blocked the window. Allow pop-ups for this page and try again.");
    return;
  }
  state.cleanFeedWindow = popup;
  els.cleanFeedButton.textContent = "Show clean feed";
  toast.ok("Clean feed open. Share that window in your call.");
  updateTally();
}

function toggleRecording() {
  if (state.recorder) {
    state.recorder.stop();
    return;
  }
  if (!state.source) {
    toast.show("Start a source before recording.");
    return;
  }
  const canvas = els.studioCanvas;
  if (!canvas.captureStream || typeof MediaRecorder === "undefined") {
    toast.error("This browser cannot record the studio picture.");
    return;
  }
  const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
  const mimeType = types.find((type) => MediaRecorder.isTypeSupported?.(type)) || "";
  const recorder = new MediaRecorder(canvas.captureStream(30), mimeType ? { mimeType } : undefined);
  state.recordChunks = [];
  recorder.ondataavailable = (event) => {
    if (event.data?.size) {
      state.recordChunks.push(event.data);
    }
  };
  recorder.onstop = () => {
    const type = recorder.mimeType || "video/webm";
    const extension = type.includes("mp4") ? "mp4" : "webm";
    downloadBlob(new Blob(state.recordChunks, { type }), `studio-clip-${fileStamp()}.${extension}`);
    state.recorder = null;
    els.recordButton.textContent = "Record clip";
    els.recordButton.dataset.state = "";
    toast.ok("Clip saved");
    updateTally();
  };
  // The studio canvas must be drawing before the recorder starts.
  state.recorder = recorder;
  renderStudio(performance.now());
  recorder.start(1000);
  els.recordButton.textContent = "Stop recording";
  els.recordButton.dataset.state = "live";
  updateTally();
}

function setVirtualCam(on) {
  if (on && !state.serverAvailable) {
    els.virtualCamToggle.checked = false;
    toast.error("The virtual camera needs the local server. Run python -m app.");
    return;
  }
  if (on && !confirm(`Send studio frames to the camera bridge at ${location.origin} until switched off?`)) {
    els.virtualCamToggle.checked = false;
    return;
  }
  state.virtualCamOn = on;
  els.virtualCamToggle.checked = on;
  els.virtualCamStatus.textContent = on ? "Sending the studio picture to the local bridge…" : "Virtual camera off.";
  updateTally();
}

function renderVideoAppGuide() {
  const guide = videoAppGuide(settings.videoApp);
  els.videoAppGuide.replaceChildren(
    h("strong", {}, guide.name),
    h("dl", {}, h("dt", {}, "As a camera"), h("dd", {}, guide.camera), h("dt", {}, "As a shared window"), h("dd", {}, guide.window)),
    h("ol", {}, ...guide.setup.map((step) => h("li", {}, step))),
  );
}

// ----------------------------------------------------------------- tally ---

function updateTally() {
  if (state.cleanFeedWindow?.closed) {
    state.cleanFeedWindow = null;
    els.cleanFeedButton.textContent = "Open clean feed";
  }
  const live = Boolean(state.source) && (Boolean(state.recorder) || Boolean(state.cleanFeedWindow) || (state.virtualCamOn && state.serverAvailable));
  const tally = live ? "live" : state.source ? "preview" : "off";
  if (tally === state.tally) {
    return;
  }
  state.tally = tally;
  els.tallyLamp.dataset.state = tally;
  els.monitor.dataset.tally = tally;
  els.tallyTag.textContent = tally === "live" ? "On air" : tally === "preview" ? "Preview" : "Idle";
}

// ------------------------------------------------------------- transport ---

function syncTransport() {
  syncLabels();
  const hasSource = Boolean(state.source);
  const camera = state.source?.kind === "camera";
  for (const button of $$("[data-sample]")) {
    const active = hasSource ? state.source.sampleId === button.dataset.sample : button.dataset.sample === preview.id;
    button.setAttribute("aria-pressed", String(active));
  }
  els.cameraToggleLabel.textContent = camera ? "Stop camera" : hasSource ? "Close source" : "Start camera";
  els.cameraToggle.dataset.state = camera ? "live" : hasSource ? "attached" : "";
  els.pauseButton.disabled = !isLive();
  const video = state.source?.kind === "video" ? state.source.element : null;
  els.videoTransport.hidden = !video;
  els.pauseLabel.textContent = video?.ended ? "Replay" : state.paused ? (video ? "Play" : "Resume") : "Pause";
  els.pauseButton.querySelector("svg path").setAttribute("d", state.paused ? "m7 5 11 7-11 7z" : "M8 5v14M16 5v14");
  els.snapshotButton.disabled = !hasSource && !preview.ready;
  els.zoneButton.disabled = !hasSource;
  els.roiDrawButton.disabled = !hasSource;
  renderZones();
}

function toggleCamera() {
  if (state.source) {
    const wasCamera = state.source.kind === "camera";
    detachSource();
    toast.show(wasCamera ? "Camera stopped" : "Source closed");
    return;
  }
  startCamera();
}

function togglePause() {
  if (!isLive()) {
    return;
  }
  if (state.source.kind === "video") {
    const video = state.source.element;
    if (video.ended || video.paused) {
      if (video.ended) video.currentTime = 0;
      video.play().catch(() => {
        if (video === currentSource()) toast.error("This video could not play.");
      });
    } else {
      video.pause();
    }
    return;
  }
  state.paused = !state.paused;
  scheduleTick(0);
  syncTransport();
  els.hudState.textContent = hudLabel();
  toast.show(state.paused ? "Detection paused" : "Detection running");
}

function snapshot() {
  const source = currentSource();
  if (!source) {
    const canvas = preview.snapshot();
    if (canvas) downloadUrl(canvas.toDataURL("image/png"), preview.id + "-sample.png");
    return;
  }
  const rect = els.stage.getBoundingClientRect();
  const fitted = state.lastFitted || letterbox(rect.width, rect.height, state.frameSize.width, state.frameSize.height);
  const picture = els.studioCanvas.hidden ? source : els.studioCanvas;
  const canvas = snapshotComposite(picture, els.overlay, rect.width, rect.height, fitted);
  downloadUrl(canvas.toDataURL("image/png"), `detection-snapshot-${fileStamp()}.png`);
  toast.ok("Snapshot saved");
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await els.stage.requestFullscreen?.();
    } else {
      await document.exitFullscreen?.();
    }
  } catch {
    toast.error("Fullscreen is not available here.");
  }
}

function exportHistory() {
  const body = {
    exported_at: new Date().toISOString(),
    version: VERSION,
    engine: state.engineId,
    session: state.session,
    history: state.history,
    diary: state.diary,
  };
  downloadBlob(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }), `detection-history-${fileStamp()}.json`);
  toast.ok("History saved");
}

function clearHistory() {
  state.history = [];
  els.historyList.replaceChildren();
  els.historyCount.textContent = "0";
  els.exportHistoryButton.disabled = true;
  els.clearHistoryButton.disabled = true;
}

// ---------------------------------------------------------------- render ---

let lastFrameAt = 0;

function outputsActive() {
  return Boolean(state.source) && (Boolean(state.recorder) || Boolean(state.cleanFeedWindow) || state.virtualCamOn);
}

/**
 * Browsers stop animation frames for covered or hidden windows, which would
 * freeze the clean feed the moment you switch to the call. While an output
 * is running, a timer keeps the studio drawing (hidden tabs still throttle
 * timers, so keep the window visible).
 */
let paintFrame = 0;
let backgroundTimer = 0;

function startRendering() {
  if (!paintFrame) paintFrame = requestAnimationFrame(renderLoop);
  if (!backgroundTimer) {
    backgroundTimer = window.setInterval(() => {
      if (outputsActive() && performance.now() - lastFrameAt > 120) renderFrame(performance.now());
    }, 40);
  }
}

function stopRendering() {
  cancelAnimationFrame(paintFrame);
  paintFrame = 0;
  clearInterval(backgroundTimer);
  backgroundTimer = 0;
  renderFrame(performance.now());
}

function renderLoop(now) {
  renderFrame(now);
  paintFrame = requestAnimationFrame(renderLoop);
}

function renderFrame(now) {
  lastFrameAt = performance.now();
  const source = currentSource();
  renderStudio(now);
  if (review.indexed) review.playback(source, applyDetections);
  const snap = review.indexed || !settings.glide || reducedMotion() || state.source?.kind === "still";
  const items = state.source?.kind === "still" ? objects.drawItems() : glide.step(now, { snap });
  const drawn = drawOverlay({
    overlay: els.overlay,
    stage: els.stage,
    items,
    privacyItems: state.privacyDetections,
    ghosts: state.ghosts,
    rois: tabs.current === "review" && review.zone ? [review.zone] : state.rois,
    roiPreview: state.roiPreview,
    frameSize: state.frameSize,
    source: els.studioCanvas.hidden ? source : els.studioCanvas,
    live: Boolean(state.source),
    zoneCounts: tabs.current === "review" ? [] : state.zoneCounts,
    options: {
      showBoxes,
      accentCorners:state.source?.kind === "still",
      showLabels: settings.showLabels,
      showTrails: settings.showTrails && !reducedMotion(),
      cornerBoxes: settings.cornerBoxes,
      privacyMode: settings.privacyMode,
      privacyBlur: settings.privacyBlur,
      ghostMode: settings.ghostMode,
      ghostOpacity: settings.ghostOpacity,
    },
  });
  state.lastFitted = drawn.fitted;
  drawHeatmap(els.heatmap, els.stage, state.heat, state.frameSize, settings.showHeatmap && Boolean(state.source));
  updateTally();
}

// --------------------------------------------------------------- controls ---

function renderClassPicker() {
  const query = els.classSearch.value.trim().toLowerCase();
  const selected = new Set(settings.selectedClasses);
  const classes = COCO_CLASSES.filter((label) => !query || label.includes(query));
  els.classChipList.replaceChildren(
    ...classes.map((label) =>
      h(
        "button",
        {
          type: "button",
          class: "class-toggle",
          "aria-pressed": selected.has(label) ? "true" : "false",
          style: { "--swatch": colorForLabel(label) },
          onClick: () => toggleClass(label),
        },
        h("i"),
        label,
      ),
    ),
  );
  els.filterSummary.textContent = settings.selectedClasses.length ? plural(settings.selectedClasses.length, "class", "classes") : "All classes";
  els.classNote.textContent = settings.selectedClasses.length
    ? `Only ${settings.selectedClasses.length === 1 ? settings.selectedClasses[0] : `${settings.selectedClasses.length} classes`} will be detected.`
    : "No filter: every class is detected.";
  for (const button of $$("[data-preset]")) {
    const preset = CLASS_PRESETS[button.dataset.preset];
    const same = preset.length === settings.selectedClasses.length && preset.every((label) => selected.has(label));
    button.setAttribute("aria-pressed", same ? "true" : "false");
  }
}

function toggleClass(label) {
  const selected = new Set(settings.selectedClasses);
  if (selected.has(label)) {
    selected.delete(label);
  } else {
    selected.add(label);
  }
  update({ selectedClasses: [...selected] });
  renderClassPicker();
  sendDetectionConfig();
  rerunIfStill();
}

function applyPreset(name) {
  update({ selectedClasses: [...(CLASS_PRESETS[name] || [])] });
  renderClassPicker();
  sendDetectionConfig();
  rerunIfStill();
}

function syncControls() {
  $("#imageReview").classList.toggle("hide-previews", settings.privacyMode);
  els.confidenceRange.value = String(settings.confidence);
  els.confidenceValue.textContent = `${Math.round(settings.confidence * 100)}%`;
  els.fpsRange.value = String(settings.targetFps);
  els.fpsValue.textContent = String(settings.targetFps);
  els.widthRange.value = String(settings.processingWidth);
  els.widthValue.textContent = `${settings.processingWidth} px`;
  els.labelToggle.checked = settings.showLabels;
  $("#quickLabels").setAttribute("aria-pressed", String(settings.showLabels));
  els.cornerBoxToggle.checked = settings.cornerBoxes;
  els.trailToggle.checked = settings.showTrails;
  els.glideToggle.checked = settings.glide;
  els.ghostToggle.checked = settings.ghostMode;
  els.ghostOpacityRange.value = String(settings.ghostOpacity);
  els.ghostOpacityValue.textContent = `${Math.round(settings.ghostOpacity * 100)}%`;
  els.heatmapToggle.checked = settings.showHeatmap;
  els.privacyToggle.checked = settings.privacyMode;
  els.privacyBlurRange.value = String(settings.privacyBlur);
  els.privacyBlurValue.textContent = `${settings.privacyBlur} px`;
  els.alertSoundToggle.checked = settings.alertSound;
  els.spatialAudioToggle.checked = settings.spatialAudio;
  els.sonifyToggle.checked = settings.sonify;
  els.maskToggle.checked = settings.useMask;
  els.vanishMode.value = settings.vanishMode;
  els.padRange.value = String(settings.studioPad);
  els.padValue.textContent = `${Math.round(settings.studioPad * 100)}%`;
  els.backgroundColor.value = settings.backgroundColor;
  els.gradeSelect.value = settings.grade;
  els.mirrorToggle.checked = settings.mirror;
  els.autoFrameToggle.checked = settings.autoFrame;
  els.nameplateInput.value = settings.nameplate;
  els.burnHudToggle.checked = settings.burnHud;
  els.videoAppSelect.value = settings.videoApp;
  markEffect(settings.studioEffect);
}

function bindRange(input, key, format, { after } = {}) {
  input.addEventListener("input", () => {
    const value = Number(input.value);
    update({ [key]: value });
    format(value);
    after?.();
  });
}

function bindToggle(input, key, after) {
  input.addEventListener("change", () => {
    update({ [key]: input.checked });
    after?.(input.checked);
  });
}

function wireFileDrop(stage) {
  const hasFiles = (event) => event.dataTransfer?.types.includes("Files");
  stage.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    stage.classList.add("is-drop-target");
  });
  stage.addEventListener("dragleave", (event) => {
    if (!stage.contains(event.relatedTarget)) stage.classList.remove("is-drop-target");
  });
  stage.addEventListener("drop", (event) => {
    stage.classList.remove("is-drop-target");
    if (!hasFiles(event)) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 1 && (files[0].type.startsWith("video/") || /\.(mp4|m4v|mov|webm|ogv)$/i.test(files[0].name))) {
      openVideo(files[0]);
    } else if (files.length && files.every((file) => file.type.startsWith("image/") || (!file.type && /\.(jpg|jpeg|png|webp|gif|bmp|avif)$/i.test(file.name)))) {
      openImages(files);
    } else {
      toast.error("Drop images together, or open one video at a time.");
    }
  });
}

function wireControls() {
  wireFileDrop(els.stage);
  bindRange(els.confidenceRange, "confidence", (value) => {
    els.confidenceValue.textContent = `${Math.round(value * 100)}%`;
  }, { after: () => sendDetectionConfig() });
  els.confidenceRange.addEventListener("change", rerunIfStill);
  bindRange(els.fpsRange, "targetFps", (value) => {
    els.fpsValue.textContent = String(value);
  });
  bindRange(els.widthRange, "processingWidth", (value) => {
    els.widthValue.textContent = `${value} px`;
  });
  bindRange(els.ghostOpacityRange, "ghostOpacity", (value) => {
    els.ghostOpacityValue.textContent = `${Math.round(value * 100)}%`;
  });
  bindRange(els.privacyBlurRange, "privacyBlur", (value) => {
    els.privacyBlurValue.textContent = `${value} px`;
  });
  bindRange(els.padRange, "studioPad", (value) => {
    els.padValue.textContent = `${Math.round(value * 100)}%`;
  });
  bindToggle(els.labelToggle, "showLabels");
  bindToggle(els.cornerBoxToggle, "cornerBoxes");
  bindToggle(els.trailToggle, "showTrails");
  bindToggle(els.glideToggle, "glide");
  bindToggle(els.ghostToggle, "ghostMode");
  bindToggle(els.heatmapToggle, "showHeatmap");
  bindToggle(els.privacyToggle, "privacyMode", on => { if (on) review.forgetStills(); });
  bindToggle(els.alertSoundToggle, "alertSound", (on) => on && resumeAudio());
  bindToggle(els.spatialAudioToggle, "spatialAudio", (on) => on && resumeAudio());
  bindToggle(els.sonifyToggle, "sonify", (on) => on && resumeAudio());
  bindToggle(els.maskToggle, "useMask", (on) => {
    if (on && state.maskStatus === "failed") {
      state.maskStatus = "idle";
      delete els.maskNote.dataset.tone;
    }
    state.mask = null;
    ensureMask();
    updateStudioChips();
  });
  bindToggle(els.mirrorToggle, "mirror", () => markLook(""));
  bindToggle(els.autoFrameToggle, "autoFrame");
  bindToggle(els.burnHudToggle, "burnHud");
  els.vanishMode.addEventListener("change", () => {
    update({ vanishMode: els.vanishMode.value });
    markLook("");
    updateStudioChips();
  });
  els.backgroundColor.addEventListener("input", () => update({ backgroundColor: els.backgroundColor.value }));
  els.gradeSelect.addEventListener("change", () => {
    update({ grade: els.gradeSelect.value });
    markLook("");
  });
  els.nameplateInput.addEventListener("input", () => update({ nameplate: cleanNameplate(els.nameplateInput.value) }));
  els.videoAppSelect.addEventListener("change", () => {
    update({ videoApp: els.videoAppSelect.value });
    renderVideoAppGuide();
  });
  els.virtualCamToggle.addEventListener("change", () => setVirtualCam(els.virtualCamToggle.checked));
  els.classSearch.addEventListener("input", renderClassPicker);
  els.videoFile.addEventListener("change", () => {
    const file = els.videoFile.files[0];
    els.videoFile.value = "";
    if (file) openVideo(file);
  });
  els.videoSeek.addEventListener("input", () => {
    if (state.source?.kind === "video") state.source.element.currentTime = Number(els.videoSeek.value);
  });
  els.uploadDetect.addEventListener("change", () => {
    openImages(els.uploadDetect.files);
    els.uploadDetect.value = "";
  });

  for (const button of $$("[data-sample]")) {
    button.addEventListener("click", () => openScene(button.dataset.sample));
  }
  for (const button of $$("[data-preset]")) {
    button.addEventListener("click", () => applyPreset(button.dataset.preset));
  }
  for (const button of $$("[data-effect]")) {
    button.addEventListener("click", () => setEffect(button.dataset.effect));
  }
  for (const button of $$("[data-look]")) {
    button.addEventListener("click", () => applyLook(button.dataset.look));
  }
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-action]");
    if (trigger && !trigger.disabled) {
      runAction(trigger.dataset.action);
    }
  });

  els.engineButton.addEventListener("click", () => {
    tabs.select("detect");
    els.engineSettings.open = true;
    els.engineList.querySelector("input:checked")?.focus();
  });
  $("#runSample").addEventListener("click", () => loadSample(preview.id));
  $("#quickLabels").addEventListener("click", () => els.labelToggle.click());
  $("#compareButton").addEventListener("click", () => objects.clear());
  $("#overlayButton").addEventListener("click", event => {
    showBoxes = !showBoxes;
    syncCompare();
    event.currentTarget.setAttribute("aria-pressed", String(showBoxes));
    preview.paint();
  });
  const revealInspector = () => {
    if (matchMedia("(max-width: 800px)").matches) $("#inspector").scrollIntoView({block:"start"});
  };
  $(".tabs").addEventListener("click", event => {
    if (event.target.closest('[role="tab"]')) revealInspector();
  });
  const slider = els.confidenceRange;
  const syncThreshold = () => {
    slider.style.setProperty("--progress",
      (slider.valueAsNumber - Number(slider.min)) / (Number(slider.max) - Number(slider.min)) * 100 + "%");
    slider.setAttribute("aria-valuetext", els.confidenceValue.textContent);
  };
  slider.addEventListener("input", syncThreshold);
  syncThreshold();
  els.paletteButton.addEventListener("click", () => palette.open());
  els.themeButton.addEventListener("click", cycleTheme);
  els.helpButton.addEventListener("click", openHelp);

  // Zone drawing on the monitor.
  els.stage.addEventListener("pointerdown", (event) => {
    if (!state.roiDrawing || event.button !== 0) {
      return;
    }
    event.preventDefault();
    state.roiStart = pointerToNormalized(event, els.stage, state.frameSize);
    state.roiPreview = { ...state.roiStart, width: 0, height: 0 };
    els.stage.setPointerCapture(event.pointerId);
  });
  els.stage.addEventListener("pointermove", (event) => {
    if (!state.roiDrawing || !state.roiStart) {
      return;
    }
    const point = pointerToNormalized(event, els.stage, state.frameSize);
    state.roiPreview = {
      x: Math.min(state.roiStart.x, point.x),
      y: Math.min(state.roiStart.y, point.y),
      width: Math.abs(point.x - state.roiStart.x),
      height: Math.abs(point.y - state.roiStart.y),
    };
  });
  els.stage.addEventListener("pointerup", (event) => {
    if (!state.roiDrawing || !state.roiStart) {
      return;
    }
    const end = pointerToNormalized(event, els.stage, state.frameSize);
    const roi = {
      x: Math.min(state.roiStart.x, end.x),
      y: Math.min(state.roiStart.y, end.y),
      width: Math.abs(end.x - state.roiStart.x),
      height: Math.abs(end.y - state.roiStart.y),
    };
    setRoiDrawing(false);
    if (review.drawing) {
      review.setZone(roi.width > 0.02 && roi.height > 0.02 ? roi : null);
      return;
    }
    if (roi.width > 0.02 && roi.height > 0.02 && state.rois.length < MAX_ROIS) {
      state.rois.push(roi);
      state.roiOccupied.push(false);
      state.roiCooldown.push(0);
      state.zoneCounts.push(0);
      state.zoneAlerts.push(0);
      toast.ok(`Zone ${state.rois.length} armed`);
      checkZones(state.detections);
    } else {
      toast.show("That zone was too small. Drag a larger area.");
    }
    renderZones();
  });

  window.addEventListener("pointerdown", () => resumeAudio(), { once: true });
  window.addEventListener("pagehide", () => { collection.clear(); detachSource(); });
}

// ------------------------------------------------------ commands + keys ---

const ACTIONS = {
  "source.open": () => els.uploadDetect.click(),
  "camera.start": () => startCamera(),
  "camera.toggle": () => toggleCamera(),
  "detect.pause": () => togglePause(),
  "frame.export": () => {
    const report = state.source ? state.frameReport : preview.report();
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    downloadBlob(blob, `detection-frame-${fileStamp()}.json`);
  },
  "capture.snapshot": () => snapshot(),
  "view.fullscreen": () => toggleFullscreen(),
  "zones.draw": () => startZoneDraw(),
  "zones.clear": () => {
    clearZones();
    toast.show("Zones cleared");
  },
  "zones.exportGallery": () => exportGallery(),
  "source.synthetic": () => startSynthetic(),
  "source.video": () => els.videoFile.click(),
  "studio.goInvisible": () => goInvisible(),
  "studio.capturePlate": () => {
    if (!state.source) {
      toast.show("Start a source first.");
      return;
    }
    if (!studioOutputWanted()) {
      setEffect("disappear", { quiet: true });
    }
    state.capturePlate = true;
  },
  "studio.photoBooth": () => photoBooth(),
  "studio.downloadBooth": () => downloadBooth(),
  "studio.cleanFeed": () => openCleanFeed(),
  "studio.record": () => toggleRecording(),
  "history.export": () => exportHistory(),
  "history.clear": () => clearHistory(),
  "diary.save": () => {
    downloadBlob(new Blob([diaryDocument(state.diary)], { type: "text/plain" }), `scene-diary-${fileStamp()}.txt`);
    toast.ok("Diary saved");
  },
  "diary.clear": () => {
    state.diary = [];
    state.diaryLast = "";
    renderDiary();
  },
  "diary.ask": () => {
    const latest = state.diary[0]?.line;
    if (!latest) {
      toast.show("The diary is empty until something enters or leaves the frame.");
      return;
    }
    tabs.select("copilot");
    copilot.fillFrom(`The scene diary says: "${latest}". What changed, and should I do anything?`);
  },
  "copilot.ask": () => copilot.ask(),
  "copilot.clear": () => copilot.clear(),
  "copilot.forgetKey": () => copilot.forgetKey(),
  "copilot.listen": () => copilot.listen(),
};

function runAction(id) {
  const action = ACTIONS[id];
  if (action) {
    Promise.resolve(action()).catch((error) => toast.error(error?.message || "That did not work."));
  }
}

function commandList() {
  const hasSource = () => Boolean(state.source);
  const commands = [
    { id: "camera.start", group: "Source", title: "Start camera", keys: [], enabled: () => state.source?.kind !== "camera" },
    { id: "camera.toggle", group: "Source", title: "Stop or close the source", enabled: hasSource },
    { id: "review.demo", group: "Source", title: "Open the prepared bench review", run: () => review.demo() },
    ...Object.entries(SAMPLE_SCENES).map(([id, scene]) => ({ id: `sample.${id}`, group: "Source", title: `Open the ${scene.label.toLowerCase()}`, run: () => openScene(id) })),
    { id: "source.synthetic", group: "Source", title: "Synthetic test feed" },
    { id: "source.open", group: "Source", title: "Open image files" },
    { id: "source.video", group: "Source", title: "Open a video file" },
    { id: "view.compare", group: "Detect", title: "Compare original and detections", keys:["C"], enabled:() => !$("#compareButton").disabled, run:() => $("#compareButton").click() },
    { id: "view.atlas", group:"Detect", title:"Find similar images in Image Atlas", keys:["V"], run:openAtlas },
    { id: "view.learn", group:"Detect", title:"Train an image classifier in Model Lab", keys:["T"], run:openLearning },
    { id: "view.motion", group:"Review", title:"Open Motion Lab", keys:["G"], run:openMotion },
    { id: "view.annotate", group:"Detect", title:"Open annotation studio", keys:["A"], enabled:() => !$("#openLabels").disabled, run:annotate },
    { id: "view.search", group: "Detect", title: "Search objects in photos or video", keys:["/"], run:search.open },
    { id: "view.collection", group: "Detect", title: "Open object collection", run:collection.open },
    { id: "detect.pause", group: "Detect", title: "Pause or resume detection", keys: ["Space"], enabled: isLive },
    { id: "frame.export", group: "Detect", title: "Save frame detections as JSON", enabled: () => state.source ? Boolean(state.frameReport) : preview.ready },
    { id: "capture.snapshot", group: "Detect", title: "Save a snapshot", keys: ["S"], enabled: () => hasSource() || preview.ready },
    ...ENGINES.map((engine) => ({
      id: `engine.${engine.id}`,
      group: "Engine",
      title: `Use ${engine.label}`,
      enabled: () => engine.id !== "server" || yoloAvailable(),
      run: () => selectEngine(engine.id, { user: true }),
    })),
    ...Object.keys(CLASS_PRESETS).map((name) => ({ id: `preset.${name}`, group: "Classes", title: `Detect ${name === "all" ? "every class" : name}`, run: () => applyPreset(name) })),
    { id: "studio.goInvisible", group: "Studio", title: "Go invisible", keys: ["D"] },
    ...["none", "portrait", "replace", "pixelate", "spotlight", "outline"].map((effect) => ({
      id: `effect.${effect}`,
      group: "Studio",
      title: effect === "none" ? "Turn the effect off" : `Effect: ${$(`[data-effect="${effect}"]`)?.textContent || effect}`,
      run: () => setEffect(effect),
    })),
    ...Object.keys(LOOKS).map((name) => ({ id: `look.${name}`, group: "Studio", title: `Look: ${name[0].toUpperCase()}${name.slice(1)}`, run: () => applyLook(name) })),
    { id: "studio.capturePlate", group: "Studio", title: "Capture the background", keys: ["B"], enabled: hasSource },
    { id: "studio.mirror", group: "Studio", title: "Mirror the picture", keys: ["M"], run: toggleMirror },
    { id: "studio.photoBooth", group: "Studio", title: "Take four photos", keys: ["P"], enabled: hasSource },
    { id: "studio.cleanFeed", group: "Studio", title: "Open the clean feed window" },
    { id: "studio.record", group: "Studio", title: "Start or stop recording", enabled: hasSource },
    { id: "studio.virtualcam", group: "Studio", title: "Send to the virtual camera", enabled: () => state.serverAvailable, run: () => setVirtualCam(!state.virtualCamOn) },
    { id: "zones.draw", group: "Zones", title: "Draw a zone", keys: ["Z"], enabled: hasSource },
    { id: "zones.clear", group: "Zones", title: "Clear all zones", enabled: () => state.rois.length > 0 },
    { id: "history.export", group: "Session", title: "Save history as JSON", enabled: () => state.history.length > 0 },
    { id: "diary.save", group: "Session", title: "Save the scene diary" },
    { id: "view.fullscreen", group: "View", title: "Fullscreen monitor", keys: ["F"] },
    { id: "view.theme", group: "View", title: "Change the theme", run: cycleTheme },
    { id: "view.help", group: "View", title: "Keyboard shortcuts", keys: ["?"], run: openHelp },
    ...["detect", "studio", "zones", "session", "copilot", "review"].map((tab, index) => ({
      id: `tab.${tab}`,
      group: "Panels",
      title: `Show ${tab[0].toUpperCase()}${tab.slice(1)}`,
      keys: [String(index + 1)],
      run: () => tabs.select(tab),
    })),
    { id: "copilot.ask", group: "Copilot", title: "Ask the copilot", keys: ["⌘", "↩"] },
    { id: "copilot.clear", group: "Copilot", title: "Clear the copilot thread" },
  ];
  return commands.map((command) => ({ ...command, run: command.run || (() => runAction(command.id)) }));
}

function toggleMirror() {
  update({ mirror: !settings.mirror });
  els.mirrorToggle.checked = settings.mirror;
  markLook("");
  toast.show(settings.mirror ? "Mirror on" : "Mirror off");
}

function openHelp() {
  renderShortcutSheet(els.shortcutList, [
    { keys: ["/"], title: "Search objects" },
    { keys: ["A"], title: "Annotate images" },
    { keys: ["G"], title: "Open Motion Lab" },
    { keys: ["V"], title: "Open Image Atlas" },
    { keys: ["T"], title: "Open Model Lab" },
    { keys: ["C"], title: "Compare original and detections" },
    { keys: ["⌘", "K"], title: "Command palette" },
    { keys: ["Space"], title: "Pause or resume detection" },
    { keys: ["S"], title: "Save a snapshot" },
    { keys: ["F"], title: "Fullscreen monitor" },
    { keys: ["Z"], title: "Draw a zone (Esc cancels)" },
    { keys: ["D"], title: "Invisible on or off" },
    { keys: ["B"], title: "Capture the background" },
    { keys: ["P"], title: "Photo booth" },
    { keys: ["M"], title: "Mirror the picture" },
    { keys: ["1", "–", "6"], title: "Switch panels" },
    { keys: ["⌘", "↩"], title: "Ask the copilot" },
    { keys: ["?"], title: "This sheet" },
  ]);
  if (!els.helpDialog.open) {
    els.helpDialog.showModal();
  }
}

function wireKeys() {
  window.addEventListener("keydown", (event) => {
    if (document.querySelector("dialog[open]:not(#paletteDialog)")) return;
    if (event.key === "Escape" && !els.paletteDialog.open) {
      if (compare.active) { compare.close(); return; }
      objects.clear();
    }
    if (event.key.toLowerCase() === "c" && compare.active && !event.ctrlKey && !event.metaKey &&
        event.target.matches(".compare-wipe input")) {
      compare.close();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (palette.isOpen) {
        palette.close();
      } else {
        palette.open();
      }
      return;
    }
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isTypingTarget(event.target) ||
      els.paletteDialog.open ||
      els.helpDialog.open
    ) {
      return;
    }
    const key = event.key;
    if (key.toLowerCase() === "v" && !event.repeat) { openAtlas(); return; }
    if (key.toLowerCase() === "t" && !event.repeat) { openLearning(); return; }
    if (key.toLowerCase() === "g" && !event.repeat) { openMotion(); return; }
    if (key.toLowerCase() === "a" && !event.repeat) { annotate(); return; }
    if (key === "/") { event.preventDefault(); search.open(); return; }
    const tabKeys = { 1: "detect", 2: "studio", 3: "zones", 4: "session", 5: "copilot", 6: "review" };
    if (key === " " && event.target.closest?.("button, [role=tab], a, summary, label")) {
      return;
    }
    if (key === " ") {
      event.preventDefault();
      togglePause();
    } else if (key === "Escape") {
      if (state.roiDrawing) {
        setRoiDrawing(false);
        review.setZone(null);
        renderZones();
        toast.show("Zone drawing cancelled");
      }
    } else if (tabKeys[key]) {
      tabs.select(tabKeys[key]);
    } else if (key === "?") {
      event.preventDefault();
      openHelp();
    } else {
      const lower = key.toLowerCase();
      const map = {
        s: () => snapshot(),
        f: () => toggleFullscreen(),
        c: () => $("#compareButton").click(),
        z: () => startZoneDraw(),
        d: () => setEffect(settings.studioEffect === "disappear" ? "none" : "disappear"),
        b: () => runAction("studio.capturePlate"),
        p: () => photoBooth(),
        m: () => toggleMirror(),
      };
      if (map[lower]) {
        event.preventDefault();
        map[lower]();
      }
    }
  });
}

// ------------------------------------------------------------------ boot ---

const tabs = createTabs($(".tabs"), {
  onChange(id) {
    update({ tab: id });
    if (id !== "detect") objects.clear();
    if (id === "session") {
      requestAnimationFrame(renderCharts);
    }
    if (id === "copilot") {
      copilot.renderThread();
    }
  },
});

const review = createReview({
  version: VERSION, openVideo, show: () => tabs.select("review"), camera: startCamera, error: message => toast.error(message),
  engine: () => state.engineId, mock: () => state.engineId === "fake" || (state.engineId === "server" && state.yoloStatus === "mock"),
  privacy: () => settings.privacyMode,
  draw: () => { setRoiDrawing(true); toast.show("Drag a rectangle on the monitor. Esc cancels."); },
  invalidate() {
    state.sourceGen++;
    browserSession.resetTracks();
    serverRuntime?.resetTracks();
    sendDetectionConfig();
    scheduleTick(0);
  },
  async detect(canvas, {engineId, confidence, signal}) {
    if (engineId !== state.engineId) throw new Error("Engine changed. Start a fresh scan.");
    if (engineId === "server") {
      if (settings.privacyMode) throw new Error("Server indexing paused for privacy.");
      return (await inferStill(canvas, {engineId, confidence, classes:[]}, signal)).payload;
    }
    const detector = engineById(engineId);
    if (!detector.ready) await detector.load(() => {});
    signal.throwIfAborted();
    return detector.detect(canvas, {confidence});
  },
});

function mediaSource() {
  const {source} = state;
  if (imageQueue.entries.length) {
    const {entries, options} = imageQueue;
    const photos = entries.flatMap((entry, i) => entry.status !== "ready" ? [] : [{
      ...imageIndex.raw(entry, options).payload, engine:entry.result.engine, entry, src:entry.thumbnail,
      id:"image" + i, name:entry.file.name,
    }]);
    return {kind:"batch", identity:entries, photos, total:entries.length,
      failed:entries.filter(e => e.status === "error").length, floor:0.05};
  }
  if (!source) return {kind:"gallery", identity:SAMPLE_SCENES, scenes:SAMPLE_SCENES};
  if (source.kind === "video") return review.searchSource;
  if (source.kind === "still" && state.frameReport) {
    const raw = source.candidates?.payload || state.frameReport;
    return {kind:"still", identity:source, floor:raw.confidence_threshold,
      photos:[{...raw, engine:source.candidates?.engine || state.frameReport.engine, name:source.label, canvas:source.element}]};
  }
  return {kind:"live"};
}

const motion = createMotionLab({current:() => review.searchSource, canRead:pixelsAvailable});
function openMotion() {
  if (state.source?.kind === "video") state.source.element.pause();
  motion.open();
}
$("#openMotion").onclick = $("#rvMotion").onclick = openMotion;
const learning = createModelLab({canRead:pixelsAvailable, cameraActive:() => state.source?.kind === "camera"});
const atlas = createAtlas({canRead:pixelsAvailable, getSource:mediaSource, threshold:() => settings.confidence, learning});
function openAtlas() {
  if (state.source?.kind === "video") state.source.element.pause();
  atlas.open();
}
$("#openAtlas").onclick = openAtlas;
function openLearning() {
  if (state.source?.kind === "video") state.source.element.pause();
  learning.open();
}
$("#openLearn").onclick = openLearning;
const labelStudio = createLabelStudio(syncLabels, input => learning.open({reviewed:input}));
const syncLabelQueue = createQueue(labelStudio, mediaSource, () => settings.confidence);
function syncLabels() {
  const button = $("#openLabels");
  button.hidden = Boolean(state.source && state.source.kind !== "still" && !imageQueue.entries.length);
  const busy = imageQueue.entries.some(e => e.status === "queued" || e.status === "checking");
  button.disabled = !pixelsAvailable() || busy || button.hidden ||
    (imageQueue.entries.length ? !imageQueue.entries.some(e => e.status === "ready") :
      state.source ? !state.frameReport : !preview.ready);
  syncLabelQueue(!button.disabled && (!state.source || !!imageQueue.entries.length));
  button.title = !pixelsAvailable() ? "Disable privacy and Studio effects to annotate" :
    busy ? "Waiting for image analysis" : "Edit boxes and review labels (A)";
}

function annotate() {
  if ($("#openLabels").disabled || !pixelsAvailable()) return;
  const source = mediaSource();
  if (source.kind === "gallery") source.start = preview.id;
  if (source.kind === "batch") {
    source.start = source.photos.find(photo => photo.entry === selectedImage)?.id;
  }
  if (["gallery", "batch", "still"].includes(source.kind)) labelStudio.open(source, settings.confidence);
}
$("#openLabels").onclick = annotate;

const search = createSearch({
  pixelsAvailable, getSource:mediaSource,
  annotate(source, threshold) {
    if (!pixelsAvailable() || review.searchSource.run !== source.run) return;
    state.source.element.pause();
    labelStudio.open(source, threshold);
  },
  async openPhoto(photo, hit) {
    if (photo.id && !photo.entry && !state.source) {
      beginSourceRequest();
      await showPreview(photo.id);
    } else if (photo.entry && imageQueue.entries.includes(photo.entry)) {
      await selectReviewImage(photo.entry);
    }
    tabs.select("detect");
    if (hit.items.some(d => d.confidence < settings.confidence ||
      (settings.selectedClasses.length && !settings.selectedClasses.includes(d.label)))) {
      toast.show("Some matches are hidden by the current detection settings.");
    }
    $("#monitor").scrollIntoView({block:"nearest"});
  },
  demo:review.demo,
  openVideoHit(run, results, query, index) {
    review.openHit(run, results, query, index);
    $("#monitor").scrollIntoView({block:"nearest"});
    $("#rvPlayHits").focus({preventScroll:true});
  },
  goToIndex() {
    tabs.select("review");
    $("#rvScanOptions").open = true;
    $("#rvScan").focus();
    $("#rvScanOptions").scrollIntoView({block:"nearest"});
  },
});

const palette = createCommandPalette({
  dialog: els.paletteDialog,
  input: els.paletteInput,
  list: els.paletteList,
  getCommands: commandList,
});

const copilot = createCopilot({
  els,
  storage,
  apiUrl,
  toast,
  serverAvailable: () => state.serverAvailable,
  getSceneSummary: () => {
    const entries = Object.entries(countLabels(state.detections));
    return entries.length ? entries.map(([label, count]) => `${count} ${label}`).join(", ") : "nothing detected";
  },
  isPrivacyEnabled: () => settings.privacyMode,
  getFrameDataUrl: () => {
    if (settings.privacyMode) return null;
    const picture = !els.studioCanvas.hidden ? els.studioCanvas : currentSource();
    if (!picture) {
      return null;
    }
    const size = sourceSize(picture);
    const width = Math.min(1024, size.width);
    const height = Math.round(width * (size.height / size.width));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(picture, 0, 0, width, height);
    for (const quality of [0.82, 0.7, 0.55]) {
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.length * 0.75 < MAX_IMAGE_BYTES) {
        return url;
      }
    }
    return null;
  },
});

async function pollReadiness() {
  for (let attempt = 0; attempt < 35; attempt++) {
    await wait(1000);
    const model = (await probeHealth())?.model;
    if (!model) continue;
    state.yoloStatus = model.error ? "error" : model.mock ? "mock" : model.ready ? "ready" : model.state;
    state.yoloError = model.error || "";
    renderEngineList();
    updateEngineUi();
    if (model.ready || model.mock || model.error) return;
  }
}

async function boot() {
  if (new URLSearchParams(location.search).has("debug")) {
    window.__rtd = { state, segmenter, glide, get settings() { return settings; } };
  }
  applyTheme(loadTheme(storage));
  const requestedScene = new URLSearchParams(location.search).get("annotate");
  const openEditor = Object.hasOwn(SAMPLE_SCENES, requestedScene);
  const prepared = showPreview(openEditor ? requestedScene : undefined);
  els.videoAppSelect.replaceChildren(...VIDEO_APPS.map((app) => h("option", { value: app.id }, app.name)));
  syncControls();
  renderClassPicker();
  renderVideoAppGuide();
  renderZones();
  renderDiary();
  tabs.select(settings.tab, { silent: true });
  wireControls();
  wireKeys();
  initOffline($("#offlineSettings"), toast);
  updateTally();
  syncTransport();
  // Neither a bookmarked URL nor a persisted setting can grant upload consent.
  const preferred = urlEngine || settings.engine;
  state.engineId = resolveEngine(preferred === "server" ? "auto" : preferred);
  renderEngineList();
  updateEngineUi();

  const health = await probeHealth();
  if (health) {
    state.serverAvailable = true;
    const model = health.model || {};
    state.yoloStatus = model.error ? "error" : model.mock ? "mock" : model.ready ? "ready" : model.state || "loading";
    state.yoloError = model.error || "";
    if (!model.ready && !model.mock && !model.error) pollReadiness();
    if (!health.features?.virtualcam) {
      els.virtualCamStatus.textContent = "The local server is running. Install OBS and requirements-virtualcam.txt for a camera device; the MJPEG feed works now.";
    }
    copilot.loadCatalog();
  }
  // Do not change a runtime the user selected while the health probe was pending.
  renderEngineList();
  updateEngineUi();
  copilot.renderThread();

  // A link with a new fragment can navigate within the existing document.
  // Never replace a personal source or initiate a scan from a shared link.
  const library = new URLSearchParams(location.search).get("atlas");
  if (!state.sourceRequest && ["flowers","earth"].includes(library)) {
    atlas.open(library,location.hash);
    window.addEventListener("hashchange",() => atlas.follow(library,location.hash));
    return;
  }
  const learn = new URLSearchParams(location.search).get("learn");
  if (!state.sourceRequest && ["flowers","demo","earth","custom"].includes(learn)) {
    learning.open({demo:learn === "demo" || learn === "earth", custom:learn === "custom", collection:learn === "earth" ? "earth" : "flowers"});
    return;
  }
  const example = new URLSearchParams(location.search).get("motion");
  window.addEventListener("hashchange", () => {
    if (["junction","bench"].includes(example) && !state.sourceRequest &&
        !document.querySelector("dialog[open]:not(#motionLab)")) {
      motion.followLink(example, location.hash);
      return;
    }
    if (location.hash.startsWith("#find=") && (!state.source || review.searchSource.run?.fixture)) {
      search.open(true);
    }
  });
  if (!state.sourceRequest && ["junction","bench"].includes(example)) {
    motion.open(example, location.hash);
    return;
  }
  const shared = location.hash.startsWith("#find=");
  if (!state.sourceRequest && new URLSearchParams(location.search).get("demo") === "bench") {
    await review.demo();
    if (shared && review.searchSource.run?.fixture) search.open(true);
    return;
  }
  if (!state.sourceRequest && shared) return search.open(true);
  if (!state.sourceRequest && openEditor) {
    await prepared;
    if (!state.sourceRequest && preview.id === requestedScene) annotate();
    return;
  }
  const sample = new URLSearchParams(location.search).get("sample");
  if (!state.sourceRequest && sample && SAMPLE_SCENES[sample]) {
    loadSample(sample);
  }
}

boot();
