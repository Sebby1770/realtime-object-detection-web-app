import { $, $$, h, wait, downloadBlob, fileStamp, plural } from "../core/dom.js";
import { cleanLabel } from "../labels/project.js";
import { createEncoder, DIM, ENCODER } from "./encoder.js";
import { splitSamples, trainClassifier, parseModel, LEARN_LIMITS } from "./classifier.js";
import { loadCollection, photoInputs, reviewedInputs, addSamples } from "./data.js";
import { createGallery, classColors } from "./gallery.js";
import { createInspector } from "./inspector.js";
import { createCapture } from "./capture.js";
import { createTester } from "./try.js";
import { renderCurve, renderMatrix } from "./charts.js";

const percent = score => score == null ? "—" : Number((100*score).toFixed(1))+"%";
const settings = () => ({epochs:Number($("#mlEpochs").value),holdout:Number($("#mlRatio").value),seed:$("#mlSeed").valueAsNumber});
const save = (name,data) => downloadBlob(new Blob([JSON.stringify(data)],{type:"application/json"}),name+"-"+fileStamp()+".json");

export function createModelLab({canRead,cameraActive}) {
  const dialog = $("#modelLab"), dataset = $("#mlDataset"), trainButton = $("#mlTrain");
  const fields = $$(".ml-inputs select, .ml-inputs input");
  const tabs = $$("[data-ml-view]");
  const demos = new Map();
  let picks = [], custom = [], samples = [], selected, colors, split, result, imported, history = [];
  let view, job, encoder, toastTimer, splitError;
  const model = () => imported || result?.model;
  const status = text => { $("#mlStatus").textContent = text; };
  function notify(message) {
    const toast = $("#mlToast");
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; },5200);
  }

  async function getEncoder(signal) {
    signal.throwIfAborted();
    if (!encoder) {
      status("Loading MobileNet V3…");
      const fresh = await createEncoder();
      if (signal.aborted) fresh.close();
      signal.throwIfAborted();
      encoder = fresh;
    }
    return encoder;
  }

  const inspector = createInspector({
    onSelect(sample) {
      if (job) return;
      if (view === "try") switchView("explore");
      gallery.select(sample.id);
    },
    onRemove(sample) {
      if (job || !canRead()) return;
      custom = custom.filter(item => item.id !== sample.id);
      reset();
    },
    onExplain() {
      run("Explaining prediction…",async signal => {
        await inspector.explain({encoder:await getEncoder(signal),signal,
          onProgress:n => status("Masking region "+n+" of 36…")});
      });
    },
  });
  function inspect(sample) {
    selected = sample;
    const role = !sample || !split ? "" : split.train.includes(sample) ? "Training" : "Held out";
    inspector.show({sample,model:model(),train:split?.train || [],colors,role,removable:dataset.value === "custom"});
  }
  const gallery = createGallery(inspect);
  const tester = createTester({getEncoder,canRead,cameraActive,run,notify,show:(sample,live) =>
    inspector.show({sample,model:model(),train:split?.train || [],colors,role:live ? "Camera" : "New photo",live})});

  function sync() {
    const busy = !!job, training = job?.training;
    const own = dataset.value === "custom";
    const allowed = canRead();
    gallery.lock(busy);
    for (const element of $$("#mlClasses, #mlExplore, #mlEvaluate, #mlTry, #mlShelf, .ml-right")) element.inert = busy;
    for (const field of fields) field.disabled = busy || !!imported;
    dataset.disabled = $("#mlImport").disabled = busy;
    $("#mlAdd").disabled = $("#mlPhoto").disabled = $("#mlCamera").disabled = busy || !allowed;
    $("#mlExport").disabled = busy || !model();
    $("#mlClear").hidden = !own || !custom.length || !allowed;
    $("#mlClear").disabled = busy;
    trainButton.disabled = busy ? !training : !split;
    trainButton.querySelector("span").textContent = training ? "Cancel training" : result ? "Retrain model" : "Train model";
    trainButton.classList.toggle("ml-cancel",!!training);
    for (const tab of tabs) {
      const name = tab.dataset.mlView;
      tab.disabled = busy || (name === "evaluate" && !result) || (name === "try" && !model());
      tab.setAttribute("aria-pressed",String(name === view));
    }
    if (!busy) status(splitError || (imported ? "Loaded weights. Choose a dataset to train another model." :
      result ? "Training complete. Review mistakes in Evaluate." : "Ready to train in this browser."));
    $("#mlSourceNote").textContent = !allowed ? "Turn off privacy and Studio effects to use personal photos or the camera." :
      own ? "Examples stay in this tab until cleared, reloaded or privacy is enabled." :
      imported ? "This file contains weights only." :
      dataset.value === "picks" ? "From your Atlas feedback. These examples disappear when you close the Atlas." :
      dataset.value === "earth" ? "10 land cover classes · 64 px Sentinel-2 tiles" : "5 classes · 1,024 features per image";
  }

  async function run(message, work, training = false) {
    if (job || !dialog.open) return;
    const controller = new AbortController();
    job = {controller,training};
    const {signal} = controller;
    sync();
    status(message);
    try {
      await work(signal);
      return !signal.aborted;
    } catch (error) {
      if (!signal.aborted) notify(error.message || "Could not finish this experiment.");
    } finally {
      if (job?.controller === controller) {
        job = null;
        sync();
      }
    }
  }

  function switchView(next) {
    tester.clear();
    view = next;
    $("#mlExplore").hidden = next !== "explore";
    $("#mlEvaluate").hidden = next !== "evaluate";
    $("#mlTry").hidden = next !== "try";
    $("#mlShelf").hidden = $("#mlCurve").hidden = $("#mlMetrics").hidden = next === "try";
    if (next === "try") inspector.clear();
    else inspect(selected);
    sync();
  }
  for (const tab of tabs) tab.onclick = () => switchView(tab.dataset.mlView);

  function scores(row) {
    $("#mlAccuracy").textContent = percent(row ? row.testAccuracy : result?.test.accuracy);
    $("#mlTrainScore").textContent = percent(row ? row.trainAccuracy : result?.train.accuracy);
    $("#mlF1").textContent = row ? "—" : result?.test.macroF1.toFixed(3) ?? "—";
    $("#mlBaseline").textContent = row ? "—" : percent(result?.baseline.accuracy);
    renderCurve(history,settings().epochs);
  }

  function renderData() {
    const name = dataset.value;
    samples = demos.get(name) || (!canRead() ? [] : name === "custom" ? custom : name === "picks" ? picks : []);
    const classes = imported?.labels || [...new Set(samples.map(s => s.label))].sort();
    colors = classColors(classes);
    $("#mlCount").textContent = imported ? plural(classes.length,"class","classes") : plural(samples.length,"photo");
    $("#mlCredits").hidden = !demos.has(name);
    const link = $("#mlCredits a");
    link.textContent = name === "earth" ? "EuroSAT · Sentinel-2 credits ↗" : "Photo credits · CC BY 2.0 ↗";
    link.href = "https://github.com/Sebby1770/realtime-object-detection-web-app/blob/main/docs/" +
      (name === "earth" ? "EARTH.md" : "FLOWERS.md");
    $("#mlClasses").replaceChildren(...classes.map(name => {
      const matches = samples.filter(s => s.label === name);
      const cover = matches[dataset.value === "flowers" ? [4,20,18,7,4][classes.indexOf(name)] : 0];
      return h("button",{disabled:!!imported,title:name,style:{"--ml-dot":colors.get(name)},
        onClick:() => {
          if (view === "try") switchView("explore");
          gallery.byClass(name);
        }},cover?.image(),h("i"),h("span",{},name),cover && h("b",{},String(matches.length)));
    }));
    if (!classes.length) $("#mlClasses").append(h("p",{},"Start with two classes. Add two or more independent photos of each."));
    split = null;
    splitError = "";
    if (!imported) {
      try { split = splitSamples(samples,settings()); }
      catch (error) { splitError = samples.length ? error.message : "Add photos or choose Flowers to start."; }
    }
    $("#mlSplit").textContent = split ? split.train.length+" training  ·  "+split.test.length+" held out" : "Waiting for a dataset";
    const initial = samples.includes(selected) ? selected : samples[4] || samples[0];
    gallery.reset(samples,split,result,colors,initial);
  }

  function reset(loadedModel) {
    result = null;
    history = [];
    imported = loadedModel;
    if (imported && !dataset.querySelector('[value="loaded"]')) dataset.add(new Option("Imported model","loaded"));
    if (imported) dataset.value = "loaded";
    else dataset.querySelector('[value="loaded"]')?.remove();
    $("#mlMatrix").replaceChildren();
    $("#mlLessons").replaceChildren();
    renderData();
    scores();
    switchView(imported ? "try" : "explore");
  }

  async function train() {
    if (job?.training) {
      job.controller.abort();
      return;
    }
    if (job || !split) return;
    switchView("explore");
    const options = settings();
    history = [];
    const done = await run("Optimising classifier weights…",async signal => {
      const trained = await trainClassifier(samples,{...options,encoder:ENCODER,signal,
        async onEpoch(row) {
          history.push(row);
          scores(row);
          await wait(16);
        }});
      signal.throwIfAborted();
      result = trained;
      renderData();
      renderMatrix(result,(truth,predicted) => gallery.byPrediction(truth,predicted));
    },true);
    if (!dialog.open) return;
    history = result?.history || [];
    scores();
    if (done) notify("Trained on "+split.train.length+" images · "+percent(result.test.accuracy)+" held-out accuracy");
  }

  async function choose(name) {
    if (["flowers","earth"].includes(name) && !demos.has(name)) {
      const done = await run("Loading images and features…",async signal => {
        const data = await loadCollection(name,signal);
        signal.throwIfAborted();
        demos.set(name,data);
      });
      if (!done) {
        dataset.value = imported ? "loaded" : "custom";
        if (!imported && dialog.open) reset();
        return false;
      }
    }
    dataset.value = name;
    reset();
    return true;
  }

  function add(makeInputs) {
    if (!canRead() || !dialog.open) return;
    return run("Preparing images…",async signal => {
      const {added,duplicates} = await addSamples(makeInputs(signal),custom,() => getEncoder(signal),signal,
        n => status("Extracted features from "+plural(n,"image")+"…"));
      signal.throwIfAborted();
      if (added.length) {
        custom = [...custom,...added];
        dataset.value = "custom";
        selected = added[0];
        reset();
      }
      notify(plural(added.length,"image")+" added"+(duplicates ? " · "+duplicates+" duplicates skipped" : ""));
    });
  }

  $("#mlMetric").onchange = () => renderCurve(history,settings().epochs);
  for (const field of fields) field.onchange = () => { if (!imported) reset(); };
  dataset.onchange = () => choose(dataset.value);
  trainButton.onclick = train;
  $("#mlClear").onclick = () => {
    if (confirm("Clear all your training examples and the current classifier from this tab?")) {
      custom = [];
      reset();
    }
  };

  const addDialog = $("#mlAddDialog"), className = $("#mlClassName");
  const capture = createCapture({canRead,cameraActive,add});
  $("#mlAdd").onclick = () => {
    tester.stop();
    className.value = "";
    $("#mlNames").replaceChildren(...[...new Set(custom.map(s => s.label))].map(name => new Option(name,name)));
    addDialog.showModal();
    className.focus();
  };
  $("#mlCancelAdd").onclick = () => addDialog.close();
  $("#mlPick").onclick = () => {
    className.setCustomValidity(cleanLabel(className.value) ? "" : "Enter a class name.");
    if (className.reportValidity()) $("#mlFiles").click();
  };
  className.oninput = () => className.setCustomValidity("");
  className.onkeydown = event => { if (event.key === "Enter" && !$("#mlPick").hidden) $("#mlPick").click(); };
  $("#mlFiles").onchange = event => {
    const files = [...event.target.files], label = className.value;
    event.target.value = "";
    if (!files.length) return;
    addDialog.close();
    add(signal => photoInputs(files,label,signal));
  };

  $("#mlImport").onclick = () => { tester.stop(); $("#mlModelFile").click(); };
  $("#mlModelFile").onchange = event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    run("Checking model…",async signal => {
      if (file.size > LEARN_LIMITS.modelBytes) throw new Error("Model file is too large.");
      const data = parseModel(await file.text(),{encoder:ENCODER,dimensions:DIM});
      signal.throwIfAborted();
      reset(data);
      notify("Model loaded · Test a new photo or start the camera.");
    });
  };

  const saveDialog = $("#mlSaveDialog");
  $("#mlExport").onclick = () => {
    tester.stop();
    $("#mlSaveReport").disabled = !result;
    $("#mlSaveSummary").textContent = model().labels.length+" classes · "+DIM+" features · MobileNet V3 Small";
    saveDialog.showModal();
  };
  $("#mlCancelSave").onclick = () => saveDialog.close();
  $("#mlSaveModel").onclick = () => save("classifier",model());
  $("#mlSaveReport").onclick = () => {
    const {train,test,baseline,history,model} = result;
    const summary = ({accuracy,macroF1,confusion,perClass,loss}) => ({accuracy,macroF1,confusion,perClass,loss});
    save("experiment",{
      format:"realtime-detection/experiment@1",encoder:ENCODER,labels:model.labels,
      dataset:dataset.value,groups:new Set(samples.map(s => s.group)).size,
      settings:settings(),train:summary(train),test:summary(test),baseline:summary(baseline),history,
    });
  };

  function shutdown() {
    capture.close();
    job?.controller.abort();
    job = null;
    tester.clear();
    inspector.clear();
    encoder?.close();
    encoder = null;
    $("#mlToast").hidden = true;
    clearTimeout(toastTimer);
    history = result?.history || [];
  }
  $("#mlClose").onclick = () => dialog.close();
  dialog.onclose = shutdown;
  return {
    examples:() => canRead() ? custom.slice() : [],
    forgetPicks() {
      if (!picks.length) return;
      picks = [];
      if (dataset.value === "picks") {
        dataset.value = "custom";
        reset();
      }
      dataset.querySelector('[value="picks"]')?.remove();
    },
    async open({demo=false,custom:own=false,reviewed,collection="flowers",feedback} = {}) {
      if (dialog.open) return;
      dialog.showModal();
      dialog.scrollTop = 0;
      if (!canRead() && dataset.value === "custom") {
        result = null;
        dataset.value = "flowers";
      }
      if (feedback && canRead()) {
        picks = feedback;
        if (!dataset.querySelector('[value="picks"]')) dataset.add(new Option("Atlas feedback","picks"));
        await choose("picks");
      } else if (reviewed && canRead()) {
        await choose("custom");
        await add(signal => reviewedInputs(reviewed,signal));
      } else if (demo || own || (!imported && !result)) {
        const ready = await choose(demo ? collection : own ? "custom" : dataset.value);
        if (ready && demo) await train();
      } else {
        renderData();
        scores();
        switchView(imported ? "try" : view);
      }
    },
    clear() {
      if (dialog.open) dialog.close();
      shutdown();
      custom = [];
      picks = [];
      dataset.querySelector('[value="picks"]')?.remove();
      className.value = "";
      $("#mlNames").replaceChildren();
      dataset.value = "flowers";
      reset();
      inspector.clear();
    },
  };
}
