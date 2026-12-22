import { vision } from "../engines/mediapipe.js";
import { EMBEDDER } from "../offline-assets.js";
import { verifyBytes } from "../offline.js";

import { SIZE, DIM } from "./features.js";
export { SIZE, DIM, ENCODER } from "./features.js";

// Match the demo preprocessing. A box bounds the input region when using a
// reviewed crop. Draw only the centre square of the photo or bounding box.
export function square(source, region) {
  const {x,y,width,height} = region || {
    x:0, y:0, width:source.videoWidth || source.naturalWidth || source.width,
    height:source.videoHeight || source.naturalHeight || source.height,
  };
  const side = Math.min(width,height);
  if (!(side > 0)) throw new Error("No image pixels available.");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d", {alpha:false});
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0,0,SIZE,SIZE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, x+(width-side)/2, y+(height-side)/2, side, side, 0,0,SIZE,SIZE);
  return canvas;
}

export async function createEncoder() {
  const [{module,fileset},response] = await Promise.all([
    vision(), fetch(EMBEDDER.url, {credentials:"omit"}),
  ]);
  if (!response.ok) throw new Error("MobileNet download failed. Check the connection or install offline.");
  const buffer = await response.arrayBuffer();
  await verifyBytes(buffer,EMBEDDER);
  const task = await module.ImageEmbedder.createFromOptions(fileset, {
    baseOptions:{modelAssetBuffer:new Uint8Array(buffer), delegate:"CPU"},
    runningMode:"IMAGE", l2Normalize:true, quantize:false,
  });
  return {
    encode(input) {
      const result = task.embed(input).embeddings?.[0]?.floatEmbedding;
      if (result?.length !== DIM || !result.every(Number.isFinite)) {
        throw new Error("MobileNet returned an invalid feature vector.");
      }
      return Float32Array.from(result);
    },
    close() { task.close(); },
  };
}

export async function digest(data) {
  const bytes = await crypto.subtle.digest("SHA-256",data);
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join("");
}

export async function pixelKey(image) {
  return digest(image.getContext("2d").getImageData(0,0,SIZE,SIZE).data);
}
