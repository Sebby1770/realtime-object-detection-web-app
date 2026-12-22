import { $, h, plural } from "../core/dom.js";
import { cleanLabel } from "../labels/project.js";
import { square, pixelKey } from "./encoder.js";

// Keep a burst together so adjacent views never straddle the evaluation split.
async function* captured(shots,label) {
  const group = "session-"+await pixelKey(shots[0]);
  for (const image of shots) yield {image,group,label};
}

export function createCapture({canRead,cameraActive,add}) {
  const dialog = $("#mlAddDialog"), shoot = $("#mlShoot"), note = $("#mlShootNote");
  const field = $("#mlClassName"), preview = $("#mlFinder"), finish = $("#mlFinish"), snap = $("#mlSnap");
  let shots = [], request;
  function message(text) {
    note.hidden = !text;
    note.textContent = text;
  }
  function stop() {
    request = null;
    preview.srcObject?.getTracks().forEach(track => track.stop());
    preview.srcObject = null;
    shoot.disabled = field.readOnly = false;
    $("#mlPick").hidden = $("#mlCropHint").hidden = shoot.hidden = false;
    $("#mlCapture").hidden = true;
    $("#mlShots").replaceChildren();
    shots = [];
    message("");
  }
  function close() {
    if (dialog.open) dialog.close();
    stop();
  }
  function render() {
    $("#mlShots").replaceChildren(...shots.map((image,index) =>
      h("button",{"aria-label":"Remove capture "+(index+1),title:"Remove photo",onClick:() => {
        shots.splice(index,1);
        render();
      }},image)));
    snap.disabled = shots.length >= 12;
    finish.disabled = !shots.length;
    finish.textContent = shots.length ? "Add "+plural(shots.length,"photo") : "Add shots";
  }

  shoot.onclick = async () => {
    field.setCustomValidity(cleanLabel(field.value) ? "" : "Enter a class name.");
    if (!field.reportValidity() || !canRead()) return;
    if (cameraActive()) return message("Stop the detector camera first.");
    if (!navigator.mediaDevices?.getUserMedia) return message("Camera access requires HTTPS or localhost.");
    const token = request = {};
    shoot.disabled = field.readOnly = true;
    $("#mlPick").hidden = true;
    message("Waiting for camera access…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      if (request !== token || !dialog.open || document.hidden || !canRead()) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      preview.srcObject = stream;
      stream.getVideoTracks()[0].onended = close;
      await preview.play();
      if (request !== token) return;
      message("");
      $("#mlCapture").hidden = false;
      $("#mlCropHint").hidden = shoot.hidden = true;
      render();
      snap.focus();
    } catch (error) {
      if (request !== token) return;
      stop();
      message(error.message || "Could not start the camera.");
    }
  };
  snap.onclick = () => {
    if (shots.length >= 12 || preview.readyState < 2 || !canRead()) return;
    shots.push(square(preview));
    render();
    finish.scrollIntoView({block:"nearest"});
  };
  finish.onclick = () => {
    const images = shots, label = field.value;
    close();
    if (images.length) add(() => captured(images,label));
  };
  dialog.onclose = stop;
  document.addEventListener("visibilitychange",() => {
    if (document.hidden && request) close();
  });
  window.addEventListener("pagehide",close);
  return {close};
}
