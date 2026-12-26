import { atlasPlanes, atlasLayout, navigate } from "./layout.js";

const lime = "#c5fa75", coral = "#ff978c", ink = "#0e1216";
const clamp = (x,min,max) => Math.max(min,Math.min(max,x));
const thumb = 112;
const duration = 320;

function rounded(ctx,x,y,size) {
  ctx.beginPath();
  ctx.roundRect(x-size/2,y-size/2,size,size,Math.min(10,size*.13));
}

// Rasterise the source crops once. Drawing a compact sheet avoids decoding
// the same 224 px images on every animation frame and pointer movement.
function sheet(samples) {
  const surface = document.createElement("canvas");
  const columns = Math.ceil(Math.sqrt(samples.length));
  surface.width = thumb*columns;
  surface.height = thumb*Math.ceil(samples.length/columns);
  const ctx = surface.getContext("2d"), photos = new Map();
  for (const [i,sample] of samples.entries()) {
    const x = i%columns*thumb, y = Math.floor(i/columns)*thumb;
    ctx.save();
    rounded(ctx,x+thumb/2,y+thumb/2,thumb);
    ctx.clip();
    ctx.drawImage(sample.image(),x,y,thumb,thumb);
    ctx.restore();
    photos.set(sample.id,{sample,x,y});
  }
  return {surface,photos};
}

