import { h, downloadBlob, fileStamp, plural } from "../core/dom.js";
import { evaluateLabels, thresholdSweep } from "./metrics.js";

const series = [
  ["precision", "Precision", "Share of predictions that match a reviewed box"],
  ["recall", "Recall", "Share of reviewed boxes matched by a prediction"],
  ["f1", "F1 score", "Harmonic mean of precision and recall"],
];
const rates = [["tp", "Matched", "Same class and enough overlap"],
  ["fp", "Extra", "Predictions without a matching box"],
  ["fn", "Missed", "Reviewed boxes without a prediction"]];
const percent = n => n == null ? "—" : (Math.round(n * 1000) / 10) + "%";
const panel = (...children) => h("section", {class:"qa-panel"}, children);
const row = (...children) => h("div", {class:"qa-row"}, children);
const heading = title => h("h3", {}, title);

function svg(tag, attrs, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

function plot(sweep) {
  const chart = svg("svg", {viewBox:"0 0 720 160", preserveAspectRatio:"none", "aria-hidden":"true"});
  // Unavailable ratios are gaps. A missing denominator must never plot as zero.
  for (const [key] of series) {
    let path = "";
    for (const [i, point] of sweep.entries()) {
      const value = point[key];
      if (value == null) continue;
      path += (sweep[i - 1]?.[key] == null ? "M" : "L") + (i * 40) + " " + ((1 - value) * 160);
      // A tiny round segment also makes an isolated valid point visible.
      if (sweep[i + 1]?.[key] == null) path += "h0.01";
    }
    chart.append(svg("path", {class:"qa-" + key, d:path, "vector-effect":"non-scaling-stroke"}));
  }
  return chart;
}

function makeChart(confidence, change) {
  const values = new Map();
  const dots = new Map();
  const metrics = h("div", {class:"qa-metrics"});
  const cursor = h("div", {class:"qa-cursor", "aria-hidden":"true"});
  for (const [key, name, title] of series) {
    const output = h("strong");
    const marker = h("i", {class:"qa-" + key});
    values.set(key, output);
    dots.set(key, marker);
    cursor.append(marker);
    metrics.append(h("div", {class:"qa-" + key, title}, h("span", {}, name), output));
  }

  const slider = h("input", {type:"range", id:"qaConfidence", min:5, max:95, step:5, value:Math.round(confidence * 100),
    onInput:() => change()});
  const score = h("output", {for:"qaConfidence"});
  const graph = h("div", {class:"qa-graph", "aria-hidden":"true"});
  const axes = [0, 25, 50, 75, 100].map(value =>
    h("span", {class:"qa-y", style:{bottom:value + "%"}}, value + "%"));
  const ticks = [5, 20, 35, 50, 65, 80, 95].map(value =>
    h("span", {class:"qa-x", style:{left:(value - 5) / 90 * 100 + "%"}}, value + "%"));
  const hot = h("div", {class:"qa-hot"}, ...axes, ...ticks, graph, cursor);
  // The same adjustment is available by keyboard on the native range.
  function choose(event) {
    const rect = hot.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const value = 5 + 5 * Math.round(18 * fraction);
    if (slider.valueAsNumber !== value) {
      slider.valueAsNumber = value;
      change();
    }
  }
  hot.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary) return;
    hot.setPointerCapture(event.pointerId);
    choose(event);
  });
  hot.addEventListener("pointermove", event => {
    if (hot.hasPointerCapture(event.pointerId)) choose(event);
  });

  const control = h("div", {class:"qa-slider"}, h("label", {for:"qaConfidence"}, "Confidence"), slider, score);
  return {
    node:panel(metrics, hot, control),
    get threshold() { return slider.valueAsNumber / 100; },
    setThreshold(value) { slider.valueAsNumber = Math.round(value * 100); change(); },
    draw(sweep) { graph.replaceChildren(plot(sweep)); },
    update(result) {
      const x = (slider.valueAsNumber - 5) / 90 * 100 + "%";
      cursor.style.left = x;
      slider.style.setProperty("--qa-progress", x);
      slider.setAttribute("aria-valuetext", slider.value + " percent");
      score.textContent = slider.value + "%";
      for (const [key] of series) {
        values.get(key).textContent = percent(result[key]);
        const dot = dots.get(key);
        dot.hidden = result[key] == null;
        if (!dot.hidden) dot.style.bottom = result[key] * 100 + "%";
      }
    },
  };
}

