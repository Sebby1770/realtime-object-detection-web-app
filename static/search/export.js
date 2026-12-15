import { toCsv } from "../analytics.js";

// Some spreadsheet readers skip leading whitespace and invisible characters
// before looking for formulas. toCsv handles delimiters, line breaks and quotes.
function sheetText(value) {
  const text = String(value ?? "");
  return /^(?:[\t\r\n]|[\s\p{Cf}\p{Cc}]*[=+@\-＝＋＠－])/u.test(text) ? "'" + text : text;
}

function summary(items) {
  const counts = new Map();
  for (const { label } of items) counts.set(label, (counts.get(label) || 0) + 1);
  return [...counts].map(([label, count]) => count + " × " + label).join(" · ");
}

const seconds = us => (us / 1e6).toFixed(6);
const percent = n => (n * 100).toFixed(2);

// One row per search result. Number samples from 1 to match the review slider.
// Label counts refer to the representative frame, never a sum across frames.
export function searchCSV({ results, query, video, sourceName }) {
  const header = [
    "source",
    ...(video ? ["start_s", "end_exclusive_s", "duration_s", "first_sample", "last_sample", "best_sample", "samples"] : []),
    video ? "best_sample_objects" : "objects", video ? "best_sample_labels" : "labels", "best_confidence_pct",
    "match_mode", "include", "exclude", "min_per_label", "min_confidence_pct",
  ];
  const { include = [], exclude = [], mode = "all", minCount = 1, confidence = 0.35 } = query || {};
  const filters = [mode, [...include].join(" | "), [...exclude].join(" | "), minCount, percent(confidence)];
  return toCsv(header, results.map(result => [
    video ? sourceName : result.photo.name,
    ...(video ? [
      seconds(result.startUs), seconds(result.endUs), seconds(result.endUs - result.startUs),
      result.firstSeq + 1, result.lastSeq + 1, result.bestSeq + 1, result.samples,
    ] : []),
    result.items.length, summary(result.items), percent(result.score), ...filters,
  ].map(sheetText)));
}

function cueTime(ms) {
  const pad = n => String(Math.floor(n)).padStart(2, "0");
  return pad(ms / 3600000) + ":" + pad(ms / 60000 % 60) + ":" + pad(ms / 1000 % 60) +
    "." + String(ms % 1000).padStart(3, "0");
}

function cueText(items) {
  // A label must never create an extra cue, a markup tag or a timing line.
  return summary(items).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function searchVTT({ results, video }) {
  let vtt = "WEBVTT\n\n";
  if (!video) return vtt;
  for (const row of [...results].sort((a, b) => a.startUs - b.startUs)) {
    if (!Number.isFinite(row.startUs) || !Number.isFinite(row.endUs) ||
        row.startUs < 0 || row.endUs <= row.startUs || !row.items.length) continue;
    const start = Math.round(row.startUs / 1000);
    const end = Math.max(start + 1, Math.round(row.endUs / 1000));
    vtt += cueTime(start) + " --> " + cueTime(end) + "\n" + cueText(row.items) + "\n\n";
  }
  return vtt;
}
