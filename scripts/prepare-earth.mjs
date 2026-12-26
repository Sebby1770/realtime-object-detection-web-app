// Rebuild the Earth teaching set from the official RGB archive. See docs/EARTH.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const folder = new URL("../static/learn/",import.meta.url);
const source = "https://zenodo.org/records/7711810/files/EuroSAT_RGB.zip";
const archiveSHA256 = "b4f5b234ecb7d7ff9c6cddb046543b4717c53fd6e9815be6c0e80cc614f51b90";
const license = "https://github.com/phelber/EuroSAT/blob/master/LICENSE";
const attribution = "Contains modified Copernicus Sentinel data (EuroSAT, published 2018).";
const seed = "rtd-eurosat-v1";
const size = 224, columns = 12, perClass = 24;
const labels = {
  AnnualCrop:"annual crop", Forest:"forest", HerbaceousVegetation:"herbaceous vegetation",
  Highway:"highway", Industrial:"industrial", Pasture:"pasture", PermanentCrop:"permanent crop",
  Residential:"residential", River:"river", SeaLake:"sea or lake",
};
const sha256 = data => createHash("sha256").update(data).digest("hex");

async function archiveAt(temp) {
  const file = process.argv[2] ? resolve(process.argv[2]) : join(temp, "EuroSAT_RGB.zip");
  if (!process.argv[2]) {
    execFileSync("curl", ["--fail", "--location", "--retry", "3", source, "--output", file]);
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex") !== archiveSHA256) throw new Error("Unexpected EuroSAT archive. Check the release and licence.");
  return file;
}

function select(archive) {
  const files = execFileSync("unzip", ["-Z1",archive], {encoding:"utf8",maxBuffer:4_000_000}).split(/\r?\n/);
  return Object.entries(labels).flatMap(([name,label]) => {
    const pattern = new RegExp("^EuroSAT_RGB/"+name+"/"+name+"_(\\d+)\\.jpg$");
    const ranked = files.filter(file => pattern.test(file))
      .map(file => ({file,key:sha256(seed+"/"+file)}))
      .sort((a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    if (ranked.length < perClass) throw new Error("Missing EuroSAT class " + name);
    return ranked.slice(0,perClass).map(({file}) => {
      const id = "earth-" + name + "-" + file.match(pattern)[1];
      return {id,group:id,label,file};
    });
  });
}

function pack(archive,samples,temp) {
  execFileSync("unzip",["-q",archive,...samples.map(s => s.file),"-d",temp]);
  const tiles = samples.map(s => readFileSync(join(temp,s.file)));
  if (new Set(tiles.map(sha256)).size !== tiles.length) throw new Error("Duplicate RGB files.");
  // Resample each tile separately before joining, with full-resolution chroma.
  const layout = columns+"x"+Math.ceil(tiles.length/columns);
  const filter = "scale="+size+":"+size+":flags=bilinear+accurate_rnd+bitexact,format=yuvj444p,tile="+layout;
  return execFileSync("ffmpeg",[
    "-loglevel","error","-nostdin","-fflags","+bitexact","-threads","1","-f","image2pipe","-c:v","mjpeg","-i","pipe:0",
    "-vf",filter,"-frames:v","1","-threads","1","-flags","+bitexact","-q:v","2","-c:v","mjpeg","-f","image2pipe","pipe:1",
  ], {input:Buffer.concat(tiles),maxBuffer:10_000_000});
}

const temp = mkdtempSync(join(tmpdir(),"rtd-eurosat-"));
try {
  const archive = await archiveAt(temp);
  const samples = select(archive);
  const atlas = pack(archive,samples,temp);
  const notice = readFileSync(new URL("earth-license.txt",folder),"utf8").replaceAll("\r\n","\n");
  if (sha256(notice) !== "73b8c5d100ff46a84845702b9e78d76ddb1effaacdb386b91dc07061c6123362") {
    throw new Error("Include the EuroSAT licence notice.");
  }
  const index = {size,columns,license,notice,attribution,source,archiveSHA256,seed,sha256:sha256(atlas),samples};
  writeFileSync(new URL("earth.jpg",folder),atlas);
  writeFileSync(new URL("earth.json",folder),JSON.stringify(index,null,2)+"\n");
  console.log(samples.length+" tiles, "+atlas.length+" bytes. SHA-256 "+index.sha256);
} finally {
  rmSync(temp,{recursive:true,force:true});
}
