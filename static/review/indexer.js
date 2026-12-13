import { engineById } from "../engines/registry.js";
import { LITE0_SHA256, TASKS_VERSION } from "../offline-assets.js";
import { clipDuration, loadLocalVideo } from "../local-video.js";
import { CHUNK_SIZE, saveRun } from "./storage.js";

const BLOCK = 8 * 1024 * 1024;
const SECOND = 1_000_000;
const MAX_SLOTS = 60_000;
const MAX_CANDIDATES = 500_000;
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const digest = async (data) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));

/** Read every byte, bounded to one 8 MiB block at a time. A tagged tree hash
 * keeps large recordings distinct from ordinary SHA-256 fixture digests. */
export async function fingerprint(file, signal) {
  signal?.throwIfAborted();
  if (!globalThis.crypto?.subtle) throw new Error("File verification needs HTTPS or localhost.");
  if (file.size <= BLOCK) {
    const hash = await digest(await file.arrayBuffer());
    signal?.throwIfAborted();
    return hex(hash);
  }
  const header = new TextEncoder().encode(`sha256-tree-8m:${file.size}:`);
  const leaves = new Uint8Array(header.length + Math.ceil(file.size / BLOCK) * 32);
  leaves.set(header);
  for (let offset = 0; offset < file.size; offset += BLOCK) {
    signal?.throwIfAborted();
    const bytes = await file.slice(offset, offset + BLOCK).arrayBuffer();
    leaves.set(await digest(bytes), header.length + (offset / BLOCK) * 32);
  }
  const hash = await digest(leaves);
  signal?.throwIfAborted();
  return `sha256-tree-8m:${hex(hash)}`;
}

export function sampleGrid(durationUs, fps) {
  if (!Number.isSafeInteger(durationUs) || durationUs < 1) throw new Error("A finite, seekable recording is required.");
  if (!Number.isFinite(fps) || fps < 0.1 || fps > 60) throw new Error("Choose between 0.1 and 60 samples per second.");
  const total = Math.ceil(durationUs * fps / SECOND);
  if (total > MAX_SLOTS) throw new Error("More than 60,000 samples. Choose a lower sampling rate or a shorter clip.");
  return { total, requestedUs: (seq) => Math.round(seq * SECOND / fps) };
}

function seek(video, seconds, signal) {
  if (!video.seeking && video.currentTime === seconds && video.readyState >= 2) return;
  return new Promise((resolve, reject) => {
    const events = new AbortController();
    const options = { signal: events.signal };
    const timer = setTimeout(() => finish(new Error("Timed out waiting for a video frame.")), 5000);
    function finish(error) {
      clearTimeout(timer);
      events.abort();
      if (error) reject(error);
      else resolve();
    }
    signal.addEventListener("abort", () => finish(signal.reason), options);
    video.addEventListener("error", () => finish(new Error("Video decode failed.")), options);
    video.addEventListener("seeked", () => finish(), options);
    try { video.currentTime = seconds; } catch (error) { finish(error); }
  });
}

function surface(width, height, willReadFrequently = false) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently });
  if (!context) throw new Error("This browser could not allocate a frame buffer.");
  return context;
}

function snapshot(video, context) {
  // currentTime follows the requested playhead, even for a low frame rate or
  // variable frame rate file. A VideoFrame binds the actual PTS to its pixels.
  let frame;
  if (globalThis.VideoFrame) {
    try { frame = new VideoFrame(video); } catch { /* Unsupported source format. */ }
  }
  try {
    context.drawImage(frame || video, 0, 0, context.canvas.width, context.canvas.height);
    return frame
      ? { timeUs: frame.timestamp, timing: "presentation" }
      : { timeUs: Math.round(video.currentTime * SECOND), timing: "playhead" };
  } finally {
    frame?.close();
  }
}

