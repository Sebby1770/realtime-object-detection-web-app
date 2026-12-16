import { fileToImage, loadImage } from "../core/dom.js";
import { timestamp } from "../review/evidence.js";
import { createThumbnails } from "../search/thumbnails.js";
import { colorForLabel, inkFor } from "../colors.js";
import { loadGallery } from "../search/workspace.js";

function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error("Could not encode this image."));
  }, type, quality));
}

async function digest(data) {
  if (!globalThis.crypto?.subtle) throw new Error("Use HTTPS or localhost to save and verify a label project.");
  const bytes = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

function raster(image, {width, height}) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(image, 0, 0, width, height);
  return canvas;
}

function videoItems(source) {
  const {run} = source;
  return source.hits.map(hit => {
    const row = run.observations[hit.bestSeq];
    const time = row.requestedUs ?? Math.round(row.seq * 1e6 / run.fps);
    return {id:"v" + row.seq, name:timestamp(time), seq:row.seq,
      width:run.width, height:run.height, detections:row.detections, engine:run.engineId,
      key:[run.source.fingerprint, time].join("@")};
  });
}

// One decoded source at a time. File handles, filenames and pixels are kept
// separate from the annotation data that can be saved as a project.
export async function mediaFor(source) {
  const video = source.kind === "video";
  const photos = video ? videoItems(source) :
    source.kind === "gallery" ? await loadGallery(source.scenes) : source.photos;
  if (!photos.length) throw new Error("No images are ready. Check the source and try again.");
  if (source.kind === "gallery" && photos.length !== Object.keys(source.scenes).length) {
    throw new Error("A sample file is unavailable. Check the connection and reopen the editor.");
  }
  const sources = photos.map((photo, i) => ({
    ...photo, id:photo.id || "i" + i,
    width:photo.width || photo.frame_width, height:photo.height || photo.frame_height,
  }));
  const byId = new Map(sources.map(item => [item.id, item]));
  const decoder = video ? createThumbnails(source.file, source.run) : null;
  async function read(frame) {
    const item = byId.get(frame.id);
    if (video) {
      const canvas = document.createElement("canvas");
      canvas.width = item.width;
      canvas.height = item.height;
      if (!await decoder.draw(canvas, item.seq)) throw new Error("Unable to decode this video sample.");
      return canvas;
    }
    if (item.canvas) return item.canvas;
    const image = item.entry ? await fileToImage(item.entry.file) : await loadImage(item.src);
    if (!item.entry && (image.naturalWidth !== item.width || image.naturalHeight !== item.height)) {
      throw new Error("The image dimensions differ from its saved detections.");
    }
    if (image.naturalWidth === item.width && image.naturalHeight === item.height) return image;
    return raster(image, item);
  }

  return {
    sources, read,
    async jpeg(frame) {
      const image = await read(frame);
      return toBlob(raster(image, frame), "image/jpeg", 0.94);
    },
    async keys(signal) {
      const result = [];
      for (const item of sources) {
        signal.throwIfAborted();
        if (!item.key) {
          if (item.entry) item.key = await digest(await item.entry.file.arrayBuffer());
          else if (item.sha256) item.key = item.sha256;
          else item.key = await digest(await (await toBlob(item.canvas, "image/png")).arrayBuffer());
        }
        result.push(item.key);
      }
      return result;
    },
    dispose() { decoder?.dispose(); },
  };
}

export function annotatedPNG(image, frame) {
  const canvas = raster(image, frame);
  const ctx = canvas.getContext("2d");
  const size = Math.max(12, Math.round(Math.min(frame.width, frame.height) * .023));
  ctx.font = "bold " + size + "px system-ui,sans-serif";
  ctx.lineWidth = Math.max(2, size / 7);
  ctx.textBaseline = "middle";
  for (const {label, box} of frame.items) {
    const color = colorForLabel(label);
    const {x, y, width, height} = box;
    ctx.strokeStyle = color;
    ctx.strokeRect(x, y, width, height);
    const w = Math.min(frame.width, Math.ceil(ctx.measureText(label).width) + 16);
    const h = size + 10;
    const left = Math.min(x, frame.width - w);
    const top = y >= h ? y - h : Math.min(y, frame.height - h);
    ctx.fillStyle = color;
    ctx.fillRect(left, top, w, h);
    ctx.fillStyle = inkFor(color);
    ctx.fillText(label, left + 8, top + h / 2, Math.max(1, w - 16));
  }
  return toBlob(canvas, "image/png");
}
