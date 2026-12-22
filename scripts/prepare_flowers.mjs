// Build the small, credited training subset. See docs/FLOWERS.md.
// Node 22+, tar and FFmpeg. Pass a cached .tgz or let curl download it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = "https://storage.googleapis.com/download.tensorflow.org/example_images/flower_photos.tgz";
const checksum = "4c54ace7911aaffe13a365c34f650e71dd5bf1be0a58b464e5a7183e3e595d9c";
const license = "https://creativecommons.org/licenses/by/2.0/";
const seed = "rtd-flowers-v1";
const labels = {daisy:"daisy", dandelion:"dandelion", roses:"rose", sunflowers:"sunflower", tulips:"tulip"};
const size = 224, columns = 10, perClass = 30;
const sha256 = input => createHash("sha256").update(input).digest("hex");

async function unpack(folder, archive) {
  if (!archive) {
    archive = join(folder, "flower_photos.tgz");
    execFileSync("curl", ["--fail", "--location", "--retry", "3", source, "--output", archive]);
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest("hex") !== checksum) throw new Error("Unexpected TensorFlow archive. Check its source and license.");
  execFileSync("tar", ["-xzf", archive, "-C", folder]);
  return join(folder, "flower_photos");
}

function select(credits) {
  if (!credits.includes(license)) throw new Error("Expected a CC BY 2.0 notice.");
  const photos = [];
  for (const line of credits.split("\n")) {
    // Require both a named author and a photo-specific URL. Skip incomplete entries.
    const match = line.match(/^(\w+)\/(\d+)_([a-zA-Z0-9_]+\.jpg) CC-BY by (.+) - (https:\/\/www\.flickr\.com\/photos\/([\w.@-]+)\/\2\/)$/);
    if (!match) continue;
    const [, dir, id, suffix, author, url, account] = match;
    const path = dir + "/" + id + "_" + suffix;
    const sample = {id:"flower-" + id, group:account.toLowerCase(), label:labels[dir], author, url};
    photos.push({path, sample, rank:sha256(seed + "/" + path)});
  }
  // Resolve cross-class overlap in a fixed class order, before seeing predictions.
  photos.sort((a,b) => Buffer.compare(Buffer.from(a.rank), Buffer.from(b.rank)));
  const ids = new Set(), authors = new Set(), accounts = new Set();
  const selected = [];
  for (const label of Object.values(labels)) {
    let count = 0;
    for (const photo of photos) {
      const {sample} = photo;
      if (sample.label !== label) continue;
      const name = sample.author.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
      if (ids.has(sample.id) || accounts.has(sample.group) || authors.has(name)) continue;
      ids.add(sample.id);
      accounts.add(sample.group);
      authors.add(name);
      selected.push(photo);
      if (++count === perClass) break;
    }
    if (count !== perClass) throw new Error("Insufficient distinct credited examples of " + label);
  }
  return selected;
}

// Decode tiles independently. This avoids carrying over a prior JPEG's size or
// colour space, and 224 px boundaries coincide with JPEG block boundaries.
function pack(folder, photos) {
  const width = size * columns;
  const height = size * Math.ceil(photos.length / columns);
  const rgb = Buffer.alloc(width * height * 3);
  const ffmpeg = args => ["-loglevel", "error", "-nostdin", "-fflags", "+bitexact", ...args];
  photos.forEach(({path}, index) => {
    const image = execFileSync("ffmpeg", ffmpeg([
      "-i", join(folder, path), "-vf",
      "crop='min(iw,ih)':'min(iw,ih)':exact=1,scale=" + size + ":" + size + ":flags=lanczos+accurate_rnd+bitexact",
      "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1",
    ]));
    if (image.length !== size * size * 3) throw new Error("Unexpected tile length for " + path);
    const x = index % columns * size, y = Math.floor(index / columns) * size;
    for (let row = 0; row < size; row++) {
      image.copy(rgb, ((y + row) * width + x) * 3, row * size * 3, (row + 1) * size * 3);
    }
  });
  return execFileSync("ffmpeg", ffmpeg([
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-video_size", width + "x" + height, "-i", "pipe:0",
    "-frames:v", "1", "-threads", "1", "-flags", "+bitexact", "-pix_fmt", "yuvj420p",
    "-q:v", "3", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1",
  ]), {input:rgb, maxBuffer:rgb.length});
}

