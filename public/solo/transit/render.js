// Night Transit: canvas drawing. Everything is drawn in world units under one transform.
import { metroLegs, sampleAt } from './geom.js';
import { STATION_R, LINE_W, STATION_CAP, INTERCHANGE_CAP, BASE_CAP, CARRIAGE_CAP } from './sim.js';

const BG_OUT = '#04050d';
const BG_CITY = '#090b1c';
const RIVER = '#0a2234';
const RIVER_MID = '#0d2c42';
const BANK = '#2b8db3';
const STATION_FILL = '#0b0d22';
const STATION_EDGE = '#eef1ff';
const RIDER = '#dfe4ff';
const ALARM = '#ff3d6e';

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
  const streets = [], avenues = [];
  for (let x = 20 + Math.random() * 30, i = 0; x < g.W; x += 30 + Math.random() * 34, i++) (i % 5 === 2 ? avenues : streets).push([x, 0, x, g.H]);
  for (let y = 20 + Math.random() * 30, i = 0; y < g.H; y += 30 + Math.random() * 34, i++) (i % 5 === 2 ? avenues : streets).push([0, y, g.W, y]);
  // a couple of diagonal boulevards
  for (let k = 0; k < 2; k++) {
    const x0 = Math.random() * g.W, dir = Math.random() < 0.5 ? 1 : -1;
    avenues.push([x0, 0, x0 + dir * g.H, g.H]);
  }
  const warm = [], cool = [];
  const n = Math.round(g.W * g.H / 2600);
  for (let i = 0; i < n; i++) {
    const x = Math.random() * g.W, y = Math.random() * g.H;
    const s = 1.2 + Math.random() * 2.2;
    (Math.random() < 0.62 ? warm : cool).push([x, y, s]);
  }
  const river = new Path2D();
  g.river.poly.forEach((p, i) => (i ? river.lineTo(p.x, p.y) : river.moveTo(p.x, p.y)));
  river.closePath();
  c = { streets, avenues, warm, cool, river };
  cityCache.set(g, c);
  return c;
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

function drawNeon(ctx, pts, color, w, alpha = 1) {
  polyline(ctx, pts);
  ctx.strokeStyle = color;
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.2 * alpha; ctx.lineWidth = w * 2.8; ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = alpha; ctx.lineWidth = w; ctx.stroke();
  ctx.globalAlpha = 0.45 * alpha; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = w * 0.26; ctx.stroke();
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
    pts.push(...metroLegs(s, tailPt));
  }
  return pts;
}

