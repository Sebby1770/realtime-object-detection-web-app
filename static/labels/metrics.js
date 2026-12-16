// Compare reviewed boxes with the original detector output in the same pixel space.
// Labels match exactly, including custom labels. Frame and box IDs are local to a project.

function checkThreshold(value, name) {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError(name + " must be between 0 and 1");
  }
}

function overlap(a, b) {
  // Measure relative to the first box so identical fractional boxes give exactly 1.
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const width = Math.min(a.width, dx + b.width) - Math.max(0, dx);
  const height = Math.min(a.height, dy + b.height) - Math.max(0, dy);
  if (!(width > 0 && height > 0)) return 0;
  const intersection = width * height;
  return Math.min(1, intersection / (a.width * a.height + b.width * b.height - intersection));
}

// Each prediction claims the highest-IoU remaining target of its class.
// Input order breaks ties in both confidence and overlap.
function* decisions({predictions, items}, confidence, iou) {
  const remaining = new Map();
  items.forEach(({label}, index) => {
    if (!remaining.has(label)) remaining.set(label, new Set());
    remaining.get(label).add(index);
  });
  const ranked = predictions.filter(p => Number.isFinite(p.confidence) &&
    p.confidence >= confidence && p.confidence <= 1).sort((a, b) => b.confidence - a.confidence);
  for (const prediction of ranked) {
    const candidates = remaining.get(prediction.label);
    let best = -1;
    let score = 0;
    for (const index of candidates || []) {
      const value = overlap(prediction.box, items[index].box);
      if (value >= iou && value > score) {
        best = index;
        score = value;
        if (score === 1) break;
      }
    }
    if (best >= 0) candidates.delete(best);
    yield {prediction, item:items[best], score};
  }
  for (const [index, item] of items.entries()) {
    if (remaining.get(item.label).has(index)) yield {item};
  }
}

function rates(tp, fp, fn) {
  const ratio = (a, b) => b ? a / b : null;
  return {tp, fp, fn, precision:ratio(tp, tp + fp), recall:ratio(tp, tp + fn),
    f1:ratio(2 * tp, 2 * tp + fp + fn)};
}

const empty = () => ({tp:0, fp:0, fn:0, sum:0});
const summarize = ({tp, fp, fn, sum}) => ({...rates(tp, fp, fn), meanIoU:tp ? sum / tp : null});

/** Micro-average counts across reviewed frames. Mean IoU uses matched pairs only. */
export function evaluateLabels(frames, {confidence = 0.35, iou = 0.5} = {}) {
  checkThreshold(confidence, "Confidence");
  checkThreshold(iou, "IoU");
  const total = empty();
  const byClass = new Map();
  const images = [];
  for (const frame of frames) {
    if (!frame.reviewed) continue;
    const image = empty();
    const matches = [], extraIds = [], missedIds = [];
    for (const {prediction, item, score} of decisions(frame, confidence, iou)) {
      const {label} = prediction || item;
      if (!byClass.has(label)) byClass.set(label, empty());
      const outcome = !prediction ? "fn" : !item ? "fp" : "tp";
      for (const entry of [total, image, byClass.get(label)]) {
        entry[outcome]++;
        if (outcome === "tp") entry.sum += score;
      }
      if (!prediction) missedIds.push(item.id);
      else if (!item) extraIds.push(prediction.id);
      else matches.push({predictionId:prediction.id, itemId:item.id, iou:score});
    }
    images.push({id:frame.id, ...summarize(image), matches, extraIds, missedIds});
  }
  const classes = Array.from(byClass, ([label, counts]) => ({label, ...summarize(counts)}))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
  return {reviewed:images.length, ...summarize(total), classes, images};
}

/** Inclusive confidence thresholds from 5% to 95%. Lower-ranked predictions
 * cannot change an earlier match, so one matching pass covers the whole curve. */
export function thresholdSweep(frames, iou = 0.5) {
  checkThreshold(iou, "IoU");
  const bins = Array.from({length:19}, (_, i) => ({confidence:(i + 1) / 20, tp:0, fp:0}));
  let targets = 0;
  for (const frame of frames) {
    if (!frame.reviewed) continue;
    targets += frame.items.length;
    for (const {prediction, item} of decisions(frame, bins[0].confidence, iou)) {
      if (!prediction) continue;
      const bin = bins.findLast(b => b.confidence <= prediction.confidence);
      if (item) bin.tp++;
      else bin.fp++;
    }
  }
  let tp = 0, fp = 0;
  for (let i = bins.length - 1; i >= 0; i--) {
    tp += bins[i].tp;
    fp += bins[i].fp;
    bins[i] = {confidence:bins[i].confidence, ...rates(tp, fp, targets - tp)};
  }
  return bins;
}