const temp = mkdtempSync(join(tmpdir(), "rtd-flowers-"));
try {
  const folder = await unpack(temp, process.argv[2]);
  const photos = select(readFileSync(join(folder, "LICENSE.txt"), "utf8"));
  const samples = photos.map(p => p.sample);
  const atlas = pack(folder, photos);
  const dir = join(root, "static", "learn");
  mkdirSync(dir, {recursive:true});
  const metadata = {size, columns, license, source, seed, sha256:sha256(atlas), samples};
  writeFileSync(join(dir, "flowers.jpg"), atlas);
  writeFileSync(join(dir, "flowers.json"), JSON.stringify(metadata, null, 2) + "\n");
  writeFileSync(join(root, "docs", "FLOWERS.md"), documentation(metadata));
  console.log(samples.length + " photos, " + atlas.length + " bytes. SHA-256 " + metadata.sha256);
} finally {
  rmSync(temp, {recursive:true, force:true});
}

function documentation({samples, sha256:atlasHash}) {
  const rows = samples.map(({author,label,url}, i) => {
    const text = author.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
      .replaceAll("|","&#124;").replaceAll("[","&#91;").replaceAll("]","&#93;");
    const pos = (Math.floor(i / columns) + 1) + ", " + (i % columns + 1);
    return "| " + pos + " | " + label + " | " + text + " | [Photo " + url.split("/").at(-2) + "](" + url + ") |";
  });
  return `# Flower photographs and preparation

This teaching subset contains ${samples.length} photos from the TensorFlow Team’s [Flowers dataset](https://www.tensorflow.org/datasets/catalog/tf_flowers) (2019). The [TensorFlow tutorial](https://www.tensorflow.org/tutorials/load_data/images) links to the [original archive](${source}). Its \`LICENSE.txt\` supplies the photographer names and Flickr photo URLs below.

**Every photograph is licensed under [Creative Commons Attribution 2.0 Generic](${license}).** Each original was centre-cropped, resized to ${size} × ${size} pixels and combined with the other images into a single JPEG. The original photographers retain their rights. Include these credits, the licence link and a description of any further changes when reusing the pictures.

[View the contact sheet](../static/learn/flowers.jpg) · [Download the machine-readable index](../static/learn/flowers.json)

## Sampling

We require a named author, a CC BY credit and a matching photo-specific link. We order eligible photos by SHA-256 of \`${seed}/<relative path>\`, using the exact filename and subdirectory from the archive. We take the first ${perClass} eligible examples in each class, in the order ${Object.values(labels).join(", ")}. We skip previously used Flickr photo IDs, account names and normalized author names across the entire subset.

The resulting ${samples.length} distinct Flickr accounts help avoid putting one photographer’s work on both sides of the split. Different accounts may belong to the same person. Cropping can remove identifying features. The subset is small and class-balanced, so its results describe this exercise only. Neither predictions nor test scores determine which photos are included.

## Rebuild

Use Node.js 22 or newer, tar, FFmpeg and curl. Run from the repository root.

\`\`\`sh
node scripts/prepare_flowers.mjs
\`\`\`

To reuse an existing download, pass the archive path as the first argument. The script checks the full archive before extracting it into a temporary directory. It regenerates the contact sheet, JSON index and this document. The published sheet was encoded with FFmpeg 9.0.2. Encoder versions can produce different bytes. Rebuild the associated embeddings and offline manifest when updating the data.

| File | SHA-256 |
|---|---|
| \`flower_photos.tgz\` | \`${checksum}\` |
| \`flowers.jpg\` | \`${atlasHash}\` |

## Photo credits

Rows and columns start at 1 in the upper left of the contact sheet. The JSON index lists the same photos from left to right, then top to bottom. All photos below use [CC BY 2.0](${license}).

| Row, column | Class | Photographer | Original |
|---|---|---|---|
${rows.join("\n")}
`;
}
