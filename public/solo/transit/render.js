// Transit Lines: canvas drawing (soft pastels, day or night). Everything is drawn in world units under one transform.
import { sampleAt } from './geom.js';
import { STATION_R, LINE_W, STATION_CAP, INTERCHANGE_CAP, BASE_CAP, CARRIAGE_CAP } from './sim.js';

// Two looks, both pastel: day (cream paper) and night (deep slate). game.js picks one.
export const THEMES = {
  day: {
    out: '#ebe4d6', city: '#f8f4ec',
    street: 'rgba(150,135,110,0.10)', avenue: 'rgba(150,135,110,0.17)',
    roof: 'rgba(244,196,168,0.32)', park: 'rgba(168,214,186,0.38)',
    water: '#cfe5f0', bank: 'rgba(120,175,205,0.55)',
    stationFill: '#ffffff', stationEdge: '#4b5064', ink: 'rgba(75,80,100,', rider: '#5d6276',
    casing: '#ffffff', trainInk: '#4b5064', trainEdge: 'rgba(75,80,100,0.45)',
    alarm: '#e5808a', alarmSoft: 'rgba(229,128,138,0.22)', arm: 'rgba(142,180,236,0.85)',
    vignette: 'rgba(150,125,90,0.10)',
  },
  night: {
    out: '#14161f', city: '#1c1f2c',
    street: 'rgba(190,200,235,0.05)', avenue: 'rgba(190,200,235,0.09)',
    roof: 'rgba(187,163,230,0.10)', park: 'rgba(134,207,166,0.09)',
    water: '#2c3e5c', bank: 'rgba(142,180,236,0.5)',
    stationFill: '#1c1f2c', stationEdge: '#ecebf5', ink: 'rgba(236,235,245,', rider: '#cfcde0',
    casing: '#1c1f2c', trainInk: '#1c1f2c', trainEdge: 'rgba(20,22,31,0.6)',
    alarm: '#f2a0a8', alarmSoft: 'rgba(242,160,168,0.22)', arm: 'rgba(142,180,236,0.9)',
    vignette: 'rgba(0,0,0,0.28)',
  },
};
let T = THEMES.day;
export function setTheme(name) { T = THEMES[name] || THEMES.day; }

// ---------- shapes ----------
export function addShape(ctx, shape, x, y, r) {
  switch (shape) {
    case 'circle':
      ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); break;
    case 'triangle': {
      const R = r * 1.3;
      ctx.moveTo(x, y - R);
      ctx.lineTo(x + R * 0.866, y + R * 0.5); ctx.lineTo(x - R * 0.866, y + R * 0.5); ctx.closePath();
      break;
    }
    case 'square': { const h = r * 0.9; ctx.rect(x - h, y - h, h * 2, h * 2); break; }
    case 'diamond': {
      const R = r * 1.22;
      ctx.moveTo(x, y - R); ctx.lineTo(x + R, y); ctx.lineTo(x, y + R); ctx.lineTo(x - R, y); ctx.closePath(); break;
    }
    case 'star': {
      const R = r * 1.32, q = R * 0.48;
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? q : R;
        if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath(); break;
    }
    case 'cross': {
      const a = r * 1.05, b = r * 0.38;
      ctx.moveTo(x - b, y - a); ctx.lineTo(x + b, y - a); ctx.lineTo(x + b, y - b); ctx.lineTo(x + a, y - b);
      ctx.lineTo(x + a, y + b); ctx.lineTo(x + b, y + b); ctx.lineTo(x + b, y + a); ctx.lineTo(x - b, y + a);
      ctx.lineTo(x - b, y + b); ctx.lineTo(x - a, y + b); ctx.lineTo(x - a, y - b); ctx.lineTo(x - b, y - b);
      ctx.closePath(); break;
    }
    case 'pentagon': {
      const R = r * 1.12;
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + i * Math.PI * 2 / 5;
        if (i) ctx.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R); else ctx.moveTo(x + Math.cos(a) * R, y + Math.sin(a) * R);
      }
      ctx.closePath(); break;
    }
    default:
      ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2);
  }
}

