import { $, h } from "../core/dom.js";
import { predict } from "./classifier.js";
import { nearest } from "./data.js";
import { explainImage } from "./explain.js";

function scoreRows(model, prediction, colors) {
  return model.labels.map((label,i) => ({label,score:prediction.scores[i]}))
    .sort((a,b) => b.score - a.score)
    .map(({label,score}) => {
      const fill = h("em", {style:{width:score*100+"%", "background-color":colors.get(label)}});
      return h("div", {class:"ml-score", dataset:{top:label === prediction.label}},
        h("span", {title:label}, label), h("b", {}, (score*100).toFixed(1)+"%"),
        h("i", {"aria-hidden":"true"}, fill));
    });
}

function neighborButton({sample,similarity}, onSelect) {
  // Draw a thumbnail instead of moving the original canvas into the inspector.
  const thumbnail = h("canvas", {width:128,height:128,"aria-hidden":"true"});
  thumbnail.getContext("2d").drawImage(sample.image(),0,0,128,128);
  const value = similarity.toFixed(2);
  const title = `Inspect ${sample.label} · cosine similarity ${value}`;
  return h("button", {title,"aria-label":title,onClick:() => onSelect(sample)},
    thumbnail, h("span", {}, value));
}

export function createInspector({onSelect, onRemove, onExplain}) {
  const picture = $("#mlPicture"), ctx = picture.getContext("2d");
  const credit = $("#mlCredit"), verdict = $("#mlVerdict");
  const remove = $("#mlRemove"), toggle = $("#mlExplain"), note = $("#mlExplanation");
  const neighbors = $("#mlNeighbors"), scores = $("#mlScores");
  let current = null;

  function display(overlay, message = "") {
    ctx.clearRect(0,0,picture.width,picture.height);
    if (current) ctx.drawImage(overlay || current.image,0,0);
    picture.setAttribute("aria-label", overlay ? "Sensitivity map for " + current.label : "Inspected image");
    toggle.setAttribute("aria-pressed", String(!!overlay));
    $("span",toggle).textContent = overlay ? "Show original" : "Explain prediction";
    note.textContent = message;
  }

  remove.addEventListener("click", () => {
    if (current && !remove.hidden) onRemove(current.sample);
  });
  toggle.addEventListener("click", () => {
    if (!current || toggle.hidden) return;
    if (toggle.getAttribute("aria-pressed") === "true") display();
    else onExplain();
  });

  function show({sample, model, train = [], role, removable, live, colors = new Map()}) {
    const prediction = sample && model ? predict(model,sample.vector) : null;
    current = sample ? {sample,model,image:sample.image(),label:prediction?.label} : null;
    picture.hidden = !sample;
    $("#mlNoPicture").hidden = !!sample;
    remove.hidden = !sample || !removable || !!live;
    $("#mlRole").textContent = role || "";
    $("#mlTruth").textContent = sample?.label || prediction?.label || "";
    verdict.textContent = "";
    delete verdict.dataset.state;
    if (prediction && sample.label) {
      const correct = prediction.label === sample.label;
      verdict.dataset.state = correct ? "correct" : "wrong";
      verdict.textContent = correct ? "Correct" : "Mistake";
    } else if (prediction) {
      verdict.textContent = "Predicted";
    }

    credit.hidden = true;
    credit.textContent = "";
    credit.removeAttribute("href");
    if (sample?.author && sample.url?.startsWith("https://www.flickr.com/photos/")) {
      credit.textContent = `Photo by ${sample.author} ↗`;
      credit.href = sample.url;
      credit.hidden = false;
    }
    scores.replaceChildren(...(prediction ? scoreRows(model,prediction,colors) : []));
    toggle.hidden = !prediction || !!live;
    display(null, sample && !model ? "Train the model to see class scores." : "");

    const matches = sample && !live ? nearest(sample.vector,train,sample.group) : [];
    neighbors.replaceChildren(...matches.map(match => neighborButton(match,onSelect)));
    $("#mlMatches").hidden = !matches.length;
  }

  async function explain({encoder,signal,onProgress}) {
    const selection = current;
    if (!selection?.model || toggle.hidden) return;
    const {image,model,label} = selection;
    const {overlay,maxDrop} = await explainImage({image,model,label,encoder,signal,onProgress});
    // Navigation or a camera frame may have replaced the image during inference.
    if (selection !== current || signal?.aborted) return;
    const drop = maxDrop < .001 ? "under 0.1" : (100*maxDrop).toFixed(1);
    display(overlay, maxDrop > 0
      ? `Amber shows where masking lowered the score for ${label}. Largest drop was ${drop} percentage points.`
      : `Masking individual regions did not lower the score for ${label}.`);
  }

  return {show, explain, clear:() => show({sample:null})};
}
