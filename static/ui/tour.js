import { $, h, prefersReducedMotion } from "../core/dom.js";
import { colorForLabel, drawCornerBox, letterbox } from "../overlay.js";

// Zoom only as far as the selected box and its surroundings fit. At an image
// edge the camera stops panning, keeping the frame in view.
export function tourView(width, height, sourceWidth, sourceHeight, box) {
  const fit = letterbox(width, height, sourceWidth, sourceHeight);
  if (!box) return fit;
  const scale = Math.max(fit.scale, Math.min(fit.scale * 4, width * .8 / box.width, height * .72 / box.height));
  function origin(extent, edge, center) {
    const gap = extent - edge * scale;
    return gap >= 0 ? gap / 2 : Math.max(gap, Math.min(0, extent / 2 - center * scale));
  }
  return {
    x:origin(width, sourceWidth, box.x + box.width / 2),
    y:origin(height, sourceHeight, box.y + box.height / 2),
    width:sourceWidth * scale, height:sourceHeight * scale, scale,
  };
}

export function createTour({ pin }) {
  const dialog = $("#objectTour");
  const launch = $("#tourButton");
  const canvas = $("#tourFrame");
  const ctx = canvas.getContext("2d");
  const play = $("#tourPlay");
  const save = $("#tourPin");
  const progress = $("#tourProgress");
  let frame, entries = [], index, view, animation, timer, playing;

  function stop() {
    cancelAnimationFrame(animation);
    clearTimeout(timer);
  }

  function setPlaying(value) {
    playing = value;
    play.setAttribute("aria-label", value ? "Pause tour" : "Play tour");
    play.querySelector("path").setAttribute("d", value ? "M8 5v14M16 5v14" : "m7 5 11 7-11 7z");
    clearTimeout(timer);
    if (playing) {
      timer = setTimeout(() => {
        if (index + 1 < entries.length) step(index + 1);
        else setPlaying(false);
      }, 3400);
    }
  }

  function draw(animate) {
    if (!dialog.open || !frame) return;
    cancelAnimationFrame(animation);
    const { source } = frame;
    const sw = source.naturalWidth || source.width;
    const sh = source.naturalHeight || source.height;
    const { width:w, height:h } = canvas.getBoundingClientRect();
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio, 2);
    const [item, box] = entries[index];
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.scale(dpr, dpr);
    const from = view || tourView(w, h, sw, sh);
    const to = tourView(w, h, sw, sh, box);
    const start = performance.now();
    function render(now) {
      const t = animate ? Math.max(0, Math.min(1, (now - start) / 700)) : 1;
      const ease = t * t * (3 - 2 * t);
      const lerp = key => from[key] + (to[key] - from[key]) * ease;
      view = { x:lerp("x"), y:lerp("y"), scale:lerp("scale") };
      const { x, y, scale } = view;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(source, x, y, sw * scale, sh * scale);
      const bx = x + box.x * scale, by = y + box.y * scale;
      const bw = box.width * scale, bh = box.height * scale;
      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 2);
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.rect(bx, by, bw, bh);
      ctx.fillStyle = "rgba(5,9,13,.48)";
      ctx.fill("evenodd");
      ctx.strokeStyle = colorForLabel(item.label);
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.lineWidth = w < 600 ? 2 : 3;
      drawCornerBox(ctx, bx, by, bw, bh);
      ctx.restore();
      if (t < 1) animation = requestAnimationFrame(render);
    }
    render(start);
  }

  function step(next) {
    if (!dialog.open || !frame) return;
    index = (next + entries.length) % entries.length;
    const [item, box] = entries[index];
    $("#tourPosition").textContent = (index + 1) + " / " + entries.length;
    $("#tourLabel").textContent = item.label;
    $("#tourConfidence").textContent = Math.round(item.confidence * 100) + "%";
    $("#tourDimensions").textContent = box.width + " × " + box.height + " px";
    save.querySelector("span").textContent = "Pin object";
    dialog.style.setProperty("--object-color", colorForLabel(item.label));
    for (const [i, bar] of [...progress.children].entries()) bar.classList.toggle("seen", i <= index);
    setPlaying(playing);
    draw(!prefersReducedMotion());
  }

  function move(delta) {
    playing = false;
    step(index + delta);
  }

  launch.addEventListener("click", () => {
    if (!entries.length || dialog.open) return;
    launch.focus({preventScroll:true});
    dialog.showModal();
    view = null;
    playing = !prefersReducedMotion();
    progress.replaceChildren(...entries.map(() => h("i")));
    step(0);
    play.focus({preventScroll:true});
  });
  save.addEventListener("click", () => {
    setPlaying(false);
    save.querySelector("span").textContent = pin(entries[index][0]) ? "Pinned" : "Collection full";
  });
  play.addEventListener("click", () => {
    if (!playing && index === entries.length - 1) step(0);
    setPlaying(!playing);
  });
  $("#tourNext").addEventListener("click", () => move(1));
  $("#tourPrev").addEventListener("click", () => move(-1));
  $("#tourClose").addEventListener("click", () => dialog.close());
  dialog.addEventListener("keydown", event => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      move(event.key === "ArrowRight" ? 1 : -1);
    }
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    stop();
    canvas.width = 0;
    if (!launch.hidden) launch.focus({preventScroll:true});
  });
  window.addEventListener("resize", () => draw(false));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && dialog.open) setPlaying(false);
  });

  return {
    setFrame(next) {
      if (dialog.open) {
        stop();
        canvas.width = 0;
        dialog.close();
      }
      frame = next;
      entries = frame ? [...frame.boxes] : [];
      launch.hidden = !entries.length;
    },
  };
}