// Treat a near-uniform image as unknown visibility, never as evidence of absence.
export function isUniform(canvas, probe) {
  probe.drawImage(canvas, 0, 0, 16, 9);
  const { data } = probe.getImageData(0, 0, 16, 9);
  for (let i = 4; i < data.length; i += 4) {
    if (Math.abs(data[i] - data[0]) > 5 || Math.abs(data[i + 1] - data[1]) > 5 ||
        Math.abs(data[i + 2] - data[2]) > 5) return false;
  }
  return true;
}

function waitForInference(task, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => finish(reject, signal.reason);
    const timer = setTimeout(() => finish(reject, new Error("Detector timed out.")), 60_000);
    function finish(callback, result) {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      callback(result);
    }
    signal.addEventListener("abort", abort, { once: true });
    task.then((value) => finish(resolve, value), (error) => finish(reject, error));
  });
}

class ModelChangedError extends Error {}

function inference({ engine, detect, useWorker, signal, profile, floor }) {
  let worker;
  if (useWorker && engine.id.startsWith("efficientdet-") && globalThis.Worker && globalThis.createImageBitmap) {
    try { worker = new Worker(new URL("./inference-worker.js", import.meta.url)); }
    catch (error) { profile.fallback = error.message; }
  }
  function close() {
    worker?.terminate();
    worker = null;
  }
  async function send(canvas, token) {
    const start = performance.now();
    const bitmap = await createImageBitmap(canvas);
    profile.transferMs += performance.now() - start;
    if (signal.aborted) {
      bitmap.close();
      signal.throwIfAborted();
    }
    return new Promise((resolve, reject) => {
      worker.onerror = (event) => reject(new Error(event.message || "Worker unavailable."));
      worker.onmessageerror = () => reject(new Error("Unable to read worker response."));
      worker.onmessage = ({ data }) => {
        if (data.token?.runId !== token.runId || data.token.seq !== token.seq) return;
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      try { worker.postMessage({ bitmap, token, confidence: floor }, [bitmap]); }
      catch (error) { bitmap.close(); reject(error); }
    });
  }
  async function analyze(canvas, token) {
    if (worker) {
      try {
        profile.path = "worker";
        profile.detectorCalls++;
        const result = await waitForInference(send(canvas, token), signal);
        profile.delegate = result.delegate;
        return result.detections;
      } catch (error) {
        close();
        signal.throwIfAborted();
        profile.fallback = error.message;
      }
    }
    // Same model on the main thread. A browser engine never falls back to a
    // network endpoint. The server path requires explicit caller selection.
    profile.path = engine.kind === "server" ? "server" : "main";
    const options = { confidence: floor, signal, engineId: engine.id, token };
    profile.detectorCalls++;
    const result = await waitForInference(Promise.resolve(detect ? detect(canvas, options) : engine.detect(canvas, options)), signal);
    if (engine.kind === "server") {
      const version = result?.version || "unknown";
      const modelHash = result?.modelHash ?? null;
      if (profile.version && (profile.version !== version || profile.modelHash !== modelHash)) {
        // Do not consume the slot. It can be retried on the original server.
        throw new ModelChangedError("The server model changed. Restore the original detector or start a new scan.");
      }
      Object.assign(profile, { version, modelHash, delegate: result?.delegate || "unknown" });
    } else {
      profile.delegate = result?.delegate || engine.delegate || globalThis.tf?.getBackend?.() || profile.path;
    }
    return Array.isArray(result) ? result : result?.detections;
  }
  return { analyze, close };
}

function verifyResume(run, prior) {
  if (prior.source?.fingerprint !== run.source.fingerprint) throw new Error("Recording fingerprint mismatch. Select the original file.");
  for (const key of ["engineId", "width", "height", "fps", "durationUs", "floor", "total"]) {
    if (prior[key] !== run[key]) throw new Error(`Cannot resume with a different ${key}.`);
  }
  if (!prior.profile || (run.engineId !== "server" &&
      (prior.profile.version !== run.profile.version || prior.profile.modelHash !== run.profile.modelHash))) {
    throw new Error("The detector version changed. Start a new run.");
  }
  if (prior.profile.candidates >= MAX_CANDIDATES) {
    throw new Error("Candidate limit reached. Choose a shorter clip or a higher confidence floor.");
  }
  if (!Array.isArray(prior.observations) || prior.observations.length > run.total ||
      prior.observations.some((row, seq) => row.seq !== seq || row.requestedUs !== Math.round(seq * SECOND / run.fps))) {
    throw new Error("Saved sample order is invalid.");
  }
}

function reportError(error) {
  if (error.name === "QuotaExceededError") {
    return "Browser storage is full. Earlier checkpoints are intact. Free space or continue in a temporary session.";
  }
  return error.message || "Analysis was interrupted.";
}

/** Fixed media grid with one decoded frame and at most one inference in flight.
 * Abort during setup rejects. Once progress starts, cancellation returns a
 * partial run. A resume re-verifies the media and never replays completed slots. */
export async function scanVideo({
  file, resume = null, engineId = resume?.engineId ?? "efficientdet-lite0", fps = resume?.fps ?? 5,
  width = resume?.width ?? 640, floor = resume?.floor ?? 0.05, signal = new AbortController().signal,
  detect, useWorker = true, onProgress, persist = false,
}) {
  signal.throwIfAborted();
  const engine = engineById(engineId);
  if (!engine || (engine.kind === "server" && !detect)) throw new Error("Select an available detector.");
  if (!Number.isInteger(width) || width < 1 || width > 4096 || !Number.isFinite(floor) || floor < 0.05 || floor > 1) {
    throw new Error("Invalid analysis width or confidence floor.");
  }
  const started = performance.now();
  const hash = await fingerprint(file, signal);
  const fingerprintMs = performance.now() - started;
  const input = new AbortController();
  const abort = () => input.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => input.abort(new Error("Timed out opening the recording.")), 20_000);
  let clip;
  let detector;
  try {
    clip = await loadLocalVideo(file, input.signal);
    clearTimeout(timer);
    signal.throwIfAborted();
    const video = clip.element;
    const durationUs = Math.round(clipDuration(video) * SECOND);
    const grid = sampleGrid(durationUs, fps);
    width = Math.min(video.videoWidth, width);
    const height = Math.max(1, Math.round(width * video.videoHeight / video.videoWidth));
    if (height > 8192 || width * height > 8_388_608) throw new Error("Choose a smaller analysis width.");
    const source = { name: file.name, size: file.size, fingerprint: hash, width: video.videoWidth, height: video.videoHeight };
    const profile = {
      version: engineId.startsWith("efficientdet-") ? TASKS_VERSION : engineId === "cocossd-lite" ? "2.2.3" : null,
      modelHash: engineId === "efficientdet-lite0" ? LITE0_SHA256 : null,
      path: null, delegate: null, detectorCalls: 0, decodeMs: 0, transferMs: 0, inferenceMs: 0, storageMs: 0,
      covered: 0, estimated: 0, candidates: 0, queueDepth: 1, wallMs: 0, scanMs: 0, fingerprintMs: 0,
    };
    const run = {
      ...resume, id: resume?.id || crypto.randomUUID(), createdAt: resume?.createdAt || Date.now(),
      source, engineId, fps, width, height, durationUs, floor, total: grid.total, profile,
      observations: resume?.observations.slice() || [], status: "scanning",
    };
    if (resume) {
      verifyResume(run, resume);
      Object.assign(profile, resume.profile);
      delete run.error;
    }
    profile.fingerprintMs += fingerprintMs;
    const context = surface(width, height);
    const probe = surface(16, 9, true);
    detector = inference({ engine, detect, useWorker, signal, profile, floor });
    const scanStart = performance.now();
    const update = () => {
      run.completed = run.observations.length;
      profile.wallMs = (resume?.profile.wallMs || 0) + performance.now() - started;
      profile.scanMs = (resume?.profile.scanMs || 0) + performance.now() - scanStart;
      profile.coverage = profile.covered / run.total;
      profile.throughput = Math.min(run.completed / fps, durationUs / SECOND) * 1000 / Math.max(1, profile.scanMs);
    };
    const checkpoint = async () => {
      if (!persist) return;
      const before = performance.now();
      await saveRun(run);
      profile.storageMs += performance.now() - before;
    };
    update();
    onProgress?.(run);
    let persistenceFailed = false;
    let failures = 0;
    let lastPts = run.observations.findLast((row) => row.timing === "presentation")?.timeUs ?? -Infinity;
    try {
      while (run.observations.length < run.total) {
        signal.throwIfAborted();
        const seq = run.observations.length;
        const requestedUs = grid.requestedUs(seq);
        const sample = { seq, requestedUs, timeUs: requestedUs, timing: "unavailable", width, height, status: "missing", detections: [] };
        const before = performance.now();
        try {
          // Decimal grid times like 8.2 can round down during the decoder's
          // conversion to integer ticks. Aim one microsecond inside the frame.
          const seekUs = Math.min(durationUs - 1, requestedUs + 1);
          await seek(video, seekUs / SECOND, signal);
          signal.throwIfAborted();
          Object.assign(sample, snapshot(video, context));
          if (sample.timing === "playhead") profile.estimated++;
          if (sample.timeUs <= lastPts || Math.abs(sample.timeUs - requestedUs) >= SECOND / fps) {
            sample.error = "No distinct frame within the sample interval.";
          } else if (isUniform(context.canvas, probe)) {
            sample.occluded = true;
            sample.error = "Uniform frame, visibility unknown";
          }
          if (sample.timing === "presentation") lastPts = Math.max(lastPts, sample.timeUs);
        } catch (error) {
          signal.throwIfAborted();
          sample.error = reportError(error);
        }
        profile.decodeMs += performance.now() - before;
        if (!sample.error) {
          const token = Object.freeze({ runId: run.id, fingerprint: hash, engineId, seq, requestedUs, timeUs: sample.timeUs, width, height });
          const inferenceStart = performance.now();
          try {
            const detections = await detector.analyze(context.canvas, token);
            signal.throwIfAborted();
            if (!Array.isArray(detections)) throw new Error("Invalid detector response.");
            sample.detections = detections;
            sample.status = "ok";
            profile.covered++;
            profile.candidates += detections.length;
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof ModelChangedError) throw error;
            sample.status = "failed";
            sample.error = reportError(error);
          }
          sample.inferenceMs = performance.now() - inferenceStart;
          profile.inferenceMs += sample.inferenceMs;
        }
        sample.elapsedMs = performance.now() - before;
        run.observations.push(sample);
        update();
        onProgress?.(run);
        signal.throwIfAborted();
        failures = sample.status === "failed" || sample.timing === "unavailable" ? failures + 1 : 0;
        if (failures >= 3) throw new Error(`Three consecutive samples failed. ${sample.error}`);
        if (profile.candidates >= MAX_CANDIDATES && run.completed < run.total) {
          throw new Error("Candidate limit reached. Choose a shorter clip or a higher confidence floor.");
        }
        if (persist && run.completed % CHUNK_SIZE === 0 && run.completed < run.total) {
          try { await checkpoint(); } catch (error) { persistenceFailed = true; throw error; }
        }
      }
      run.status = "complete";
    } catch (error) {
      run.status = signal.aborted ? "cancelled" : "interrupted";
      if (!signal.aborted) run.error = reportError(error);
    }
    const times = run.observations.map((row) => row.inferenceMs).filter(Number.isFinite).sort((a, b) => a - b);
    profile.p50Ms = times[Math.ceil(times.length * 0.5) - 1] || 0;
    profile.p95Ms = times[Math.ceil(times.length * 0.95) - 1] || 0;
    update();
    if (!persistenceFailed) {
      try { await checkpoint(); }
      catch (error) { run.status = "interrupted"; run.error = reportError(error); }
    }
    update();
    onProgress?.(run);
    return run;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    detector?.close();
    clip?.dispose();
  }
}
