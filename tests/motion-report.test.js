import test from "node:test";
import assert from "node:assert/strict";
import { motionCSV, motionJSON, motionReport } from "../static/motion/report.js";

const gate = {a:{x:.5, y:.1}, b:{x:.5, y:.9}};
const sample = seq => ({seq, status:"ok", detections:[]});
const event = (seq, direction, trackId = 1, label = "car") =>
  ({seq, timeUs:seq * 200000 + 1234, trackId, label, direction, confidence:.756, x:.5, y:.625});

function fixture() {
  const observations = Array.from({length:8}, (_, seq) => sample(seq));
  observations[3].occluded = true;
  observations[4].cameraCut = true;
  observations[5].status = "error";
  return {
    run:{total:8, fps:5, width:640, height:360, durationUs:1555555, observations},
    gate, name:"junction.mp4", simulated:false, confidence:.35, label:"",
    startSeq:1, endSeq:6,
    analysis:{
      events:[event(6, "B", 2, "bus"), event(0, "A"), event(7, "A"), event(2, "A"), event(1, "B")],
      tracks:[{id:1, points:[{seq:0,x:.07,y:0}, {seq:1,x:.53,y:.6}, {seq:2,x:.48,y:.62}]}],
      usable:5,
    },
  };
}

test("motion exports agree on inclusive bounds, ordering, directional counts and clipped track paths", () => {
  const data = fixture();
  const before = structuredClone(data);
  const json = JSON.parse(motionJSON(data));
  assert.equal(json.format, "realtime-detection/motion@1");
  assert.deepEqual(json.range, {startSeq:1, endSeq:6, startUs:200000, endExclusiveUs:1400000});
  assert.deepEqual(json.coverage, {usable:3, total:6, fraction:.5});
  assert.deepEqual(json.settings.gate, gate);
  assert.deepEqual(json.events.map(e => e.seq), [1, 2, 6]);
  assert.deepEqual(json.totals, {A:1, B:2, crossings:3});
  assert.deepEqual(json.classes, [
    {label:"car", A:1, B:1, crossings:2},
    {label:"bus", A:0, B:1, crossings:1},
  ]);
  const [header, first, second, last, empty] = motionCSV(data).split("\r\n");
  assert.match(header, /time_s,sample,track_id,label,direction/);
  assert.equal(first, "junction.mp4,false,0.201234,2,1,car,B,0.500000,0.625000,75.60,0.200000,1.400000,,35.00,video");
  assert.match(second, /,0.401234,3,1,car,A,/);
  assert.match(last, /,1.201234,7,2,bus,B,/);
  assert.equal(empty, "");
  const html = motionReport(data);
  assert.match(html, /Direction A ←/);
  assert.match(html, /Direction B →/);
  assert.match(html, /50% <small>3 \/ 6/);
  assert.match(html, /Hatching/);
  assert.match(html, /<polyline points="[^ ]+ [^ ]+" stroke="var\(--line-both\)"/);
  assert.match(html, /Sample 2</);
  assert.doesNotMatch(html, /Sample [18]</);
  assert.deepEqual(data, before);
});

test("a single selected sample ends at the actual clip boundary and simulation scores stay out of the HTML log", () => {
  const data = {...fixture(), startSeq:7, endSeq:7, source:"junction", simulated:true, gate:{a:gate.b, b:gate.a}};
  const json = JSON.parse(motionJSON(data));
  assert.equal(json.range.endExclusiveUs, data.run.durationUs);
  assert.deepEqual(json.totals, {A:1, B:0, crossings:1});
  assert.equal(json.simulated, true);
  assert.equal(json.sourceKind, "junction");
  assert.match(motionCSV(data), /,true,1\.401234,8,/);
  const html = motionReport(data);
  assert.match(html, /Simulated scene/);
  assert.match(html, /Direction A →/);
  assert.doesNotMatch(html, /<th>Score|minimum score|Tracked estimates|Hatching/);
});

