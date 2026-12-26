// Reproduce the browser classifier from the committed features. No downloads.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { trainClassifier } from "../static/learn/classifier.js";
import { decodeAtlas, DIM, ENCODER } from "../static/learn/features.js";

const {values} = parseArgs({options:{
  earth:{type:"boolean"}, write:{type:"boolean"}, check:{type:"boolean"}, model:{type:"string"}, help:{type:"boolean"},
}});
if (values.help) {
  console.log("node scripts/train-flowers.mjs [--earth] [--check | --write] [--model new-file.json]");
  process.exit(0);
}
if (values.write && values.check) throw new Error("Choose one of --check or --write.");

const root = new URL("../",import.meta.url);
const read = path => readFileSync(new URL(path,root));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const earth = values.earth;
const key = earth ? "earth" : "flower";
const atlas = earth ? "earth" : "flowers";
const flag = earth ? " --earth" : "";
const index = JSON.parse(read("static/learn/"+atlas+".json"));
const bytes = read(earth ? "static/learn/earth-vectors.json" : "static/learn/vectors.json");
const features = JSON.parse(bytes);
if (hash(read("static/learn/"+atlas+".jpg")) !== index.sha256) throw new Error("Image digest mismatch.");
const samples = decodeAtlas(index,features);
const seeds = Array.from({length:10},(_,i) => 42+i);
const options = {encoder:ENCODER, holdout:.2, epochs:50};
const trials = [], tested = new Set();
let primary;

const score = ({accuracy,macroF1}) => ({accuracy,macroF1});
for (const seed of seeds) {
  const result = await trainClassifier(samples,{...options,seed});
  const {split,train,test,baseline} = result;
  const sources = new Set(split.train.map(s => s.group));
  for (const row of split.test) {
    if (sources.has(row.group)) throw new Error("Source group present in both partitions.");
    tested.add(row.id);
  }
  primary ??= result;
  trials.push({seed,trainCount:split.train.length,testCount:split.test.length,
    trainAccuracy:train.accuracy, classifier:score(test), baseline:score(baseline)});
}

function stats(xs) {
  const mean = xs.reduce((sum,x) => sum+x,0)/xs.length;
  const sd = Math.sqrt(xs.reduce((sum,x) => sum+(x-mean)**2,0)/(xs.length-1));
  return {mean,sd,min:Math.min(...xs),max:Math.max(...xs)};
}
const paired = trials.map(r => r.classifier.accuracy - r.baseline.accuracy);
const summary = {
  testedPhotos:tested.size,
  pairedAccuracyDifference:stats(paired),
  wins:paired.filter(d => d>0).length, ties:paired.filter(d => d===0).length, losses:paired.filter(d => d<0).length,
};
for (const method of ["classifier","baseline"]) {
  summary[method] = {
    accuracy:stats(trials.map(t => t[method].accuracy)), macroF1:stats(trials.map(t => t[method].macroF1)),
  };
}

const {model,test,baseline,split} = primary;
const predictions = split.test.map(({id,label},i) => {
  const row = test.predictions[i], other = baseline.predictions[i];
  if (row.id !== id || other.id !== id) throw new Error("Predictions and source photos are misaligned.");
  return {id,label, predicted:row.label, confidence:row.confidence, baseline:other.label};
});
const report = {
  dataset:{photos:samples.length,[earth ? "groups" : "authors"]:new Set(samples.map(s => s.group)).size,labels:model.labels,
    atlasSHA256:index.sha256,encoderSHA256:features.model,featuresSHA256:hash(bytes)},
  options:{...options,dimensions:DIM,seed:seeds[0]}, summary, trials,
  defaultSplit:{confusion:test.confusion, perClass:test.perClass, predictions},
};

