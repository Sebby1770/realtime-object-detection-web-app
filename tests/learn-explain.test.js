import assert from "node:assert/strict";
import test from "node:test";
import { explainImage } from "../static/learn/explain.js";

const model = {labels:["A","B"], dimensions:2, weights:[[2,0],[0,2]], bias:[0,0]};

// Minimal in-memory canvas exercising actual masking and overlay pixels.
function canvas() {
  const pixels = new Uint8ClampedArray(224*224*4);
  const context = {
    drawImage(other) { pixels.set(other.pixels); },
    getImageData() { return {data:pixels.slice()}; },
    putImageData(image) { pixels.set(image.data); },
    fillRect(x,y,w,h) {
      const color = this.fillStyle.match(/\d+/g).map(Number);
      assert.deepEqual(color,[128,75,100]);
      for (let j = y; j < y+h; j++) {
        for (let i = x; i < x+w; i++) pixels.set(color,4*(j*224+i));
      }
    },
  };
  return {pixels, width:224, height:224, ownerDocument:{createElement:canvas}, getContext:() => context};
}

function checkerboard() {
  const image = canvas();
  for (let i = 0; i < 224*224; i++) image.pixels.set([255*(i%2),75,100,255],4*i);
  return image;
}

test("occlusion covers every pixel once and scores the same target even when the winning label changes", async () => {
  const image = checkerboard(), before = image.pixels.slice();
  const masked = new Uint8Array(224*224);
  let calls = 0, progress = 0;
  const encoder = {encode({pixels}) {
    if (calls++ === 0) assert.deepEqual(pixels,before);
    for (let i = 0; i < masked.length; i++) if (pixels[i*4] === 128) masked[i]++;
    if (pixels[0] === 128) return [1,0];
    if (pixels.at(-4) === 128) return [0,1];
    return [.8,.6];
  }};
  const {overlay,cells,maxDrop} = await explainImage({
    image, model, encoder, label:"B",
    async onProgress(n,total) {
      assert.equal(total,36);
      await Promise.resolve();
      assert.equal(n,++progress);
    },
  });
  assert.equal(calls,37);
  assert.equal(progress,36);
  assert.ok(masked.every(n => n === 1));
  assert.deepEqual(image.pixels,before);
  assert.equal(cells.length,36);
  const original = 1/(1+Math.exp(.4));
  assert.ok(Math.abs(cells[0] - (original-1/(1+Math.exp(2)))) < 1e-12);
  assert.ok(Math.abs(cells[35] - (original-1/(1+Math.exp(-2)))) < 1e-12);
  assert.ok(cells.slice(1,-1).every(v => v === 0));
  assert.equal(maxDrop,cells[0]);
  assert.equal(overlay.width,224);
  assert.equal(overlay.height,224);
  assert.ok(overlay.pixels[0] > 140 && overlay.pixels[1] > 140);
  assert.ok(overlay.pixels.at(-4) < 130 && overlay.pixels.at(-3) < 60);
});

test("an increase in the target score never creates a positive hotspot", async () => {
  const image = checkerboard();
  let calls = 0;
  const encoder = {encode:() => calls++ === 0 ? [1,0] : [0,1]};
  const {overlay,cells,maxDrop} = await explainImage({image,model,encoder,label:"B"});
  assert.equal(maxDrop,0);
  assert.ok(cells.every(v => v < 0));
  assert.equal(overlay.pixels[1],overlay.pixels.at(-3));
  assert.ok(overlay.pixels[1] < 60);
});

test("cancellation between masks prevents further passes and never publishes a partial map", async () => {
  const controller = new AbortController();
  let calls = 0;
  const args = {
    image:checkerboard(), model, label:"A", signal:controller.signal,
    encoder:{encode() { calls++; return [1,1]; }},
    onProgress(n) { if (n === 3) controller.abort(); },
  };
  await assert.rejects(explainImage(args), {name:"AbortError"});
  assert.equal(calls,4);
  await assert.rejects(explainImage(args), {name:"AbortError"});
  assert.equal(calls,4);
});

test("explanations require the encoder crop and a known class", async () => {
  await assert.rejects(explainImage({image:canvas(),model,label:"C"}),/class/);
  await assert.rejects(explainImage({image:{width:1,height:224},model,label:"A"}),/224/);
});
