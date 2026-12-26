import { $, $$, h, downloadBlob, fileStamp, plural } from "../core/dom.js";
import { loadCollection } from "../learn/data.js";
import { createAtlasMap } from "./map.js";
import { indexImages,describeCollection } from "./library.js";
import { createSession,isDemo,shareURL,trainingSet } from "./session.js";
import { creditURL,credits,rankingsCSV,saveSheet } from "./report.js";

const el = name => $("#at"+name);
const preview = (sample,width) => {
  const canvas = h("canvas",{width,height:width,"aria-hidden":"true"});
  canvas.getContext("2d").drawImage(sample.image(),0,0,width,width);
  return canvas;
};

export function createAtlas({canRead,getSource,threshold,learning}) {
  const dialog = $("#imageAtlas"), dataset = el("Dataset"), tray = el("Results"), mix = el("Mix");
  let session, samples, local, collection, job, toastTimer, page = 0, grid = false;
  let variance, editing = false, comparing = false;
  const narrow = matchMedia("(max-width:650px)");
  const pageSize = () => (grid ? 4 : 1)*(narrow.matches ? 3 : 6);
  const map = createAtlasMap(el("Map"), {
    onSelect:pick,
    onHover(sample) {
      el("Hover").hidden = !sample;
      el("Hover").textContent = sample?.label || "";
    },
    onZoom(value) {
      el("Scale").textContent = value.toFixed(1)+"×";
      el("Minus").disabled = value <= 1;
      el("Plus").disabled = value >= 6;
    },
  });

  function toast(text) {
    const message = el("Toast");
    clearTimeout(toastTimer);
    message.textContent = text;
    message.hidden = false;
    toastTimer = setTimeout(() => { message.hidden = true; },4500);
  }
  function progress(text,current,total) {
    el("Progress").textContent = total ? text+" · "+current+" / "+total : text;
    const meter = el("Meter");
    if (total && current) {
      meter.max = total;
      meter.value = current;
    } else meter.removeAttribute("value");
  }
  function busy(value) {
    el("Busy").hidden = !value;
    $(".at-shell",dialog).inert = value || !session;
    dataset.disabled = value;
    el("Import").disabled = value || !canRead();
    el("Share").disabled = value || !link();
    el("Export").disabled = value || !session;
    el("Privacy").hidden = canRead();
    el("Photo").disabled = !canRead();
  }
  async function run(work) {
    if (job || !dialog.open) return;
    const task = job = new AbortController();
    busy(true);
    try {
      await work(task.signal);
    } catch (error) {
      if (!task.signal.aborted) toast(error.message || "Could not open these images.");
    } finally {
      if (job === task) {
        job = null;
        dataset.value = collection || "flowers";
        busy(false);
      }
    }
  }
  el("Cancel").onclick = () => {
    if (!session) dialog.close();
    else {
      job?.abort();
      job = null;
      dataset.value = collection;
      busy(false);
    }
  };

  function link() {
    return session && shareURL(location.href,collection,samples,session.state,comparing);
  }

  function pick(sample) {
    if (job || !session || sample === session.state.anchor) return;
    const marked = session.state.positive.length + session.state.negative.length;
    session.pick(sample);
    render();
    if (marked) toast("New reference. Undo to restore your previous search.");
  }

  function vote(sample,kind) {
    session.mark(sample,kind);
    map.focus(null);
    render();
  }

  function card({sample,score,semantic,color},index) {
    const rank = index+1;
    const delta = session.delta(sample,index);
    const title = sample.label+" · Features "+semantic.toFixed(3)+" · Colour "+color.toFixed(3);
    const mark = (kind,action,sign) => h("button",{class:"at-"+kind,title:action,
      "aria-label":action+" · "+sample.label+" · result "+rank,onClick:() => vote(sample,kind)},sign);
    return h("article",{class:"at-card",onPointerenter:() => map.focus(sample),onPointerleave:() => map.focus(null)},
      h("button",{class:"at-result",title,"aria-label":"Use "+sample.label+" as reference · result "+rank,
        onClick:() => pick(sample)},preview(sample,224),
        h("span",{class:"at-position"},"#"+rank),
        delta ? h("span",{class:"at-delta",dataset:{up:delta>0},title:"Change in rank"},(delta>0 ? "↑" : "↓")+Math.abs(delta)) : null,
        h("span",{class:"at-label"},sample.label)),
      h("div",{class:"at-bar"},h("span",{title},score.toFixed(2)),
        mark("positive","More like this","+"),mark("negative","Less like this","−")));
  }

  function results() {
    const size = pageSize(), total = session.ranked.length;
    page = Math.max(0,Math.min(page,Math.ceil(total/size)-1));
    const offset = page*size;
    const subset = session.ranked.slice(offset,offset+size);
    el("Range").textContent = total ? (offset+1)+"–"+(offset+subset.length)+" / "+total : "0";
    el("Prev").disabled = !page;
    el("Next").disabled = offset+size >= total;
    tray.replaceChildren(...subset.map((entry,i) => card(entry,offset+i)));
    if (!total) tray.append(h("p",{},"All images marked. Remove a choice or reset to see results again."));
    tray.scrollTop = 0;
  }

  function comparison() {
    const box = el("Comparison");
    if (!comparing) return box.replaceChildren();
    const {first,second,changed,marked,total} = session.compare();
    if (!total) return box.replaceChildren(h("p",{},"Remove a choice or reset to compare the rankings."));
    const {anchor} = session.state;
    const labelled = isDemo(collection) && samples.includes(anchor);
    const matches = rows => rows.filter(item => item.sample.label === anchor.label).length;
    const n = first.length;
    function row(label,items) {
      const group = h("div",{class:"at-compare-row"});
      for (const [i,{sample,score}] of items.entries()) {
        const hit = labelled && sample.label === anchor.label;
        const title = "Use "+sample.label+" as reference · "+score.toFixed(3);
        group.append(h("button",{class:"at-result",title,"aria-label":title,onClick:() => pick(sample)},
          preview(sample,224),h("span",{class:"at-position"},"#"+(i+1)),
          hit && h("span",{class:"at-hit","aria-label":"Same class"},"✓"),
          h("span",{class:"at-label"},sample.label)));
      }
      return h("section",{},h("div",{class:"at-line"},h("h3",{},label),
        labelled && h("span",{},matches(items)+" / "+n+" same class")),group);
    }
    const title = marked ? "Effect of feedback" : "Features vs colour";
    const summary = labelled ? matches(first)+" → "+matches(second)+" of "+n+" share the reference label" :
      changed+" of "+n+" results changed";
    box.replaceChildren(
      h("div",{class:"at-summary"},h("h3",{},title),h("strong",{id:"atImpact"},summary),
        h("p",{},marked ? "Both searches exclude your "+plural(marked,"choice")+" and use the same "+plural(total,"candidate")+"." :
          "Compare the same images using only MobileNet features or only colour. Mark a result in Map or Ranked to compare your feedback.")),
      row(marked ? "Without feedback" : "Image features",first),
      row(marked ? "With feedback" : "Colour palette",second),
      h("p",{},labelled ? "Check marks show the dataset class after ranking. Your own idea of similarity may differ." :
        "Rankings use visual features only. Name and file information are ignored."));
  }

  function renderVotes() {
    const holder = el("Votes");
    const {positive,negative} = session.state;
    const marked = positive.length + negative.length;
    holder.replaceChildren();
    for (const [items,sign] of [[positive,"+"],[negative,"−"]]) {
      if (!items.length) continue;
      const heading = sign === "+" ? "More" : "Less";
      const row = h("div",{class:"at-vote-row",dataset:{sign}},h("span",{},heading+" · "+items.length));
      for (const sample of items) {
        const title = "Remove "+heading.toLowerCase()+" choice · "+sample.label;
        row.append(h("button",{title,"aria-label":title,onClick:() => vote(sample,null),
          onPointerenter:() => map.focus(sample),onPointerleave:() => map.focus(null)},preview(sample,84)));
      }
      holder.append(row);
    }
    holder.hidden = !marked;
    el("Help").hidden = !!marked;
    el("Teach").disabled = !isDemo(collection) && !canRead();
  }

  function reference() {
    const {anchor} = session.state;
    const position = samples.indexOf(anchor);
    el("Reference").replaceChildren(preview(anchor,224));
    el("Name").textContent = anchor.label;
    el("Name").title = anchor.label;
    el("Swatch").style.backgroundColor = anchor.swatch;
    el("Swatch").title = "Dominant colour "+anchor.swatch;
    el("Index").textContent = position < 0 ? "New photo" : "No. "+String(position+1).padStart(3,"0");
    const credit = el("Credit");
    credit.hidden = !isDemo(collection) || position < 0;
    credit.href = creditURL(collection);
    credit.textContent = (anchor.author ? "By "+anchor.author+" · CC BY 2.0" : credits(collection))+" ↗";
  }

  function render(sliding=false) {
    page = 0;
    const {state,ranked} = session;
    const color = Math.round(state.color*100);
    mix.value = color;
    const text = color === 100 ? "100% colour" : color === 0 ? "100% features" : (100-color)+" / "+color;
    el("MixLabel").textContent = text;
    mix.setAttribute("aria-valuetext",(100-color)+"% features and "+color+"% colour");
    for (const button of $$("[data-mix]",dialog)) button.setAttribute("aria-pressed",String(+button.dataset.mix === color));
    el("Reset").disabled = !color && !state.positive.length && !state.negative.length;
    el("Undo").disabled = !session.canUndo;
    el("Share").disabled = !link();
    el("Share").title = link() ? "Copy a link to this search" : "Links are only available for built-in images";
    if (!sliding) {
      reference();
      renderVotes();
    }
    map.update({...state,ranked});
    results();
    comparison();
  }

  function view(full,compare=false) {
    comparing = compare;
    grid = full;
    el("CompareTab").setAttribute("aria-pressed",String(compare));
    el("Comparison").hidden = !compare;
    $(".at-tray",dialog).hidden = compare;
    el("Hint").hidden = compare;
    el("Share").disabled = !link();
    el("MapTab").setAttribute("aria-pressed",String(!full && !compare));
    el("RankTab").setAttribute("aria-pressed",String(full));
    el("Plot").hidden = el("Zoom").hidden = full || compare;
    $(".at-studio").classList.toggle("at-expanded",full);
    el("Heading").textContent = full ? "Ranked matches" : "Closest matches";
    el("Hint").textContent = full ? "Select a result to make it the reference." : "Select any image to find more like it.";
    page = 0;
    if (session) { results(); comparison(); }
  }

  function activate(name,images,fragment) {
    if (!images?.length) throw new Error("No images are available in this collection.");
    const initial = name === "flowers" ? images[127] : name === "earth" ? images[98] : images[0];
    const next = createSession(images,initial,fragment);
    if (name === "local") {
      local = images;
      if (!dataset.querySelector('[value="local"]')) dataset.add(new Option("My images","local"));
    }
    dataset.value = collection = name;
    samples = images;
    session = next;
    view(false);
    variance = map.setData(samples);
    el("Hint").title = "The first two principal components capture "+Math.round(100*(variance.content[0]+variance.content[1]))+
      "% of feature variation and "+Math.round(100*(variance.color[0]+variance.color[1]))+"% of colour variation. Rankings use full vectors.";
    el("Count").textContent = plural(samples.length,"image");
    el("Hover").hidden = true;
    if (new URLSearchParams((fragment || "").replace(/^#/,"")).get("view") === "compare") view(false,true);
    render();
  }

  function choose(name,fragment) {
    run(async signal => {
      if (name === "local" && local && canRead()) return activate(name,local);
      progress("Opening image collection…");
      const data = await loadCollection(name,signal);
      const indexed = await describeCollection(data,signal,progress);
      signal.throwIfAborted();
      activate(name,indexed,fragment);
    });
  }

  dataset.onchange = () => choose(dataset.value);
  el("CompareTab").onclick = () => view(false,true);
  el("MapTab").onclick = () => view(false);
  el("RankTab").onclick = () => view(true);
  el("Minus").onclick = () => map.zoomBy(1/1.35);
  el("Plus").onclick = () => map.zoomBy(1.35);
  el("Fit").onclick = () => map.reset();
  el("Prev").onclick = () => { page--; results(); };
  el("Next").onclick = () => { page++; results(); };
  el("Undo").onclick = () => { session.undo(); render(); };
  el("Reset").onclick = () => { session.reset(); render(); };
  el("Shuffle").onclick = () => {
    const pool = samples.filter(s => s !== session.state.anchor);
    pick(pool[Math.floor(Math.random()*pool.length)]);
  };
  narrow.onchange = () => { if (session) { page = 0; results(); } };
  mix.oninput = () => {
    session.mix(+mix.value/100,!editing);
    editing = true;
    render(true);
  };
  mix.onchange = () => { editing = false; };
  for (const button of $$("[data-mix]",dialog)) button.onclick = () => {
    session.mix(+button.dataset.mix/100);
    render(true);
  };

  const imports = el("AddDialog"), training = el("TrainDialog"), save = el("SaveDialog");
  for (const button of $$("[data-at-close]")) button.onclick = () => button.closest("dialog").close();

  function index(options) {
    if (!canRead()) return toast("Turn off privacy and Studio effects to index personal images.");
    imports.close();
    run(async signal => {
      progress("Preparing photos…");
      const result = await indexImages(options,signal,progress);
      signal.throwIfAborted();
      if (options.query) {
        const [photo] = result.samples;
        session.pick(samples.find(s => s.id === photo.id) || photo);
        render();
      } else {
        activate("local",result.samples);
        if (result.duplicates) toast(plural(result.duplicates,"duplicate")+" skipped.");
      }
    });
  }
  el("Import").onclick = () => {
    const source = getSource();
    el("Objects").disabled = !["gallery","still","batch"].includes(source?.kind);
    $("span",el("Objects")).textContent = source?.kind === "gallery" ? "Index objects in sample scenes" : "Index detected photo objects";
    el("Examples").disabled = learning.examples().length < 2;
    imports.showModal();
  };
  el("FilesButton").onclick = () => el("Files").click();
  el("Files").onchange = e => {
    const files = [...e.target.files];
    e.target.value = "";
    if (files.length) index({files});
  };
  el("Examples").onclick = () => {
    imports.close();
    run(async signal => {
      const examples = learning.examples();
      progress("Reading examples…");
      const data = await describeCollection(examples,signal,progress);
      signal.throwIfAborted();
      activate("local",data);
    });
  };
  el("Objects").onclick = () => index({source:getSource(),threshold:threshold()});
  el("Photo").onclick = () => el("Query").click();
  el("Query").onchange = e => {
    const files = [...e.target.files];
    e.target.value = "";
    if (files.length) index({files,query:true});
  };
  dialog.ondragover = e => e.preventDefault();
  dialog.ondrop = e => {
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    if (!files.length || !session || job) return;
    if (files.length === 1) index({files,query:true});
    else index({files});
  };

  el("Teach").onclick = () => {
    const labels = trainingSet(session.state);
    const count = name => new Set(labels.filter(s => s.label === name).map(s => s.group)).size;
    const yes = count("Match"), no = count("Other");
    const enough = yes >= 2 && no >= 2;
    el("TrainingSummary").textContent = "The reference and + choices become Match. The − choices become Other. "+
      "Independent sources · "+yes+" Match and "+no+" Other. "+
      (!enough ? "Each class needs at least two sources." : "These labels reflect your search preferences. Test on fresh images before trusting the score.");
    el("UseVotes").disabled = !enough || !canRead();
    el("UseDemo").hidden = !isDemo(collection);
    el("UseDemo").textContent = "Train on all "+samples.length+" dataset labels";
    training.showModal();
  };
  el("UseVotes").onclick = () => {
    training.close();
    learning.open({feedback:trainingSet(session.state)});
  };
  el("UseDemo").onclick = () => {
    training.close();
    learning.open({demo:true,collection});
  };
  el("Share").onclick = async () => {
    const url = link();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast("Search link copied.");
    } catch {
      window.prompt("Copy this search link",url);
    }
  };
  el("Export").onclick = () => {
    const n = session.ranked.length;
    el("SaveNote").textContent = "Include the reference and "+plural(Math.min(11,n),"top match","top matches")+
      " in the contact sheet, or save all "+n+" results and your feedback as a CSV.";
    save.showModal();
  };
  el("Sheet").onclick = async () => {
    save.close();
    try { await saveSheet(collection,session); }
    catch (error) { toast(error.message); }
  };
  el("Csv").onclick = () => {
    save.close();
    downloadBlob(new Blob([rankingsCSV(collection,session)],{type:"text/csv;charset=utf-8"}),"rankings-"+fileStamp()+".csv");
  };

  function release() {
    job?.abort();
    job = null;
    map.clear();
    for (const modal of [training,imports,save]) if (modal.open) modal.close();
    session = samples = local = collection = variance = null;
    editing = false;
    dataset.querySelector('[value="local"]')?.remove();
    for (const key of ["Name","Reference","Comparison","Results","Hover","Votes","Credit","Count","Index","Toast"]) el(key).replaceChildren();
    el("Name").removeAttribute("title");
    el("Swatch").removeAttribute("title");
    el("Swatch").removeAttribute("style");
    el("Hint").removeAttribute("title");
    el("Toast").hidden = true;
    clearTimeout(toastTimer);
    learning.forgetPicks();
  }
  el("Close").onclick = () => dialog.close();
  dialog.onclose = release;
  return {
    open(name="flowers",fragment="") {
      if (dialog.open) return;
      dialog.showModal();
      dialog.scrollTop = 0;
      dataset.value = name;
      choose(name,fragment);
    },
    follow(name,fragment) {
      if (!dialog.open || job || name !== collection || !link() || document.querySelector("dialog[open]:not(#imageAtlas)")) return;
      activate(name,samples,fragment);
    },
    clear() {
      if (dialog.open) { dialog.close(); release(); }
    },
  };
}
