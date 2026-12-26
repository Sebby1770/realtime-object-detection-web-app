// Generate real MobileNet vectors using exactly the browser inference path.
// Only the local, attributed training atlas is opened. Weights are verified
// against the same pinned bytes as the offline installer.
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { EMBEDDER, TASKS_VERSION } from "../static/offline-assets.js";

const root = new URL("../",import.meta.url);
const folder = new URL("static/learn/",root);
const name = process.argv.includes("--earth") ? "earth" : "flowers";
const image = "static/learn/" + name + ".jpg";
const atlas = JSON.parse(await readFile(new URL(name+".json",folder)));
const jpg = await readFile(new URL(name+".jpg",folder));
const hash = createHash("sha256").update(jpg).digest("hex");
if (hash !== atlas.sha256) throw new Error("Rebuild the image atlas before computing features.");
const server = createServer(async (req,res) => {
  if (req.url === "/") return res.writeHead(200,{"Content-Type":"text/html"}).end("<!doctype html><title>Extract features</title>");
  const path = req.url.slice(1);
  if (/^static\/[a-z0-9_/-]+\.js$/.test(path) || path === image) {
    try {
      const bytes = await readFile(new URL(path,root));
      return res.writeHead(200,{"Content-Type":path.endsWith(".jpg") ? "image/jpeg" : "text/javascript"}).end(bytes);
    } catch { /* Not in the local workspace. */ }
  }
  res.writeHead(404).end();
});
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
let browser;
try {
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? {channel:"chrome"} : {});
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port + "/");
  const features = await page.evaluate(async ({size,columns,samples,image}) => {
    const {createEncoder, square, DIM, ENCODER} = await import("./static/learn/encoder.js");
    const atlas = new Image();
    atlas.src = image;
    await atlas.decode();
    if (atlas.width !== columns*size || atlas.height !== Math.ceil(samples.length/columns)*size) {
      throw new Error("Atlas dimensions do not match.");
    }
    const model = await createEncoder();
    try {
      const vectors = samples.map(({id},i) => {
        const input = square(atlas,{x:i%columns*size, y:Math.floor(i/columns)*size, width:size,height:size});
        const values = model.encode(input);
        const bytes = new DataView(new ArrayBuffer(DIM*4));
        values.forEach((x,k) => bytes.setFloat32(k*4,x,true));
        return [id,btoa(String.fromCharCode(...new Uint8Array(bytes.buffer)))];
      });
      return {encoder:ENCODER, dimensions:DIM, vectors};
    } finally { model.close(); }
  },{...atlas,image});
  const file = {atlas:hash, version:TASKS_VERSION, model:EMBEDDER.sha256, ...features};
  await writeFile(new URL(name === "earth" ? "earth-vectors.json" : "vectors.json",folder), JSON.stringify(file)+"\n");
  console.log(`Embedded ${file.vectors.length} photographs · ${file.dimensions} dimensions · ${file.encoder}`);
} finally {
  await browser?.close();
  server.close();
}
