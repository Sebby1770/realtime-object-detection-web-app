import {test} from "node:test";
import assert from "node:assert/strict";
import {clock, configuration, directionsFor, examplesLink, initialLine, rotateLine,
  selectRange, timelineBins, validLine} from "../static/motion/settings.js";
import {createJunction} from "../static/motion/junction.js";
import {analyzeMotion, crossingsForGate} from "../static/motion/analysis.js";

const {run} = createJunction();
const types = ["person","car","bus","truck"];
const demo = configuration("junction",run,types);
const analysis = analyzeMotion(run,demo);

test("a shared example restores settings and strips unrelated URL data", () => {
  const state = {...demo, source:"junction", label:"bus", seq:134, startSeq:50, endSeq:140,
    layer:"paths", gate:{a:{x:.6088,y:.34}, b:{x:.54,y:.999}}};
  const url = new URL(examplesLink("https://example.org/app/?file=secret&engine=server#sensitive",state));
  const {source,...expected} = state;
  assert.equal(url.search, "?motion=junction");
  assert.ok(!url.href.includes("secret") && !url.href.includes("sensitive"));
  assert.deepEqual(configuration(source,run,types,url.hash),expected);
  assert.equal(examplesLink(url,{...state, source:"local"}),null);
  assert.equal(examplesLink(url,{...state, source:"current"}),null);
});

test("private video ignores URL state, malformed endpoints and reversed ranges fall back", () => {
  assert.deepEqual(configuration("local",run,types,"#from=51&layer=paths&object=person"),configuration("local",run,types));
  for (const line of ["0,1,2,3","0,.5,0,.5","0.1,1,,0.8","0.1,1,0.1,0.97","NaN,0,1,1","0,1,0,0,1"]) {
    const options = configuration("junction",run,types,"#line="+line+"&frame=300&from=33&to=7&object=secret&layer=invalid");
    assert.deepEqual(options,demo);
  }
  assert.equal(configuration("bench",{...run,floor:.5},["bottle"],"#min=10").confidence,.5);
});

test("vertical gate separates walkers from road users and rotating keeps endpoints on screen", () => {
  assert.equal(analysis.events.length,40);
  const gate = {a:{x:.5,y:.25},b:{x:.5,y:.75}};
  const vehicles = crossingsForGate(analysis.tracks,gate,run);
  assert.equal(vehicles.length,32);
  assert.ok(!vehicles.some(e => e.label === "person"));
  for (const line of [gate,initialLine("bench"),{a:{x:0,y:0},b:{x:.1,y:1}}]) {
    assert.ok(validLine(rotateLine(line)));
  }
});

test("direction colouring uses only selected events, including loops", () => {
  const events = [{seq:1,direction:"A",trackId:4},{seq:2,direction:"B",trackId:4}];
  assert.equal(directionsFor(events).get(4),"both");
  assert.equal(directionsFor(selectRange(events,{startSeq:1,endSeq:1})).get(4),"A");
  assert.equal(directionsFor(selectRange(events,{startSeq:2,endSeq:2})).get(4),"B");
});

test("histogram includes both endpoints and single sample clips", () => {
  const events = [{seq:0,direction:"A"},{seq:9,direction:"B"}];
  assert.deepEqual(timelineBins(events,10,2),[{A:1,B:0},{A:0,B:1}]);
  assert.deepEqual(timelineBins(events.slice(0,1),1,1),[{A:1,B:0}]);
  const bins = timelineBins(analysis.events,run.total,52);
  assert.equal(bins.reduce((total,b)=>total+b.A+b.B,0),40);
  assert.equal(clock(59.999),"1:00.0");
});
