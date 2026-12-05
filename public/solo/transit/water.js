// Transit Lines: water. Every map uses the same model: a smooth field sampled on a grid of
// nodes, where a value of 0.5 or more is water. The random river and the 128 × 128 city and
// community grids all become such a field. Outlines for drawing come from marching squares
// over it, and a tunnel is needed wherever a line passes over water.
import { distToPolyline } from './geom.js';

export const GRID = 128;      // map files are GRID × GRID cells covering a square
export const START_F = 0.52;  // the first stations appear in the middle 52% of the map
export const MIN_LAND = 0.4;  // a map needs this much land in that middle part to be playable

// ---------- map grids (128 × 128 bits, MSB first, base64) ----------
export function decodeGrid(b64) {
  const bin = atob(b64);
  if (bin.length !== (GRID * GRID) / 8) throw new Error('bad map grid');
  const cells = new Uint8Array(GRID * GRID);
  for (let i = 0; i < cells.length; i++) cells[i] = (bin.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
  return cells;
}
export function encodeGrid(cells) {
  let bin = '';
  for (let b = 0; b < cells.length / 8; b++) {
    let v = 0;
    for (let k = 0; k < 8; k++) v = (v << 1) | (cells[b * 8 + k] ? 1 : 0);
    bin += String.fromCharCode(v);
  }
  return btoa(bin);
}
// Card previews (index.json "p", the community list's "preview"): 64x64 bits, each one a 2x2
// block of the full grid. Returned as full-size cells so gridWater can draw them.
export const PREVIEW = GRID / 2;
export function previewCells(b64) {
  const bin = atob(b64);
  if (bin.length !== (PREVIEW * PREVIEW) / 8) throw new Error('bad preview grid');
  const cells = new Uint8Array(GRID * GRID);
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const i = (y >> 1) * PREVIEW + (x >> 1);
      cells[y * GRID + x] = (bin.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
    }
  }
  return cells;
}
// Share of land in the middle part, where play starts.
export function startLand(cells) {
  const a = Math.round(GRID * (1 - START_F) / 2), b = GRID - a;
  let land = 0;
  for (let y = a; y < b; y++) for (let x = a; x < b; x++) land += cells[y * GRID + x] ? 0 : 1;
  return land / ((b - a) * (b - a));
}

// ---------- the field ----------
class Water {
  constructor(field, nx, ny, x0, y0, cell, smooth) {
    Object.assign(this, { field, nx, ny, x0, y0, cell, smooth });
    this.minRun = Math.max(2, cell * 0.25); // a shorter dip into water needs no tunnel
    this._loops = null;
  }

  at(x, y) {
    const { nx, ny, field } = this;
    let u = (x - this.x0) / this.cell, v = (y - this.y0) / this.cell;
    u = u < 0 ? 0 : u > nx - 1 ? nx - 1 : u;
    v = v < 0 ? 0 : v > ny - 1 ? ny - 1 : v;
    const i = Math.min(nx - 2, Math.floor(u)), j = Math.min(ny - 2, Math.floor(v));
    const fx = u - i, fy = v - j, k = j * nx + i;
    const top = field[k] + (field[k + 1] - field[k]) * fx;
    const bot = field[k + nx] + (field[k + nx + 1] - field[k + nx]) * fx;
    return top + (bot - top) * fy;
  }
  isWater(x, y) { return this.at(x, y) >= 0.5; }

  // Dry ground in a circle of radius r around (x, y)?
  clear(x, y, r) {
    if (this.isWater(x, y)) return false;
    for (let a = 0; a < 12; a++) {
      const t = (a / 12) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      if (this.isWater(x + c * r, y + s * r) || this.isWater(x + c * r * 0.5, y + s * r * 0.5)) return false;
    }
    return true;
  }

  // How many separate stretches of water a polyline passes over (each takes a tunnel).
  crossings(pts) {
    let n = 0, inside = false, run = 0;
    const step = this.cell * 0.3;
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const k = Math.max(1, Math.ceil(len / step)), d = len / k;
      for (let q = s ? 1 : 0; q <= k; q++) {
        const t = q / k;
        if (this.isWater(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) {
          if (inside) run += d; else { inside = true; run = 0; }
        } else if (inside) {
          if (run >= this.minRun) n++;
          inside = false;
        }
      }
    }
    if (inside && run >= this.minRun) n++;
    return n;
  }

  // Closed outlines of the water in world units (marching squares, then smoothed).
  loops() {
    if (!this._loops) this._loops = traceLoops(this);
    return this._loops;
  }
  path() {
    const p = new Path2D();
    for (const L of this.loops()) {
      p.moveTo(L[0].x, L[0].y);
      for (let i = 1; i < L.length; i++) p.lineTo(L[i].x, L[i].y);
      p.closePath();
    }
    return p;
  }
}

