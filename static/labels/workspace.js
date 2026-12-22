import { $, h, isTypingTarget } from "../core/dom.js";
import { colorForLabel } from "../colors.js";
import { COCO_CLASSES } from "../runtime-browser.js";
import { createLabelCanvas } from "./canvas.js";
import { createDownloads } from "./downloads.js";
import { mediaFor } from "./media.js";
import { createScorecard } from "./scorecard.js";
import { addBox, cleanLabel, commit, editBox, hasDraft, newFrame, seed, undoEdit } from "./project.js";

const el = id => $("#lab" + id);
const hide = (id, value) => { el(id).hidden = value; };
const write = (id, value) => { el(id).textContent = value; };
const pct = n => Math.round(n * 100) + "%";
const pressed = (id, on) => el(id).setAttribute("aria-pressed", String(on));
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const props = {X:"x", Y:"y", W:"width", H:"height"};

function thumbnail(image, item) {
  const c = h("canvas", {width:108, height:84, "aria-hidden":"true"});
  const {x, y, width, height} = item.box;
  const scale = Math.max(108 / width, 84 / height);
  c.getContext("2d").drawImage(image, 54 - (x + width / 2) * scale, 42 - (y + height / 2) * scale,
    (image.naturalWidth || image.width) * scale, (image.naturalHeight || image.height) * scale);
  return c;
}

function suggestion(frame, item) {
  const predicted = frame.predictions.find(d => d.id === item.id);
  if (!predicted) return "Added";
  if (item.label !== predicted.label || Object.keys(item.box).some(k => item.box[k] !== predicted.box[k])) return "Edited";
  return pct(predicted.confidence);
}

