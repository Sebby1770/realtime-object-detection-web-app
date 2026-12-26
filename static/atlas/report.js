import { csvCell } from "../analytics.js";
import { downloadBlob,fileStamp } from "../core/dom.js";
import { isDemo } from "./session.js";

export const credits = name => name === "earth" ? "Earth · EuroSAT" : "Flowers · CC BY 2.0";
export const creditURL = name => "https://github.com/Sebby1770/realtime-object-detection-web-app/blob/main/docs/" +
  (name === "earth" ? "EARTH.md" : "FLOWERS.md");

export function rankingsCSV(name,{state,ranked}) {
  const {anchor,positive,negative,color} = state;
  const rows = [["role","rank","label_or_filename","similarity","feature_similarity","colour_similarity",
    "colour_weight","dataset_id","credit","source"]];
  function row(sample,role,index,entry) {
    const builtIn = isDemo(name) && (sample.author || sample.file);
    rows.push([role,index,sample.label,entry?.score,entry?.semantic,entry?.color,color,
      builtIn ? sample.id : null,sample.author || (builtIn && name === "earth" ? "EuroSAT · Sentinel-2" : ""),
      sample.url || (builtIn ? creditURL(name) : "")]);
  }
  row(anchor,"reference");
  for (const sample of positive) row(sample,"positive");
  for (const sample of negative) row(sample,"negative");
  ranked.forEach((entry,i) => row(entry.sample,"result",i+1,entry));
  function cell(value) {
    if (typeof value === "number") return String(value);
    return csvCell(/^(?:[\t\r\n]|[\s\p{Cf}\p{Cc}]*[=+@\-＝＋＠－])/u.test(value) ? "'"+value : value);
  }
  return rows.map(record => record.map(cell).join(",")).join("\r\n")+"\r\n";
}

export function saveSheet(name,{state,ranked}) {
  const canvas = document.createElement("canvas");
  canvas.width = 1540;
  const entries = [{sample:state.anchor},...ranked.slice(0,11)];
  canvas.height = 222 + 315*Math.ceil(entries.length/6);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#101316";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  function text(value,x,y,size,color,maxWidth=1440) {
    ctx.fillStyle = color;
    ctx.font = "550 "+size+"px system-ui";
    const clean = value.replace(/[\p{Cc}\p{Cf}]/gu," ").slice(0,140);
    let visible = clean;
    while (ctx.measureText(visible).width > maxWidth-20) visible = visible.slice(0,-1);
    ctx.fillText(visible === clean ? visible : visible+"…",x,y);
  }
  const colour = Math.round(state.color*100);
  text("Image Atlas",44,60,36,"#c5fa75");
  text((100-colour)+"% features   /   "+colour+"% colour     ·     "+state.positive.length+
    " positive, "+state.negative.length+" negative     ·     Cosine similarity",44,102,21,"#bec7d2");
  entries.forEach(({sample,score},i) => {
    const x = 44 + i%6*246, y = 142 + Math.floor(i/6)*315;
    if (!i) {
      ctx.strokeStyle = "#c5fa75";
      ctx.lineWidth = 4;
      ctx.strokeRect(x-5,y-5,234,234);
    }
    ctx.drawImage(sample.image(),x,y,224,224);
    text(sample.label,x,y+256,20,"#fff",224);
    text(i ? "#"+i+"    "+score.toFixed(3) : "REFERENCE",x,y+281,17,i ? "#bbc3d0" : "#c5fa75",224);
    if (sample.author) text("© "+sample.author,x,y+301,14,"#bbc3d0",224);
  });
  const note = !isDemo(name) ? "Local collection" : name === "earth" ?
    "Contains modified Copernicus Sentinel data · EuroSAT" : "Flower photos · CC BY 2.0 · Cropped and resized · See photographer credits below";
  text(note,44,canvas.height-53,18,"#bbc3d0");
  text(isDemo(name) ? creditURL(name) : "Realtime Detection · Image Atlas",44,canvas.height-23,18,"#bbc3d0");
  return new Promise((resolve,reject) => canvas.toBlob(blob => {
    if (!blob) return reject(new Error("Could not create a contact sheet."));
    downloadBlob(blob,"image-atlas-"+fileStamp()+".png");
    resolve();
  },"image/png"));
}