export function render(ctx, g, view, ui, now) {
  const { dpr, cw, ch, scale, ox, oy } = view;
  const px = 1 / scale;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = BG_OUT; ctx.fillRect(0, 0, cw * dpr, ch * dpr);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const C = city(g);

  // city
  ctx.fillStyle = BG_CITY; ctx.fillRect(0, 0, g.W, g.H);
  ctx.strokeStyle = 'rgba(120,140,255,0.055)'; ctx.lineWidth = Math.max(1.2, px); strokeSegs(ctx, C.streets);
  ctx.strokeStyle = 'rgba(140,120,255,0.09)'; ctx.lineWidth = Math.max(3, 2 * px); strokeSegs(ctx, C.avenues);
  ctx.fillStyle = 'rgba(255,196,110,0.22)';
  ctx.beginPath(); for (const [x, y, s] of C.warm) ctx.rect(x, y, s, s); ctx.fill();
  ctx.fillStyle = 'rgba(110,210,255,0.18)';
  ctx.beginPath(); for (const [x, y, s] of C.cool) ctx.rect(x, y, s, s); ctx.fill();

  // river
  ctx.fillStyle = RIVER; ctx.fill(C.river);
  polyline(ctx, g.river.pts); ctx.strokeStyle = RIVER_MID; ctx.lineWidth = g.river.half; ctx.stroke();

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
    drawNeon(ctx, L.path.pts, L.color, LINE_W);
  }
  // drag preview
  let preview = null;
  if (pulling) {
    // the line as it will be without the station, plus a loose strand to the finger
    if (!pulling.gone) preview = { pts: listPoints(g, pulling.list, pulling.loop, null), color: pulling.color };
    const st = g.byId.get(drag.sid);
    ctx.save();
    ctx.setLineDash([LINE_W * 1.2, LINE_W]); ctx.globalAlpha = 0.55;
    ctx.strokeStyle = pulling.ok ? pulling.color : '#ff5d5d'; ctx.lineWidth = LINE_W * 0.6;
    ctx.beginPath(); ctx.moveTo(st.x, st.y); ctx.lineTo(drag.cur.x, drag.cur.y); ctx.stroke();
    ctx.restore();
    if (preview && preview.pts.length > 1) drawNeon(ctx, preview.pts, preview.color, LINE_W, 0.9);
  } else if (drag && drag.mode !== 'pull' && drag.list && drag.list.length) {
    if (drag.mode === 'insert') {
      const L = g.lineById(drag.lineId);
      const k = L.stations.length, n = k - 1 + (L.loop ? 1 : 0);
      const mid = drag.hover ? g.byId.get(drag.hover) : drag.cur;
      const pts = [];
      for (let j = 0; j < n; j++) {
        const a = L.stations[j], b = L.stations[(j + 1) % k];
        if (j === drag.seg) pts.push(...metroLegs(g.byId.get(a), mid), ...metroLegs(mid, g.byId.get(b)));
        else pts.push(...g.segmentLegs(a, b));
      }
      preview = { pts, color: L.color };
    } else {
      preview = { pts: listPoints(g, drag.list, drag.loop, drag.loop ? null : drag.cur), color: drag.color };
    }
    if (preview.pts.length > 1) drawNeon(ctx, preview.pts, preview.color, LINE_W, 0.9);
  }

  // tunnels: inside the river every line turns into a dashed underpass
  ctx.save();
  ctx.clip(C.river);
  const tunnelPaths = g.lines.filter((L) => L.id !== editing && L.tunnels).map((L) => [L.path.pts, L.color]);
  if (preview && preview.pts.length > 1) tunnelPaths.push([preview.pts, preview.color]);
  ctx.strokeStyle = RIVER; ctx.lineWidth = LINE_W * 3.2;
  for (const [pts] of tunnelPaths) { polyline(ctx, pts); ctx.stroke(); }
  for (const [pts, color] of tunnelPaths) {
    polyline(ctx, pts);
    ctx.setLineDash([LINE_W * 0.9, LINE_W * 0.75]);
    ctx.strokeStyle = color; ctx.globalAlpha = 0.85; ctx.lineWidth = LINE_W * 0.55; ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  ctx.restore();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = BANK; ctx.globalAlpha = 0.55; ctx.lineWidth = Math.max(1.5, 1.2 * px);
  polyline(ctx, g.river.left); ctx.stroke();
  polyline(ctx, g.river.right); ctx.stroke();
  ctx.globalAlpha = 1;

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
      ctx.strokeStyle = STATION_EDGE; ctx.globalAlpha = Math.max(0, 1 - age / 1.2) * 0.6; ctx.lineWidth = 2 * px + 1;
      ctx.beginPath(); ctx.arc(s.x, s.y, r + age * 45, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    }
    if (ui.hoverStation === s.id || (drag && drag.hover === s.id)) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath(); ctx.arc(s.x, s.y, STATION_R * 2.1, 0, Math.PI * 2); ctx.fill();
    }
    if (ui.armInterchange && !s.interchange) {
      ctx.strokeStyle = 'rgba(54,226,255,0.55)'; ctx.lineWidth = 2.5 * px + 1;
      ctx.beginPath(); ctx.arc(s.x, s.y, STATION_R * (1.9 + 0.2 * pulse), 0, Math.PI * 2); ctx.stroke();
    }
    if (s.interchange) {
      ctx.beginPath(); addShape(ctx, s.shape, s.x, s.y, r * 1.55);
      ctx.fillStyle = STATION_FILL; ctx.fill();
      ctx.strokeStyle = STATION_EDGE; ctx.lineWidth = 2.6; ctx.stroke();
    }
    ctx.beginPath(); addShape(ctx, s.shape, s.x, s.y, r);
    ctx.fillStyle = STATION_FILL; ctx.fill();
    ctx.strokeStyle = STATION_EDGE; ctx.lineWidth = 3.4; ctx.stroke();
    if (pulling && drag.sid === s.id) {
      const m = STATION_R * 0.55;
      ctx.strokeStyle = pulling.ok ? pulling.color : '#ff5d5d'; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(s.x - m, s.y - m); ctx.lineTo(s.x + m, s.y + m);
      ctx.moveTo(s.x + m, s.y - m); ctx.lineTo(s.x - m, s.y + m); ctx.stroke();
    }

    if (s.crowd > 0 || g.lost === s.id) {
      const rr = STATION_R * (s.interchange ? 2.35 : 1.95);
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(255,61,110,0.18)';
      ctx.beginPath(); ctx.arc(s.x, s.y, rr, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = ALARM;
      if (s.crowd > 0.5 || g.lost === s.id) {
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.25 + 0.35 * pulse; ctx.lineWidth = 12;
        ctx.beginPath(); ctx.arc(s.x, s.y, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * s.crowd); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.lineWidth = 5;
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
    ctx.fillStyle = key === 'over' ? ALARM : RIDER; ctx.fill();
  }

  // delivery pops
  for (const f of g.fx) {
    const a = (g.t - f.t) / 0.8;
    ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = Math.max(0, 0.7 * (1 - a)); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(f.x, f.y, STATION_R + 4 + a * 22, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // lost station spotlight
  if (g.over && g.lost) {
    const s = g.byId.get(g.lost);
    ctx.strokeStyle = ALARM; ctx.globalAlpha = 0.6 * pulse; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(s.x, s.y, STATION_R * (3 + pulse), 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // soft vignette in screen space
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const vg = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.35, cw / 2, ch / 2, Math.hypot(cw, ch) * 0.62);
  vg.addColorStop(0, 'rgba(4,5,13,0)'); vg.addColorStop(1, 'rgba(4,5,13,0.55)');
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
    ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.28; ctx.fillStyle = L.color;
    ctx.beginPath(); roundRect(ctx, -l / 2 - 4, -w / 2 - 4, l + 8, w + 8, 7); ctx.fill();
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.beginPath(); roundRect(ctx, -l / 2, -w / 2, l, w, 3.5); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1.2; ctx.stroke();
    // riders on board, drawn dark on the bright body
    const seats = c === 0 ? BASE_CAP : CARRIAGE_CAP, cols = seats / 2;
    ctx.beginPath();
    for (let k = 0; k < seats && seat < tr.cargo.length; k++, seat++) {
      const col = k % cols, row = Math.floor(k / cols);
      addShape(ctx, tr.cargo[seat], -l / 2 + (l / cols) * (col + 0.5), (row ? 1 : -1) * 2.8, 2.3);
    }
    ctx.fillStyle = '#080a1a'; ctx.fill();
    ctx.restore();
  }
}
