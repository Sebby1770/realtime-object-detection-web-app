import { $, fileToImage, h } from "../core/dom.js";
import { square } from "./encoder.js";

export function createTester({getEncoder,canRead,cameraActive,show,run,notify}) {
  const video = h("video",{muted:true,playsinline:true});
  const preview = $("#mlInputPreview"), file = $("#mlTestFile"), camera = $("#mlCamera");
  const latency = $("#mlLatency");
  let stream, timer, current;

  function stop() {
    clearTimeout(timer);
    stream?.getTracks().forEach(track => track.stop());
    video.srcObject = stream = null;
    camera.querySelector("span").textContent = "Start camera";
    if (current) show(current,false);
  }
  function clear() {
    current = null;
    stop();
    preview.hidden = true;
    preview.getContext("2d").clearRect(0,0,preview.width,preview.height);
    latency.textContent = "";
    $("#mlTarget").hidden = false;
  }

  function classify(source,encoder) {
    const start = performance.now();
    const image = square(source);
    current = {image:() => image,vector:encoder.encode(image)};
    const elapsed = performance.now() - start;
    preview.getContext("2d").drawImage(image,0,0);
    preview.hidden = false;
    $("#mlTarget").hidden = true;
    latency.textContent = elapsed.toFixed(1)+" ms · features";
    show(current,!!stream);
  }
  function tick(encoder) {
    if (!stream) return;
    try {
      if (!canRead() || document.hidden || stream.getVideoTracks()[0]?.readyState === "ended") return stop();
      if (video.readyState >= 2) classify(video,encoder);
      timer = setTimeout(() => tick(encoder),140);
    } catch (error) {
      stop();
      notify(error.message);
    }
  }

  function test(photo) {
    if (!photo || !canRead()) return;
    run("Reading photo…",async signal => {
      stop();
      const source = await fileToImage(photo);
      signal.throwIfAborted();
      const encoder = await getEncoder(signal);
      classify(source,encoder);
    });
  }

  $("#mlPhoto").onclick = () => file.click();
  file.onchange = () => { test(file.files[0]); file.value = ""; };
  $("#mlPreview").ondragover = e => e.preventDefault();
  $("#mlPreview").ondrop = e => { e.preventDefault(); test(e.dataTransfer.files[0]); };

  camera.onclick = () => {
    if (stream) return stop();
    if (!canRead()) return;
    if (cameraActive()) return notify("Stop the detector camera before starting a Model Lab camera.");
    if (!navigator.mediaDevices?.getUserMedia) return notify("Camera access requires HTTPS or localhost.");
    run("Starting camera…",async signal => {
      const encoder = await getEncoder(signal);
      const granted = await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      if (signal.aborted || document.hidden || !canRead()) {
        granted.getTracks().forEach(track => track.stop());
        return;
      }
      video.srcObject = stream = granted;
      try {
        await video.play();
        signal.throwIfAborted();
        if (granted !== stream) return;
        camera.querySelector("span").textContent = "Stop camera";
        tick(encoder);
      } catch (error) {
        if (granted === stream) stop();
        throw error;
      }
    });
  };
  document.addEventListener("visibilitychange",() => { if (document.hidden && stream) stop(); });
  window.addEventListener("pagehide",clear);
  return {clear,stop};
}