// A random river across the longer side of a W × H world (the classic map).
export function riverWater(W, H) {
  const horizontal = H > W;
  const span = horizontal ? W : H, across = horizontal ? H : W;
  const base = across * (0.4 + Math.random() * 0.2);
  // keep bends gentle relative to the river's length so the banks never fold over
  const a1 = Math.min(across * 0.1, span * 0.09) * (0.55 + Math.random() * 0.45), f1 = 0.6 + Math.random() * 0.7, p1 = Math.random() * 6.283;
  const a2 = Math.min(across, span) * 0.02 * Math.random(), f2 = 1.8 + Math.random() * 1.4, p2 = Math.random() * 6.283;
  const pts = [];
  for (let i = 0; i <= 64; i++) {
    const u = -0.06 + 1.12 * i / 64, s = u * span;
    const c = base + a1 * Math.sin(u * f1 * 6.283 + p1) + a2 * Math.sin(u * f2 * 6.283 + p2);
    pts.push(horizontal ? { x: s, y: c } : { x: c, y: s });
  }
  const half = 22, cell = 8, x0 = -cell, y0 = -cell;
  const nx = Math.ceil((W + 2 * cell) / cell) + 1, ny = Math.ceil((H + 2 * cell) / cell) + 1;
  const field = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const d = distToPolyline(pts, x0 + i * cell, y0 + j * cell);
      field[j * nx + i] = Math.max(0, Math.min(1, 0.5 + (half - d) / (4 * cell)));
    }
  }
  return new Water(field, nx, ny, x0, y0, cell, 0);
}

// A 128 × 128 map grid laid over a W × H world. The square covers the world and is centred
// on it, so a wide or tall screen sees the middle of the map.
export function gridWater(cells, W, H) {
  const S = Math.max(W, H), cell = S / GRID;
  const x0 = (W - S) / 2 + cell / 2, y0 = (H - S) / 2 + cell / 2;
  // soften the staircase: two [1 2 1] blurs each way (a river two cells wide still survives)
  const a = new Float32Array(GRID * GRID), b = new Float32Array(GRID * GRID);
  for (let i = 0; i < a.length; i++) a[i] = cells[i] ? 1 : 0;
  const at = (arr, x, y) => arr[Math.max(0, Math.min(GRID - 1, y)) * GRID + Math.max(0, Math.min(GRID - 1, x))];
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) b[y * GRID + x] = (at(a, x - 1, y) + 2 * at(a, x, y) + at(a, x + 1, y)) / 4;
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) a[y * GRID + x] = (at(b, x, y - 1) + 2 * at(b, x, y) + at(b, x, y + 1)) / 4;
  }
  return new Water(a, GRID, GRID, x0, y0, cell, 2);
}

// ---------- marching squares ----------
function traceLoops(w) {
  const { nx, ny, field, cell } = w;
  // pad: one ring copying the edge (water carries on past the map), then a ring of land so
  // that every outline closes outside the world
  const PX = nx + 4, PY = ny + 4;
  const P = new Float32Array(PX * PY);
  for (let j = 1; j < PY - 1; j++) {
    for (let i = 1; i < PX - 1; i++) {
      P[j * PX + i] = field[Math.max(0, Math.min(ny - 1, j - 2)) * nx + Math.max(0, Math.min(nx - 1, i - 2))];
    }
  }
  const pos = new Map(), adj = new Map();
  const point = (key, i, j, di, dj) => {
    if (pos.has(key)) return;
    const va = P[j * PX + i], vb = P[(j + dj) * PX + i + di];
    const t = va === vb ? 0.5 : (0.5 - va) / (vb - va);
    pos.set(key, { x: w.x0 + (i - 2 + di * t) * cell, y: w.y0 + (j - 2 + dj * t) * cell });
  };
  const link = (p, q) => {
    if (!adj.has(p)) adj.set(p, []);
    if (!adj.has(q)) adj.set(q, []);
    adj.get(p).push(q); adj.get(q).push(p);
  };
  for (let j = 0; j < PY - 1; j++) {
    for (let i = 0; i < PX - 1; i++) {
      const a = P[j * PX + i], b = P[j * PX + i + 1], c = P[(j + 1) * PX + i + 1], d = P[(j + 1) * PX + i];
      const idx = (a >= 0.5 ? 8 : 0) | (b >= 0.5 ? 4 : 0) | (c >= 0.5 ? 2 : 0) | (d >= 0.5 ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      // edge ids: horizontal edges from node (i,j) to (i+1,j), then vertical ones after them
      const T = j * PX + i, B = (j + 1) * PX + i, L = PX * PY + j * PX + i, R = L + 1;
      const where = { [T]: [i, j, 1, 0], [B]: [i, j + 1, 1, 0], [L]: [i, j, 0, 1], [R]: [i + 1, j, 0, 1] };
      const seg = (p, q) => { point(p, ...where[p]); point(q, ...where[q]); link(p, q); };
      const centre = (a + b + c + d) / 4 >= 0.5;
      switch (idx) {
        case 1: case 14: seg(L, B); break;
        case 2: case 13: seg(B, R); break;
        case 3: case 12: seg(L, R); break;
        case 4: case 11: seg(T, R); break;
        case 6: case 9: seg(T, B); break;
        case 7: case 8: seg(L, T); break;
        case 5: if (centre) { seg(L, T); seg(B, R); } else { seg(T, R); seg(L, B); } break;
        case 10: if (centre) { seg(T, R); seg(L, B); } else { seg(L, T); seg(B, R); } break;
      }
    }
  }
  const loops = [], seen = new Set();
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop = [];
    let prev = -1, cur = start;
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur); loop.push(pos.get(cur));
      const nb = adj.get(cur);
      const next = nb[0] !== prev ? nb[0] : nb[1];
      prev = cur; cur = next;
    }
    if (loop.length > 2) loops.push(chaikin(loop, w.smooth));
  }
  return loops;
}

function chaikin(pts, times) {
  for (let t = 0; t < times; t++) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      out.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 }, { x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
    }
    pts = out;
  }
  return pts;
}
