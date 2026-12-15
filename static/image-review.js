import { countLabels } from "./scene-diary.js";

// The queue owns each key. Replacing the batch releases its detections, and
// changing the engine invalidates an entry even if its file is the same.
export function createImageIndex(infer, protect) {
  const cache = new WeakMap();
  function raw(entry, options) {
    const value = cache.get(entry);
    return value?.engineId === options.engineId ? value.result : null;
  }

  async function analyze(entry, options, signal) {
    let result = raw(entry, options);
    if (!result) {
      cache.delete(entry);
      options.scan ??= {engineId:options.engineId, confidence:0.05, classes:[]};
      result = await infer(entry, options.scan, signal);
      signal.throwIfAborted();
      cache.set(entry, {engineId:options.engineId, result});
    }
    const all = result.payload.detections;
    const wanted = new Set(options.classes);
    const detections = all.filter(item => item.confidence >= options.confidence && (!wanted.size || wanted.has(item.label)));
    const payload = {...result.payload, detections, class_counts:countLabels(detections), confidence_threshold:options.confidence};
    protect(payload, all);
    return {...result, payload};
  }
  return {raw, analyze};
}

/** Process one file at a time, including across retries and replacement selections. */
export function createImageQueue(analyze, onUpdate) {
  let entries = [];
  let options = {};
  let controller = new AbortController();
  let running = false;

  async function drain() {
    if (running) return;
    running = true;
    try {
      let entry;
      while ((entry = entries.find((item) => item.status === "queued"))) {
        const { signal } = controller;
        entry.status = "checking";
        onUpdate(entry);
        try {
          const result = await analyze(entry, options, signal);
          if (signal.aborted) continue;
          entry.result = result;
          entry.status = "ready";
        } catch (error) {
          if (signal.aborted) continue;
          entry.status = "error";
          entry.error = error.message || "This image could not be checked.";
        }
        onUpdate(entry);
      }
    } finally {
      running = false;
    }
  }

  function reset() {
    controller.abort();
    controller = new AbortController();
  }

  return {
    get entries() { return entries; },
    get options() { return options; },
    open(files, config) {
      reset();
      options = config;
      entries = files.map((file) => ({ file, status: "queued", result: null, error: "", thumbnail: "" }));
      onUpdate();
      return drain();
    },
    recheck(config, failedOnly = false) {
      reset();
      options = config;
      for (const entry of entries) {
        if (failedOnly && entry.status === "ready") continue;
        Object.assign(entry, { status: "queued", error: "", result: null });
      }
      onUpdate();
      return drain();
    },
    clear() {
      reset();
      entries = [];
      onUpdate();
    },
  };
}

export function imageReviewReport(queue, exportedAt = new Date()) {
  return {
    schema_version: 1,
    exported_at: exportedAt.toISOString(),
    confidence_threshold: queue.options.confidence,
    class_filter: queue.options.classes,
    images: queue.entries.map(({ file, status, error, result }) => {
      const entry = { filename: file.name, status };
      if (!result) return { ...entry, error };
      const { engine, payload } = result;
      return {
        ...entry,
        engine,
        frame_width: payload.frame_width,
        frame_height: payload.frame_height,
        class_counts: payload.class_counts,
        detections: payload.detections,
      };
    }),
  };
}