function classTable(entries) {
  if (!entries.length) return h("p", {class:"qa-note"}, "No boxes at this confidence.");
  const rows = [...entries].sort((a, b) => b.fp + b.fn - a.fp - a.fn || b.tp - a.tp);
  const headers = ["Class", "TP", "FP", "FN", "F1"];
  return h("table", {"aria-label":"Results by class"},
    h("thead", {}, h("tr", {}, headers.map(text => h("th", {scope:"col"}, text)))),
    h("tbody", {}, rows.map(entry => h("tr", {},
      h("th", {scope:"row"}, entry.label),
      ...rates.map(([key]) => h("td", {class:"qa-" + key}, entry[key])),
      h("td", {}, h("span", {class:"qa-meter"}, h("i", {style:{width:percent(entry.f1)}})),
        h("span", {class:"qa-rate"}, percent(entry.f1))),
    ))));
}

function differences(frame, result) {
  const notes = [];
  for (const [ids, items, title] of [[result.extraIds, frame.predictions, "Extra"], [result.missedIds, frame.items, "Missed"]]) {
    if (!ids.length) continue;
    const wanted = new Set(ids);
    const labels = new Set(items.filter(item => wanted.has(item.id)).map(item => item.label));
    notes.push(title + " " + [...labels].slice(0, 2).join(", ") + (labels.size > 2 ? " +" + (labels.size - 2) : ""));
  }
  return notes.join(" · ") || (result.tp ? "All boxes matched" : "No boxes on either side");
}

function save(result, sweep, confidence, iou, frames) {
  // Keep the image order, but omit filenames, raw IDs, coordinates and pixels.
  const images = result.images.map(({id, matches, extraIds, missedIds, ...summary}) => ({
    image:frames.get(id).index + 1, ...summary,
  }));
  const report = {format:"realtime-detection.agreement/1", confidence, iou,
    reference:"Reviewed boxes may include accepted model suggestions.", ...result, images, sweep};
  downloadBlob(new Blob([JSON.stringify(report, null, 2)], {type:"application/json"}), "agreement-" + fileStamp() + ".json");
}

