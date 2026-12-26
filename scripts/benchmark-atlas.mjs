// Measure the app's actual retrieval code against both committed collections.
// Requests are fulfilled from the checkout. The browser never needs a server.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { ENCODER } from "../static/learn/features.js";

const {values} = parseArgs({options:{check:{type:"boolean"}, write:{type:"boolean"}}});
if (values.check && values.write) throw new Error("Choose either --check or --write.");
const root = new URL("../",import.meta.url);
const read = path => readFileSync(new URL(path,root));
const sha256 = path => createHash("sha256").update(read(path)).digest("hex");
const sets = ["flowers","earth"];
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? {channel:"chrome"} : {});
const report = {encoder:ENCODER,feedbackDepth:5};
try {
  const page = await browser.newPage();
  await page.route("**/*",route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({contentType:"text/html",body:"<!doctype html><title>Image Atlas</title>"});
    const extension = pathname.match(/^\/static\/[a-z0-9_/-]+\.(js|jpg|json)$/)?.[1];
    const contentType = {js:"text/javascript",jpg:"image/jpeg",json:"application/json"}[extension];
    if (!contentType) return route.abort();
    return route.fulfill({contentType,body:read(pathname.slice(1))});
  });
  await page.goto("http://127.0.0.1/");
  for (const name of sets) {
    const rows = await page.evaluate(measure,{name,depth:report.feedbackDepth});
    report[name] = {
      atlasSHA256:sha256("static/learn/"+name+".jpg"),
      vectorsSHA256:sha256("static/learn/"+(name === "flowers" ? "vectors" : "earth-vectors")+".json"),
      ...summarize(rows),
    };
  }
} finally {
  await browser.close();
}
const json = JSON.stringify(report,(_,v) => typeof v === "number" ? Number(v.toFixed(8)) : v,2)+"\n";
const markdown = describe(report);
for (const [file,content] of [["atlas-benchmark.json",json],["ATLAS_BENCHMARK.md",markdown]]) {
  const path = new URL("docs/"+file,root);
  if (values.check && readFileSync(path,"utf8") !== content) {
    throw new Error(file+" changed. Inspect the data and browser before regenerating with --write.");
  }
  if (values.write) writeFileSync(path,content);
}
if (!values.check && !values.write) process.stdout.write(markdown);
else console.log((values.check ? "Verified" : "Wrote")+" both Atlas reports for "+
  sets.reduce((n,name) => n+report[name].queries,0)+" queries.");

// This function runs in the browser so JPEG decoding, crops, embeddings and
// the palette algorithm follow the same path as an interactive search.
async function measure({name,depth}) {
  const {loadCollection} = await import("./static/learn/data.js");
  const {createIndex,palette} = await import("./static/atlas/retrieval.js");
  const {shareURL} = await import("./static/atlas/session.js");
  const base = "https://sebby1770.github.io/realtime-object-detection-web-app/";
  const samples = await loadCollection(name,new AbortController().signal);
  for (const sample of samples) {
    const image = sample.image();
    sample.palette = palette(image.getContext("2d").getImageData(0,0,image.width,image.height).data);
  }
  const {query} = createIndex(samples);
  return samples.map(anchor => {
    const relevant = sample => sample.label === anchor.label;
    const semantic = query({anchor});
    const revealed = semantic.slice(0,depth).map(r => r.sample);
    const positive = revealed.filter(relevant), negative = revealed.filter(s => !relevant(s));
    const unmarked = semantic.slice(depth);
    const refined = query({anchor,positive,negative});
    // Both rankings must contain exactly the same unseen items.
    const remaining = new Set(unmarked.map(r => r.sample.id));
    for (const {sample} of refined) {
      if (!remaining.delete(sample.id)) throw new Error("Repeated or revealed candidate.");
    }
    if (remaining.size || semantic.length !== samples.length-1 ||
        semantic.some(r => r.sample.id === anchor.id)) throw new Error("Invalid candidate pool.");

    function metrics(ranking) {
      let hits = 0, total = 0, top = 0;
      ranking.forEach(({sample},i) => {
        if (!relevant(sample)) return;
        if (i < 5) top++;
        hits++;
        total += hits/(i+1);
      });
      if (!hits || ranking.length < 5) throw new Error("Too few examples to score the full ranking.");
      return {p5:top/5,hit5:Number(top>0),ap:total/hits,chance:hits/ranking.length};
    }
    return {
      id:anchor.id,label:anchor.label,
      originalURL:shareURL(base,name,samples,{anchor,positive:[],negative:[],color:0}),
      feedbackURL:shareURL(base,name,samples,{anchor,positive,negative,color:0}),
      color:metrics(query({anchor,color:1})), balanced:metrics(query({anchor,color:.5})),
      semantic:metrics(semantic), unchanged:metrics(unmarked), feedback:metrics(refined),
    };
  });
}

