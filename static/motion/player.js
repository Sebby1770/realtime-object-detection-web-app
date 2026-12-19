import {clamp, clock} from "./settings.js";
import {createView, drawTimeline} from "./visuals.js";
import {h} from "../core/dom.js";

export function createPlayer(el, {message, onFocus}) {
  let data, media, view, chosen, timer, previous, controller;
  let running = false, replay, lastDraw = 0;
  const canvas = el("Canvas");
  const play = el("Play");
  const seek = el("Seek");
  const loop = () => el("Loop").getAttribute("aria-pressed") === "true";
  const speed = () => Number(el("Speed").value);
  const time = seq => seq / data.run.fps;
  const lastTime = () => data.run.durationUs / 1e6;
  const sample = seq => clamp(Math.round(seq), 0, data.run.total-1);

  function paint(draft, elapsed) {
    if (!data || !view) return;
    const {seq,run} = data;
    if (media.video?.seeking) return;
    const count = view(media, data, elapsed ?? time(seq), chosen, draft);
    el("Live").textContent = count + " in view";
    seek.value = seq;
    const stamp = clock(time(seq));
    el("Time").textContent = stamp;
    seek.setAttribute("aria-valuetext", stamp + " · sample " + (seq + 1));
    el("Cursor").style.left = (seq / Math.max(1, run.total-1)) * 100 + "%";
  }

  function resize() {
    if (!data) return;
    const display = el("Display");
    const ratio = data.run.width / data.run.height;
    const width = Math.min(display.clientWidth, display.clientHeight * ratio);
    el("Surface").style.width = width + "px";
    el("Surface").style.height = width / ratio + "px";
    drawTimeline(el("Bars"), data.analysis.events, data.run);
    paint();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(el("Display"));
  observer.observe(el("Track"));

  function setPlaying(value) {
    running = value;
    play.setAttribute("aria-label", value ? "Pause" : "Play");
    play.querySelector("path").setAttribute("d", value ? "M6 4h4v16H6zm8 0h4v16h-4z" : "M6 4l13 8-13 8z");
  }
  function pause() {
    cancelAnimationFrame(timer);
    media?.video?.pause();
    replay = null;
    setPlaying(false);
  }
  function focus(event) {
    if (event !== chosen) {
      chosen = event;
      onFocus(event);
    }
  }
  function position(index) {
    data.seq = sample(index);
    if (media.video) {
      const requested = data.run.observations[data.seq]?.requestedUs ?? time(data.seq)*1e6;
      media.video.currentTime = Math.min(lastTime() - .000001, (requested+1)/1e6);
    }
    paint();
  }
  function jump(index,event) {
    pause();
    focus(event);
    position(index);
  }
  function tick(now) {
    if (!running) return;
    if (!media.video?.seeking) {
      const elapsed = media.video?.currentTime ?? (previous.offset + (now - previous.now) * previous.rate / 1000);
      const seq = Math.floor(elapsed * data.run.fps + 1e-5);
      if (replay && (seq > replay.stop || media.video?.ended)) return jump(replay.event.seq, replay.event);
      if (seq > data.endSeq || media.video?.ended) {
        if (!loop()) return jump(data.endSeq);
        position(data.startSeq);
        previous = {now, offset:time(data.seq), rate:speed()};
        if (media.video?.paused) { setPlaying(false); return start(); }
      } else if (seq !== data.seq || (!media.video && now - lastDraw >= 30)) {
        data.seq = sample(seq);
        lastDraw = now;
        paint(undefined,elapsed);
      }
    }
    if (running) timer = requestAnimationFrame(tick);
  }
  function start(event) {
    if (!data || running) return;
    focus(event);
    if (event) {
      const span = Math.round(1.3 * data.run.fps);
      replay = {event, stop:Math.min(data.endSeq,event.seq + span)};
      position(Math.max(data.startSeq,event.seq - span));
    } else if (data.seq >= data.endSeq || data.seq < data.startSeq) position(data.startSeq);
    previous = {now:performance.now(),offset:time(data.seq),rate:speed()};
    if (media.video) {
      const clip = media;
      media.video.playbackRate = speed();
      media.video.play().catch(() => {
        if (media !== clip || !running) return;
        pause();
        message("Playback unavailable. Use the timeline to inspect individual samples.");
      });
    }
    setPlaying(true);
    timer = requestAnimationFrame(tick);
  }
  function stop() {
    pause();
    controller?.abort();
    media?.dispose();
    data = media = view = chosen = null;
    canvas.width = canvas.width;
  }
  function configure(model, source) {
    stop();
    data = model;
    media = source;
    controller = new AbortController();
    if (media.video) {
      const options = {signal:controller.signal};
      media.video.addEventListener("seeked", () => { if (!media.video.seeking) paint(); }, options);
      media.video.addEventListener("error", () => { pause(); message("The recording could not be decoded."); }, options);
    }
    el("Display").style.setProperty("--flow-ratio", data.run.width / data.run.height);
    seek.max = data.run.total - 1;
    el("Duration").textContent = "/ " + clock(lastTime());
    el("Scale").replaceChildren(...Array.from({length:5}, (_,i) => h("span",{},clock(lastTime()*i/4))));
    view = createView(canvas, data.run, data.analysis);
    resize();
    position(data.seq);
  }
  play.onclick = () => running ? pause() : start();
  el("Loop").onclick = () => el("Loop").setAttribute("aria-pressed", !loop());
  el("Speed").onchange = () => {
    if (media.video) media.video.playbackRate = speed();
    previous = {now:performance.now(), offset:time(data.seq), rate:speed()};
  };
  seek.oninput = () => jump(seek.valueAsNumber);
  document.addEventListener("visibilitychange", () => { if (document.hidden && running) pause(); });
  return {
    jump, pause, start, paint, configure, stop,
    replay() {
      if (!chosen) return;
      pause();
      start(chosen);
    },
    get seeking() { return Boolean(media?.video?.seeking); },
    get selected() { return chosen; },
    clearFocus() { replay = null; focus(); paint(); },
    update() {
      focus();
      view = createView(canvas,data.run,data.analysis);
      paint();
    },
  };
}
