import { EMBEDDER, TASKS_VERSION } from "../offline-assets.js";

export const SIZE = 224;
export const DIM = 1024;
export const ENCODER = "mobilenet-v3-small/float32/1/center-224/l2";

export function decodeFlowers(index, features) {
  if (features.encoder !== ENCODER || features.dimensions !== DIM || features.model !== EMBEDDER.sha256 ||
      features.atlas !== index.sha256 || features.version !== TASKS_VERSION || index.size !== SIZE ||
      features.vectors.length !== index.samples.length) {
    throw new Error("The flower images and MobileNet features belong to different releases. Refresh offline files.");
  }
  const ids = new Set();
  return index.samples.map((sample,i) => {
    const [id,base64] = features.vectors[i];
    if (id !== sample.id || ids.has(id)) throw new Error("A flower sample is out of order or duplicated.");
    ids.add(id);
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    if (bytes.length !== 4*DIM) throw new Error("Invalid MobileNet feature length.");
    const view = new DataView(bytes.buffer);
    const vector = Float32Array.from({length:DIM}, (_,j) => view.getFloat32(j*4,true));
    const norm = Math.sqrt(vector.reduce((sum,x) => sum + x*x, 0));
    if (!(Math.abs(norm - 1) < .001)) throw new Error("Invalid MobileNet feature norm.");
    return {...sample, vector};
  });
}
