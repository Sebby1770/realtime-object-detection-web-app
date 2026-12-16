import { $, downloadBlob, fileStamp } from "../core/dom.js";
import { datasetZip } from "./dataset.js";
import { annotatedPNG } from "./media.js";
import { projectFile, restoreProject } from "./project.js";

const el = id => $("#lab" + id);
const maxProjectBytes = 32 * 1024 * 1024;

export function createDownloads({state, restored}) {
  const dialog = el("Downloads");
  let job;
  const reviewed = () => state().frames.filter(f => f.reviewed);

  function update() {
    const approved = reviewed();
    const total = approved.reduce((sum, f) => sum + f.items.length, 0);
    el("Ready").textContent = approved.length
      ? approved.length + " of " + state().frames.length + " reviewed · " + total +
        " boxes. Includes COCO JSON, YOLO labels and a class list. Only reviewed images are included."
      : "Mark at least one image reviewed to export COCO and YOLO labels.";
    el("Zip").disabled = !approved.length;
    el("Pixels").disabled = !approved.length;
    el("PNG").disabled = !state().image;
  }

  function open() {
    el("Pixels").checked = false;
    el("Message").textContent = "";
    update();
    dialog.showModal();
  }

  function cancel() {
    job?.abort();
    job = null;
    if (dialog.open) dialog.close();
  }

  async function action(operation) {
    if (job) return;
    const current = job = new AbortController();
    const {signal} = current;
    const controls = [...dialog.querySelectorAll("button:not(#labDismiss), input")];
    const note = message => { if (!signal.aborted) el("Message").textContent = message; };
    const save = (blob, ext) => {
      signal.throwIfAborted();
      downloadBlob(blob, "labels-" + fileStamp() + "." + ext);
      note("Download ready.");
    };
    controls.forEach(c => { c.disabled = true; });
    note("Preparing…");
    try {
      await operation({...state(), signal, save, note});
    } catch (error) {
      note(error.message || "Could not finish. Please try again.");
    } finally {
      if (!job || job === current) {
        controls.forEach(c => { c.disabled = false; });
        if (dialog.open) update();
        job = null;
      }
    }
  }

  el("Dismiss").onclick = cancel;
  dialog.addEventListener("cancel", cancel);
  el("Zip").onclick = () => action(async ({media, save, signal, note}) => {
    const archive = await datasetZip(reviewed(), {
      jpeg:el("Pixels").checked ? media.jpeg : undefined,
      signal, progress:(done, total) => note("Packaging image " + done + " of " + total),
    });
    save(archive, "zip");
  });
  el("PNG").onclick = () => action(async ({frame, image, save}) =>
    save(await annotatedPNG(image, frame), "png"));
  el("Save").onclick = () => action(async ({frames, media, save, signal}) => {
    const keys = await media.keys(signal);
    const blob = new Blob([projectFile(frames, keys)], {type:"application/json"});
    if (blob.size > maxProjectBytes) throw new Error("This project exceeds the 32 MiB limit.");
    save(blob, "json");
  });
  el("Load").onclick = () => el("File").click();
  el("File").onchange = event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    action(async ({frames, media, note, signal}) => {
      if (file.size > maxProjectBytes) throw new Error("The project exceeds the 32 MiB limit.");
      const data = JSON.parse(await file.text());
      const keys = await media.keys(signal);
      signal.throwIfAborted();
      restoreProject(frames, keys, data);
      restored();
      note("Project restored. Close this panel to inspect your boxes.");
    });
  };
  return {open, cancel};
}