function summarize(rows) {
  const average = (subset,method,metric) => subset.reduce((n,r) => n+r[method][metric],0)/subset.length;
  function stats(subset) {
    const scores = {};
    for (const method of ["color","balanced","semantic","unchanged","feedback"]) {
      scores[method] = {
        precisionAt5:average(subset,method,"p5"),
        hitRateAt5:average(subset,method,"hit5"),
        meanAveragePrecision:average(subset,method,"ap"),
      };
    }
    return scores;
  }
  const hits = result => Math.round(result.p5*5);
  const delta = row => hits(row.feedback)-hits(row.unchanged);
  const changed = rows.filter(r => delta(r) !== 0 && r.semantic.p5 > 0 && r.semantic.p5 < 1)
    .sort((a,b) => delta(b)-delta(a));
  const changes = {
    improved:rows.filter(r => delta(r)>0).length,
    tied:rows.filter(r => delta(r)===0).length,
    worsened:rows.filter(r => delta(r)<0).length,
  };
  const labels = [...new Set(rows.map(row => row.label))].sort();
  return {
    queries:rows.length, randomPrecisionAt5:average(rows,"semantic","chance"),
    remainingRandomPrecisionAt5:average(rows,"unchanged","chance"),
    ...stats(rows), changes,
    examples:[changed[0],changed.at(-1)].map(row => ({
      id:row.id,label:row.label,originalURL:row.originalURL,feedbackURL:row.feedbackURL,
      relevantShown:hits(row.semantic),before:hits(row.unchanged),after:hits(row.feedback),
    })),
    classes:labels.map(label => {
      const selected = rows.filter(r => r.label === label);
      return {label,queries:selected.length,...stats(selected)};
    }),
    feedbackHits:rows.map(r => ({
      id:r.id,relevantShown:hits(r.semantic),
      before:hits(r.unchanged),after:hits(r.feedback),
    })),
  };
}