test("the built-in pan and simulated detections stay distinguishable from real detector runs", () => {
  const data = fixture();
  data.run.fixture = true;
  assert.match(motionReport(data), /objects are stationary/);
  assert.equal(JSON.parse(motionJSON(data)).sourceKind, "camera-pan");
  assert.match(motionCSV(data), /,camera-pan\r\n/);
  data.run.fixture = false;
  data.run.simulated = true;
  assert.match(motionReport(data), /synthetic detections/);
  assert.equal(JSON.parse(motionJSON(data)).sourceKind, "simulated-detector");
  assert.match(motionCSV(data), /,simulated-detector\r\n/);
});

test("missing observations count against coverage and an empty selection has no invented events", () => {
  const data = fixture();
  data.run.observations.length = 1;
  data.analysis.events = [];
  const html = motionReport(data);
  assert.match(html, /No crossings in this range/);
  assert.doesNotMatch(html, /NaN|Infinity|<polyline|Crossing log/);
  assert.equal(motionCSV(data).split("\r\n").length, 2);
  assert.deepEqual(JSON.parse(motionJSON(data)).coverage, {usable:0, total:6, fraction:0});
  assert.throws(() => motionReport({...data, endSeq:0}), /range/);
  assert.throws(() => motionReport({...data, gate:{a:{x:NaN, y:1}, b:gate.b}}), /coordinate/);
});

test("reports omit input paths, raw observations and extraneous properties while escaping imported text", () => {
  const data = fixture();
  data.name = 'C:\\private_path\\videos\\<img onerror="bad">.mp4';
  data.run.source = {fingerprint:"private_hash", name:"/Users/private_source/photo.mp4"};
  data.run.observations[2].image = "private_pixels";
  data.gate = {a:{...gate.a, metadata:"private_gate"}, b:gate.b};
  data.label = "<script>Danger & 'fear'</script>";
  data.analysis.events = [{...event(2,"A",1,data.label), data:"private_event"}];
  for (const exportText of [motionJSON, motionCSV, motionReport]) {
    assert.doesNotMatch(exportText(data), /private_/);
  }
  const html = motionReport(data);
  assert.match(html, /&lt;img onerror=&quot;bad&quot;&gt;/);
  assert.match(html, /&lt;script&gt;Danger &amp; &#39;fear&#39;&lt;\/script&gt;/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /<script|<img|<link|\b(?:src|href)=|https?:\/\//i);
  assert.equal(JSON.parse(motionJSON(data)).events[0].label, data.label);
});

test("CSV neutralizes spreadsheet formulas in names, classes and filters and preserves quotes and Unicode", () => {
  const data = fixture();
  data.name = "/Users/owner/ ＋1.csv";
  data.label = " \ufeff@foo";
  data.analysis.events = [event(2, "B", 4, '=CMD("x,y")'), event(6, "A", 3, "café\n☀")];
  const csv = motionCSV(data);
  assert.ok(csv.includes("\r\n' ＋1.csv,"));
  assert.ok(csv.includes(",' \ufeff@foo,35.00,video"));
  assert.ok(csv.includes(',"\'=CMD(""x,y"")",'));
  assert.ok(csv.includes(',"café\n☀",'));
});

test("long reports bound HTML routes, points and rows while CSV and JSON include every event", () => {
  const data = fixture();
  data.analysis.events = Array.from({length:1000}, (_, i) => event(1, "B", i));
  data.analysis.tracks = data.analysis.events.map(({trackId}) => ({
    id:trackId, points:Array.from({length:128}, (_, i) => ({seq:2, x:i / 128, y:.5})),
  }));
  const html = motionReport(data);
  assert.match(html, /Showing the first 250 of 1,000/);
  assert.equal(html.match(/<polyline/g).length, 80);
  assert.ok(html.length < 160000);
  assert.equal(motionCSV(data).split("\r\n").length, 1002);
  assert.equal(JSON.parse(motionJSON(data)).events.length, 1000);
});
