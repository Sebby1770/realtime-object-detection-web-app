import { clamp, initialLine, rotateLine, validLine } from "./settings.js";

export function wireGate(el, {state, pause, paint, commit, message}) {
  const surface = el("Surface");
  const pins = {a:el("StartPin"), b:el("EndPin")};
  let drawing = false, drag, origin;
  const point = event => {
    const rect = surface.getBoundingClientRect();
    return {x:clamp((event.clientX - rect.left) / rect.width), y:clamp((event.clientY - rect.top) / rect.height)};
  };
  function place(gate) {
    for (const [name, pin] of Object.entries(pins)) {
      const {x,y} = gate[name];
      pin.style.left = 100*x + "%";
      pin.style.top = 100*y + "%";
      pin.title = Math.round(100*x) + "% across, " + Math.round(100*y) + "% down. Move with arrow keys.";
    }
  }
  function hint() {
    surface.classList.toggle("drawing", drawing);
    el("Draw").setAttribute("aria-pressed", drawing);
    el("Hint").textContent = drawing ? (origin ? "Choose the other end of the line." :
      "Drag on the scene or tap two points. Escape cancels.") :
      "Drag a handle to move the line. Select a crossing to inspect its path.";
  }
  function cancel() {
    const wasActive = Boolean(drawing || drag);
    drag = origin = null;
    drawing = false;
    hint();
    if (state()) { place(state().gate); paint(); }
    return wasActive;
  }
  function finish(line) {
    if (!validLine(line)) {
      cancel();
      message("Choose two points farther apart.");
      return;
    }
    drag = origin = null;
    drawing = false;
    hint();
    place(line);
    commit(line);
  }
  function preview(p) {
    const line = drawing ? {a:origin,b:p} : {...state().gate, [drag.key]:p};
    place(line);
    paint(line);
    return line;
  }
  surface.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || !state()) return;
    const key = Object.keys(pins).find(k => pins[k] === event.target);
    if (!drawing && !key) return;
    pause();
    drag = {key,id:event.pointerId,second:Boolean(origin)};
    if (drawing) origin ??= point(event);
    surface.setPointerCapture(event.pointerId);
    if (drawing) preview(point(event));
  });
  surface.addEventListener("pointermove", event => {
    if (event.pointerId === drag?.id || (!drag && origin && event.pointerType === "mouse")) preview(point(event));
  });
  surface.addEventListener("pointerup", event => {
    if (event.pointerId !== drag?.id) return;
    const line = preview(point(event));
    if (drawing && !drag.second && !validLine(line)) {
      drag = null;
      hint();
      return;
    }
    finish(line);
  });
  surface.addEventListener("lostpointercapture", event => {
    if (event.pointerId === drag?.id) cancel();
  });
  for (const [key, pin] of Object.entries(pins)) {
    pin.onkeydown = e => {
      const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowDown:[0,1],ArrowUp:[0,-1]}[e.key];
      if (!delta) return;
      e.preventDefault();
      e.stopPropagation();
      pause();
      const gate = state().gate, p = gate[key], d = e.shiftKey ? .05 : .01;
      finish({...gate, [key]:{x:clamp(p.x+delta[0]*d), y:clamp(p.y+delta[1]*d)}});
    };
  }
  el("Draw").onclick = () => {
    pause();
    if (drawing) return cancel();
    drawing = true;
    if (matchMedia("(max-width:900px)").matches) document.getElementById("motionLab").scrollTop = 0;
    hint();
  };
  el("Flip").onclick = () => finish({a:state().gate.b, b:state().gate.a});
  el("Rotate").onclick = () => finish(rotateLine(state().gate));
  el("Reset").onclick = () => finish(initialLine(state().source));
  return {place, cancel};
}
