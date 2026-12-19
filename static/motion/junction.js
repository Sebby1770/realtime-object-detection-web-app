/**
 * A local, deterministic traffic simulation. The drawing and the sample index
 * use the same continuous trajectories. No camera, media file or model is used.
 */
const WIDTH = 1280;
const HEIGHT = 720;
const DURATION = 30;
const FPS = 10;
const TAU = 2 * Math.PI;

// Horizontal size, vertical size and COCO class, in the source pixel grid.
const shapes = {
  sedan: [108, 48, "car"], estate: [117, 50, "car"],
  truck: [158, 56, "truck"], bus: [226, 58, "bus"],
  walk: [17, 16, "person"],
};

const paint = {
  ivory: "#edf0e4", navy: "#253c59", red: "#ce4026", gold: "#ffae1c",
  teal: "#31afa6", blue: "#337ec9", silver: "#afbec5", plum: "#85465d",
  coal: "#324048", orange: "#e77331",
};

// Each entry represents a passage through the middle of the avenue in seconds.
// Traffic moves in platoons. Speeds vary smoothly, with headway maintained in
// each lane. A full circuit always takes exactly 30 seconds.
const lanes = [
  [231, -1, 138, [
    [0.8,"estate","blue"], [4.6,"sedan","red"], [8.9,"truck","ivory"],
    [12.6,"sedan","teal"], [16.9,"estate","navy"], [20.3,"bus","gold"],
    [24.1,"sedan","ivory"], [27.4,"estate","coal"],
  ]],
  [314, -1, 179, [
    [2.0,"estate","coal"], [6.15,"sedan","gold"], [9.2,"sedan","blue"],
    [12.4,"sedan","ivory"], [15.2,"sedan","red"], [18.8,"estate","silver"],
    [23.4,"sedan","gold"], [26.8,"sedan","navy"],
  ]],
  [406, 1, 164, [
    [0.25,"sedan","red"], [3.4,"estate","silver"], [7.8,"sedan","blue"],
    [11.1,"sedan","ivory"], [15.4,"estate","teal"], [18.2,"sedan","gold"],
    [22.3,"estate","plum"], [25.6,"sedan","coal"], [28.2,"sedan","ivory"],
  ]],
  [489, 1, 123, [
    [1.5,"truck","orange"], [5.3,"bus","teal"], [10.6,"estate","ivory"],
    [14.8,"sedan","gold"], [19.6,"truck","blue"], [24.4,"sedan","red"],
    [27.7,"sedan","navy"],
  ]],
  [95, -1, 48, [[3.5,"walk","ivory"], [20.8,"walk","plum"]]],
  [115, 1, 50, [[8.3,"walk","orange"], [23.9,"walk","navy"]]],
  [605, -1, 49, [[12.5,"walk","teal"], [28.3,"walk","red"]]],
  [625, 1, 51, [[4.4,"walk","gold"], [17.4,"walk","blue"]]],
];

function distance(t, lane) {
  const phase = TAU * t / DURATION;
  return t + 0.59 * Math.sin(phase + lane * 2) + 0.16 * Math.sin(phase * 3 - lane);
}

const actors = lanes.flatMap(([y, direction, speed, vehicles], lane) => vehicles.map(([at, type, color]) => {
  const [width, height, label] = shapes[type];
  return {y, direction, speed, lane, type, color:paint[color], width, height, label, at:distance(at, lane)};
}));

function visibleAt(t) {
  const result = [];
  for (const actor of actors) {
    const {lane, direction, speed, width, height, at} = actor;
    const offset = distance(t, lane) - at;
    // Wrap beyond the image edges, keeping a margin for cast shadows.
    const x = WIDTH / 2 + direction * speed * (offset - DURATION * Math.round(offset / DURATION));
    if (x < -width / 2 - 56 || x > WIDTH + width / 2) continue;
    const y = actor.y + 1.5 * Math.sin((t - at) * TAU / DURATION + lane);
    result.push({actor, x, y});
  }
  return result;
}