// ---------- city backdrop (generated once per game) ----------
const cityCache = new WeakMap();
function city(g) {
  let c = cityCache.get(g);
  if (c) return c;
  const E = g.extent(), X1 = E.x + E.w, Y1 = E.y + E.h; // all the map the city may grow into
  const streets = [], avenues = [];
  for (let x = E.x + 20 + Math.random() * 30, i = 0; x < X1; x += 30 + Math.random() * 34, i++) (i % 5 === 2 ? avenues : streets).push([x, E.y, x, Y1]);
  for (let y = E.y + 20 + Math.random() * 30, i = 0; y < Y1; y += 30 + Math.random() * 34, i++) (i % 5 === 2 ? avenues : streets).push([E.x, y, X1, y]);
  // a couple of diagonal boulevards per first-map area
  for (let k = 0; k < Math.round(2 * g.maxF); k++) {
    const x0 = E.x + Math.random() * E.w, dir = Math.random() < 0.5 ? 1 : -1;
    avenues.push([x0, E.y, x0 + dir * E.h, Y1]);
  }
  // small peach rooftops and mint park patches
  const roofs = [], parks = [];
  const n = Math.round(E.w * E.h / 5200);
  for (let i = 0; i < n; i++) {
    const x = E.x + Math.random() * E.w, y = E.y + Math.random() * E.h;
    const s = 3 + Math.random() * 5;
    (Math.random() < 0.7 ? roofs : parks).push([x, y, s]);
  }
  c = { streets, avenues, roofs, parks, water: g.water.path(), E };
  cityCache.set(g, c);
  return c;
}

// The map changes only when the camera moves or zooms, so it is painted once into a layer
// that covers the view plus a margin, and copied each frame. A big city map (40 km of
// coastline) then costs the same per frame as a small one.
const layers = new WeakMap();
function drawMapLayer(ctx, g, C, view) {
  const { dpr, cw, ch, scale, ox, oy } = view;
  const want = scale * dpr;
  const vx = -ox / scale, vy = -oy / scale, vw = cw / scale, vh = ch / scale;
  let L = layers.get(g);
  if (!L || L.theme !== T || Math.abs(want / L.want - 1) > 0.05
      || vx < L.x || vy < L.y || vx + vw > L.x + L.w || vy + vh > L.y + L.h) {
    const m = 0.12 * Math.max(vw, vh);
    const x = vx - m, y = vy - m, w = vw + 2 * m, h = vh + 2 * m;
    const res = Math.min(want, 4096 / Math.max(w, h)); // keep the layer a sane size
    const canvas = L ? L.canvas : document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(w * res)); canvas.height = Math.max(1, Math.ceil(h * res));
    const k = canvas.getContext('2d');
    k.setTransform(res, 0, 0, res, -x * res, -y * res);
    paintMap(k, C, 1 / scale);
    L = { canvas, x, y, w, h, want, theme: T };
    layers.set(g, L);
  }
  ctx.drawImage(L.canvas, L.x, L.y, L.w, L.h);
}
function paintMap(ctx, C, px) {
  const E = C.E;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.fillStyle = T.city; ctx.fillRect(E.x, E.y, E.w, E.h);
  ctx.strokeStyle = T.street; ctx.lineWidth = Math.max(1.2, px); strokeSegs(ctx, C.streets);
  ctx.strokeStyle = T.avenue; ctx.lineWidth = Math.max(3, 2 * px); strokeSegs(ctx, C.avenues);
  ctx.fillStyle = T.roof;
  ctx.beginPath(); for (const [x, y, sz] of C.roofs) ctx.rect(x, y, sz, sz); ctx.fill();
  ctx.fillStyle = T.park;
  ctx.beginPath(); for (const [x, y, sz] of C.parks) ctx.rect(x, y, sz * 1.6, sz * 1.6); ctx.fill();
  // water and its banks (the outlines run past the map edge, so keep them inside it)
  ctx.save();
  ctx.beginPath(); ctx.rect(E.x, E.y, E.w, E.h); ctx.clip();
  ctx.fillStyle = T.water; ctx.fill(C.water, 'evenodd');
  ctx.strokeStyle = T.bank; ctx.lineWidth = Math.max(1.5, 1.2 * px);
  ctx.stroke(C.water);
  ctx.restore();
}

// The stretches of a polyline over water long enough to need a tunnel (the same test the
// game counts tunnels with), as polylines. Built lines are cached by their point array.
const wetCache = new WeakMap();
function wetPieces(g, pts, cache) {
  if (cache && wetCache.has(pts)) return wetCache.get(pts);
  const w = g.water, step = w.cell * 0.3, out = [];
  let cur = null, run = 0;
  const flush = () => { if (cur && cur.length > 1 && run >= w.minRun) out.push(cur); cur = null; run = 0; };
  for (let s = 0; s < pts.length - 1; s++) {
    const a = pts[s], b = pts[s + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y), k = Math.max(1, Math.ceil(len / step));
    for (let q = s ? 1 : 0; q <= k; q++) {
      const t = q / k, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      if (w.isWater(x, y)) {
        if (cur) { cur.push({ x, y }); run += len / k; } else { cur = [{ x, y }]; run = 0; }
      } else flush();
    }
  }
  flush();
  if (cache) wetCache.set(pts, out);
  return out;
}