// Quantize reported metrics only. Keep all coefficients in the importable model.
const json = JSON.stringify(report,(_,v) => typeof v === "number" ? Number(v.toFixed(8)) : v,2) + "\n";
const markdown = describe(report);
for (const [name,content] of [[key+"-benchmark.json",json],[key.toUpperCase()+"_BENCHMARK.md",markdown]]) {
  const dest = new URL("docs/"+name,root);
  if (values.check && readFileSync(dest,"utf8") !== content) {
    throw new Error(name + " differs from the measured results. Inspect changes before using --write.");
  }
  if (values.write) writeFileSync(dest,content);
}
if (values.model !== undefined) writeFileSync(values.model,JSON.stringify(model)+"\n",{flag:"wx"});
if (!values.check && !values.write) process.stdout.write(markdown);
else console.log((values.check ? "Verified" : "Saved") + " both " + key + " benchmark files for " + trials.length + " splits.");


function describe({dataset,options,summary,trials,defaultSplit}) {
  const {predictions,perClass,confusion} = defaultSplit;
  const first = trials[0], last = trials.at(-1);
  const pct = x => (x*100).toFixed(1) + "%";
  const f1 = x => x.toFixed(3);
  const pp = x => (x*100).toFixed(1);
  const aggregate = (name,method) => {
    const {accuracy:a,macroF1:f} = method;
    return [name,pct(a.mean),pp(a.sd),pct(a.min)+"–"+pct(a.max),f1(f.mean),f1(f.sd)];
  };
  const table = (header,rows) => [header,header.map(() => "---"),...rows]
    .map(row => "| " + row.join(" | ") + " |").join("\n");
  const errors = predictions.filter(p => p.label !== p.predicted).sort((a,b) => b.confidence-a.confidence);
  const mistaken = perClass.map((c,k) => ({label:c.label,
    count:confusion.reduce((n,row,j) => j === k ? n : n+row[k],0),
  })).sort((a,b) => b.count-a.count)[0];
  const tied = Math.abs(summary.pairedAccuracyDifference.mean) < 1e-8;
  const comparison = tied ? "Both methods achieved the same mean accuracy." :
    "The classifier’s mean accuracy " + (summary.pairedAccuracyDifference.mean > 0 ? "exceeded" : "trailed") +
    " the baseline by " + pp(Math.abs(summary.pairedAccuracyDifference.mean)) + " percentage points.";
  const correct = predictions.length - errors.length;

  const source = earth
    ? `The [EuroSAT subset](../static/learn/earth.jpg) has ${dataset.photos} Sentinel-2 RGB tiles across ${dataset.labels.length} classes. ${index.attribution}`
    : `The [flower subset](../static/learn/flowers.jpg) has ${dataset.photos} photos from ${dataset.authors} distinct Flickr accounts.`;
  const partition = earth
    ? `targets ${pct(options.holdout)} of each class. Rounding to whole tiles puts ${first.testCount/dataset.labels.length} of ${dataset.photos/dataset.labels.length} examples per class in the holdout`
    : `reserves ${pct(options.holdout)} of each class and keeps photographers together`;
  const limits = earth
    ? `Each source tile appears on only one side of a split. Nearby tiles may show almost identical land cover, so geographic leakage is possible. The RGB files give no tile coordinates for grouping observations by region. To measure generalisation to new locations, construct geographically disjoint splits from georeferenced data and reserve a final test region before tuning.

This study uses small RGB patches enlarged from 64 × 64 pixels. It does not measure change over time or performance on the full multispectral EuroSAT dataset.`
    : `The [contact sheet](../static/learn/flowers.jpg) is useful for diagnosing what the classifier saw. A bee fills much of the dandelion crop in row 6, column 8. A bridge dominates the tulip crop in row 15, column 9. These examples suggest inspecting crop quality and label ambiguity before changing the optimizer. They do not establish why a particular prediction was made.

This small balanced collection does not measure performance on unconstrained camera images, unseen classes or bounding boxes. The encoder’s pretraining data may overlap with the collection. A stronger deployment study would reserve an independently collected test set before making further design choices.`;

  return `# ${earth ? "Earth" : "Flower"} classification benchmark

${comparison} Across ${trials.length} splits the learned classifier averaged **${pct(summary.classifier.accuracy.mean)}** on held-out photos, with ${summary.wins} wins, ${summary.ties} ties and ${summary.losses} losses against nearest centroid. The range across splits shows why a single score can mislead.

[Measured results](${key}-benchmark.json) · [Data and photo credits](${atlas.toUpperCase()}.md) · [Classifier](../static/learn/classifier.js)

## Method

${source} Each image has one class label. Both methods use the same frozen ${options.dimensions}-component MobileNet V3 Small embeddings. All repeated runs use the committed vectors, so this experiment can run offline.

For each seed from ${first.seed} to ${last.seed}, the browser’s split function ${partition}. Both methods fit on the same ${first.trainCount} photos and predict the same ${first.testCount} held-out photos.

- **Classifier.** Fit a linear softmax layer with equal weight per class, L2 regularization and full-batch Adam. Use the final update after ${options.epochs} epochs for every split. The holdout has no role in choosing a checkpoint.
- **Baseline.** Average the normalized training embeddings for each class. Predict whichever centroid has the highest cosine similarity to the query.

## Sensitivity to the split

${table(["Method","Mean accuracy","SD (pp)","Range","Mean macro F1","SD (F1)"],[
  aggregate("Linear softmax",summary.classifier),aggregate("Nearest centroid",summary.baseline),
])}

Accuracy is the fraction of correct top predictions. Macro F1 is the arithmetic mean of the class F1 scores. SD is the sample standard deviation across splits. Accuracy SD is measured in percentage points (pp). This measures split-to-split variation. The holdouts overlap, covering ${summary.testedPhotos} distinct photos, so treating them as independent trials would exaggerate the amount of evidence.

${table(["Seed","Train accuracy","Held-out accuracy","Baseline accuracy","Held-out F1","Baseline F1"],
  trials.map(t => [t.seed,pct(t.trainAccuracy),pct(t.classifier.accuracy),pct(t.baseline.accuracy),
    f1(t.classifier.macroF1),f1(t.baseline.macroF1)]))}

## Default run · seed ${first.seed}

${correct} of ${first.testCount} held-out photos were correct. Changing just one prediction changes accuracy by ${pp(1/first.testCount)} percentage points. Rows show the source label. Columns show the classifier’s prediction.

${table(["Actual / predicted",...dataset.labels,"Precision","Recall","F1"],
  perClass.map((c,i) => [c.label,...confusion[i],pct(c.precision),pct(c.recall),f1(c.f1)]))}

### Inspect the misses

${mistaken.count} of the ${errors.length} errors were predictions of **${mistaken.label}**. ${earth ? "Find each missed tile on the [contact sheet](../static/learn/earth.jpg) using the row and column numbers below, starting at 1." : "The table links each error to its credited source."} Scores are softmax outputs and have not been calibrated.

${table([earth ? "Tile (row, column)" : "Source photo","Label","Prediction","Top score","Baseline"],errors.map(e => {
  const tile = index.samples.findIndex(s => s.id === e.id);
  const ref = earth ? e.id + " (" + (1+Math.floor(tile/index.columns)) + ", " + (tile%index.columns+1) + ")"
    : "["+e.id.slice(7)+"]("+index.samples[tile].url+")";
  return [ref,e.label,e.predicted,pct(e.confidence),e.baseline];
}))}

${limits}

## Reproduce or export

Use Node.js 22 or newer at the repository root. The first command recomputes this report in memory. The second checks both committed result files. The third saves the default split’s trained weights to a new file for import in the app.

\`\`\`sh
node scripts/train-flowers.mjs${flag}
node scripts/train-flowers.mjs${flag} --check
node scripts/train-flowers.mjs${flag} --model ${atlas}-model.json
\`\`\`

To regenerate the vectors from the credited photos, install project dependencies and run \`PLAYWRIGHT_CHROME=1 node scripts/build-embeddings.mjs${flag}\` with Chrome available. This stage downloads the pinned encoder and runtime. Device and runtime differences may affect feature values. After reviewing any input or training changes, use \`node scripts/train-flowers.mjs${flag} --write\` to refresh the measured report and JSON. The exported model contains class names and the learned layer. It requires the same encoder to process new pictures.
`;
}