function badge(ctx,x,y,label,color) {
  ctx.beginPath();
  ctx.arc(x,y,7,0,Math.PI*2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.font = "bold 14px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label,x,y-.5);
}

export function createAtlasMap(canvas,{onSelect,onHover,onZoom} = {}) {
  const ctx = canvas.getContext("2d");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const pointers = new Map(), frames = new Map();
  let width = 0, height = 0, size = 0, zoom = 1, left = 0, top = 0;
  let tiles = [], planes, images, mix = 0, anchor, preview, cursor;
  let moved = false, start, animation, raf;
  const sample = t => t ? images.photos.get(t.id).sample : null;
  const find = id => tiles.find(t => t.id === id);

  function draw(tile,x,y,s,outline) {
    const photo = images.photos.get(tile.id);
    const current = tile.id === anchor;
    if (outline) {
      rounded(ctx,x,y,s+(current ? 5 : 3));
      ctx.lineWidth = current ? 2.5 : 1.5;
      ctx.strokeStyle = outline;
      if (current) {
        ctx.save();
        ctx.shadowBlur = 14;
        ctx.shadowColor = lime;
        ctx.stroke();
        ctx.restore();
      }
      ctx.stroke();
    }
    ctx.drawImage(images.surface,photo.x,photo.y,thumb,thumb,x-s/2,y-s/2,s,s);
    if (!outline) return;
    if (current) {
      const cx = x+s/2-3, cy = y-s/2+3;
      badge(ctx,cx,cy,"",lime);
      ctx.beginPath();
      ctx.arc(cx,cy,3.5,0,Math.PI*2);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx,cy,1.2,0,Math.PI*2);
      ctx.fill();
    } else if (outline === coral || outline === lime) {
      badge(ctx,x+s/2-3,y-s/2+3,outline === lime ? "+" : "−",outline);
    }
  }

  function paint(now = performance.now()) {
    if (!tiles.length || !width || !height) return;
    ctx.fillStyle = ink;
    ctx.fillRect(0,0,width,height);
    ctx.fillStyle = "#c9d7ee24";
    for (let x = Math.round(left)%17; x < width; x += 17) {
      for (let y = Math.round(top)%17; y < height; y += 17) ctx.fillRect(x,y,1.4,1.4);
    }
    let progress = 1;
    if (animation) {
      progress = 1 - Math.pow(1-clamp((now-animation.start)/duration,0,1),3);
      if (progress === 1) animation = null;
      else schedule();
    }
    const s = Math.round(size*zoom);
    for (const t of tiles) {
      const from = animation?.from.get(t.id);
      t.screenX = Math.round((from ? from.x + (t.x-from.x)*progress : t.x)*zoom + left);
      t.screenY = Math.round((from ? from.y + (t.y-from.y)*progress : t.y)*zoom + top);
      if (t.screenX < -s || t.screenX > width+s || t.screenY < -s || t.screenY > height+s) continue;
      if (t.id !== anchor) draw(t,t.screenX,t.screenY,s,frames.get(t.id));
    }
    const query = find(anchor);
    if (query) draw(query,query.screenX,query.screenY,s,lime);
    if (preview && !pointers.size) {
      const side = Math.min(Math.max(99,s+18),width*.44,height*.48);
      if (side <= s) {
        rounded(ctx,preview.screenX,preview.screenY,s+6);
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.stroke();
        return;
      }
      const x = clamp(preview.screenX,side/2+6,width-side/2-6);
      const y = clamp(preview.screenY,side/2+6,height-side/2-6);
      ctx.save();
      ctx.shadowColor = "#000";
      ctx.shadowBlur = 24;
      rounded(ctx,x,y,side+7);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.restore();
      draw(preview,x,y,side,frames.get(preview.id) || "#f4f7fc");
    }
  }

  function schedule() {
    if (!raf) raf = requestAnimationFrame(t => { raf = null; paint(t); });
  }
  function describe(t) {
    const item = sample(t);
    canvas.setAttribute("aria-valuenow",String(t ? tiles.indexOf(t)+1 : 0));
    canvas.setAttribute("aria-valuetext",t ?
      (item.label || item.name || "Image") + ", " + (tiles.indexOf(t)+1) + " of " + tiles.length : "No images");
  }
  function hover(t,notify = true) {
    if (preview === t) return;
    preview = t;
    canvas.style.cursor = t ? "pointer" : zoom > 1 ? "grab" : "";
    if (notify) onHover?.(sample(t));
    schedule();
  }

  function arrange(animate = false) {
    if (!planes || !width || !height) return;
    animation = animate && tiles.length && !motion.matches ? {
      start:performance.now(),
      from:new Map(tiles.map(t => [t.id,{x:(t.screenX-left)/zoom,y:(t.screenY-top)/zoom}])),
    } : null;
    const layout = atlasLayout(planes.points,width,height,mix);
    tiles = layout.tiles;
    size = layout.size;
    cursor = find(cursor?.id) || find(anchor) || tiles[0];
    describe(cursor);
    hover(null);
    paint();
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || !planes) return;
    if (width) left *= w/width;
    if (height) top *= h/height;
    width = w;
    height = h;
    const ratio = Math.min(3,devicePixelRatio || 1);
    canvas.width = Math.round(w*ratio);
    canvas.height = Math.round(h*ratio);
    ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
    arrange();
  }
  const observer = new ResizeObserver(resize);

  function move(x,y) {
    left = clamp(x,width*(1-zoom),0);
    top = clamp(y,height*(1-zoom),0);
    schedule();
  }
  function zoomBy(factor,x = width/2,y = height/2,dx = 0,dy = 0) {
    if (!tiles.length) return;
    const old = zoom;
    zoom = clamp(zoom*factor,1,6);
    move(x-(x-left)*zoom/old+dx,y-(y-top)*zoom/old+dy);
    hover(null);
    if (zoom !== old) onZoom?.(zoom);
  }
  function panTo(t) {
    if (t && zoom > 1) {
      const x = t.x*zoom+left, y = t.y*zoom+top;
      const pad = Math.min(size*zoom/2+8,width/2,height/2);
      if (x < pad || x > width-pad || y < pad || y > height-pad) {
        move(width/2-t.x*zoom,height/2-t.y*zoom);
      }
    }
  }
  function reveal(t,notify) {
    panTo(t);
    hover(t,notify);
  }

  function local(e) {
    const rect = canvas.getBoundingClientRect();
    return {x:(e.clientX-rect.left)*width/rect.width,y:(e.clientY-rect.top)*height/rect.height};
  }
  function hit({x,y}) {
    const limit = size*zoom/2+2;
    return tiles.find(t => Math.abs(x-t.screenX) <= limit && Math.abs(y-t.screenY) <= limit);
  }
  canvas.addEventListener("pointerdown",e => {
    if (!tiles.length || e.button !== 0 || pointers.size >= 2) return;
    canvas.setPointerCapture(e.pointerId);
    start = local(e);
    moved = !!pointers.size;
    pointers.set(e.pointerId,start);
    hover(null);
  });
  canvas.addEventListener("pointermove",e => {
    const p = local(e), prev = pointers.get(e.pointerId);
    if (!prev) {
      if (!pointers.size && e.pointerType !== "touch") hover(hit(p));
      return;
    }
    if (!moved && Math.hypot(p.x-start.x,p.y-start.y) < 5) return;
    moved = true;
    pointers.set(e.pointerId,p);
    const other = [...pointers.values()].find(q => p !== q);
    const dx = p.x-prev.x, dy = p.y-prev.y;
    if (other) {
      const distance = q => Math.max(1,Math.hypot(q.x-other.x,q.y-other.y));
      zoomBy(distance(p)/distance(prev),(other.x+prev.x)/2,(other.y+prev.y)/2,dx/2,dy/2);
    } else move(left+dx,top+dy);
  });
  canvas.addEventListener("pointerup",e => {
    if (!pointers.delete(e.pointerId) || moved) return;
    const t = hit(local(e));
    if (t) onSelect?.(sample(t));
  });
  canvas.addEventListener("lostpointercapture",e => pointers.delete(e.pointerId));
  canvas.addEventListener("pointercancel",e => pointers.delete(e.pointerId));
  canvas.addEventListener("pointerleave",() => hover(null));
  canvas.addEventListener("wheel",e => {
    if (!tiles.length) return;
    e.preventDefault();
    const p = local(e);
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    zoomBy(Math.exp(-clamp(delta,-180,180)*.0025),p.x,p.y);
  },{passive:false});
  canvas.setAttribute("role","slider");
  canvas.setAttribute("aria-valuemin","0");
  if (!canvas.hasAttribute("aria-label")) canvas.setAttribute("aria-label","Image atlas");
  canvas.setAttribute("aria-description","Arrows to browse, Enter to select, plus and minus to zoom, 0 to fit.");
  canvas.addEventListener("focus",() => {
    if (!pointers.size && canvas.matches(":focus-visible")) reveal(cursor,true);
  });
  canvas.addEventListener("blur",() => hover(null));
  canvas.addEventListener("keydown",e => {
    if (!tiles.length || e.altKey || e.metaKey || e.ctrlKey) return;
    const next = navigate(tiles,cursor,e.key);
    if (next) {
      cursor = next;
      describe(cursor);
      reveal(cursor,true);
    } else if (e.key === "Enter" || e.key === " ") onSelect?.(sample(cursor));
    else if (e.key === "=" || e.key === "+") zoomBy(1.3);
    else if (e.key === "-") zoomBy(1/1.3);
    else if (e.key === "0") zoomBy(1/zoom);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  function clear() {
    observer.disconnect();
    if (preview) onHover?.(null);
    if (raf) cancelAnimationFrame(raf);
    raf = planes = images = anchor = cursor = animation = preview = null;
    frames.clear();
    pointers.clear();
    tiles = [];
    left = top = mix = size = 0;
    zoom = 1;
    canvas.width = canvas.width;
    canvas.style.cursor = "";
    canvas.tabIndex = -1;
    canvas.setAttribute("aria-valuemax","0");
    describe(null);
  }
  clear();

  return {
    setData(samples) {
      clear();
      onZoom?.(1);
      if (!samples.length) return;
      planes = atlasPlanes(samples);
      images = sheet(samples);
      canvas.setAttribute("aria-valuemax",String(samples.length));
      canvas.tabIndex = 0;
      observer.observe(canvas);
      resize();
      return {content:planes.content,color:planes.color};
    },
    update({anchor:query,positive=[],negative=[],ranked=[],color=0}) {
      frames.clear();
      for (const {sample} of ranked.slice(0,5)) frames.set(sample.id,"#f6fbfff0");
      for (const s of positive) frames.set(s.id,lime);
      for (const s of negative) frames.set(s.id,coral);
      if (anchor !== query?.id) {
        hover(null);
        anchor = query?.id;
        panTo(find(anchor));
        cursor = find(anchor) || tiles[0];
        describe(cursor);
      }
      if (anchor) frames.set(anchor,lime);
      if (mix !== color) {
        mix = color;
        arrange(true);
      } else schedule();
    },
    focus(item) { reveal(find(item?.id),false); },
    zoomBy,
    reset() { zoomBy(1/zoom); },
    clear,
  };
}
