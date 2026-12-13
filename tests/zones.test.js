import assert from "node:assert/strict";
import test from "node:test";
import { createTrackLog, csvCell, formatDuration, toCsv } from "../static/analytics.js";
import {
  AREA_COOLDOWN_MS,
  createAreaMemory,
  crossingDirection,
  lineCrossings,
  matchesClass,
  nextZoneId,
  nextZoneName,
  sanitizeZones,
  updateArea,
} from "../static/zones.js";

const frame = { width: 1000, height: 500 };
const a = { x: 500, y: 0 };
const b = { x: 500, y: 500 };

test("crossing a vertical line left to right counts one way, right to left the other", () => {
  assert.equal(crossingDirection({ x: 400, y: 250 }, { x: 600, y: 250 }, a, b), -1);
  assert.equal(crossingDirection({ x: 600, y: 250 }, { x: 400, y: 250 }, a, b), 1);
  assert.equal(crossingDirection({ x: 400, y: 250 }, { x: 450, y: 250 }, a, b), 0);
});

test("only the segment counts, not the infinite line through it", () => {
  const shortA = { x: 500, y: 0 };
  const shortB = { x: 500, y: 100 };
  assert.equal(crossingDirection({ x: 400, y: 400 }, { x: 600, y: 400 }, shortA, shortB), 0);
});

test("jitter inside the dead band is ignored", () => {
  assert.equal(crossingDirection({ x: 498, y: 250 }, { x: 503, y: 250 }, a, b, 6), 0);
  assert.equal(crossingDirection({ x: 480, y: 250 }, { x: 520, y: 250 }, a, b, 6), -1);
});

test("lines count each track once per direction and respect the class filter", () => {
  const zone = sanitizeZones([{ kind: "line", x1: 0.5, y1: 0, x2: 0.5, y2: 1, classes: "people" }])[0];
  const memory = new Map();
  const walker = (x0, x1, id = 1, label = "person") => ({ label, track_id: id, box: { x: x1, y: 100, width: 10, height: 10 }, trail: [{ x: x0, y: 250 }, { x: x1, y: 250 }] });
  assert.deepEqual(lineCrossings(zone, [walker(400, 600)], frame, memory).map((event) => event.direction), [-1]);
  // The same step again (a still re-run, a dropped frame) does not double count.
  assert.equal(lineCrossings(zone, [walker(400, 600)], frame, memory).length, 0);
  // Coming back counts the other way.
  assert.deepEqual(lineCrossings(zone, [walker(600, 400)], frame, memory).map((event) => event.direction), [1]);
  // A car is not a person.
  assert.equal(lineCrossings(zone, [walker(400, 600, 2, "car")], frame, memory).length, 0);
  // Untracked detections have no history and never count.
  assert.equal(lineCrossings(zone, [{ label: "person", box: {}, trail: [{ x: 1, y: 1 }, { x: 900, y: 1 }] }], frame, memory).length, 0);
});

test("areas alert once per visit after the dwell time, with a zone cooldown", () => {
  const zone = sanitizeZones([{ kind: "area", x: 0, y: 0, width: 0.5, height: 1, dwell: 1 }])[0];
  const memory = createAreaMemory();
  const inside = (id) => ({ label: "person", track_id: id, box: { x: 100, y: 100, width: 50, height: 50 } });
  assert.equal(updateArea(zone, [inside(1)], frame, 0, memory).alerts.length, 0);
  assert.equal(updateArea(zone, [inside(1)], frame, 999, memory).alerts.length, 0);
  assert.equal(updateArea(zone, [inside(1)], frame, 1000, memory).alerts.length, 1);
  assert.equal(updateArea(zone, [inside(1)], frame, 5000, memory).alerts.length, 0, "once per visit");
  // A second person arrives, but the zone cooled down only 200 ms after the last alert.
  const crowd = updateArea(zone, [inside(1), inside(2)], frame, 5000, memory);
  assert.equal(crowd.count, 2);
  const later = updateArea(zone, [inside(1), inside(2)], frame, 6000 + AREA_COOLDOWN_MS, memory);
  assert.equal(later.alerts.length, 1);
  // Leaving and coming back is a new visit.
  updateArea(zone, [], frame, 20_000, memory);
  updateArea(zone, [inside(1)], frame, 20_000, memory);
  assert.equal(updateArea(zone, [inside(1)], frame, 21_000, memory).alerts.length, 1);
});

