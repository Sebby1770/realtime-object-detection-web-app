import { $, h } from "../core/dom.js";
import { createFeatureMap } from "./map.js";

const palette = ["#c2a6ff","#ffb35e","#ff8497","#c6f66b","#55deea","#f291ff","#72a9ff","#ffe090",
  "#67efb7","#f07957","#efddff","#9cecfe","#fecdcd","#a1b6c1","#bab773","#9e91fc"];
export const classColors = labels => new Map(labels.map((name,i) => [name,palette[i]]));

export function createGallery(onSelect) {
  const subset = $("#mlSubset"), shelf = $("#mlImages"), tip = $("#mlTooltip");
  const size = 7;
  let samples = [], visible = [], colors, selected, train, mistakes, predictions;
  let page = 0, locked = false;
  const map = createFeatureMap($("#mlMap"), {
    onSelect:select,
    onHover(id) {
      const sample = samples.find(s => s.id === id);
      tip.hidden = !sample;
      if (sample) tip.replaceChildren(sample.image(),sample.label);
    },
  });

  function select(id) {
    if (locked) return;
    if (!visible.some(s => s.id === id)) filter("all",null,id);
    else {
      page = Math.floor(visible.findIndex(s => s.id === id)/size);
      pick(id);
    }
  }

  function pick(id) {
    selected = samples.find(s => s.id === id);
    map.select(id);
    render();
    onSelect(selected);
  }

  function render() {
    $("#mlPrev").disabled = page <= 0;
    $("#mlNext").disabled = (page+1)*size >= visible.length;
    const start = page*size;
    const images = visible.slice(start,start+size);
    $("#mlShelfTitle").textContent = images.length ? "Examples · "+(start+1)+"–"+(start+images.length)+" of "+visible.length : "Examples";
    shelf.replaceChildren(...images.map(sample => {
      const label = sample.label + (mistakes.has(sample.id) ? " → "+predictions.get(sample.id).label : "");
      return h("button",{class:mistakes.has(sample.id) ? "ml-miss" : "",title:label,
        "aria-label":label,"aria-pressed":String(sample === selected),
        style:{"--ml-dot":colors.get(sample.label)},onClick:() => pick(sample.id)},sample.image());
    }));
    if (!images.length) shelf.append(h("span",{},samples.length ? "No images match this filter." : "Add photos to start a dataset."));
  }

  function filter(name, predicate, id, title) {
    subset.querySelector('[value="specific"]')?.remove();
    if (title) subset.append(h("option",{value:"specific"},title));
    subset.value = name;
    visible = samples.filter(predicate || (s => {
      if (name === "train") return train.has(s.id);
      if (name === "wrong") return mistakes.has(s.id);
      if (name === "test" || name === "uncertain") return predictions.has(s.id) || !train.has(s.id);
      return true;
    }));
    if (name === "uncertain") visible.sort((a,b) => predictions.get(a.id).confidence-predictions.get(b.id).confidence);
    page = Math.max(0,Math.floor(visible.findIndex(s => s.id === id)/size));
    pick(id || visible[0]?.id);
  }

  $("#mlPrev").onclick = () => { page--; pick(visible[page*size].id); };
  $("#mlNext").onclick = () => { page++; pick(visible[page*size].id); };
  subset.onchange = () => filter(subset.value);

  return {
    select,
    lock(value) { locked = value; },
    byClass(label) { filter("specific",s => s.label === label,null,label); },
    byPrediction(actual,predicted) {
      filter("specific",s => s.label === actual && predictions.get(s.id)?.label === predicted,null,actual+" → "+predicted);
    },
    reset(data, split, result, colorMap, initial) {
      samples = data;
      colors = colorMap;
      train = new Set(split?.train.map(s => s.id));
      predictions = new Map(result?.test.predictions.map(p => [p.id,p]));
      mistakes = new Set(samples.filter(s => predictions.has(s.id) && predictions.get(s.id).label !== s.label).map(s => s.id));
      const empty = $("#mlMapEmpty");
      empty.hidden = !!split;
      empty.textContent = samples.length ? "A valid training split unlocks the feature map." : "Add photos from two or more classes to explore their features.";
      for (const opt of subset.options) {
        opt.disabled = opt.value === "all" ? false : ["train","test"].includes(opt.value) ? !split : !result;
      }
      subset.options[3].textContent = "Mistakes"+(result ? " ("+mistakes.size+")" : "");
      if (split) map.setData(samples,train,colors);
      else map.clear();
      tip.hidden = true;
      tip.replaceChildren();
      filter("all",null,initial?.id);
    },
  };
}
