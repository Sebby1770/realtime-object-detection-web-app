import { createIndex } from "./retrieval.js";

export const isDemo = name => name === "flowers" || name === "earth";
const empty = (anchor,color=0) => ({anchor,positive:[],negative:[],color});

// A shared fragment contains only immutable public collection positions.
// Never read URLs, arbitrary labels, file names or pixels from a link.
export function shareURL(base,name,samples,state,compare=false) {
  if (!isDemo(name)) return null;
  const {anchor,positive,negative,color} = state;
  const at = sample => samples.indexOf(sample);
  if ([anchor,...positive,...negative].some(s => at(s) < 0)) return null;
  const url = new URL(base);
  url.search = new URLSearchParams({atlas:name});
  const params = new URLSearchParams({i:at(anchor),c:Math.round(color*100)});
  if (positive.length) params.set("yes",positive.map(at).join(","));
  if (negative.length) params.set("no",negative.map(at).join(","));
  if (compare) params.set("view","compare");
  url.hash = params.toString();
  return url.href;
}

export function restoreQuery(samples,fragment,initial) {
  const fallback = empty(initial || samples[0]);
  if (!fragment || fragment.length > 1800) return fallback;
  const params = new URLSearchParams(fragment.replace(/^#/,""));
  const valid = s => typeof s === "string" && /^\d{1,3}$/.test(s);
  const list = key => params.has(key) ? params.get(key).split(",") : [];
  const a = params.get("i"), c = params.get("c") || "0", yes = list("yes"), no = list("no");
  const all = [a,...yes,...no];
  if (!valid(c) || Number(c)>100 || !all.every(s => valid(s) && samples[Number(s)]) ||
      new Set(all.map(Number)).size !== all.length) return fallback;
  const get = i => samples[Number(i)];
  return {anchor:get(a),positive:yes.map(get),negative:no.map(get),color:Number(c)/100};
}

export function trainingSet({anchor,positive,negative}) {
  const labels = new Set();
  function group(sample,label) {
    if (labels.has(sample.id)) throw new Error("A photo was already marked.");
    labels.add(sample.id);
    const {id,group,vector,image,author,url} = sample;
    return {id,group,vector,image,author,url,label};
  }
  return [...[anchor,...positive].map(s => group(s,"Match")),...negative.map(s => group(s,"Other"))];
}

export function createSession(samples,initial,fragment) {
  const index = createIndex(samples);
  const history = [];
  let state = restoreQuery(samples,fragment,initial);
  let ranked = index.query(state), previous = new Map();
  function change(next,record=true) {
    const result = index.query(next);
    if (record) {
      history.push(state);
      if (history.length > 60) history.shift();
    }
    previous = new Map(ranked.map(({sample},i) => [sample.id,i]));
    state = next;
    ranked = result;
  }
  return {
    get state() { return state; },
    get ranked() { return ranked; },
    compare() {
      const {anchor,positive,negative,color} = state;
      const marked = new Set([...positive,...negative]);
      const original = weight => index.query({anchor,color:weight}).filter(entry => !marked.has(entry.sample));
      const [before,after] = marked.size ? [original(color),ranked] : [original(0),original(1)];
      const first = before.slice(0,5), second = after.slice(0,5);
      const changed = second.filter(item => !first.some(row => row.sample === item.sample)).length;
      return {first,second,changed,marked:marked.size,total:before.length};
    },
    get canUndo() { return history.length > 0; },
    delta(sample,i) { return (previous.get(sample.id) ?? i)-i; },
    pick(sample) {
      if (sample !== state.anchor) change(empty(sample,state.color));
    },
    mark(sample,kind) {
      if (!["positive","negative",null].includes(kind) || sample.id === state.anchor.id || !samples.includes(sample)) return;
      const positive = state.positive.filter(s => s !== sample);
      const negative = state.negative.filter(s => s !== sample);
      if (kind === "positive") positive.push(sample);
      if (kind === "negative") negative.push(sample);
      change({...state,positive,negative});
    },
    mix(color,record) {
      if (color !== state.color) change({...state,color},record);
    },
    undo() { if (history.length) change(history.pop(),false); },
    reset() { change(empty(state.anchor)); },
  };
}