test("zone class groups", () => {
  assert.equal(matchesClass({ classes: "any" }, "giraffe"), true);
  assert.equal(matchesClass({ classes: "vehicles" }, "bus"), true);
  assert.equal(matchesClass({ classes: "vehicles" }, "person"), false);
  assert.equal(matchesClass({ classes: "filter" }, "cup", ["cup"]), true);
  assert.equal(matchesClass({ classes: "filter" }, "cup", ["dog"]), false);
  assert.equal(matchesClass({ classes: "filter" }, "cup", []), true);
});

test("stored zones are validated, capped and given unique ids and names", () => {
  const zones = sanitizeZones([
    { kind: "area", x: -1, y: 0.2, width: 9, height: 0.5, dwell: 7, name: "  Door \n " },
    { kind: "area", x: 0.1, y: 0.1, width: 0.001, height: 0.5 },
    { kind: "line", x1: 0.1, y1: 0.1, x2: 0.1, y2: 0.1 },
    { kind: "line", id: "line-1", x1: 0, y1: 0, x2: 1, y2: 1 },
    { kind: "line", id: "line-1", x1: 0, y1: 1, x2: 1, y2: 0 },
    { kind: "area", x: 0.6, y: 0.6, width: 0.2, height: 0.2 },
    { kind: "area", x: 0.7, y: 0.7, width: 0.2, height: 0.2 },
    { kind: "area", x: 0.8, y: 0.8, width: 0.1, height: 0.1 },
    "junk",
  ]);
  const areas = zones.filter((zone) => zone.kind === "area");
  const lines = zones.filter((zone) => zone.kind === "line");
  assert.equal(areas.length, 3);
  assert.equal(lines.length, 2);
  assert.equal(areas[0].x, 0);
  assert.equal(areas[0].width, 1);
  assert.equal(areas[0].dwell, 0);
  assert.equal(areas[0].name, "Door");
  assert.notEqual(lines[0].id, lines[1].id);
  assert.equal(sanitizeZones("nope").length, 0);
  assert.equal(nextZoneName(zones, "line"), "Line 3");
  assert.equal(nextZoneId([{ id: "zone-1" }], "area"), "zone-2");
});

test("track log: arrival, dwell, peak confidence, and CSV export", () => {
  const log = createTrackLog();
  log.update([{ track_id: 1, label: "person", confidence: 0.7 }], 1_000, { source: "Camera", generation: 1 });
  log.update([{ track_id: 1, label: "person", confidence: 0.9 }, { label: "cup", confidence: 0.5 }], 4_000, { source: "Camera", generation: 1 });
  log.update([{ track_id: 1, label: "person", confidence: 0.8 }], 10_000, { source: "Desk sample", generation: 2 });
  const rows = log.list(10_500);
  assert.equal(rows.length, 2, "the same id from a new source is a new track; untracked detections are skipped");
  const camera = rows.find((row) => row.source === "Camera");
  assert.equal(camera.dwellMs, 3000);
  assert.equal(camera.maxConfidence, 0.9);
  assert.equal(camera.active, false);
  assert.equal(rows.find((row) => row.source === "Desk sample").active, true);
  const csv = log.csv();
  assert.match(csv, /^track_id,label,source,first_seen,last_seen,dwell_s,max_confidence,frames\r\n/);
  assert.match(csv, /1,person,Camera,1970-01-01T00:00:01\.000Z,1970-01-01T00:00:04\.000Z,3\.0,0\.900,2/);
  assert.deepEqual(log.summary()[0], { label: "person", tracks: 2, totalDwellMs: 3000 });
});

test("CSV cells are quoted and spreadsheet formulas are defused", () => {
  assert.equal(csvCell('say "hi", ok'), '"say ""hi"", ok"');
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvCell(null), "");
  assert.equal(toCsv(["a"], [[1], [2]]), "a\r\n1\r\n2\r\n");
  assert.equal(formatDuration(65_000), "1 min 05 s");
  assert.equal(formatDuration(400), "0 s");
});