function sample(seq) {
  const detections = [];
  for (const {actor, x, y} of visibleAt(seq / FPS)) {
    const left = Math.max(0, Math.round(x - actor.width / 2));
    const right = Math.min(WIDTH, Math.round(x + actor.width / 2));
    if (right <= left) continue;
    const box = {x:left, y:Math.round(y - actor.height / 2), width:right - left, height:actor.height};
    detections.push({label:actor.label, confidence:1, box});
  }
  const timeUs = seq * 1e6 / FPS;
  return {seq, timeUs, requestedUs:timeUs, status:"ok", detections};
}

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function rect(c, color, x, y, w, h, radius = 0) {
  c.fillStyle = color;
  if (!radius) return c.fillRect(x, y, w, h);
  c.beginPath();
  c.roundRect(x, y, w, h, radius);
  c.fill();
}

function oval(c, color, x, y, w, h = w, angle = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, TAU);
  c.fill();
}

function shape(c, color, points) {
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i+1]);
  c.closePath();
  c.fill();
}

function line(c, color, width, x1, y1, x2, y2) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.stroke();
}

function gradient(c, x1, y1, x2, y2, ...stops) {
  const fill = c.createLinearGradient(x1, y1, x2, y2);
  for (let i = 0; i < stops.length; i++) fill.addColorStop(i / (stops.length - 1), stops[i]);
  return fill;
}

