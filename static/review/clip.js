import { loadLocalVideo } from "../local-video.js";
import { downloadBlob } from "../core/dom.js";
import { timestamp } from "./evidence.js";

const SECOND = 1_000_000;
const MAX_US = 15 * SECOND;

// Export the selected interval through a silent canvas stream. The review player
// remains independent. Bound the duration, resolution and time spent encoding.
export function clipBounds(visit, durationUs) {
  const startUs = Math.max(0, visit.startUs);
  const endUs = Math.min(durationUs, visit.endUs, startUs + MAX_US);
  if (!Number.isFinite(endUs - startUs) || endUs - startUs < 100000) {
    throw new Error("Choose at least a tenth of a second for the clip.");
  }
  return { startUs, endUs, trimmed: endUs < visit.endUs };
}

export function recordingFormat() {
  if (!globalThis.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return null;
  return ["video/webm;codecs=vp8", "video/mp4", "video/webm"].find(type => MediaRecorder.isTypeSupported(type));
}

async function encode(file, bounds, signal, progress) {
  const type = recordingFormat();
  if (!type) throw new Error("This browser cannot export a clip. Use Preview still.");
  const clip = await loadLocalVideo(file, signal);
  const video = clip.element;
  const canvas = document.createElement("canvas");
  const scale = Math.min(1280 / video.videoWidth, 720 / video.videoHeight, 1);
  canvas.width = Math.max(2, 2 * Math.floor(video.videoWidth * scale / 2));
  canvas.height = Math.max(2, 2 * Math.floor(video.videoHeight * scale / 2));
  const ctx = canvas.getContext("2d", {alpha:false});
  let stream, recorder, frame;
  const events = new AbortController();
  const options = {signal:events.signal};
  const parts = [];
  try {
    signal.throwIfAborted();
    return await new Promise((resolve, reject) => {
      const failed = () => reject(new Error("Clip capture stopped. Try a shorter interval or save a still."));
      signal.addEventListener("abort", () => reject(signal.reason), options);
      video.addEventListener("error", failed, options);
      function stop() {
        if (recorder?.state === "recording") recorder.stop();
        video.pause();
      }
      function paint() {
        if (signal.aborted || recorder.state !== "recording") return;
        const mediaUs = Math.round(video.currentTime * SECOND);
        if (mediaUs >= bounds.endUs || video.ended) return stop();
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        progress(Math.max(0, mediaUs - bounds.startUs) / (bounds.endUs - bounds.startUs));
        frame = requestAnimationFrame(paint);
      }
      video.addEventListener("ended", stop, options);
      video.addEventListener("seeked", () => {
        try {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          stream = canvas.captureStream(25);
          recorder = new MediaRecorder(stream, {mimeType:type, videoBitsPerSecond:2_500_000});
          recorder.addEventListener("dataavailable", e => { if (e.data.size) parts.push(e.data); }, options);
          recorder.addEventListener("error", failed, options);
          recorder.addEventListener("stop", () => {
            if (!parts.length) return failed();
            resolve(new Blob(parts, {type:recorder.mimeType}));
          }, options);
          recorder.start();
          video.play().then(paint, failed);
        } catch (error) { reject(error); }
      }, {...options, once:true});
      video.currentTime = (bounds.startUs + 1) / SECOND;
    });
  } finally {
    events.abort();
    cancelAnimationFrame(frame);
    if (recorder?.state === "recording") recorder.stop();
    stream?.getTracks().forEach(track => track.stop());
    clip.dispose();
  }
}

export function createClipPreview(dialog, privacy) {
  const video = dialog.querySelector("video");
  const status = dialog.querySelector("[role=status]");
  const progress = dialog.querySelector("progress");
  const save = dialog.querySelector("[value=save]");
  let active = null;
  function close() {
    if (dialog.open) dialog.close("cancel");
    active?.abort();
    active = null;
  }
  async function preview(file, visit, durationUs) {
    if (privacy()) throw new Error("Original clip export is unavailable while privacy blur is on.");
    if (!visit || !file) throw new Error("Select a visit from an indexed recording.");
    const bounds = clipBounds(visit, durationUs);
    const label = timestamp(bounds.startUs) + " – " + timestamp(bounds.endUs) +
      (bounds.trimmed ? " · first 15 seconds" : "") + " · silent, unblurred copy";
    const controller = active = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Encoding timed out. Keep this tab visible and try again.")), 30000);
    let url, output;
    progress.value = 0;
    progress.hidden = false;
    video.hidden = true;
    save.disabled = true;
    status.textContent = "Preparing " + label + ". Keep this tab visible.";
    dialog.returnValue = "";
    dialog.onclose = () => {
      if (dialog.returnValue === "save" && output && !privacy() && active === controller) {
        const extension = output.type.startsWith("video/mp4") ? "mp4" : "webm";
        downloadBlob(output, "visit-" + bounds.startUs + "-" + bounds.endUs + "." + extension);
      }
      video.pause();
      video.removeAttribute("src");
      video.load();
      if (url) URL.revokeObjectURL(url);
      controller.abort();
      if (active === controller) active = null;
      dialog.onclose = null;
    };
    dialog.showModal();
    try {
      output = await encode(file, bounds, controller.signal, n => { progress.value = n; });
      controller.signal.throwIfAborted();
      video.src = url = URL.createObjectURL(output);
      video.hidden = false;
      status.textContent = label + ". Review the copy before saving.";
      video.onloadeddata = () => { save.disabled = false; };
      video.onerror = () => { if (dialog.open) status.textContent = "The encoded video cannot be played here."; };
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = error.message;
    } finally {
      clearTimeout(timer);
      progress.hidden = true;
    }
  }
  return { preview, close };
}