// In-memory drafts belong to the gallery, photo queue, or an indexed video.
// Only the current frame needs full-size pixels while editing.
export function createLabelStudio(onClose, trainBoxes) {
  const studio = $("#labelStudio");
  const drafts = new WeakMap();
  const active = () => frame?.items.find(item => item.id === selected);
  let frames, frame, media, image, editor, selected, tool, source, draft, candidate;
  let generation = 0, loading, scores, original, captions, noticeTimer;
  const guard = fn => (...args) => {
    try { return fn(...args); } catch (e) { notify(e.message); }
  };
  const scorecard = createScorecard(el("Scorecard"), id => {
    showScores(false);
    choose(frames.find(f => f.id === id));
  });
  const downloads = createDownloads({
    state:() => ({frames, frame, image, media}),
    restored() {
      original = false;
      selected = initialBox();
      render();
      if (scores) scorecard.show(frames, frame.threshold);
    },
  });

  function notify(message) {
    clearTimeout(noticeTimer);
    write("Toast", message);
    hide("Toast", false);
    noticeTimer = setTimeout(() => hide("Toast", true), 3700);
  }

  function close() {
    if (!source) return;
    generation++;
    downloads.cancel();
    scorecard.clear();
    editor?.dispose();
    media?.dispose();
    clearTimeout(noticeTimer);
    hide("Toast", true);
    for (const id of ["Objects", "Frames", "Classes"]) el(id).replaceChildren();
    delete el("Frames").dataset.active;
    const canvas = el("Canvas");
    canvas.width = canvas.height = 1;
    write("Name", "");
    el("Label").value = "";
    source = frames = media = draft = image = editor = frame = selected = null;
    if (studio.open) studio.close();
    onClose();
  }

  async function open(input, threshold) {
    if (studio.open) return;
    source = input;
    const session = ++generation;
    loading = true;
    scores = false;
    captions = true;
    candidate = "";
    hide("Status", false);
    hide("Editor", true);
    hide("Scorecard", true);
    pressed("Edit", true);
    pressed("Scores", false);
    el("Edit").disabled = el("Scores").disabled = el("Export").disabled = true;
    write("Status", "Opening images…");
    studio.showModal();
    el("Close").focus();
    try {
      const loaded = await mediaFor(input);
      if (session !== generation) return loaded.dispose();
      media = loaded;
      draft = drafts.get(input.identity) || new Map();
      drafts.set(input.identity, draft);
      frames = media.sources.map(item => {
        let existing = draft.get(item.id);
        if (!hasDraft(existing)) {
          existing = newFrame(item, threshold);
          draft.set(item.id, existing);
        } else if (existing.engine !== item.engine) {
          // Keep edits, but never silently carry an approval across engines.
          const items = existing.items.map((d, i) => ({...d, id:"m" + i}));
          existing = {...newFrame(item, threshold), items, transferred:true};
          draft.set(item.id, existing);
        }
        return existing;
      });
      write("Source", {gallery:"Scene library", batch:"My photos", still:"Image", video:"Video samples"}[source.kind]);
      const skipped = input.failed ? input.failed + " unavailable. " : "";
      write("Draft", skipped + "Edits stay in this tab. Save a project before replacing files or reloading.");
      editor = createLabelCanvas(el("Canvas"), {
        zoomed:value => write("Scale", pct(value)),
        select:id => {
          if (original || !image || selected === id) return;
          selected = id;
          render(false);
        },
        create:guard(box => insert(box)),
        change:guard((id, box) => {
          if (original) return;
          editBox(frame, id, {box});
          render();
        }),
      });
      hide("Status", true);
      hide("Editor", false);
      el("Edit").disabled = el("Scores").disabled = false;
      await choose(frames.find(f => f.id === input.start) || frames[0]);
      if (input.scores && source === input && frame) showScores(true);
    } catch (e) {
      if (session === generation) {
        hide("Status", false);
        hide("Editor", true);
        write("Status", e.message || "Could not open the label editor.");
      }
    }
  }

  function initialBox() {
    // Start with the least confident proposal so it is easy to check.
    const values = new Map(frame.predictions.map(p => [p.id, p.confidence]));
    return frame.items.reduce((min, d) => {
      return !min || (values.get(d.id) ?? 1) < (values.get(min.id) ?? 1) ? d : min;
    }, null)?.id ?? null;
  }

  async function choose(next) {
    if (!next) return;
    const session = ++generation;
    frame = next;
    loading = true;
    image = null;
    original = false;
    tool = "select";
    selected = initialBox();
    editor.cancel();
    el("Export").disabled = true;
    el("Canvas").style.visibility = "hidden";
    hide("Flag", false);
    write("Flag", "Loading image…");
    render();
    try {
      const decoded = await media.read(frame);
      if (session !== generation) return;
      image = decoded;
      loading = false;
      el("Canvas").style.visibility = "";
      el("Export").disabled = false;
      render(false);
      if (matchMedia("(max-width: 800px)").matches) el("Editor").scrollTop = 0;
    } catch (e) {
      if (session !== generation) return;
      write("Flag", e.message || "Unable to load this image.");
      el("Export").disabled = false;
    }
  }

  function showScores(show) {
    if (!frame) return;
    scores = show;
    pressed("Edit", !show);
    pressed("Scores", show);
    hide("Editor", show);
    hide("Scorecard", !show);
    if (show) scorecard.show(frames, frame.threshold);
    else paint();
  }

  function paint() {
    if (!image || !editor) return;
    editor.render({image, width:frame.width, height:frame.height,
      items:original ? seed(frame) : frame.items, selected:original ? null : selected,
      tool:original ? "pan" : tool, labels:captions});
  }

  function filmstrip() {
    const i = frames.indexOf(frame);
    el("Prev").disabled = i === 0;
    el("Next").disabled = i === frames.length - 1;
    // Bound DOM work when a dropped folder has hundreds of files.
    const start = Math.min(Math.max(0, i - 9), Math.max(0, frames.length - 19));
    const strip = el("Frames");
    // Preserve the actual buttons across input blur. A class edit may commit
    // between pointerdown on a different image and the resulting click.
    const changedImage = strip.dataset.active !== frame.id;
    const buttons = frames.slice(start, start + 19).map((f, j) => {
      const src = media.sources[start + j].src;
      let button = strip.children[j];
      if (button?.dataset.id !== f.id) {
        button = h("button", {title:f.name, dataset:{id:f.id}, onClick:() => choose(f)},
          src ? h("img", {src, alt:"", loading:"lazy"}) : h("span", {}, source.kind === "video" ? f.name : String(start + j + 1)),
          h("b", {"aria-hidden":"true"}, "✓"));
      }
      button.setAttribute("aria-pressed", String(f === frame));
      button.setAttribute("aria-label", f.name + (f.reviewed ? ", reviewed" : ""));
      button.lastElementChild.hidden = !f.reviewed;
      return button;
    });
    if (buttons.some((b, j) => b !== strip.children[j])) strip.replaceChildren(...buttons);
    if (changedImage) {
      const btn = buttons[i - start];
      strip.scrollLeft = btn.offsetLeft - strip.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2;
      strip.dataset.active = frame.id;
    }
    write("Number", (i + 1) + " / " + frames.length);
    write("Name", frame.name);
    write("Size", frame.width + " × " + frame.height);
    const count = frames.filter(f => f.reviewed).length;
    write("Progress", count + " / " + frames.length + " reviewed");
    el("Meter").max = frames.length;
    el("Meter").value = count;
    el("Review").querySelector("span").textContent = frame.reviewed ? "Reviewed" : "Mark reviewed";
    el("Review").title = frame.reviewed ? "Reopen this image" : "Confirm these labels";
    pressed("Review", frame.reviewed);
    hide("Learn", !frames.some(f => f.reviewed && f.items.length));
    hide("Pending", !frame.reviewed || count === frames.length);
  }

  function list() {
    const container = el("Objects");
    const previous = container.scrollTop;
    const focused = container.contains(document.activeElement);
    const rows = frame.items.map((item, i) => {
      const status = suggestion(frame, item);
      let button = container.children[i];
      if (button?.dataset.id !== item.id) {
        const id = item.id;
        button = h("button", {dataset:{id}, onClick:() => {
          selected = id;
          tool = "select";
          render(false);
        }}, h("canvas"), h("i"), h("span"), h("small"));
      }
      button.setAttribute("aria-pressed", String(item.id === selected));
      button.disabled = original;
      button.style.setProperty("--lab-color", colorForLabel(item.label));
      const rect = JSON.stringify(item.box);
      if (button.dataset.rect !== rect) {
        button.firstElementChild.replaceWith(thumbnail(image, item));
        button.dataset.rect = rect;
      }
      button.children[2].textContent = item.label;
      button.lastElementChild.className = status.endsWith("%") ? "" : "lab-modified";
      button.lastElementChild.textContent = status;
      return button;
    });
    if (!rows.length) rows.push(h("p", {}, "Draw a box or mark this image reviewed to keep it as an empty example."));
    if (rows.length !== container.children.length || rows.some((r, i) => r !== container.children[i])) {
      container.replaceChildren(...rows);
    }
    container.scrollTop = previous;
    const current = container.querySelector('[aria-pressed="true"]');
    if (current) {
      if (focused) current.focus({preventScroll:true});
      if (current.offsetTop < container.scrollTop) container.scrollTop = current.offsetTop;
      else if (current.offsetTop + current.offsetHeight > container.scrollTop + container.clientHeight) {
        container.scrollTop = current.offsetTop + current.offsetHeight - container.clientHeight;
      }
    }
    write("Count", frame.items.length);
  }

  function properties() {
    const item = active();
    const p = item && frame.predictions.find(d => d.id === item.id);
    const lock = loading || original;
    el("Delete").disabled = !item || lock;
    el("Label").disabled = el("Apply").disabled = el("Insert").disabled = lock;
    write("LabelTitle", item ? "Class name" : "New box class");
    el("Label").value = item?.label || candidate;
    const names = new Set([...frame.items.map(d => d.label), ...COCO_CLASSES]);
    el("Classes").replaceChildren(...Array.from(names, value => h("option", {value})));
    write("Prompt", item ? (p ? "Predicted " + p.label + " · " + pct(p.confidence) : "Drawn by you") :
      "Draw on the image or add a centered box.");

    hide("Bounds", !item);
    if (item) {
      for (const [key, prop] of Object.entries(props)) {
        el(key).value = +item.box[prop].toFixed(2);
        el(key).disabled = lock;
        el(key).max = prop === "x" || prop === "width" ? frame.width : frame.height;
      }
      write("Extent", Math.round(item.box.width) + " × " + Math.round(item.box.height));
    }
  }

  function render(updateStrip = true) {
    if (updateStrip) filmstrip();
    for (const id of ["Select","Draw","Pan"]) {
      pressed(id, !original && tool === id.toLowerCase());
      el(id).disabled = loading || original;
    }
    el("Undo").disabled = loading || original || !frame.undo.length;
    el("Redo").disabled = loading || original || !frame.redo.length;
    el("Review").disabled = el("Reset").disabled = loading || original;
    el("Original").disabled = loading;
    pressed("Original", original);
    pressed("Captions", captions);
    write("Hint", original ? "Viewing initial predictions" : tool === "draw" ? "Drag two corners to add a box" :
      tool === "pan" ? "Drag to pan · scroll to zoom" : "B  Draw   ·   V  Select   ·   H  Pan");
    if (image) {
      write("Flag", "Original predictions · " + pct(frame.threshold));
      hide("Flag", !original);
      list();
      paint();
    } else {
      el("Objects").replaceChildren();
      write("Count", "…");
    }
    properties();
  }

  function insert(box) {
    if (original || loading) return;
    selected = addBox(frame, candidate || "object", box);
    tool = "select";
    render();
    if (matchMedia("(min-width: 801px)").matches) {
      el("Label").focus({preventScroll:true});
      el("Label").select();
    }
  }

  function applyLabel() {
    const value = cleanLabel(el("Label").value);
    if (!value) {
      notify("Use a class name between 1 and 64 characters.");
      el("Label").value = active()?.label || candidate;
      return;
    }
    candidate = value;
    if (selected) {
      editBox(frame, selected, {label:value});
      render();
    } else {
      tool = "draw";
      render(false);
    }
  }

  function moveBox(dx, dy) {
    const item = active();
    if (!item) return;
    const {x, y, width, height} = item.box;
    editBox(frame, selected, {box:{x:clamp(x + dx, 0, frame.width - width),
      y:clamp(y + dy, 0, frame.height - height), width, height}});
    render();
  }

  function editCoordinates() {
    const item = active();
    if (!item || original || loading) return;
    const box = {};
    for (const [id, prop] of Object.entries(props)) box[prop] = el(id).valueAsNumber;
    if (Object.values(box).every(Number.isFinite) && box.x >= 0 && box.y >= 0 &&
        box.width >= 1 && box.height >= 1 && box.x + box.width <= frame.width + 0.001 &&
        box.y + box.height <= frame.height + 0.001) editBox(frame, selected, {box});
    else notify("Keep the rectangle inside the image.");
    render();
  }

  function history(redo) {
    editor.cancel();
    undoEdit(frame, redo);
    selected = active()?.id || initialBox();
    render();
  }

  function remove() {
    const i = frame.items.indexOf(active());
    if (i < 0 || original || loading) return;
    commit(frame, frame.items.filter(d => d.id !== selected));
    selected = frame.items[Math.min(i, frame.items.length - 1)]?.id ?? null;
    render();
  }

  function setTool(value) {
    editor.cancel();
    tool = value;
    if (tool === "draw") selected = null;
    render(false);
  }

  el("Edit").onclick = () => showScores(false);
  el("Scores").onclick = () => showScores(true);
  el("Export").onclick = downloads.open;
  el("Close").onclick = close;
  el("Learn").onclick = () => {
    if (!loading && frames?.some(f => f.reviewed && f.items.length)) trainBoxes({frames,media,source});
  };
  el("Prev").onclick = () => choose(frames[frames.indexOf(frame) - 1]);
  el("Next").onclick = () => choose(frames[frames.indexOf(frame) + 1]);
  el("Undo").onclick = () => history(false);
  el("Redo").onclick = () => history(true);
  el("Select").onclick = () => setTool("select");
  el("Draw").onclick = () => setTool("draw");
  el("Pan").onclick = () => setTool("pan");
  el("Captions").onclick = () => { captions = !captions; render(false); };
  el("Original").onclick = () => { original = !original; editor.cancel(); render(false); };
  el("Scale").onclick = el("Fit").onclick = () => editor.fit();
  el("In").onclick = () => editor.zoom(1.3);
  el("Out").onclick = () => editor.zoom(1 / 1.3);
  el("Delete").onclick = remove;
  el("Reset").onclick = () => {
    commit(frame, seed(frame));
    selected = initialBox();
    tool = "select";
    render();
    notify("Original boxes restored. Undo to recover your edits.");
  };
  el("Insert").onclick = guard(() => insert({x:frame.width * .35, y:frame.height * .35,
    width:frame.width * .3, height:frame.height * .3}));
  el("Rename").onsubmit = event => {
    event.preventDefault();
    applyLabel();
    el("Canvas").focus({preventScroll:true});
  };
  el("Label").onchange = () => {
    if (el("Label").value !== (active()?.label || candidate)) applyLabel();
  };
  for (const key of Object.keys(props)) el(key).onchange = editCoordinates;
  el("Review").onclick = () => {
    commit(frame, frame.items, !frame.reviewed);
    render();
    if (frame.reviewed && frames.every(f => f.reviewed)) notify("Review complete. Open Scorecard or export the dataset.");
  };
  el("Pending").onclick = () => {
    const i = frames.indexOf(frame);
    choose(frames.slice(i + 1).find(f => !f.reviewed) || frames.find(f => !f.reviewed));
  };

  studio.addEventListener("cancel", e => {
    e.preventDefault();
    if (!editor?.cancel()) close();
  });
  studio.addEventListener("keydown", e => {
    if (scores || loading || isTypingTarget(e.target) || e.altKey || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey) {
      if (key === "z" || key === "y") {
        e.preventDefault();
        el(e.shiftKey || key === "y" ? "Redo" : "Undo").click();
      }
      return;
    }
    const actions = {v:"Select", b:"Draw", h:"Pan", l:"Captions", o:"Original", "0":"Fit",
      "+":"In", "=":"In", "-":"Out", delete:"Delete", backspace:"Delete", "[":"Prev", "]":"Next"};
    if (Object.hasOwn(actions, key)) {
      e.preventDefault();
      el(actions[key]).click();
      return;
    }
    if (original || !selected) return;
    const by = e.shiftKey ? 10 : 1;
    const delta = {arrowleft:[-by,0], arrowright:[by,0], arrowup:[0,-by], arrowdown:[0,by]};
    if (Object.hasOwn(delta, key)) {
      e.preventDefault();
      moveBox(...delta[key]);
    }
  });
  return {open, close, lookup(identity, id) {
    const current = drafts.get(identity)?.get(id);
    return hasDraft(current) ? current : null;
  }};
}
