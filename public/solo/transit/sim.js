// Transit Lines: the simulation. No DOM here; game.js drives it with step(dt).
import { dist, metroLegs, offsetPolyline, measure, sampleAt, projectOnPath } from './geom.js';

export const COMMON = ['circle', 'triangle', 'square'];
export const RARE = ['star', 'diamond', 'cross', 'pentagon'];
// Soft pastels, most distinct first (the first lines drawn are the ones that sit side by side most).
export const LINE_COLORS = ['#f19cb4', '#8eb4ec', '#86cfa6', '#f4ad85', '#bba3e6', '#e3c562', '#7fcbd3'];
export const LINE_NAMES = ['Rose', 'Sky', 'Mint', 'Peach', 'Lavender', 'Butter', 'Aqua'];
export const MAX_LINES = LINE_COLORS.length;
export const WEEK = 70;                 // seconds of game time per week
export const DAY = WEEK / 7;
// Symbol sizes in world units. They grow a little as the city grows past its first map
// square and the camera zooms out, so stations stay a playable size on a phone.
// (Live bindings: importers always see the current values.)
const BASE_STATION_R = 15, BASE_LINE_W = 8;
export let STATION_R = BASE_STATION_R;
export let LINE_W = BASE_LINE_W;
const symbolScale = (f) => (f <= 1 ? 1 : Math.round(f ** 0.75 * 10) / 10); // steps of 0.1
export const BASE_CAP = 6;              // riders per train
export const CARRIAGE_CAP = 4;          // extra riders per carriage
export const STATION_CAP = 6;           // waiting riders before the crowd timer runs
export const INTERCHANGE_CAP = 12;
const CROWD_FILL = 45;                  // seconds over the limit until gridlock
const CROWD_DRAIN = 25;
const TRANSFER = 1.5;                   // routing cost of changing trains (a hop costs 1)
const ACCEL = 70;

