import { h, plural } from "../core/dom.js";

export function createImageReviewView(container, { select, retry, save, clear }) {
  const summary = h("p", { class: "image-review-summary", role: "status" });
  const list = h("ol", { class: "image-review-list", "aria-label": "Images in this review" });
  const retryButton = h("button", { type: "button", class: "button", onClick: retry }, "Retry failed");
  const findButton = h("button", {type:"button", class:"button", "data-search":true, "aria-haspopup":"dialog"}, "Search photos");
  const saveButton = h("button", { type: "button", class: "button", onClick: save }, "Save batch JSON");
  const clearButton = h("button", { type: "button", class: "button button-quiet", onClick: clear }, "Clear");
  container.append(
    h("div", { class: "image-review-heading" },
      h("div", {}, h("h2", { id: "imageReviewTitle" }, "Image review"), summary),
      h("div", { class: "image-review-actions" }, retryButton, findButton, saveButton, clearButton),
    ),
    list,
  );
  let currentEntries;
  let buttons = new Map();

  function buildRow(entry) {
    const thumb = h("img", { alt: "", hidden: true, width: 64, height: 48 });
    const info = h("span", { class: "image-review-result" });
    const button = h("button", { type: "button", class: "image-review-item", onClick: () => select(entry) },
      h("span", { class: "image-review-thumb" }, thumb),
      h("span", { class: "image-review-details" }, h("strong", {}, entry.file.name), info),
    );
    buttons.set(entry, { button, info, thumb });
    return h("li", {}, button);
  }

  function updateRow(entry, selected) {
    const { button, info, thumb } = buttons.get(entry);
    button.setAttribute("aria-pressed", String(entry === selected));
    button.disabled = !entry.thumbnail;
    if (entry.thumbnail && thumb.hidden) {
      thumb.src = entry.thumbnail;
      thumb.hidden = false;
    }
    if (entry.status === "ready") {
      const { detections } = entry.result.payload;
      const best = detections.reduce((max, item) => Math.max(max, item.confidence), 0);
      info.textContent = detections.length
        ? `${plural(detections.length, "object")} · ${Math.round(best * 100)}% top confidence`
        : "No objects detected";
    } else {
      info.textContent = { queued: "Queued", checking: "Checking…", error: entry.error }[entry.status];
    }
    button.dataset.status = entry.status;
  }

  return function render(entries, selected, changed) {
    container.hidden = entries.length === 0;
    if (entries !== currentEntries) {
      currentEntries = entries;
      buttons = new Map();
      list.replaceChildren(...entries.map(buildRow));
    }
    if (changed) updateRow(changed, selected);
    else entries.forEach((entry) => updateRow(entry, selected));
    const complete = entries.filter((entry) => entry.status === "ready");
    const errors = entries.filter((entry) => entry.status === "error").length;
    const done = complete.length + errors;
    const objects = complete.reduce((sum, entry) => sum + entry.result.payload.detections.length, 0);
    summary.textContent = `${done} / ${plural(entries.length, "image")} checked · ${plural(objects, "object")}${errors ? ` · ${errors} failed` : ""}`;
    retryButton.hidden = errors === 0;
    retryButton.disabled = done !== entries.length;
    saveButton.disabled = !done || done !== entries.length;
  };
}
