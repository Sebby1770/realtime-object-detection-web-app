import { test } from "node:test";
import assert from "node:assert/strict";
import { atlasLayout, atlasPlanes, navigate } from "../static/atlas/layout.js";

const samples = n => Array.from({length:n},(_,i) => ({
  id:String(i),vector:[Math.sin(i), Math.cos(i), i/n],palette:[i%3,i%7],
}));

test("Photo atlas fits each image once across mobile and desktop sizes", () => {
  for (const count of [1,2,12,150,240,300]) {
    const {points} = atlasPlanes(samples(count));
    for (const [w,h] of [[750,460],[355,330],[270,320],[1120,335]]) {
      for (const mix of [0,.5,1]) {
        const {tiles,size} = atlasLayout(points,w,h,mix);
        assert.equal(tiles.length,count);
        assert.deepEqual(new Set(tiles.map(t => t.id)),new Set(points.map(p => p.id)));
        assert.ok(size > 0);
        for (let i = 0; i < tiles.length; i++) {
          const {x,y} = tiles[i];
          assert.ok(x >= size/2 && x <= w-size/2 && y >= size/2 && y <= h-size/2);
          for (let j = 0; j < i; j++) {
            assert.ok(Math.max(Math.abs(x-tiles[j].x),Math.abs(y-tiles[j].y)) > size);
          }
        }
      }
    }
  }
});

test("Atlas respects feature and colour axes, ignoring labels and input order", () => {
  const data = samples(28);
  const {points} = atlasPlanes(data);
  const first = atlasLayout(points,700,470);
  const reverse = atlasPlanes(data.slice().reverse().map(s => ({...s,label:"unseen"})));
  assert.deepEqual(atlasLayout(reverse.points,700,470),first);
  assert.notDeepEqual(atlasLayout(points,700,470,1),first);
  const muted = atlasPlanes(data.map(s => ({...s,palette:[1,1]})));
  assert.deepEqual(atlasLayout(muted.points,700,470),first);
  assert.deepEqual(muted.color,[0,0]);
});

test("Atlas handles duplicate features and small or hidden collections", () => {
  const data = samples(9).map(s => ({...s,vector:[1,2],palette:[1]}));
  const {points} = atlasPlanes(data);
  assert.deepEqual(atlasLayout([],100,100),{tiles:[],size:0});
  assert.deepEqual(atlasLayout(points,0,0),{tiles:[],size:0});
  const {tiles} = atlasLayout(points,600,400);
  assert.equal(new Set(tiles.map(t => [t.col,t.row].join(","))).size,9);
  assert.throws(() => atlasPlanes([data[0],data[0]]),/unique/);
});

test("Atlas arrows can reach every image and skip empty rows", () => {
  const tiles = [{row:0,col:2},{row:0,col:4},{row:2,col:0},{row:2,col:4}];
  let focus = navigate(tiles,null,"Home");
  for (const tile of tiles) {
    assert.equal(focus,tile);
    focus = navigate(tiles,focus,"ArrowRight");
  }
  assert.equal(focus,tiles[3]);
  assert.equal(navigate(tiles,focus,"ArrowUp"),tiles[1]);
  assert.equal(navigate(tiles,tiles[1],"ArrowDown"),tiles[3]);
  assert.equal(navigate(tiles,tiles[0],"ArrowLeft"),tiles[0]);
  assert.equal(navigate(tiles,tiles[0],"End"),tiles[3]);
  assert.equal(navigate(tiles,focus,"Enter"),null);
});