export function createScorecard(container, inspect) {
  container.classList.add("qa-scorecard");

  function show(frames, initialThreshold = 0.35) {
    const index = new Map(frames.map((frame, i) => [frame.id, {frame, index:i}]));
    const reviewed = frames.filter(frame => frame.reviewed);
    const count = reviewed.reduce((n, frame) => n + frame.items.length, 0);
    container.scrollTop = 0;
    if (!reviewed.length) {
      container.replaceChildren(h("div", {class:"qa-empty"},
        svg("svg", {viewBox:"0 0 24 24", "aria-hidden":"true"}, svg("path", {d:"M4 19V9m6 10V5m6 14v-3M12 10l3 3 6-7"})),
        h("h2", {}, "Review an image to see results"),
        h("p", {}, "Check the boxes and mark an image as reviewed to compare it with the original predictions.")));
      return;
    }

    const simulated = frames.some(f => ["fake","server-mock"].includes(f.engine));
    let sweep, result;
    const chart = makeChart(initialThreshold, update);
    const overlap = h("select", {id:"qaIou", "aria-label":"Minimum box overlap (IoU)", onChange:recompute},
      ...[25, 50, 75, 90].map(value => h("option", {value, selected:value === 50}, value + "%")));
    const mean = h("strong");
    const counts = h("div", {class:"qa-counts"});
    const band = h("div", {class:"qa-band", "aria-hidden":"true"});
    const best = h("button", {type:"button", class:"qa-best"});
    const classRows = h("div", {class:"qa-scroll"});
    const imageRows = h("div", {class:"qa-scroll"});
    const limit = h("input", {type:"checkbox", onChange:renderImages});
    const report = h("button", {class:"qa-download", type:"button", id:"qaExport",
      onClick:() => save(result, sweep, chart.threshold, Number(overlap.value) / 100, index)},
      svg("svg", {viewBox:"0 0 24 24", "aria-hidden":"true"}, svg("path", {d:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"})), "Report JSON");
    const summary = h("p", {class:"qa-note", role:"status"});
    const intro = h("div", {class:"qa-intro"}, h("div", {},
      h("h2", {}, "Agreement with your reviewed boxes"),
      h("p", {}, reviewed.length + " of " + frames.length + " images reviewed · " + plural(count, "box", "boxes") +
        (simulated ? " · Simulated results" : "") + " · Accepted suggestions can inflate agreement.")), report);

    function renderImages() {
      const rows = result.images.filter(item => !limit.checked || item.fp + item.fn)
        .sort((a, b) => b.fp + b.fn - a.fp - a.fn);
      imageRows.replaceChildren(...rows.map(item => {
        const {frame, index:i} = index.get(item.id);
        const text = differences(frame, item);
        return h("button", {type:"button", class:"qa-image", title:"Inspect " + frame.name, onClick:() => inspect(frame.id)},
          h("span", {class:"qa-index"}, String(i + 1).padStart(2, "0")),
          h("span", {class:"qa-image-info"}, h("strong", {}, frame.name), h("small", {title:text}, text)),
          item.fp ? h("span", {class:"qa-fp"}, item.fp + " extra") : null,
          item.fn ? h("span", {class:"qa-fn"}, item.fn + " missed") : null,
          h("span", {class:"qa-go", "aria-hidden":"true"}, "›"));
      }));
      if (!rows.length) imageRows.append(h("p", {class:"qa-note"}, "No differences at these settings."));
    }

    function update() {
      result = evaluateLabels(reviewed, {confidence:chart.threshold, iou:Number(overlap.value) / 100});
      const n = result.tp + result.fp + result.fn;
      chart.update(result);
      mean.textContent = percent(result.meanIoU);
      counts.replaceChildren(...rates.map(([key, name, hint]) =>
        h("div", {class:"qa-" + key, title:hint}, h("strong", {}, result[key]), name + " (" + key.toUpperCase() + ")")));
      band.replaceChildren(...rates.map(([key]) => h("i", {class:"qa-" + key, style:{flex:String(result[key])}})));
      summary.textContent = n ? plural(result.tp + result.fp, "prediction") + " at " + percent(chart.threshold) + " confidence or above." :
        "No predictions or reviewed boxes at these settings.";
      classRows.replaceChildren(classTable(result.classes));
      renderImages();
    }

    function recompute() {
      sweep = thresholdSweep(reviewed, Number(overlap.value) / 100);
      chart.draw(sweep);
      const peak = sweep.reduce((top, point) => point.f1 > (top?.f1 ?? 0) ? point : top, null);
      best.hidden = !peak;
      if (peak) {
        best.textContent = "Try " + percent(peak.confidence) + " · Peak F1 " + percent(peak.f1);
        best.onclick = () => chart.setThreshold(peak.confidence);
        best.title = "Lowest threshold with the highest F1 across 19 samples";
      }
      update();
    }

    container.replaceChildren(h("div", {class:"qa-layout"}, intro,
      chart.node,
      panel(row(heading("Box matching"), h("label", {class:"qa-overlap", title:"Intersection over union"}, "Min. IoU", overlap)),
        band, counts, row(h("span", {}, "Mean IoU of matches"), mean), row(summary, best)),
      panel(row(heading("By class"), h("small", {}, "Largest differences first")), classRows),
      panel(row(heading("Inspect images"), h("label", {class:"qa-filter"}, limit, "Differences only")), imageRows),
      h("p", {class:"qa-foot"}, "Each prediction can match one reviewed box of the same class. IoU measures the overlap divided by the union of the boxes. " +
        "A dash means the metric is undefined. These controls leave your edits unchanged.")));
    recompute();
  }
  return {show, clear:() => container.replaceChildren()};
}
