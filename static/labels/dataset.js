// A small ZIP32 writer for in-browser dataset downloads. All paths are generated
// here. Store entries uncompressed so the final Blob can reuse the JPEG blobs.
const encoder = new TextEncoder();
const MiB = 1024 * 1024;
const maxArchive = 256 * MiB;
const crcTable = Uint32Array.from({length:256}, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function archive() {
  const files = [], directory = [];
  let offset = 0, directoryBytes = 0;
  const end = new DataView(new ArrayBuffer(22));

  function add(path, bytes, content = bytes) {
    const name = encoder.encode(path);
    const size = bytes.byteLength;
    const local = new DataView(new ArrayBuffer(30));
    const central = new DataView(new ArrayBuffer(46));
    const next = offset + local.byteLength + name.length + size;
    directoryBytes += central.byteLength + name.length;
    if (next + directoryBytes + end.byteLength > maxArchive) {
      throw new RangeError("ZIP exceeds 256 MiB. Export fewer images or choose labels only.");
    }

    // Little-endian local record, method 0 (store), fixed DOS date 1980-01-01.
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8
    local.setUint16(12, 33, true);
    local.setUint32(14, crc32(bytes), true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    files.push(local, name, content);

    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    // Fields from version-needed through extra-field length are identical.
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6);
    central.setUint32(42, offset, true);
    directory.push(central, name);
    offset = next;
  }

  function finish() {
    end.setUint32(0, 0x06054b50, true);
    const count = directory.length / 2;
    end.setUint16(8, count, true);
    end.setUint16(10, count, true);
    end.setUint32(12, directoryBytes, true);
    end.setUint32(16, offset, true);
    return new Blob([...files, ...directory, end], {type:"application/zip"});
  }
  return {add, text:(path, value) => add(path, encoder.encode(value)), finish};
}

function clipped(box, width, height) {
  const {x, y, width:w, height:h} = box || {};
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) throw new Error("Invalid annotation box.");
  // Some detectors return boxes extending a fraction beyond the last pixel.
  const left = Math.max(0, x), top = Math.max(0, y);
  const bw = Math.min(width, x + w) - left;
  const bh = Math.min(height, y + h) - top;
  if (!(bw > 0 && bh > 0)) throw new Error("Annotation falls outside the image.");
  return [left, top, bw, bh];
}

function classesFor(frames) {
  const names = new Set();
  let total = 0;
  for (const {width, height, items} of frames) {
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) || !Array.isArray(items)) {
      throw new Error("Missing annotations or invalid image dimensions.");
    }
    total += items.length;
    if (total > 100000) throw new RangeError("Export up to 100,000 annotations at once.");
    for (const {label} of items) {
      if (typeof label !== "string" || !label.trim() || label.length > 256 || /[\p{Cc}\u2028\u2029]/u.test(label)) {
        throw new Error("Use a nonempty, single-line class name of up to 256 characters.");
      }
      names.add(label);
    }
  }
  return [...names].sort().map((name, i) => ({name, yolo_id:i, coco_id:i + 1}));
}

const instructions = `Each image is numbered in the order selected for export.
Original filenames and detector predictions are omitted.

COCO
Open annotations/instances.json with this folder as the image root.
Boxes use pixel coordinates in the order left, top, width, height.

YOLO
Each labels/image-NNNN.txt file contains one box per line.
The columns are class ID, centre x, centre y, width, height.
Coordinates and sizes are relative to the image width and height.
An empty file means the image contains no labelled objects.

classes.txt lists names in zero-based YOLO order.
classes.json maps those IDs to the one-based COCO category IDs.
IDs apply to this export. No train or validation split is assigned.
`;

/**
 * Export exactly the supplied frames. Only edited items are annotations.
 * Pass jpeg(frame) to opt into images encoded at the frame's reviewed size.
 */
export async function datasetZip(frames, {jpeg, progress, signal} = {}) {
  signal?.throwIfAborted();
  if (!Array.isArray(frames)) throw new TypeError("Expected an array of images.");
  if (jpeg != null && typeof jpeg !== "function") throw new TypeError("Expected a JPEG encoder.");
  // 0xffff is reserved for the ZIP64 marker. Four metadata files are fixed.
  if (4 + frames.length * (jpeg ? 2 : 1) >= 0xffff) throw new RangeError("Too many images for a ZIP32 export.");
  const classes = classesFor(frames);
  const ids = new Map(classes.map(c => [c.name, c.yolo_id]));
  const images = [], annotations = [];
  const categories = classes.map(({name, coco_id}) => ({id:coco_id, name, supercategory:"object"}));
  const zip = archive();

  // Freeze the label files and COCO records before yielding to any caller.
  const entries = frames.map((frame, i) => {
    const {width, height, items} = frame;
    const id = i + 1;
    const stem = "image-" + String(id).padStart(4, "0");
    const file_name = "images/" + stem + ".jpg";
    images.push({id, file_name, width, height});
    const lines = [];
    for (const {label, box} of items) {
      const category = ids.get(label);
      const bbox = clipped(box, width, height);
      const [x, y, w, h] = bbox;
      annotations.push({id:annotations.length + 1, image_id:id, category_id:category + 1, bbox, area:w * h, iscrowd:0});
      lines.push([category, (x + w / 2) / width, (y + h / 2) / height, w / width, h / height].join(" ") + "\n");
    }
    zip.text("labels/" + stem + ".txt", lines.join(""));
    return {frame, file_name};
  });

  zip.text("annotations/instances.json", JSON.stringify({images, annotations, categories}));
  zip.text("classes.txt", classes.map(c => c.name + "\n").join(""));
  zip.text("classes.json", JSON.stringify(classes, null, 2));
  zip.text("README.txt", instructions + (jpeg
    ? "\nThe reviewed images are in the images folder.\n"
    : "\nLabels only. Supply matching JPEGs in images/ using the names, dimensions and orientation in the COCO index.\n"));

  for (const [i, {frame, file_name}] of entries.entries()) {
    if (jpeg) {
      const blob = await jpeg(frame);
      signal?.throwIfAborted();
      if (!(blob instanceof Blob) || blob.type !== "image/jpeg" || !blob.size) throw new Error("Could not encode a JPEG.");
      if (blob.size > 32 * MiB) throw new RangeError("A JPEG exceeds 32 MiB. Choose labels only.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      signal?.throwIfAborted();
      zip.add(file_name, bytes, blob);
    }
    progress?.(i + 1, entries.length);
    signal?.throwIfAborted();
  }
  return zip.finish();
}
