/** Read the first decoded frame before replacing the active monitor source. */
export async function loadLocalVideo(file, signal) {
  signal.throwIfAborted();
  const element = document.createElement("video");
  element.muted = true;
  element.playsInline = true;
  element.preload = "auto";
  element.setAttribute("aria-label", file.name);
  const url = URL.createObjectURL(file);
  const events = new AbortController();

  function dispose() {
    if (events.signal.aborted) return;
    events.abort();
    element.pause();
    element.remove();
    element.removeAttribute("src");
    element.load();
    URL.revokeObjectURL(url);
  }

  const loading = new AbortController();
  const options = { signal: loading.signal };
  try {
    await new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), options);
      element.addEventListener("loadeddata", resolve, options);
      element.addEventListener("error", () => reject(new Error("This video could not be decoded. Try an MP4 or WebM supported by this browser.")), options);
      element.src = url;
    });
    if (!element.videoWidth || !element.videoHeight) {
      throw new Error("This file has no playable video track.");
    }
    return { element, dispose, events: events.signal };
  } catch (error) {
    dispose();
    throw error;
  } finally {
    loading.abort();
  }
}

export function clipDuration(video) {
  if (Number.isFinite(video.duration)) return video.duration;
  const ranges = video.seekable;
  if (ranges?.length) {
    const end = ranges.end(ranges.length - 1);
    if (Number.isFinite(end)) return end;
  }
  return 0;
}

export function clipClock(seconds) {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