function surface(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// Grain is baked into the pavement once. The small repeating noise tile avoids
// reading back an entire canvas on every frame.
function grit(c, random) {
  const canvas = surface(192, 192);
  const tile = canvas.getContext("2d");
  const pixels = tile.createImageData(canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = random() < .5 ? 0 : 255;
    pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = v;
    pixels.data[i+3] = Math.floor(random() * 22);
  }
  tile.putImageData(pixels, 0, 0);
  rect(c, c.createPattern(canvas, "repeat"), 0, 0, WIDTH, HEIGHT);
}

function road(c, random) {
  rect(c, gradient(c, 0, 182, 0, 538, "#353b41", "#4e5459", "#43494e", "#50565a", "#32373d"), 0, 182, WIDTH, 356);
  for (const y of [231, 314, 406, 489]) {
    for (const d of [-17, 17]) {
      const track = gradient(c, 0, y+d-12, 0, y+d+12, "#13181f00", "#13181f40", "#13181f00");
      rect(c, track, 0, y+d-12, WIDTH, 24);
    }
  }
  for (let i = 0; i < 140; i++) {
    const x = random() * WIDTH;
    const y = 188 + random() * 344;
    line(c, "#15181f20", random() * 1.8, x, y, x + random() * 150, y + random() * 2 - 1);
  }
  for (const [x, y] of [[123,242],[463,477],[893,304],[1208,407]]) {
    oval(c, "#a79e8d80", x, y+1, 10);
    oval(c, "#20252a", x, y, 10);
    oval(c, "#494e51", x, y, 8.5);
    for (let i = -5; i <= 5; i += 2.5) {
      const length = Math.sqrt(55 - i*i);
      line(c, "#24272b", 1, x-length, y+i, x+length, y+i);
    }
  }
  for (const y of [191, 529]) rect(c, "#e7dbc0", 0, y, WIDTH, 2);
  for (const y of [271, 449]) {
    for (let x = -15; x < WIDTH; x += 125) {
      if (x > 920 && x < 1040) continue;
      rect(c, "#eae4d7", x, y-1.7, 61, 3.4);
      rect(c, "#c8bfa8", x+89, y-1.2, 2.7, 2.4);
    }
  }
  for (const y of [355, 362]) {
    rect(c, "#edb44c", 0, y, 953, 3.3);
    rect(c, "#edb44c", 1047, y, 233, 3.3);
  }
  for (let x = 0; x < WIDTH; x += 55) {
    if (x < 950 || x > 1050) rect(c, "#ffd381", x, 359.5, 3, 1.5);
  }
  // Paired advance arrows and a zebra crossing.
  for (const [y, direction] of [[231,-1], [314,-1], [406,1], [489,1]]) {
    for (const x of direction < 0 ? [325, 1160] : [155, 842]) {
      c.save();
      c.translate(x, y);
      c.scale(direction, 1);
      shape(c, "#e6e2d4c9", [-27,-3, 4,-3, 3,-11, 28,0, 3,11, 4,3, -27,3]);
      c.restore();
    }
  }
  for (let y = 197; y < 524; y += 24) rect(c, "#e9e3d6e8", 959, y, 82, 13);
  rect(c, "#eee8da", 1063, 196, 5, 158);
  rect(c, "#eee8da", 932, 366, 5, 158);
  for (let i = 0; i < 3500; i++) {
    rect(c, "#31383e38", random() * WIDTH, 192 + random() * 336, .5 + random() * 3, random() * 1.4);
  }
}


export function createJunction() {
  const total = FPS * DURATION;
  const run = {
    width:WIDTH, height:HEIGHT, fps:FPS, total, durationUs:DURATION * 1e6,
    floor:0, simulated:true, observations:Array.from({length:total}, (_, seq) => sample(seq)),
  };

  let ground, overhead;
  const sprites = new Map();
  function draw(c, seconds) {
    const t = Math.max(0, Math.min(DURATION, Number.isFinite(seconds) ? seconds : 0));
    // Allocate the large static layers only on first paint.
    if (!ground) {
      ground = surface(WIDTH, HEIGHT);
      overhead = surface(WIDTH, HEIGHT);
      landscape(ground.getContext("2d"), overhead.getContext("2d"));
    }
    c.drawImage(ground, 0, 0);
    for (const {actor, x, y} of visibleAt(t)) {
      const {type, color, width, height, direction, at} = actor;
      c.save();
      c.translate(x, y);
      if (type === "walk") {
        pedestrian(c, color, direction, Math.sin((30 * t + at) * TAU / DURATION));
      } else {
        const key = type + color;
        if (!sprites.has(key)) sprites.set(key, vehicle(actor));
        const shadow = type === "truck" || type === "bus" ? 27 : 15;
        rect(c, "#161c258c", -width/2 + shadow, -height/2 + shadow*.66, width, height, 7);
        rect(c, "#10141b82", -width/2 + 4, -height/2 + 4, width, height-2, 7);
        c.scale(direction, 1);
        c.drawImage(sprites.get(key), -width/2, -height/2, width, height);
      }
      c.restore();
    }
    c.drawImage(overhead, 0, 0);
  }

  function dispose() {
    for (const canvas of [ground, overhead, ...sprites.values()]) {
      if (canvas) canvas.width = canvas.height = 0;
    }
    ground = overhead = null;
    sprites.clear();
  }
  return {run, draw, dispose};
}


function pedestrian(c, color, direction, stride) {
  oval(c, "#302c2a46", 18, 12, 24, 5, .59);
  oval(c, "#25222463", 35, 23, 4);
  c.scale(direction, 1);
  for (const d of [-1, 1]) {
    oval(c, "#2f3542", d*stride*5, d*2.5, 3.5, 1.7);
    oval(c, "#965e3a", -d*stride*5, d*6, 1.8);
    line(c, color, 3.5, 0, d*5.6, -d*stride*4, d*5.7);
  }
  oval(c, "#24252570", 1.4, 1.5, 5.5, 6.8);
  oval(c, color, 0, 0, 5.1, 6.7);
  oval(c, "#ffedcb78", 0, -5, 3.1, 1.5);
  oval(c, "#cd8758", 3.4, 0, 2.8, 2.7);
  oval(c, "#392a24", 1.6, 0, 3.6);
  oval(c, "#896549", 1, -1.6, 2.4, 1.5);
}

function windowGlass(c, x, y, w, h) {
  return gradient(c, x, y, x+w, y+h, "#182835", "#3c566a", "#1d2d3a", "#0f1924");
}

function car(c, color, long) {
  // Local axes from 0…108 and −24…24. A longer roof distinguishes the estate.
  const back = long ? 8 : 18;
  rect(c, "#121a23", 0, -20.5, 107.5, 41, 9);
  rect(c, color, 1, -20, 106, 40, 9);
  rect(c, gradient(c, 0,-20,0,20, "#fff5da9c", "#ffffff00", "#fff7de0d", "#162a3c22", "#0b121d9c"), 1,-20,106,40,9);
  for (const sign of [-1,1]) {
    c.save();
    c.scale(1, sign);
    rect(c, "#18252c", 18, 18.8, 71, 1.7, .8);
    rect(c, "#ffeed291", 10, 17.5, 86, .9);
    // Tail lights, headlamps and mirror.
    rect(c, "#551a18", 1.2, 8, 5.2, 10, 2);
    rect(c, "#ff644e", 2.1, 9, 2.6, 8, 1.3);
    shape(c, "#29343d", [95,18,106,8,105,15,102,18]);
    shape(c, "#fff9cb", [96,17,105,9,104,15,101,17]);
    line(c, "#112431", 2, 73,17,70,22);
    rect(c, color, 68,19,4.4,5,2);
    line(c, "#fff1de9e", 1, 71.5,19,71.5,22);
    line(c, "#19253480", .9, 80,15,99,12);
    line(c, "#fff9e87d", .9, 80,14,99,11);
    rect(c, "#151c2c", back-1, 10, 63-back, 6, 3);
    line(c, "#a2bec2", 1, back+3,15.5,63,15.5);
    rect(c, color, 44,10,2,7);
    for (const x of [30,53]) line(c, "#13202d8a", 1.2, x,16.9,x+5,16.9);
    c.restore();
  }
  // Front and rear glass with a reflected strip of sky.
  rect(c, "#141b24", back-6, -14.5, 25, 29, 5);
  rect(c, windowGlass(c,back-5,-13,16,26), back-5,-13,20,26,4);
  shape(c, "#16202b", [58,-15.8, 77,-14.6, 80,-9, 80,10, 77,14.6, 58,15.8]);
  rect(c, windowGlass(c,61,-14,17,28), 61,-14,17,28,4);
  shape(c, "#d2eef135", [65,-13,74,-13,78,-9,78,-4,65,2]);
  rect(c, "#26313b73", back+6,-12.5,60-back,26,4);
  rect(c, color, back+4,-13,60-back,26,4);
  rect(c, gradient(c,0,-13,0,13,"#fff3d797","#f6ffff22","#e7e6db08","#2432465b"), back+4,-13,60-back,26,4);
  if (long) {
    rect(c, "#0f1b24", 41,-9.5,16,19,2);
    rect(c, windowGlass(c,42,-9,14,17), 42,-8.5,14,17,2);
    for (const y of [-12,11]) {
      line(c,"#23303a", 1.7, 16,y,61,y);
      line(c,"#d8e1dc", .9, 16,y-.4,61,y-.4);
    }
  }
  rect(c, "#1b2730", 104,-8,3,16,1.5);
  rect(c, "#d9d9ca", 105,-3,1.4,6);
  rect(c, "#fff2d7", 1,-3,1.2,6);
  line(c,"#ffffff65", 2, 38,-11,58,-11);
}

function commercial(c, width, height, color, bus) {
  const h = height/2 - 3;
  rect(c, "#18202b", 2,-h,width-2,2*h,6);
  const start = bus ? 0 : width-38;
  rect(c, color, start,-h+1,width-start-2,2*h-2,6);
  rect(c, gradient(c, 0,-h,0,h, "#fff6efa6","#fff0dc00","#141c2d60"), start,-h+1,width-start-2,2*h-2,6);
  rect(c, windowGlass(c, width-11,-h,11,2*h), width-13,-h+3,10,2*h-6,4);
  for (const d of [-1,1]) {
    rect(c, "#ff6247", 0, h*d-4, 5,8,2);
    rect(c, "#fff5c3", width-2, (h-7)*d-2, 2,4,1);
    rect(c, "#19242e", width-9,h*d-3,4,6,1);
    if (bus) {
      rect(c,"#1b2b3b", 6, d*(h-3)-1.5, width-22,3);
      for (let x=12; x<width-24; x+=25) rect(c, color, x, d*(h-3)-1.5, 1.6, 3);
    }
  }
  const roof = bus ? width-21 : width-43;
  const edge = bus ? h-8 : h;
  rect(c, "#16253465", 3,-edge+1,roof,2*edge+1,2);
  rect(c, gradient(c,0,-edge,0,edge,"#fffff6","#efe9d8","#e3e6e1","#a1a6a3"), 2,-edge,roof,2*edge,2);
  line(c, "#ffffff", 1.5, 3,-edge+1,roof,-edge+1);
  line(c, "#737c84", 2, 3,edge-1,roof,edge-1);
  if (bus) {
    for (const x of [24,117]) {
      rect(c,"#43506060", x+3,-9,43,23,2);
      rect(c,"#d2d6cf", x,-12,43,23,2);
      rect(c,"#f5f3eb", x,-12,42,2);
      for (const offset of [12,30]) {
        oval(c, "#899497",x+offset,0,8);
        oval(c, "#394952",x+offset,0,6.5);
        oval(c, "#b9c3c4",x+offset,0,2);
        for (let i=-4; i<=4; i+=2) line(c, "#b3bfc1",.7,x+offset-5,i,x+offset+5,i);
      }
    }
    for (const x of [80,174]) {
      rect(c, "#182c3c", x,-10,13,20,1);
      rect(c, windowGlass(c,x,-9,10,18), x+1,-9,11,18);
    }
  } else {
    for (let x=8; x<roof; x+=7) {
      line(c, "#56586129",1,x,-edge+3,x,edge-3);
      line(c, "#ffffff94",1,x+1,-edge+3,x+1,edge-3);
    }
    for (const d of [-1,1]) {
      rect(c, "#153346",width-34,d*19-1.5,18,3,1);
      rect(c, "#ffffff50",width-36,d*14-1,18,2,1);
    }
  }
}

function vehicle(actor) {
  const {width, height, color, type} = actor;
  const canvas = surface(width * 2, height * 2);
  const c = canvas.getContext("2d");
  c.scale(2,2);
  c.translate(0,height/2);
  if (type === "sedan" || type === "estate") {
    c.scale(width/108,height/48);
    car(c, color, type === "estate");
  } else {
    commercial(c, width, height, color, type === "bus");
  }
  return canvas;
}


function pavement(c, random) {
  rect(c, "#b4afa1", 0,0,WIDTH,HEIGHT);
  const flags = ["#beb9ab", "#c6beae", "#bfb9aa", "#c4bbac", "#c8c0b0"];
  for (let i=0; i<24; i++) {
    for (let x=-40; x<WIDTH; x+=40) {
      rect(c, flags[Math.floor(random()*flags.length)], x+(i%2)*20, i*30, 39,29);
    }
  }
  road(c,random);
  for (const edge of [181,539]) {
    const side = edge > HEIGHT/2 ? 1 : -1;
    c.save();
    c.translate(0,edge);
    c.scale(1,side);
    rect(c, "#19202990",0,-8,WIDTH,8);
    rect(c, "#7f7b72",0,0,WIDTH,7);
    for (let x=0; x<WIDTH; x+=35) rect(c, "#e2d9c2",x,.5,34.4,6.1);
    rect(c, "#f6b54d",955,4,90,18,2);
    for (let x=958; x<1045; x+=4) {
      for (const y of [7,11,15,19]) oval(c,"#b27c3599",x,y,1.1);
    }
    for (const x of [135,572,972,1200]) {
      rect(c, "#222932",x,-8,28,8);
      for (let i=0; i<28; i+=3) rect(c,"#717170",x+i,-7,1,6);
    }
    c.restore();
  }
}

function bench(c, x, y) {
  rect(c,"#483b3060",x+6,y+7,51,14,2);
  for (let i=0; i<4; i++) {
    rect(c, i === 0 ? "#ac652d" : "#a9693b",x,y+i*3.7,51,3.4);
    rect(c,"#edb57d",x,y+i*3.7,51,.9);
  }
  for (const u of [x+3,x+46]) rect(c,"#3f4643",u,y,2,15);
}

function facade(c, x, y, width, paint) {
  rect(c,"#26353c",x,y,width,36);
  for (let i=x+2; i<x+width-5; i+=30) rect(c,"#86a4aa",i,y+30,27,5);
  rect(c,"#1a22243a",x+9,y+23,width,35);
  rect(c,"#38373742",x+3,y+35,width,11);
  for (let i=x+9; i<x+width-8; i+=16) {
    rect(c,paint,i,y+27,8,17,1);
    rect(c,"#f8e7cb",i+8,y+27,8,17,1);
  }
  rect(c,"#ffffff40",x+9,y+27,width-12,2);
  rect(c,"#575855",x,y,width,28);
  for (let i=0; i<28; i+=5) rect(c,"#787970",x,y+i,width,3);
  rect(c,"#d3c7ae",x,y+23,width,4);
}

function parasol(c, x, y, color) {
  oval(c,"#28323b40",x+16,y+10,26);
  for (const d of [-1,1]) {
    rect(c,"#68534163",x+d*27-2,y-2,10,11,2);
    rect(c,"#685341",x+d*27-5,y-5,10,11,2);
    rect(c,"#9f693d",x+d*27-4,y-4,8,9,1);
    rect(c,"#d9925b",x+d*31-1,y-5,2,11);
  }
  for (let i=0; i<8; i++) {
    const a = i*TAU/8, b = (i+1)*TAU/8;
    const points = [x,y,x+25*Math.cos(a),y+25*Math.sin(a),x+25*Math.cos(b),y+25*Math.sin(b)];
    shape(c, color, points);
    const light = Math.sin(a) + Math.cos(a);
    shape(c, light > 0 ? "#392f2736" : "#fff7cf45", points);
    line(c,"#fffad161",.9,x,y,points[2],points[3]);
  }
  oval(c,"#eee3cc",x,y,2);
}

function planter(c, x, y, width, random) {
  rect(c,"#34342b61",x+3,y+4,width,29,6);
  rect(c,"#e2daca",x,y,width,29,6);
  rect(c,"#474630",x+2,y+2,width-4,25,5);
  for (let i=0; i<width; i++) {
    const u = x+6+random()*(width-12), v = y+6+random()*17;
    const r = 3+random()*4;
    oval(c, "#3d5234",u,v,r,r*.9);
    oval(c, random()>.6?"#799351":"#567544",u-1,v-1,r*.83,r*.73);
    oval(c, random()>.8?"#ffc436":"#c0bd63",u-2,v-3,1.4);
  }
}

// Branch shadows, an irregular crown and groups of sunlit leaves. Trees are
// baked into the two landscape layers once and never redrawn during playback.
function tree(c, x, y, radius, random, autumn = false) {
  const greens = autumn
    ? ["#6b4e25","#9f6325","#bb762a","#dc9132","#efaa3b","#fac55a","#ffda79"]
    : ["#1d392c","#2e4a2f","#47622e","#5d792e","#839337","#a7b146","#c3c960"];
  const leaves = [];
  for (let i=0; i<55; i++) {
    const a = random()*TAU, d = Math.sqrt(random())*.83;
    const u = Math.sin(a)*d, v = Math.cos(a)*d;
    const r = (.12 + random()*.2) * radius;
    leaves.push({u:x+u*radius, v:y+v*radius, r, tone:Math.round(2.3-u-v+random()*.7)});
  }
  c.save();
  c.globalAlpha = .27;
  c.fillStyle = "#0b1825";
  c.beginPath();
  for (const {u,v,r} of leaves) {
    const sx = u+radius*1.5, sy = v+radius*.97;
    c.moveTo(sx+r,sy);
    c.arc(sx,sy,r,0,TAU);
  }
  c.fill();
  c.restore();
  line(c, "#17202c75",5,x,y,x+radius*1.4,y+radius*.9);
  oval(c,"#1c332781",x+5,y+6,radius*.95);
  oval(c,greens[0],x,y,radius*.9);
  leaves.sort((a,b) => b.u+b.v-a.u-a.v);
  for (const {u,v,r,tone} of leaves) {
    oval(c,greens[0],u+1,v+2,r,r*.94);
    oval(c,greens[tone-1],u,v,r,r*.95);
    for (let j=0; j<15; j++) {
      const a = random()*TAU;
      const d = Math.sqrt(random())*.95;
      const dx = d*Math.sin(a), dy = d*Math.cos(a);
      const size = r*(.15+.25*random());
      const k = Math.min(greens.length-1, Math.max(0,tone-Math.round(dx+dy+random())));
      oval(c, greens[k],u+dx*r,v+dy*r,size,size*.83);
      oval(c, greens[Math.min(6,k+1)],u+dx*r-1,v+dy*r-1,size*.59,size*.43);
    }
  }
}

function lamp(c, x, edge) {
  const side = edge < HEIGHT/2 ? 1 : -1;
  const y = edge - side*10;
  line(c, "#0e1e2a77",2,x,y,x+100,y+66);
  line(c, "#0e1e2a77",2,x+100,y+66,x+100,y+66+side*18);
  oval(c,"#0e1e2a77",x+100,y+66+side*20,4,9);
  oval(c,"#474338",x,y,4);
  line(c,"#30393b",3,x,y,x,y+side*20);
  line(c,"#d3cfb7",1,x-1,y,x-1,y+side*20);
  oval(c,"#334045",x,y+side*20,4.5,9);
  oval(c,"#bcbdb1",x-1,y+side*20-1,3.5,8);
}

function landscape(c, over) {
  const random = randomSequence(704481);
  pavement(c, random);
  for (const [x,y,w] of [[36,139,166],[473,139,112],[711,139,149],[1090,139,136],[128,552,130],[330,552,140],[681,552,108],[1128,552,111]]) {
    planter(c,x,y,w,random);
  }
  for (const [x,y] of [[226,148],[400,148],[625,148],[888,148],[1250,148],[45,558],[276,558],[496,558],[838,558],[1049,558]]) bench(c,x,y);
  facade(c,160,-4,395,"#32766c");
  facade(c,813,-7,360,"#bc5035");
  facade(c,250,693,470,"#b95e2f");
  facade(c,884,692,301,"#418381");
  for (const x of [271,342,413]) parasol(c,x,58,"#f2c562");
  for (const x of [380,451,522,593]) parasol(c,x,666,"#f4e4c6");
  grit(c,random);
  for (const x of [240,620,1078]) lamp(over,x,181);
  for (const x of [65,542,919]) lamp(over,x,539);
  for (const [x,y,r,autumn] of [
    [-7,1,71],[75,16,53],[192,11,62,true],[606,4,68],[702,11,60],
    [812,9,63,true],[1209,0,73],[1293,9,53],
    [112,163,33],[515,163,33],[770,163,33],[1150,163,33,true],
    [20,716,70],[108,713,59,true],[251,713,67],[660,708,61],
    [778,706,60],[869,714,66,true],[1116,714,65],[1267,717,70],
    [193,557,33],[403,557,33,true],[744,557,33],[1186,557,33],
  ]) tree(over,x,y,r,random,autumn);
  rect(over,gradient(over,0,0,WIDTH,HEIGHT,"#ffe4942b","#f9c4700d","#0b203127"),0,0,WIDTH,HEIGHT);
}
