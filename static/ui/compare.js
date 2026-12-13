import { h } from "../core/dom.js";

// Visual wipe only. The canvases themselves stay intact for snapshots and exports.
// The host turns availability off before applying privacy masks or changing source.
export function createCompare({ stage, button, overlays }) {
  const slider = h("input", {
    type: "range", min: 0, max: 100, step: 0.1, value: 50,
    "aria-label": "Compare original and detections",
  });
  const side = label => h("div", { class: "compare-side", "aria-hidden": "true" }, h("span", {}, label));
  const layer = h("div", { class: "compare-wipe", hidden: true },
    side("Before"), side("Detections"), slider,
    h("div", { class: "compare-divider", "aria-hidden": "true" }, h("span")),
  );
  stage.append(layer);

  function paint() {
    if (layer.hidden) return;
    const split = slider.value + "%";
    slider.setAttribute("aria-valuetext", split + " original");
    layer.style.setProperty("--split", split);
    for (const canvas of overlays) canvas.style.clipPath = "inset(0 0 0 " + split + ")";
  }

  function close() {
    if (layer.hidden) return;
    layer.hidden = true;
    for (const canvas of overlays) canvas.style.removeProperty("clip-path");
    button.setAttribute("aria-pressed", "false");
    if (document.activeElement === slider) button.focus({ preventScroll: true });
  }

  function setAvailable(available) {
    if (!available) close();
    button.disabled = !available;
  }

  button.setAttribute("aria-pressed", "false");
  setAvailable(false);
  button.addEventListener("click", () => {
    if (button.disabled) return;
    if (!layer.hidden) return close();
    layer.hidden = false;
    slider.value = "50";
    paint();
    button.setAttribute("aria-pressed", "true");
    slider.focus({ preventScroll: true });
  });

  // Let the native slider capture drags without selecting objects or drawing zones.
  for (const type of ["pointerdown", "pointermove", "pointerup", "click"]) {
    layer.addEventListener(type, event => event.stopPropagation());
  }
  slider.addEventListener("input", paint);
  slider.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      // Fine steps keep pointer movement smooth. Use larger steps from a keyboard.
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      slider.valueAsNumber += event.key === "ArrowLeft" ? -step : step;
      paint();
    }
  });

  return { setAvailable, close, get active() { return !layer.hidden; } };
}