function describe(results) {
  const pct = value => (100*value).toFixed(1)+"%";
  const table = (header,rows) => [header,header.map(() => "---"),...rows]
    .map(row => "| "+row.join(" | ")+" |").join("\n");
  function collection(name) {
    const data = results[name];
    const metric = (title,method) => {
      const row = data[method];
      return [title,pct(row.precisionAt5),pct(row.hitRateAt5),row.meanAveragePrecision.toFixed(3)];
    };
    const header = ["Ranking","Precision@5","Hit rate@5","mAP"];
    const {improved,tied,worsened} = data.changes;
    return [
      "## "+(name === "earth" ? "Earth" : "Flowers"),
      data.queries+" queries across "+data.classes.length+" classes. Each query searches "+
        (data.queries-1)+" candidates. A random ordering has expected precision@5 of "+pct(data.randomPrecisionAt5)+".",
      table(header,[metric("Colour only","color"),metric("Equal blend","balanced"),metric("MobileNet","semantic")]),
      "### One round of feedback",
      "After removing the five marked results, "+(data.queries-6)+" candidates remain per query. "+
        "Both rankings use the same remaining images. Expected random precision@5 is now "+
        pct(data.remainingRandomPrecisionAt5)+".",
      table(header,[metric("Original vector","unchanged"),metric("Feedback vector","feedback")]),
      "The number of relevant images in the next five rose for **"+improved+"** queries, "+
        "stayed the same for **"+tied+"** and fell for **"+worsened+"**.",
      "### Replay two searches",
      "These examples show the largest gain and loss among queries that received both kinds of feedback. "+
        "The first link shows the five results the simulated reviewer marked. The second opens the adjusted search. "+
        "Compare its matches with positions 6–10 of the original search.",
      table(["Query","Matches in first five","Next five without feedback","Next five with feedback"],data.examples.map(row =>
        ["["+row.label+"]("+row.originalURL+")",row.relevantShown,row.before,"["+row.after+"]("+row.feedbackURL+")"])),
      "### Precision@5 by query class",
      table(["Class","Queries","Colour","MobileNet","Remaining","With feedback"],data.classes.map(c =>
        [c.label,c.queries,...[c.color,c.semantic,c.unchanged,c.feedback].map(s => pct(s.precisionAt5))])),
    ].join("\n\n");
  }
  return [
    "# Image Atlas retrieval benchmark",
    "How often does an image search return the same class of object or landscape? "+
      "Every image takes a turn as the query. We search the rest of its own collection and count a match when the stored class agrees.",
    "[Raw metrics and individual feedback counts](atlas-benchmark.json) · [Search algorithm](../static/atlas/retrieval.js) · "+
      "[Flower credits](FLOWERS.md) · [Earth credits](EARTH.md)",
    collection("flowers"),collection("earth"),
    "## Method",
    "1. Exclude the query image by ID. Compare cosine similarity of frozen MobileNet V3 Small embeddings, "+
      "colour histogram affinity and the equal-weight average of the two scores. The colour vector uses the square roots of 125 soft RGB bin frequencies. "+
      "Labels play no role in the initial ranking. Exact ties use the image ID.\n"+
    "2. Simulate a reviewer who sees the first five MobileNet matches and marks every same-class image as relevant and the rest as irrelevant. "+
      "Build a new query by adding the mean relevant vector to the original vector and subtracting half the mean irrelevant vector. "+
      "Omit a term if that group is empty. Normalise the result.\n"+
    "3. Exclude all five reviewed images from both rankings. Compare the original and adjusted MobileNet vectors on the remaining candidates. "+
      "Use the remaining baseline for this comparison because the original top five have been removed.",
    "**Precision@5** averages the proportion of relevant images among the first five. **Hit rate@5** measures how many queries return at least one relevant image in those five. "+
      "**Mean average precision (mAP)** averages the precision at every relevant rank for each query, then averages across queries. "+
      "Expected random precision is the mean fraction of relevant candidates in each search pool.",
    "## Limits",
    "Class labels are a rough proxy for visual intent. A user looking for a colour or texture may prefer matches from a different class. "+
      "The simulated reviewer has perfect label knowledge for the five revealed results. People can disagree. "+
      "Queries reuse images across searches, so the results are descriptive and dependent. Nearby satellite tiles may share terrain. "+
      "Pretraining overlap is unknown. These scores describe retrieval within these two collections and do not measure accuracy on new data.",
    "## Reproduce",
    "Use Node.js 22 or newer and the installed Chrome browser. Run from the project root. After installing dependencies, the benchmark uses only local assets.",
    "```sh\nnpm ci --ignore-scripts\nPLAYWRIGHT_CHROME=1 node scripts/benchmark-atlas.mjs --check\n```",
    "Omit `--check` to print a fresh report. Differences in JPEG decoding across browsers can move close colour matches. "+
      "After reviewing any changes, use `--write` to refresh both reports.",
  ].join("\n\n")+"\n";
}
