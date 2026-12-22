import { predict } from "./classifier.js";
import { SIZE } from "./features.js";

const GRID = 6;
const edge = i => Math.round(i * SIZE / GRID);

function meanFill(pixels) {
  const sums = [0,0,0];
  for (let i = 0; i < pixels.length; i += 4) {
    for (let c = 0; c < 3; c++) sums[c] += pixels[i+c];
  }
  return "rgb(" + sums.map(x => Math.round(x / (SIZE * SIZE))).join(",") + ")";
}

// Only positive sensitivity is highlighted. Smooth between tile centres for
// display, leaving the measured signed changes untouched. A one-percentage-
// point scale floor avoids turning numerical noise into a bright hotspot.
function tint(pixels, cells, maxDrop) {
  const heat = cells.map(v => Math.max(0,v) / Math.max(.01,maxDrop));
  const axis = i => Math.max(0,Math.min(GRID-1,(i+.5)*GRID/SIZE - .5));
  const mix = (a,b,f) => a + f*(b-a);
  const shade = [10,15,23];
  for (let y = 0; y < SIZE; y++) {
    const v = axis(y), top = Math.floor(v), bottom = Math.ceil(v);
    for (let x = 0; x < SIZE; x++) {
      const u = axis(x), left = Math.floor(u), right = Math.ceil(u);
      const row = j => mix(heat[j*GRID+left],heat[j*GRID+right],u-left);
      const strength = Math.sqrt(mix(row(top),row(bottom),v-top));
      const amber = [255,145 + 70*strength,36 + 38*strength];
      for (let c = 0; c < 3; c++) {
        const i = (y*SIZE+x)*4+c;
        const dark = mix(pixels[i],shade[c],.55*(1-strength));
        pixels[i] = mix(dark,amber[c],.6*strength);
      }
    }
  }
}

/** Hold the target class fixed across all 37 passes. Recompute its original
 * score with the live encoder so small runtime differences from cached
 * features cannot be mistaken for sensitivity to the mask. */
export async function explainImage({image, model, encoder, label, signal, onProgress}) {
  signal?.throwIfAborted();
  const target = model.labels.indexOf(label);
  if (target < 0) throw new Error("Choose a class in the current model.");
  if (image?.width !== SIZE || image?.height !== SIZE) throw new Error("Expected a 224 × 224 image.");

  const overlay = image.ownerDocument.createElement("canvas");
  overlay.width = overlay.height = SIZE;
  const ctx = overlay.getContext("2d", {alpha:false,willReadFrequently:true});
  ctx.drawImage(image,0,0);
  const original = ctx.getImageData(0,0,SIZE,SIZE);
  ctx.fillStyle = meanFill(original.data);
  const score = () => predict(model,encoder.encode(overlay)).scores[target];
  const reference = score();
  const cells = [];
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      signal?.throwIfAborted();
      ctx.putImageData(original,0,0);
      ctx.fillRect(edge(x),edge(y),edge(x+1)-edge(x),edge(y+1)-edge(y));
      cells.push(reference - score());
      await onProgress?.(cells.length,GRID*GRID);
      signal?.throwIfAborted();
      if (cells.length < GRID*GRID) await new Promise(resolve => setTimeout(resolve,0));
    }
  }
  const maxDrop = Math.max(0,...cells);
  tint(original.data,cells,maxDrop);
  ctx.putImageData(original,0,0);
  return {overlay,maxDrop,cells};
}
