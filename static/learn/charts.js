import {h} from "../core/dom.js";

const el = name => document.getElementById("ml" + name);
const percent = n => Number((n*100).toFixed(1)) + "%";

function svg(tag, attributes) {
  const node = document.createElementNS("http://www.w3.org/2000/svg",tag);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  return node;
}

// Keep a fixed epoch axis while fitting. Vertical values start at zero and
// share a scale across training and held-out curves.
export function renderCurve(history = [], maxEpochs) {
  const accuracy = el("Metric").value === "Accuracy";
  const [train,test] = accuracy ? ["trainAccuracy","testAccuracy"] : ["trainLoss","testLoss"];
  const display = accuracy ? percent : v => v.toFixed(3);
  const last = history.at(-1);
  const limit = Math.max(1, Number(maxEpochs) || 1, last?.epoch || 0);
  const peak = Math.max(0,...history.flatMap(row => [row[train],row[test]]));
  const top = accuracy || !peak ? 1 : Math.ceil(peak * 5) / 5;
  const x = epoch => (epoch-1) / Math.max(1,limit-1);
  const series = svg("svg",{viewBox:"0 0 1000 100",preserveAspectRatio:"none","aria-hidden":"true"});
  for (const fraction of [0,.25,.5,.75,1]) {
    series.append(svg("path",{
      d:"M0 " + (100*fraction) + "h1000", class:"ml-guide", "vector-effect":"non-scaling-stroke",
    }));
  }
  const graph = h("div",{class:"ml-graph"},series);
  for (const fraction of [0,.5,1]) {
    graph.append(h("span",{class:"ml-tick-y",style:{bottom:fraction*100+"%"}},
      accuracy ? percent(fraction) : Number((fraction*top).toFixed(2))));
  }
  const ticks = new Set([1,...[.25,.5,.75,1].map(n => Math.max(1,Math.round(n*limit)))]);
  for (const i of ticks) {
    graph.append(h("span",{class:"ml-tick-x",style:{left:x(i)*100+"%"}},i));
  }
  const key = h("div",{class:"ml-curve-key"});
  el("Epoch").textContent = "Epoch " + (last?.epoch || 0) + " / " + limit;
  el("Chart").replaceChildren(graph,key);
  if (!last) {
    graph.append(h("span",{class:"ml-curve-empty"},"Train a model to see its progress."));
    return;
  }

  const cursor = h("div",{class:"ml-curve-cursor"});
  const epoch = h("span",{class:"ml-curve-epoch"});
  const values = [train,test].map((field,i) => {
    const name = i ? "Held out" : "Train";
    const cls = i ? "ml-test" : "ml-train";
    const d = history.map(({epoch,[field]:value},j) =>
      (j === 0 ? "M" : "L") + (x(epoch)*1000).toFixed(2) + " " + (100-100*value/top).toFixed(2)).join("");
    series.append(svg("path",{d,class:cls,"vector-effect":"non-scaling-stroke"}));
    const dot = h("i",{class:cls});
    const readout = h("b");
    cursor.append(dot);
    key.append(h("span",{class:cls},name,readout));
    return row => {
      dot.style.bottom = (100*row[field]/top) + "%";
      readout.textContent = display(row[field]);
    };
  });
  const slider = h("input",{
    type:"range", min:1, max:history.length, step:1, value:history.length,
    "aria-label":accuracy ? "Accuracy by epoch" : "Loss by epoch",
    style:{width:100*x(last.epoch)+"%"}, disabled:history.length < 2,
  });
  function inspect(row) {
    cursor.style.left = x(row.epoch)*100+"%";
    epoch.textContent = "Epoch " + row.epoch;
    for (const show of values) show(row);
    slider.setAttribute("aria-valuetext", [
      epoch.textContent, "Training " + display(row[train]), "Held out " + display(row[test]),
    ].join(", "));
  }
  slider.oninput = () => inspect(history[slider.valueAsNumber-1]);
  slider.onpointermove = event => {
    if (event.buttons || event.pointerType !== "mouse") return;
    const rect = slider.getBoundingClientRect();
    slider.valueAsNumber = 1 + Math.round((event.clientX-rect.left) / rect.width * (history.length-1));
    slider.oninput();
  };
  slider.onpointerleave = slider.onblur = () => {
    slider.value = history.length;
    inspect(last);
  };
  graph.append(cursor,slider);
  key.append(epoch);
  inspect(last);
}

function comparison(correct, total, baseline) {
  const delta = correct - Math.round(baseline.accuracy * total);
  if (delta === 0) return "Matched the nearest-centroid baseline at " + correct + " of " + total + " correct.";
  const noun = Math.abs(delta) === 1 ? "prediction" : "predictions";
  return Math.abs(delta) + (delta > 0 ? " more" : " fewer") + " correct " + noun +
    " than the nearest-centroid baseline on this split.";
}

/** Rows are ground truth and columns are predictions from the final epoch. */
export function renderMatrix(result, onFilter) {
  const wrap = el("Matrix");
  wrap.replaceChildren();
  el("Lessons").textContent = "";
  el("Correct").textContent = "";
  if (!result) return;
  const {test:{confusion,perClass},model:{labels},baseline} = result;
  const table = h("table",{"aria-label":"Held-out confusion matrix"});
  table.style.minWidth = (labels.length*70 + 154) + "px";
  const head = h("tr",{},h("th",{scope:"col"},"Actual ↓"));
  for (const label of labels) head.append(h("th",{scope:"col",title:label},label));
  head.append(h("th",{scope:"col",title:"F1 score per class"},"F1"));
  const body = h("tbody");
  table.append(h("thead",{},head),body);
  let correct = 0, total = 0;
  for (const [r, counts] of confusion.entries()) {
    const label = labels[r];
    const {support,precision,recall,f1} = perClass[r];
    const row = h("tr",{}, h("th",{scope:"row",title:label},label));
    total += support;
    correct += counts[r];
    for (const [c, count] of counts.entries()) {
      const predicted = labels[c];
      const description = label + " predicted as " + predicted + " · " + count + " of " + support;
      const cell = count ? h("button",{
        type:"button", class:r === c ? "ml-hit" : "ml-error",
        style:{"--ml-strength":Math.round(10 + 29 * count/support) + "%"},
        title:description, "aria-label":description,
        onClick:() => onFilter(label,predicted),
      },count) : "0";
      row.append(h("td",{},cell));
    }
    row.append(h("td",{class:"ml-class-f1",title:"Precision " + percent(precision) +
      " · Recall " + percent(recall) + " · " + support + " held out"}, percent(f1)));
    body.append(row);
  }
  wrap.append(table);
  wrap.scrollLeft = wrap.scrollTop = 0;
  el("Correct").textContent = correct + " / " + total + " correct";
  el("Lessons").textContent = comparison(correct,total,baseline);
}