function strokeSegs(ctx, segs) {
  ctx.beginPath();
  for (const s of segs) { ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); }
  ctx.stroke();
}
function polyline(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath();
}

// A pastel line on a thin white edge (keeps lines apart where they cross).
function drawLine(ctx, pts, color, w, alpha = 1) {
  polyline(ctx, pts);
  ctx.globalAlpha = 0.9 * alpha; ctx.strokeStyle = T.casing; ctx.lineWidth = w * 1.45; ctx.stroke();
  ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
  ctx.globalAlpha = 1;
}

// Points of a station list (and an optional loose end) for drag previews.
function listPoints(g, list, loop, tailPt) {
  const pts = [];
  const n = list.length - 1 + (loop ? 1 : 0);
  for (let j = 0; j < n; j++) pts.push(...g.segmentLegs(list[j], list[(j + 1) % list.length]));
  if (!pts.length && list.length) { const s = g.byId.get(list[0]); pts.push({ x: s.x, y: s.y }); }
  if (tailPt) {
    const s = g.byId.get(list[list.length - 1]);
    pts.push(...g.legsBetween(s, tailPt));
  }
  return pts;
}

export function render(ctx, g, view, ui, now) {
  const { dpr, cw, ch, scale, ox, oy } = view;
  const px = 1 / scale;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = T.out; ctx.fillRect(0, 0, cw * dpr, ch * dpr);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const C = city(g);

  // the map (city, water, banks) from a cached layer
  drawMapLayer(ctx, g, C, view);

  const drag = ui.drag;
  const pulling = drag && drag.detach ? drag.detach : null; // a station being pulled off a line
  const editing = pulling ? pulling.lineId
    : drag && drag.lineId !== undefined && drag.lineId !== null ? drag.lineId : -1;

  // lines
  for (const L of g.lines) {
    if (L.id === editing) continue;
    if (ui.highlight === L.id) {
      polyline(ctx, L.path.pts);
      ctx.strokeStyle = L.color; ctx.globalAlpha = 0.2 + 0.12 * Math.sin(now * 6);
      ctx.lineWidth = LINE_W * 3.4; ctx.stroke(); ctx.globalAlpha = 1;
    }
    drawLine(ctx, L.path.pts, L.color, LINE_W);
  }
  // drag preview
  let preview = null;
  if (pulling) {
    // the line as it will be without the station, plus a loose strand to the finger
    if (!pulling.gone) preview = { pts: listPoints(g, pulling.list, pulling.loop, null), color: pulling.color };
    const st = g.byId.get(drag.sid);
    ctx.save();
    ctx.setLineDash([LINE_W * 1.2, LINE_W]); ctx.globalAlpha = 0.55;
    ctx.strokeStyle = pulling.ok ? pulling.color : T.alarm; ctx.lineWidth = LINE_W * 0.6;
    ctx.beginPath(); ctx.moveTo(st.x, st.y); ctx.lineTo(drag.cur.x, drag.cur.y); ctx.stroke();
    ctx.restore();
    if (preview && preview.pts.length > 1) drawLine(ctx, preview.pts, preview.color, LINE_W, 0.9);
  } else if (drag && drag.mode !== 'pull' && drag.list && drag.list.length) {
    if (drag.mode === 'insert') {
      const L = g.lineById(drag.lineId);
      const k = L.stations.length, n = k - 1 + (L.loop ? 1 : 0);
      const mid = drag.hover ? g.byId.get(drag.hover) : drag.cur;
      const pts = [];
      for (let j = 0; j < n; j++) {
        const a = L.stations[j], b = L.stations[(j + 1) % k];
        if (j === drag.seg) pts.push(...g.legsBetween(g.byId.get(a), mid), ...g.legsBetween(mid, g.byId.get(b)));
        else pts.push(...g.segmentLegs(a, b));
      }
      preview = { pts, color: L.color };
    } else {
      preview = { pts: listPoints(g, drag.list, drag.loop, drag.loop ? null : drag.cur), color: drag.color };
    }
    if (preview.pts.length > 1) drawLine(ctx, preview.pts, preview.color, LINE_W, 0.9);
  }

  // tunnels: where a line runs over water it turns into a dashed underpass
  const tunnelPaths = g.lines.filter((L) => L.id !== editing && L.tunnels).map((L) => [wetPieces(g, L.path.pts, true), L.color]);
  if (preview && preview.pts.length > 1) tunnelPaths.push([wetPieces(g, preview.pts, false), preview.color]);
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.strokeStyle = T.water; ctx.lineWidth = LINE_W * 3.2;
  for (const [pieces] of tunnelPaths) for (const p of pieces) { polyline(ctx, p); ctx.stroke(); }
  ctx.setLineDash([LINE_W * 0.9, LINE_W * 0.75]); ctx.globalAlpha = 0.85; ctx.lineWidth = LINE_W * 0.55;
  for (const [pieces, color] of tunnelPaths) {
    ctx.strokeStyle = color;
    for (const p of pieces) { polyline(ctx, p); ctx.stroke(); }
  }
  ctx.restore();

  // line-end tabs (drag them to extend or shorten)
  for (const L of g.lines) {
    if (L.id === editing) continue;
    for (const h of L.handles) {
      ctx.strokeStyle = L.color; ctx.lineWidth = LINE_W;
      ctx.beginPath(); ctx.moveTo(h.bx, h.by); ctx.lineTo(h.x, h.y); ctx.stroke();
      ctx.lineWidth = LINE_W * 0.95;
      ctx.beginPath();
      ctx.moveTo(h.x - h.uy * LINE_W * 1.5, h.y + h.ux * LINE_W * 1.5);
      ctx.lineTo(h.x + h.uy * LINE_W * 1.5, h.y - h.ux * LINE_W * 1.5);
      ctx.stroke();
    }
  }

  // trains
  for (const tr of g.trains) drawTrain(ctx, g, tr);

  // stations
  const pulse = 0.5 + 0.5 * Math.sin(now * 7);
  const riders = new Map(), reg = g.region();
  for (const s of g.stations) {
    const age = g.t - s.born;
    const k = age < 0.45 ? easeOutBack(Math.max(0.01, age / 0.45)) : 1;
    const r = STATION_R * k;
    if (age < 1.2) {
      ctx.strokeStyle = T.stationEdge; ctx.globalAlpha = Math.max(0, 1 - age / 1.2) * 0.6; ctx.lineWidth = 2 * px + 1;
      ctx.beginPath(); ctx.arc(s.x, s.y, r + age * 45, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (ui.hoverStation === s.id || (drag && drag.hover === s.id)) {
      ctx.fillStyle = T.ink + '0.08)';
      ctx.beginPath(); ctx.arc(s.x, s.y, STATION_R * 2.1, 0, Math.PI * 2); ctx.fill();
    }
    if (ui.armInterchange && !s.interchange) {
      ctx.strokeStyle = T.arm; ctx.lineWidth = 2.5 * px + 1;
      ctx.beginPath(); ctx.arc(s.x, s.y, STATION_R * (1.9 + 0.2 * pulse), 0, Math.PI * 2); ctx.stroke();
    }
    if (s.interchange) {
      ctx.beginPath(); addShape(ctx, s.shape, s.x, s.y, r * 1.55);
      ctx.fillStyle = T.stationFill; ctx.fill();
      ctx.strokeStyle = T.stationEdge; ctx.lineWidth = 2.6; ctx.stroke();
    }
    ctx.beginPath(); addShape(ctx, s.shape, s.x, s.y, r);
    ctx.fillStyle = T.stationFill; ctx.fill();
    ctx.strokeStyle = T.stationEdge; ctx.lineWidth = 3.4; ctx.stroke();
    if (pulling && drag.sid === s.id) {
      const m = STATION_R * 0.55;
      ctx.strokeStyle = pulling.ok ? pulling.color : T.alarm; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(s.x - m, s.y - m); ctx.lineTo(s.x + m, s.y + m);
      ctx.moveTo(s.x + m, s.y - m); ctx.lineTo(s.x - m, s.y + m); ctx.stroke();
    }

    if (s.crowd > 0 || g.lost === s.id) {
      const rr = STATION_R * (s.interchange ? 2.35 : 1.95);
      ctx.lineWidth = 5;
      ctx.strokeStyle = T.alarmSoft;
      ctx.beginPath(); ctx.arc(s.x, s.y, rr, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = T.alarm;
      if (s.crowd > 0.5 || g.lost === s.id) {
        ctx.globalAlpha = 0.18 + 0.22 * pulse; ctx.lineWidth = 12;
        ctx.beginPath(); ctx.arc(s.x, s.y, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * s.crowd); ctx.stroke();
        ctx.globalAlpha = 1; ctx.lineWidth = 5;
      }
      ctx.beginPath(); ctx.arc(s.x, s.y, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * s.crowd); ctx.stroke();
    }
    // waiting riders queue beside the station
    const n = Math.min(s.waiting.length, 18);
    if (n) {
      const cap = s.interchange ? INTERCHANGE_CAP : STATION_CAP;
      const side = s.x > reg.x + reg.w - 95 ? -1 : 1;
      const x0 = s.x + side * (STATION_R * (s.interchange ? 1.75 : 1) + 10), y0 = s.y - STATION_R * 0.5;
      for (let i = 0; i < n; i++) {
        const shape = s.waiting[i];
        const over = i >= cap;
        const key = over ? 'over' : 'ok';
        if (!riders.has(key)) riders.set(key, []);
        riders.get(key).push([shape, x0 + side * (i % 6) * 11, y0 + Math.floor(i / 6) * 11]);
      }
    }
  }
  for (const [key, list] of riders) {
    ctx.beginPath();
    for (const [shape, x, y] of list) addShape(ctx, shape, x, y, 4.2);
    ctx.fillStyle = key === 'over' ? T.alarm : T.rider; ctx.fill();
  }

  // delivery pops
  for (const f of g.fx) {
    const a = (g.t - f.t) / 0.8;
    ctx.strokeStyle = T.stationEdge; ctx.globalAlpha = Math.max(0, 0.45 * (1 - a)); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(f.x, f.y, STATION_R + 4 + a * 22, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // lost station spotlight
  if (g.over && g.lost) {
    const s = g.byId.get(g.lost);
    ctx.strokeStyle = T.alarm; ctx.globalAlpha = 0.6 * pulse; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(s.x, s.y, STATION_R * (3 + pulse), 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // faint vignette in screen space
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const vg = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.4, cw / 2, ch / 2, Math.hypot(cw, ch) * 0.62);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, T.vignette);
  ctx.fillStyle = vg; ctx.fillRect(0, 0, cw, ch);
}

function easeOutBack(t) { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }

function poseAt(L, d) {
  const P = L.path;
  if (L.loop) d = ((d % P.len) + P.len) % P.len;
  else d = Math.max(0, Math.min(P.len, d));
  const c = sampleAt(P, d);
  const a = sampleAt(P, L.loop ? (d - 6 + P.len) % P.len : d - 6), b = sampleAt(P, L.loop ? (d + 6) % P.len : d + 6);
  let ang = Math.atan2(b.y - a.y, b.x - a.x);
  if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) ang = 0;
  return { x: c.x, y: c.y, ang };
}

function drawTrain(ctx, g, tr) {
  const L = tr.line, cars = 1 + tr.carriages, len = 24, gap = 4, w = 12;
  let seat = 0;
  for (let c = 0; c < cars; c++) {
    const p = poseAt(L, tr.pos - tr.facing * c * (len + gap));
    ctx.save();
    ctx.translate(p.x, p.y); ctx.rotate(p.ang);
    const l = c === 0 ? len : len - 4;
    ctx.fillStyle = L.color;
    ctx.beginPath(); roundRect(ctx, -l / 2, -w / 2, l, w, 3.5); ctx.fill();
    ctx.strokeStyle = T.trainEdge; ctx.lineWidth = 1.2; ctx.stroke();
    // riders on board, drawn in soft charcoal on the pastel body
    const seats = c === 0 ? BASE_CAP : CARRIAGE_CAP, cols = seats / 2;
    ctx.beginPath();
    for (let k = 0; k < seats && seat < tr.cargo.length; k++, seat++) {
      const col = k % cols, row = Math.floor(k / cols);
      addShape(ctx, tr.cargo[seat], -l / 2 + (l / cols) * (col + 0.5), (row ? 1 : -1) * 2.8, 2.3);
    }
    ctx.fillStyle = T.trainInk; ctx.fill();
    ctx.restore();
  }
}

// A small picture of a map's water (menu and editor previews). water must be built for w × h.
export function drawMapPreview(ctx, water, w, h, theme = T) {
  ctx.fillStyle = theme.city; ctx.fillRect(0, 0, w, h);
  const p = water.path();
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
  ctx.fillStyle = theme.water; ctx.fill(p, 'evenodd');
  ctx.strokeStyle = theme.bank; ctx.lineWidth = 1; ctx.stroke(p);
  ctx.restore();
}
export function currentTheme() { return T; }
