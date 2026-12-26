import { fileToImage } from "../core/dom.js";
import { cleanLabel } from "../labels/project.js";
import { LEARN_LIMITS } from "./classifier.js";
import { decodeAtlas } from "./features.js";
import { digest, square, pixelKey } from "./encoder.js";

const pause = () => new Promise(resolve => setTimeout(resolve,0));
const asset = path => new URL(path,import.meta.url);

export const flowers = signal => loadCollection("flowers",signal);

export async function loadCollection(name,signal) {
  if (!["flowers","earth"].includes(name)) throw new Error("Unknown image collection.");
  const vectors = name === "earth" ? "earth-vectors.json" : "vectors.json";
  const files = await Promise.all([name+".json",vectors,name+".jpg"].map(path => fetch(asset(path),{signal})));
  if (!files.every(r => r.ok)) throw new Error("Could not load the dataset. Refresh the page and try again.");
  const [index,features,pixels] = await Promise.all([files[0].json(),files[1].json(),files[2].arrayBuffer()]);
  if (await digest(pixels) !== index.sha256) throw new Error("The image atlas has changed. Refresh the offline package.");
  const atlas = await fileToImage(new Blob([pixels],{type:"image/jpeg"}));
  signal.throwIfAborted();
  const {size,columns} = index;
  if (atlas.width !== columns*size || atlas.height !== Math.ceil(index.samples.length/columns)*size) {
    throw new Error("Image dimensions do not match the dataset.");
  }
  return decodeAtlas(index,features).map((sample,i) => {
    const region = {x:i%columns*size, y:Math.floor(i/columns)*size, width:size, height:size};
    return {...sample, image:() => square(atlas,region)};
  });
}

// Keep original-file grouping separate from the pixel identifier. A recording
// may contain many reviewed frames, and a photo many different object crops.
export async function* photoInputs(files,label,signal) {
  for (const file of files) {
    signal.throwIfAborted();
    const group = await digest(await file.arrayBuffer());
    yield {image:square(await fileToImage(file)),group,label};
  }
}

export async function* reviewedInputs({frames,media,source},signal) {
  const keys = await media.keys(signal);
  for (const [i,frame] of frames.entries()) {
    if (!frame.reviewed || !frame.items.length) continue;
    signal.throwIfAborted();
    const photo = await media.read(frame);
    const group = source.kind === "video" ? source.run.source.fingerprint : keys[i];
    for (const item of frame.items) {
      yield {label:item.label, image:square(photo,item.box), group};
    }
  }
}

export async function addSamples(inputs, previous, getEncoder, signal, progress) {
  const known = new Map(previous.map(s => [s.id,s.label]));
  const names = new Set(previous.map(s => s.label));
  const added = [];
  let duplicates = 0;
  for await (const {image,group,label} of inputs) {
    signal.throwIfAborted();
    const name = cleanLabel(label);
    if (!name) throw new Error("Name each class with 1 to 64 characters.");
    names.add(name);
    if (names.size > LEARN_LIMITS.classes) throw new Error("Use up to 16 classes in one dataset.");
    const id = await pixelKey(image);
    if (known.has(id)) {
      if (known.get(id) !== name) throw new Error("An identical image already has a different label. Remove the conflicting photo first.");
      duplicates++;
      continue;
    }
    if (known.size >= LEARN_LIMITS.samples) throw new Error("The dataset can contain up to 500 images.");
    const encoder = await getEncoder();
    signal.throwIfAborted();
    const vector = encoder.encode(image);
    known.set(id,name);
    added.push({id,group,label:name,vector,image:() => square(image)});
    progress(added.length);
    await pause();
  }
  signal.throwIfAborted();
  return {added,duplicates};
}

export function nearest(vector, training, excludeGroup, count = 4) {
  return training.filter(s => s.group !== excludeGroup).map(sample => {
    let similarity = 0;
    for (let i = 0; i < vector.length; i++) similarity += vector[i]*sample.vector[i];
    return {sample,similarity};
  }).sort((a,b) => b.similarity-a.similarity).slice(0,count);
}
