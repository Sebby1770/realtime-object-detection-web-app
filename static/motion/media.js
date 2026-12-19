import { loadLocalVideo } from "../local-video.js";
import { fingerprint, scanVideo } from "../review/indexer.js";
import { createJunction } from "./junction.js";

async function kitchen(signal) {
  const [video, index] = await Promise.all(["mp4","json"].map(ext =>
    fetch(new URL("../samples/bench." + ext, import.meta.url), {signal})));
  if (!video.ok || !index.ok) throw new Error("The example could not load. Refresh or try the simulation.");
  const file = new File([await video.blob()], "bench.mp4", {type:"video/mp4"});
  const run = await index.json();
  if (await fingerprint(file, signal) !== run.source.fingerprint) throw new Error("The example and index differ. Refresh offline files.");
  return {file,run};
}

export async function openMedia(source, {signal, current, file, saved, progress}) {
  if (source === "junction") return {...createJunction(), name:"Junction", simulated:true};
  let run;
  if (source === "bench") ({file,run} = await kitchen(signal));
  else if (source === "current") ({file,run} = current);
  else if (!file && saved) ({file,run} = saved);
  else {
    // Selecting a video here always runs the browser model, regardless of
    // the detector selected in the main workspace. No persistence or upload.
    run = await scanVideo({
      file, signal, engineId:"efficientdet-lite0", onProgress:progress,
    });
    signal.throwIfAborted();
    if (run.status !== "complete") throw new Error(run.error || "The local scan did not finish.");
    if (!run.profile.covered) throw new Error("No usable samples. Try a brighter or longer recording.");
  }
  signal.throwIfAborted();
  const clip = await loadLocalVideo(file, signal);
  const video = clip.element;
  if (signal.aborted) { clip.dispose(); signal.throwIfAborted(); }
  return {
    run, name:source === "bench" ? "Kitchen pan" : file.name,
    simulated:Boolean(run.simulated), video, dispose:clip.dispose,
    draw(ctx) { ctx.drawImage(video,0,0,ctx.canvas.width,ctx.canvas.height); },
  };
}
