import { projectFeatures } from "../learn/projection.js";

// Project once per collection. Search ranks use the original descriptors,
// never these display coordinates or the labels on the photos.
export function atlasPlanes(samples) {
  const ids = new Set(samples.map(s => s.id));
  const content = projectFeatures(samples,ids);
  const color = projectFeatures(samples.map(s => ({id:s.id,vector:s.palette})),ids);
  const axis = values => {
    const rms = Math.sqrt(values.reduce((sum,x) => sum + x*x,0) / values.length);
    return values.map(x => rms > 0 ? x/rms : 0);
  };
  const xs = axis(content.points.map(p => p.x)), ys = axis(content.points.map(p => p.y));
  const hues = axis(color.points.map(p => p.x)), tones = axis(color.points.map(p => p.y));
  return {
    content:content.explained, color:color.explained,
    points:samples.map(({id},i) => ({id,x:xs[i],y:ys[i],u:hues[i],v:tones[i]})),
  };
}

// Leave space around clusters instead of filling every cell. Find the
// largest square pitch that fits the chosen number of slots in both axes.
function grid(width,height,count) {
  const slots = Math.ceil(count * 1.48);
  let pitch = 0;
  for (let cols = 1; cols <= slots; cols++) {
    const rows = Math.ceil(slots/cols);
    pitch = Math.max(pitch,Math.min(width/cols,height/rows));
  }
  // Very small collections need fewer slots even on a large screen.
  const cols = Math.floor(width/pitch + 1e-8), rows = Math.floor(height/pitch + 1e-8);
  const cells = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      cells.push({x:(col-(cols-1)/2)*pitch,y:(row-(rows-1)/2)*pitch,row,col});
    }
  }
  return {cells,pitch};
}

/** Place projected photos in distinct cells. A soft bound on the PCA
 * scores keeps outliers in view. First take the closest available slot,
 * then exchange pairs if that reduces total squared displacement. */
export function atlasLayout(points,width,height,mix = 0) {
  if (!points.length || !(width > 0 && height > 0)) return {tiles:[],size:0};
  const pad = Math.min(12,height*.04,width*.04);
  const {cells,pitch} = grid(width-2*pad,height-2*pad,points.length);
  const positions = points.map(({id,x,y,u,v}) => ({
    id,
    x: Math.tanh(.64*(x + mix*(u-x))) * (width-2*pad-pitch)/2,
    y:-Math.tanh(.64*(y + mix*(v-y))) * (height-2*pad-pitch)/2,
  })).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const p of positions) {
    let best = Infinity, index = 0;
    for (let i = 0; i < cells.length; i++) {
      const d = (cells[i].x-p.x)**2 + (cells[i].y-p.y)**2;
      if (d < best) { best = d; index = i; }
    }
    p.cell = cells[index];
    cells[index] = cells.at(-1);
    cells.pop();
  }
  for (let pass = 0; pass < 4; pass++) {
    let swapped = false;
    for (let i = 0; i < positions.length; i++) {
      const a = positions[i];
      for (let j = 0; j < i; j++) {
        const b = positions[j];
        const delta = (a.x-b.x)*(a.cell.x-b.cell.x) + (a.y-b.y)*(a.cell.y-b.cell.y);
        if (delta < 0) {
          [a.cell,b.cell] = [b.cell,a.cell];
          swapped = true;
        }
      }
    }
    if (!swapped) break;
  }
  const tiles = positions.map(({id,cell}) => ({
    id,x:width/2+cell.x,y:height/2+cell.y,row:cell.row,col:cell.col,
  }));
  tiles.sort((a,b) => a.row-b.row || a.col-b.col);
  return {tiles,size:Math.min(130,pitch-Math.min(6,pitch*.16))};
}

// Left and right traverse the reading order. Vertical movement goes to
// the closest column in the next occupied row, including sparse layouts.
export function navigate(tiles,current,key) {
  const i = Math.max(0,tiles.indexOf(current));
  if (key === "Home") return tiles[0];
  if (key === "End") return tiles.at(-1);
  if (key === "ArrowLeft") return tiles[Math.max(0,i-1)];
  if (key === "ArrowRight") return tiles[Math.min(tiles.length-1,i+1)];
  if (key !== "ArrowUp" && key !== "ArrowDown") return null;
  const direction = key === "ArrowUp" ? -1 : 1;
  const from = tiles[i];
  let next = from;
  for (let j = i+direction; tiles[j]; j += direction) {
    const t = tiles[j];
    if (t.row === from.row) continue;
    if (next !== from && t.row !== next.row) break;
    if (next === from || Math.abs(t.col-from.col) < Math.abs(next.col-from.col)) next = t;
  }
  return next;
}
