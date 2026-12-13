import { downloadBlob, fileStamp, h, plural } from "../core/dom.js";
import { colorForLabel } from "../colors.js";

const LIMIT = 12;
const MAX_EDGE = 1280;

function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 24");
  const line = document.createElementNS(svg.namespaceURI, "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

const download = "M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4";
const grid = "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z";

function action(text, onClick, style = "button-quiet") {
  return h("button", { type: "button", class: "button " + style, onClick }, text);
}

// Retain an independent copy of the supplied, already-redacted crop only.
function copyCrop(canvas) {
  const scale = Math.min(1, MAX_EDGE / Math.max(canvas.width, canvas.height));
  const copy = h("canvas", {
    width: Math.max(1, Math.round(canvas.width * scale)),
    height: Math.max(1, Math.round(canvas.height * scale)),
    "aria-hidden": "true",
  });
  copy.getContext("2d").drawImage(canvas, 0, 0, copy.width, copy.height);
  return copy;
}

// Export only what was pinned. Leave local file names out of the shared sheet.
function contactSheet(items) {
  const columns = items.length === 4 ? 2 : Math.min(3, items.length);
  const rows = Math.ceil(items.length / columns);
  const sheet = h("canvas", { width: 40 + columns * 520, height: 136 + rows * 390 });
  const ctx = sheet.getContext("2d");
  ctx.fillStyle = "#0d1011";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = "#c3f45a";
  ctx.font = "bold 16px monospace";
  ctx.fillText("REALTIME DETECTION", 32, 44);
  ctx.fillStyle = "#fafafa";
  ctx.font = "600 36px system-ui";
  ctx.fillText("Object collection", 30, 90);
  ctx.textAlign = "right";
  ctx.font = "20px monospace";
  ctx.fillText(plural(items.length, "crop"), sheet.width - 30, 88);

  items.forEach(({ canvas, label, score, size }, i) => {
    const x = 30 + (i % columns) * 520;
    const y = 116 + Math.floor(i / columns) * 390;
    ctx.fillStyle = "#191e20";
    ctx.fillRect(x, y, 500, 370);
    const scale = Math.min(500 / canvas.width, 280 / canvas.height);
    const w = Math.max(1, Math.round(canvas.width * scale));
    const height = Math.max(1, Math.round(canvas.height * scale));
    ctx.drawImage(canvas, x + Math.floor((500 - w) / 2), y + Math.floor((280 - height) / 2), w, height);
    ctx.fillStyle = colorForLabel(label);
    ctx.fillRect(x, y + 280, 500, 3);
    ctx.textAlign = "left";
    ctx.font = "600 25px system-ui";
    ctx.fillStyle = "#fafafa";
    ctx.fillText(label, x + 20, y + 321, 365);
    ctx.textAlign = "right";
    ctx.font = "bold 22px monospace";
    ctx.fillText(score, x + 480, y + 320);
    ctx.textAlign = "left";
    ctx.fillStyle = "#bac2c4";
    ctx.font = "18px monospace";
    ctx.fillText("Box " + size, x + 20, y + 352);
  });
  return sheet;
}

export function createCollection({ button, count, toast }) {
  const items = [];
  const title = h("h2", { id: "collectionTitle" }, "Object collection");
  const total = h("span", { class: "pin-count num", role: "status" });
  const close = h("button", {
    type: "button", class: "icon-button", "aria-label": "Close collection",
    onClick: () => dialog.close(), autofocus: true,
  }, icon("M6 6l12 12M18 6 6 18"));
  const cards = h("ol", { class: "pin-cards", "aria-label": "Pinned objects" });
  const empty = h("div", { class: "pin-empty" },
    icon(grid), h("h3", {}, "No objects pinned"),
    h("p", {}, "Select a detection and pin its crop to compare objects across scenes."));
  const status = h("p", { class: "pin-note", role: "status" });
  const reset = action("Clear all", () => confirmClear(true));
  const cancel = action("Cancel", () => confirmClear(false));
  const removeAll = action("Clear collection", clear, "pin-danger");
  const save = action([icon(grid), "Download contact sheet"], () => {
    exportPng(contactSheet(items), "object-collection", save);
  }, "button-primary");
  const footer = h("footer", { class: "pin-actions" }, reset, save, cancel, removeAll);
  const dialog = h("dialog", {
    id: "objectCollection", class: "sheet pin-dialog", "aria-labelledby": title.id,
    onKeydown: event => event.stopPropagation(),
  },
    h("div", { class: "pin-heading" }, title, total, close),
    h("p", { class: "pin-info" }, "Crops stay in this tab until you reload, clear them or enable privacy."),
    empty, cards, status, footer);
  document.body.append(dialog);
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-controls", dialog.id);
  button.addEventListener("click", open);

  function exportPng(canvas, name, trigger) {
    const filename = name + "-" + fileStamp() + ".png";
    const pinned = items.slice();
    trigger.disabled = true;
    const finish = (blob) => {
      trigger.disabled = false;
      // A privacy change or removal also cancels an in-flight export.
      if (pinned.some(item => !items.includes(item))) return;
      if (blob) downloadBlob(blob, filename);
      else status.textContent = "Could not save the PNG. Try removing a crop first.";
    };
    try {
      canvas.toBlob(finish, "image/png");
    } catch {
      finish(null);
    }
  }

  function confirmClear(active) {
    reset.hidden = save.hidden = active;
    cancel.hidden = removeAll.hidden = !active;
    status.textContent = active
      ? "Delete all pinned crops? This cannot be undone."
      : "Saved crops are up to 1,280 px. Contact sheets omit source names.";
    if (dialog.open) (active ? cancel : reset).focus();
  }

  function update() {
    count.textContent = String(items.length);
    button.classList.toggle("has-items", items.length > 0);
    total.textContent = items.length + " / " + LIMIT;
    cards.hidden = footer.hidden = status.hidden = !items.length;
    empty.hidden = Boolean(items.length);
    confirmClear(false);
  }

  function clear() {
    for (const item of items) item.canvas.width = 0;
    items.length = 0;
    cards.replaceChildren();
    update();
    if (dialog.open) close.focus();
  }

  function remove(item, row) {
    const next = row.nextElementSibling || row.previousElementSibling;
    item.canvas.width = 0;
    items.splice(items.indexOf(item), 1);
    row.remove();
    update();
    (next?.querySelector(".pin-remove") || close).focus();
  }

  function add({ canvas, label, confidence, source, box }) {
    if (items.length >= LIMIT) {
      toast("Collection full. Remove a pinned object to make room.");
      return false;
    }
    if (!canvas.width || !canvas.height) return false;
    const name = label.charAt(0).toUpperCase() + label.slice(1);
    const score = Math.round(confidence * 100) + "%";
    const size = Math.round(box.width) + " × " + Math.round(box.height) + " px";
    const item = { canvas: copyCrop(canvas), label: name, score, size };
    const png = action([icon(download), "Save PNG"], event => {
      exportPng(item.canvas, "object-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), event.currentTarget);
    });
    png.setAttribute("aria-label", "Save PNG of " + name);
    const discard = action("Remove", () => remove(item, row), "pin-remove");
    discard.setAttribute("aria-label", "Remove " + name);
    const row = h("li", { class: "pin-card", style: { "--pin-color": colorForLabel(label) } },
      h("div", { class: "pin-image" }, item.canvas),
      h("div", { class: "pin-caption" },
        h("h3", {}, h("span", {}, name), h("strong", { class: "num" }, score)),
        h("p", { title: source }, source),
        h("p", { class: "num" }, "Box ", size),
        h("div", { class: "pin-tools" }, png, discard)));
    items.push(item);
    cards.append(row);
    update();
    toast(name + " pinned to collection");
    return true;
  }

  function open() {
    if (dialog.open) return;
    confirmClear(false);
    button.focus({preventScroll:true});
    dialog.showModal();
    cards.scrollTop = 0;
  }

  update();
  return { add, open, clear };
}
