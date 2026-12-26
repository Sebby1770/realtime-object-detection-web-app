import { fileToImage,wait } from "../core/dom.js";
import { mediaFor } from "../labels/media.js";
import { createEncoder,digest,pixelKey,square,SIZE } from "../learn/encoder.js";
import { colors } from "./retrieval.js";

const LIMIT = 300;

function describe(sample) {
  const image = sample.image();
  const rgba = image.getContext("2d").getImageData(0,0,SIZE,SIZE).data;
  const {palette,dominant} = colors(rgba);
  return {...sample,palette,swatch:dominant};
}

// Stored features drive the public demos. The runtime is only requested
// after an explicit import, search photo or detector-crop action.
export async function describeCollection(samples,signal,progress) {
  const indexed = [];
  for (const sample of samples) {
    signal.throwIfAborted();
    indexed.push(describe(sample));
    if (indexed.length % 12 === 0) {
      progress("Measuring colours",indexed.length,samples.length);
      await wait(0);
    }
  }
  return indexed;
}

async function* photoCrops(files,signal) {
  for (const file of files) {
    signal.throwIfAborted();
    const image = square(await fileToImage(file));
    const group = await digest(await file.arrayBuffer());
    yield {label:file.name,group,image};
  }
}

async function* detectorCrops(media,threshold,signal) {
  const keys = await media.keys(signal);
  for (const [i,source] of media.sources.entries()) {
    signal.throwIfAborted();
    const boxes = source.detections.filter(d => d.confidence >= threshold);
    if (!boxes.length) continue;
    const frame = await media.read(source);
    for (const [j,detection] of boxes.entries()) {
      const name = source.name || source.label || "Photo "+(i+1);
      yield {label:detection.label+" · "+name+" #"+(j+1),image:square(frame,detection.box),group:keys[i]};
    }
  }
}

// Bound each job, deduplicate by actual input pixels, and release the task
// even if a source cannot be decoded or the user closes mid-import.
export async function indexImages({files,source,threshold,query=false},signal,progress) {
  const media = source ? await mediaFor(source) : null;
  const count = media ? media.sources.reduce((n,s) => n+s.detections.filter(d => d.confidence >= threshold).length,0) : files.length;
  const min = query ? 1 : 2;
  if (count < min) throw new Error(media ? "Need at least two boxes. Try lowering detection confidence." : "Choose two or more photos.");
  if (count > LIMIT) throw new Error("Use up to "+LIMIT+" images or object crops at a time.");
  signal.throwIfAborted();
  progress("Loading MobileNet V3",0,count);
  const encoder = await createEncoder();
  const found = new Map();
  try {
    signal.throwIfAborted();
    const inputs = media ? detectorCrops(media,threshold,signal) : photoCrops(files,signal);
    let n = 0;
    for await (const {label,group,image} of inputs) {
      const id = await pixelKey(image);
      signal.throwIfAborted();
      if (!found.has(id)) {
        const vector = encoder.encode(image);
        found.set(id,describe({label,id,group,vector,image:() => square(image)}));
      }
      progress("Indexing images",++n,count);
      await wait(0);
    }
    if (found.size < min) throw new Error("Choose different photos. These centre crops are identical.");
    return {samples:[...found.values()],duplicates:count-found.size};
  } finally {
    encoder.close();
  }
}
