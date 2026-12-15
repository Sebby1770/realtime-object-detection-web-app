import { loadLocalVideo } from "../local-video.js";
import { letterbox } from "../overlay.js";

const TIMEOUT_MS = 5000;

function seek(video, seconds, signal) {
  if (signal.aborted || video.error) return false;
  if (!video.seeking && video.currentTime === seconds && video.readyState >= 2) return true;
  return new Promise(resolve => {
    const events = new AbortController();
    const options = { signal: events.signal };
    const timer = setTimeout(() => finish(false), TIMEOUT_MS);
    function finish(ok) {
      clearTimeout(timer);
      events.abort();
      resolve(ok);
    }
    signal.addEventListener("abort", () => finish(false), options);
    video.addEventListener("error", () => finish(false), options);
    video.addEventListener("seeked", () => {
      // An older seek may complete just as a new filter replaces the queue.
      if (!video.seeking) finish(video.readyState >= 2);
    }, options);
    try { video.currentTime = seconds; } catch { finish(false); }
  });
}

/** Serialize card generation through a single detached decoder. The caller
 * owns the canvases. Dispose when leaving search or changing the source. */
export function createThumbnails(file, run) {
  const lifetime = new AbortController();
  let batch = new AbortController();
  let pending = Promise.resolve();
  let opening, clip;

  async function open() {
    const timer = setTimeout(() => lifetime.abort(), TIMEOUT_MS);
    try {
      const decoder = await loadLocalVideo(file, lifetime.signal);
      if (lifetime.signal.aborted) decoder.dispose();
      else clip = decoder;
    } catch {
      // A failed file should not restart decoding for each queued card.
      lifetime.abort();
    } finally {
      clearTimeout(timer);
    }
  }

  async function paint(canvas, seq, signal) {
    if (lifetime.signal.aborted || signal.aborted || !Number.isSafeInteger(seq) || seq < 0) return false;
    const row = run.observations[seq];
    if (row?.status !== "ok" || row.occluded || row.seq !== seq || row.cut || row.cameraCut) return false;
    // Match both indexer.js and the review playhead at sample boundaries.
    const requested = row.requestedUs ?? Math.round(seq * 1e6 / run.fps);
    const seconds = Math.min(run.durationUs - 1, requested + 1) / 1e6;
    if (!Number.isFinite(seconds) || seconds < 0) return false;

    if (!clip) {
      // A filter change cancels this card but can reuse an in-progress load.
      opening ??= open();
      let cancel;
      const cancelled = new Promise(resolve => { cancel = resolve; });
      signal.addEventListener("abort", cancel, { once: true });
      await Promise.race([opening, cancelled]);
      signal.removeEventListener("abort", cancel);
    }
    if (!clip || signal.aborted) return false;
    const video = clip.element;
    if (!await seek(video, seconds, signal) || signal.aborted) return false;
    const { width, height } = canvas;
    if (!width || !height || !video.videoWidth || !video.videoHeight) return false;
    const fit = letterbox(width, height, video.videoWidth, video.videoHeight);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(video, fit.x, fit.y, fit.width, fit.height);
    return true;
  }

  return {
    draw(canvas, seq) {
      const { signal } = batch;
      pending = pending.then(() => paint(canvas, seq, signal)).catch(() => false);
      return pending;
    },
    cancel() {
      batch.abort();
      batch = new AbortController();
    },
    dispose() {
      lifetime.abort();
      batch.abort();
      clip?.dispose();
      clip = file = run = null;
    },
  };
}