export const UPGRADES = {
  line: { name: 'New line', desc: 'One more line colour to draw with.' },
  train: { name: 'Extra train', desc: 'Put a second train on a busy line (tap its colour below).' },
  carriage: { name: 'Carriage', desc: `+${CARRIAGE_CAP} seats on a train (tap a line colour below).` },
  tunnel: { name: 'Two tunnels', desc: 'Cross water two more times.' },
  express: { name: 'Express signals', desc: 'Every train runs 15% faster.' },
  interchange: { name: 'Interchange', desc: `Rebuild a station: it holds ${INTERCHANGE_CAP} riders and boards twice as fast.` },
};

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export class Game {
  // water: from water.js (riverWater or gridWater for the same W × H). water.maxF says how
  // far past W × H its map reaches, so how far the city can grow.
  constructor(W, H, water) {
    this.W = W; this.H = H;
    this.water = water;
    this.maxF = water.maxF || 1;
    this.legCache = new Map();
    this.z = 1; STATION_R = BASE_STATION_R; LINE_W = BASE_LINE_W;
    this.t = 0; this.score = 0; this.over = false; this.lost = null;
    this.stations = []; this.byId = new Map();
    this.lines = []; this.trains = [];
    this.nextId = 1; this.nextTrainId = 1;
    this.linesTotal = 3; this.tunnelsTotal = 3;
    this.pool = { train: 0, carriage: 0, interchange: 0 };
    this.expressLevel = 0;
    this.week = 0; this.weekPending = false; this.offers = null; this.nextWeekAt = WEEK;
    this.nextStationAt = 9;
    this.regionF = 0.52;
    this.fx = [];
    this.routing = new Map();
    this.rareUsed = new Set();
    this.version = 0; // bumps whenever the network or resources change (UI refresh hint)
    for (const shape of shuffle(COMMON.slice())) this.spawnStation(shape, 1.35);
    for (const s of this.stations) s.born = -5; // already standing when the day starts
  }

  get speed() { return 62 * (1 + 0.15 * this.expressLevel); }
  get day() { return Math.floor((this.t % WEEK) / DAY); }

  region(f = this.regionF) {
    return { x: this.W * (1 - f) / 2, y: this.H * (1 - f) / 2, w: this.W * f, h: this.H * f };
  }
  // The whole map the city can ever grow into.
  extent() { return this.region(this.maxF); }

  grow(f) {
    this.regionF = Math.min(this.maxF, Math.max(this.regionF, f));
    const z = symbolScale(this.regionF);
    if (z !== this.z) {
      this.z = z; STATION_R = BASE_STATION_R * z; LINE_W = BASE_LINE_W * z;
      this.rebuild(); // side-by-side spacing follows the line width
    }
  }

  // ---------- stations & riders ----------
  spawnStation(shape, spread = 1) {
    const r = this.region(), m = 34 * this.z;
    let minD = 100 * spread * this.z;
    for (let attempt = 0; attempt < 140; attempt++) {
      if (attempt === 70) minD *= 0.88;
      const x = r.x + m + Math.random() * (r.w - 2 * m), y = r.y + m + Math.random() * (r.h - 2 * m);
      if (!this.water.clear(x, y, STATION_R + 14)) continue;
      let ok = true;
      for (const s of this.stations) if (Math.hypot(s.x - x, s.y - y) < minD) { ok = false; break; }
      if (!ok) continue;
      const s = { id: this.nextId++, x, y, shape, waiting: [], crowd: 0, interchange: false, born: this.t };
      this.stations.push(s); this.byId.set(s.id, s);
      if (RARE.includes(shape)) this.rareUsed.add(shape);
      this.version++;
      return s;
    }
    return null;
  }

  pickNewShape() {
    if (this.t > WEEK * 1.4 && this.stations.length >= 8) {
      const avail = RARE.filter((s) => !this.rareUsed.has(s));
      if (avail.length && Math.random() < 0.1) return pick(avail);
    }
    const r = Math.random();
    return r < 0.5 ? 'circle' : r < 0.78 ? 'triangle' : 'square';
  }

  spawnRider(s) {
    const w = new Map();
    for (const o of this.stations) {
      if (o.shape === s.shape) continue;
      w.set(o.shape, (w.get(o.shape) || 0) + (RARE.includes(o.shape) ? 1.5 : 1));
    }
    let total = 0; for (const v of w.values()) total += v;
    if (!total) return;
    let r = Math.random() * total;
    for (const [shape, v] of w) { r -= v; if (r <= 0) { s.waiting.push(shape); return; } }
  }

  // ---------- main tick ----------
  step(dt) {
    if (this.over || this.weekPending) return;
    this.t += dt;
    const wf = this.t / WEEK;
    this.grow(0.52 + 0.07 * wf);

    if (this.t >= this.nextWeekAt) {
      this.week++; this.nextWeekAt += WEEK;
      this.weekPending = true; this.offers = this.makeOffers();
      return;
    }
    if (this.t >= this.nextStationAt) {
      if (!this.spawnStation(this.pickNewShape())) this.grow(this.regionF + 0.03);
      this.nextStationAt = this.t + Math.max(5.5, 12.5 - 1.1 * wf) + Math.random() * 3;
    }
    const rate = Math.min(0.11, 0.045 + 0.0075 * wf);
    for (const s of this.stations) {
      if (this.t - s.born > 2.5 && Math.random() < rate * dt) this.spawnRider(s);
    }
    for (const tr of this.trains) this.stepTrain(tr, dt);
    for (const s of this.stations) {
      const cap = s.interchange ? INTERCHANGE_CAP : STATION_CAP;
      if (s.waiting.length > cap) {
        s.crowd += dt / CROWD_FILL;
        if (s.crowd >= 1) { s.crowd = 1; this.over = true; this.lost = s.id; return; }
      } else if (s.crowd > 0) s.crowd = Math.max(0, s.crowd - dt / CROWD_DRAIN);
    }
    if (this.fx.length) this.fx = this.fx.filter((f) => this.t - f.t < 0.8);
  }

  // ---------- trains ----------
  capacity(tr) { return BASE_CAP + CARRIAGE_CAP * tr.carriages; }

  stopDistance(L, idx, dir) {
    if (L.loop && idx === 0) return dir > 0 ? L.path.len : 0;
    return L.path.stationDist[idx];
  }

  stepTrain(tr, dt) {
    const L = tr.line;
    if (tr.state === 'dwell') {
      tr.dwellT -= dt;
      if (tr.dwellT > 0) return;
      if (this.trainAction(tr)) {
        tr.dwellT = this.byId.get(tr.atStation).interchange ? 0.12 : 0.25;
        return;
      }
      const i = L.idx.get(tr.atStation);
      let n = nextIdx(L, i, tr.dir);
      if (n < 0) { tr.dir = -tr.dir; n = nextIdx(L, i, tr.dir); }
      if (n < 0) return;
      tr.stopIdx = n; tr.state = 'move'; tr.atStation = null;
      if (L.loop) {
        if (tr.dir > 0 && tr.pos >= L.path.len - 0.01) tr.pos = 0;
        if (tr.dir < 0 && tr.pos <= 0.01) tr.pos = L.path.len;
      }
      return;
    }
    const target = this.stopDistance(L, tr.stopIdx, tr.dir);
    const rem = Math.abs(target - tr.pos);
    const vt = Math.min(this.speed, Math.sqrt(2 * ACCEL * rem) + 6);
    tr.v = Math.min(tr.v + ACCEL * dt, vt);
    const d = tr.v * dt;
    if (d >= rem) { tr.pos = target; this.arrive(tr); }
    else { const sgn = Math.sign(target - tr.pos); tr.pos += sgn * d; tr.facing = sgn; }
    this.placeTrain(tr);
  }

  placeTrain(tr) { const p = sampleAt(tr.line.path, tr.pos); tr.x = p.x; tr.y = p.y; }

  arrive(tr) {
    const L = tr.line;
    tr.state = 'dwell'; tr.atStation = L.stations[tr.stopIdx]; tr.v = 0; tr.dwellT = 0.12;
    if (!L.loop && nextIdx(L, tr.stopIdx, tr.dir) < 0) tr.dir = -tr.dir;
  }

  rideCost(X, L, i, d) {
    const r = this.routing.get(X);
    const arr = r && r.R.get(L.id);
    return arr ? arr[i * 2 + (d > 0 ? 0 : 1)] : Infinity;
  }
  platformCost(X, sid) {
    const r = this.routing.get(X);
    const v = r && r.D.get(sid);
    return v === undefined ? Infinity : v;
  }

  // One rider gets off or on per call; returns false when there is nothing left to do.
  trainAction(tr) {
    const L = tr.line, s = this.byId.get(tr.atStation), i = L.idx.get(s.id), d = tr.dir;
    for (let k = 0; k < tr.cargo.length; k++) {
      const X = tr.cargo[k];
      if (X === s.shape) {
        tr.cargo.splice(k, 1); this.score++;
        this.fx.push({ x: s.x, y: s.y, t: this.t });
        return true;
      }
      const stay = this.rideCost(X, L, i, d);
      if (!Number.isFinite(stay) || TRANSFER + this.platformCost(X, s.id) < stay - 1e-6) {
        tr.cargo.splice(k, 1); s.waiting.push(X);
        return true;
      }
    }
    if (tr.cargo.length < this.capacity(tr)) {
      for (let k = 0; k < s.waiting.length; k++) {
        const X = s.waiting[k];
        const opt = this.rideCost(X, L, i, d);
        // Board if this train is (nearly) the best way on; the slack stays below TRANSFER so nobody hops off again.
        if (Number.isFinite(opt) && opt <= this.platformCost(X, s.id) + 1 + 1e-6) {
          s.waiting.splice(k, 1); tr.cargo.push(X);
          return true;
        }
      }
    }
    return false;
  }

  makeTrain(L, idx, dir) {
    const tr = {
      id: this.nextTrainId++, line: L, pos: this.stopDistance(L, idx, -1), dir, facing: dir, v: 0,
      state: 'dwell', dwellT: 0.6, atStation: L.stations[idx], stopIdx: idx, cargo: [], carriages: 0, x: 0, y: 0,
    };
    this.placeTrain(tr);
    L.trains.push(tr); this.trains.push(tr);
    return tr;
  }

  // After a line's path changes, put each of its trains back on the new path.
  retarget(tr) {
    const L = tr.line, P = L.path, k = L.stations.length;
    if (tr.state === 'dwell' && L.idx.has(tr.atStation)) {
      const i = L.idx.get(tr.atStation);
      tr.stopIdx = i; tr.pos = this.stopDistance(L, i, -1);
      if (!L.loop && nextIdx(L, i, tr.dir) < 0) tr.dir = -tr.dir;
      this.placeTrain(tr);
      return;
    }
    tr.state = 'move'; tr.atStation = null;
    tr.pos = projectOnPath(P, tr.x, tr.y);
    const D = P.stationDist, eps = 0.5;
    const ahead = () => { for (let i = 0; i < k; i++) if (D[i] > tr.pos + eps) return i; return -1; };
    const behind = () => { for (let i = k - 1; i >= 0; i--) if (D[i] < tr.pos - eps) return i; return -1; };
    if (L.loop) {
      if (tr.dir > 0) { const i = ahead(); tr.stopIdx = i < 0 ? 0 : i; }
      else { const i = behind(); if (i < 0) { tr.pos = P.len; tr.stopIdx = k - 1; } else tr.stopIdx = i; }
    } else {
      let i = tr.dir > 0 ? ahead() : behind();
      if (i < 0) { tr.dir = -tr.dir; i = tr.dir > 0 ? ahead() : behind(); }
      if (i < 0) i = tr.dir > 0 ? k - 1 : 0;
      tr.stopIdx = i;
    }
    this.placeTrain(tr);
  }

  // ---------- lines ----------
  freeSlot() {
    const used = new Set(this.lines.map((l) => l.id));
    for (let i = 0; i < this.linesTotal; i++) if (!used.has(i)) return i;
    return -1;
  }
  lineById(id) { return this.lines.find((l) => l.id === id); }

  // Between two points a line runs straight and at 45°, bending near one end or the other.
  // Take the bend that crosses less water, so a route along a shore stays dry instead of
  // dipping into the bay; when both are the same, keep the usual bend.
  legsBetween(a, b) {
    const one = metroLegs(a, b);
    if (one.length < 3) return one;
    const two = metroLegs(b, a).reverse();
    return this.water.crossings(two) < this.water.crossings(one) ? two : one;
  }
  segmentLegs(aId, bId) {
    const lo = Math.min(aId, bId), hi = Math.max(aId, bId), key = lo + '-' + hi;
    let legs = this.legCache.get(key);
    if (!legs) { legs = this.legsBetween(this.byId.get(lo), this.byId.get(hi)); this.legCache.set(key, legs); }
    return aId < bId ? legs.slice() : legs.slice().reverse();
  }

  crossingsFor(list, loop) {
    let n = 0;
    const segs = list.length - 1 + (loop ? 1 : 0);
    for (let j = 0; j < segs; j++) n += this.water.crossings(this.segmentLegs(list[j], list[(j + 1) % list.length]));
    return n;
  }
  tunnelsUsed(exceptId = -1) {
    let n = 0;
    for (const L of this.lines) if (L.id !== exceptId) n += L.tunnels;
    return n;
  }
  // Can a line (replacing line exceptId, if any) use this station list?
  fitsTunnels(list, loop, exceptId = -1) {
    return this.tunnelsUsed(exceptId) + this.crossingsFor(list, loop) <= this.tunnelsTotal;
  }

  createLine(list, loop = false) {
    const slot = this.freeSlot();
    if (slot < 0 || list.length < 2) return null;
    const L = { id: slot, color: LINE_COLORS[slot], name: LINE_NAMES[slot], stations: list.slice(), loop, trains: [], tunnels: 0 };
    this.lines.push(L);
    this.lines.sort((a, b) => a.id - b.id);
    this.rebuild();
    this.makeTrain(L, 0, 1);
    this.computeRouting();
    return L;
  }

  updateLine(L, list, loop) {
    if (list.length < 2) return this.removeLine(L);
    L.stations = list.slice(); L.loop = loop;
    this.rebuild();
    for (const tr of L.trains) this.retarget(tr);
    this.computeRouting();
  }

  removeLine(L) {
    for (const tr of L.trains) {
      if (tr.cargo.length) {
        let best = null, bd = Infinity;
        for (const id of L.stations) { const s = this.byId.get(id), d = dist(s, tr); if (d < bd) { bd = d; best = s; } }
        if (best) best.waiting.push(...tr.cargo);
      }
      this.pool.carriage += tr.carriages;
    }
    this.pool.train += Math.max(0, L.trains.length - 1);
    this.trains = this.trains.filter((t) => t.line !== L);
    this.lines = this.lines.filter((l) => l !== L);
    this.rebuild();
    this.computeRouting();
  }

  addTrain(L) {
    if (this.pool.train <= 0) return false;
    this.pool.train--;
    const k = L.stations.length;
    if (L.loop) this.makeTrain(L, Math.floor(k / 2), L.trains[0] ? L.trains[0].dir : 1);
    else {
      // start at whichever end is further from the existing trains
      const far = (idx) => Math.min(...L.trains.map((t) => Math.abs(L.path.stationDist[idx] - t.pos)), Infinity);
      const idx = far(0) >= far(k - 1) ? 0 : k - 1;
      this.makeTrain(L, idx, idx === 0 ? 1 : -1);
    }
    this.computeRouting();
    this.version++;
    return true;
  }

  addCarriage(L) {
    if (this.pool.carriage <= 0 || !L.trains.length) return false;
    this.pool.carriage--;
    L.trains.reduce((a, b) => (b.carriages < a.carriages ? b : a)).carriages++;
    this.version++;
    return true;
  }

  makeInterchange(s) {
    if (this.pool.interchange <= 0 || s.interchange) return false;
    this.pool.interchange--; s.interchange = true; this.version++;
    return true;
  }

  // Recompute every line's drawn/driven path. Lines sharing a segment run side by side.
  rebuild() {
    const use = new Map();
    const segs = (L) => {
      const out = [], k = L.stations.length, n = k - 1 + (L.loop ? 1 : 0);
      for (let j = 0; j < n; j++) out.push([L.stations[j], L.stations[(j + 1) % k]]);
      return out;
    };
    const key = (a, b) => (a < b ? a + '-' + b : b + '-' + a);
    for (const L of this.lines) for (const [a, b] of segs(L)) {
      const kk = key(a, b);
      if (!use.has(kk)) use.set(kk, []);
      use.get(kk).push(L.id);
    }
    const gap = LINE_W * 1.15;
    for (const L of this.lines) {
      const pts = [], bounds = [];
      for (const [a, b] of segs(L)) {
        const users = use.get(key(a, b)), k = users.indexOf(L.id);
        const o = (k - (users.length - 1) / 2) * gap;
        let off = offsetPolyline(this.segmentLegs(Math.min(a, b), Math.max(a, b)), o);
        if (a > b) off = off.reverse();
        bounds.push([pts.length, pts.length + off.length - 1]);
        pts.push(...off);
      }
      const path = measure(pts);
      const sd = [0];
      for (let j = 1; j < L.stations.length; j++) {
        const end = path.cum[bounds[j - 1][1]];
        sd.push(j < bounds.length ? (end + path.cum[bounds[j][0]]) / 2 : end);
      }
      path.stationDist = sd;
      L.path = path;
      L.idx = new Map(L.stations.map((id, i) => [id, i]));
      L.tunnels = this.crossingsFor(L.stations, L.loop);
    }
    this.placeHandles(segs);
    this.version++;
  }

  // The T-shaped tab at each open line end points one of 8 ways (every 45 degrees): straight
  // on from the line if that way is free, otherwise the nearest way no line at the station
  // takes and no other tab sits on. If it can, its tip stays on land, clear of other stations and
  // not right beside another tab.
  placeHandles(segs) {
    const sector = (dx, dy) => ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
    const leaving = (pts, from) => { // the way a leg list leaves its first point
      for (const q of pts) if (dist(q, from) > 1) return sector(q.x - from.x, q.y - from.y);
      return null;
    };
    const taken = new Map(); // station id -> Set of sectors
    const take = (id, k) => { if (k === null) return; if (!taken.has(id)) taken.set(id, new Set()); taken.get(id).add(k); };
    for (const L of this.lines) for (const [a, b] of segs(L)) {
      const legs = this.segmentLegs(a, b);
      take(a, leaving(legs, legs[0]));
      take(b, leaving(legs.slice().reverse(), legs[legs.length - 1]));
    }
    const len = 34 * this.z, order = [0, 1, -1, 2, -2, 3, -3];
    const tabs = new Map(); // station id -> Set of sectors holding a tab
    for (const L of this.lines) {
      L.handles = [];
      if (L.loop) continue;
      const pts = L.path.pts, n = pts.length;
      for (const [end, p, sid, nid] of [['head', pts[0], L.stations[0], L.stations[1]],
        ['tail', pts[n - 1], L.stations[L.stations.length - 1], L.stations[L.stations.length - 2]]]) {
        const legs = this.segmentLegs(sid, nid), st = this.byId.get(sid);
        const back = leaving(legs, legs[0]);
        const straight = back === null ? 0 : (back + 4) % 8;
        const used = taken.get(sid) || new Set();
        const ways = order.map((d) => (straight + d + 8) % 8).filter((k) => !used.has(k));
        const tip = (k) => ({ x: st.x + Math.cos(k * Math.PI / 4) * (len + STATION_R), y: st.y + Math.sin(k * Math.PI / 4) * (len + STATION_R) });
        const near = (q) => this.stations.some((o) => o.id !== sid && dist(o, q) < STATION_R * 2.2);
        const mine = tabs.get(sid) || new Set();
        const beside = (w) => mine.has((w + 1) % 8) || mine.has((w + 7) % 8); // crossbars would touch
        const score = (w) => { const q = tip(w); return (this.water.isWater(q.x, q.y) ? 4 : 0) + (near(q) ? 2 : 0) + (beside(w) ? 1 : 0); };
        let k = ways.length ? ways[0] : straight;
        for (const w of ways) if (score(w) < score(k)) k = w; // first (closest to straight) wins ties
        take(sid, k);
        if (!tabs.has(sid)) tabs.set(sid, new Set());
        tabs.get(sid).add(k);
        const ux = Math.cos(k * Math.PI / 4), uy = Math.sin(k * Math.PI / 4);
        L.handles.push({ end, sector: k, bx: p.x, by: p.y, x: p.x + ux * len, y: p.y + uy * len, ux, uy });
      }
    }
  }

  // Cost-to-go for every rider shape: R = riding a line from station index i in direction d,
  // D = standing on a platform. Small graph, so plain relaxation until stable.
  computeRouting() {
    this.routing = new Map();
    const shapes = new Set(this.stations.map((s) => s.shape));
    const served = (L) => (L.loop ? [...new Set(L.trains.map((t) => t.dir))] : [1, -1]);
    for (const X of shapes) {
      const D = new Map(), R = new Map();
      for (const L of this.lines) R.set(L.id, new Float64Array(L.stations.length * 2).fill(Infinity));
      for (let iter = 0, changed = true; changed && iter < 400; iter++) {
        changed = false;
        for (const L of this.lines) {
          const arr = R.get(L.id), k = L.stations.length;
          for (const d of served(L)) {
            for (let i = 0; i < k; i++) {
              const n = nextIdx(L, i, d);
              if (n < 0) continue;
              const nid = L.stations[n];
              let v;
              if (this.byId.get(nid).shape === X) v = 1;
              else {
                const dep = !L.loop && nextIdx(L, n, d) < 0 ? -d : d;
                const pd = D.has(nid) ? D.get(nid) : Infinity;
                v = 1 + Math.min(TRANSFER + pd, arr[n * 2 + (dep > 0 ? 0 : 1)]);
              }
              const slot = i * 2 + (d > 0 ? 0 : 1);
              if (v < arr[slot] - 1e-9) { arr[slot] = v; changed = true; }
            }
          }
        }
        for (const L of this.lines) {
          const arr = R.get(L.id);
          L.stations.forEach((sid, i) => {
            const best = Math.min(arr[i * 2], arr[i * 2 + 1]);
            const cur = D.has(sid) ? D.get(sid) : Infinity;
            if (best < cur - 1e-9) { D.set(sid, best); changed = true; }
          });
        }
      }
      this.routing.set(X, { D, R });
    }
    this.version++;
  }

  // ---------- weekly upgrades ----------
  makeOffers() {
    const pool = ['train', 'carriage', 'tunnel', 'interchange'];
    if (this.linesTotal < MAX_LINES) pool.push('line');
    if (this.expressLevel < 3) pool.push('express');
    const offers = shuffle(pool).slice(0, 3);
    if (this.week <= 2 && pool.includes('line') && !offers.includes('line')) offers[2] = 'line';
    return offers;
  }

  applyUpgrade(id) {
    if (!this.weekPending) return;
    if (id === 'line') this.linesTotal = Math.min(MAX_LINES, this.linesTotal + 1);
    else if (id === 'tunnel') this.tunnelsTotal += 2;
    else if (id === 'express') this.expressLevel++;
    else if (id in this.pool) this.pool[id]++;
    this.weekPending = false; this.offers = null; this.version++;
  }
}

export function nextIdx(L, i, d) {
  const k = L.stations.length;
  if (L.loop) return (i + d + k) % k;
  const n = i + d;
  return n >= 0 && n < k ? n : -1;
}
