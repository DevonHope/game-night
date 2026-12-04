// Transit Lines: small geometry helpers (world units, plain {x, y} points).

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Metro-style route from a to b: one straight (0°/90°) leg, then one 45° leg.
export function metroLegs(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  if (adx < 0.5 || ady < 0.5 || Math.abs(adx - ady) < 0.5) return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
  const mid = adx > ady
    ? { x: b.x - Math.sign(dx) * ady, y: a.y }
    : { x: a.x, y: b.y - Math.sign(dy) * adx };
  return [{ x: a.x, y: a.y }, mid, { x: b.x, y: b.y }];
}

// Shift a polyline sideways by o (mitred corners), used to run shared track side by side.
export function offsetPolyline(pts, o) {
  if (!o) return pts.map((p) => ({ x: p.x, y: p.y }));
  const n = pts.length, normals = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y;
    const L = Math.hypot(dx, dy) || 1;
    normals.push({ x: -dy / L, y: dx / L });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    let nx, ny;
    if (i === 0) ({ x: nx, y: ny } = normals[0]);
    else if (i === n - 1) ({ x: nx, y: ny } = normals[n - 2]);
    else {
      const a = normals[i - 1], b = normals[i];
      const d = 1 + a.x * b.x + a.y * b.y || 1;
      nx = (a.x + b.x) / d; ny = (a.y + b.y) / d;
    }
    out.push({ x: pts[i].x + nx * o, y: pts[i].y + ny * o });
  }
  return out;
}

export function measure(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, cum, len: cum[cum.length - 1] };
}

export function sampleAt(path, d) {
  const { pts, cum, len } = path;
  if (d <= 0) return { x: pts[0].x, y: pts[0].y };
  if (d >= len) return { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y };
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
  const seg = cum[hi] - cum[lo] || 1, t = (d - cum[lo]) / seg;
  return { x: pts[lo].x + (pts[hi].x - pts[lo].x) * t, y: pts[lo].y + (pts[hi].y - pts[lo].y) * t };
}

function closestOnSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + dx * t, y = ay + dy * t;
  return { t, d: Math.hypot(px - x, py - y) };
}

// Distance along the path of the point nearest (x, y).
export function projectOnPath(path, x, y) {
  const { pts, cum } = path;
  let best = Infinity, at = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const c = closestOnSeg(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
    if (c.d < best) { best = c.d; at = cum[i] + (cum[i + 1] - cum[i]) * c.t; }
  }
  return at;
}

export function distToPolyline(pts, x, y) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const c = closestOnSeg(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
    if (c.d < best) best = c.d;
  }
  return best;
}

function segsIntersect(a, b, c, d) {
  const d1 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d2 = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
  const d3 = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
  const d4 = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

// How many times polyline p crosses polyline q.
export function countCrossings(p, q) {
  let n = 0;
  for (let i = 0; i < p.length - 1; i++) {
    for (let j = 0; j < q.length - 1; j++) if (segsIntersect(p[i], p[i + 1], q[j], q[j + 1])) n++;
  }
  return n;
}

// A wandering river from one map edge to the other, across the longer side.
export function makeRiver(W, H) {
  const horizontal = H > W;
  const span = horizontal ? W : H, across = horizontal ? H : W;
  const base = across * (0.4 + Math.random() * 0.2);
  // keep bends gentle relative to the river's length so the banks never fold over
  const a1 = Math.min(across * 0.1, span * 0.09) * (0.55 + Math.random() * 0.45), f1 = 0.6 + Math.random() * 0.7, p1 = Math.random() * 6.283;
  const a2 = Math.min(across, span) * 0.02 * Math.random(), f2 = 1.8 + Math.random() * 1.4, p2 = Math.random() * 6.283;
  const N = 64, pts = [];
  for (let i = 0; i <= N; i++) {
    const u = -0.06 + 1.12 * i / N, s = u * span;
    const c = base + a1 * Math.sin(u * f1 * 6.283 + p1) + a2 * Math.sin(u * f2 * 6.283 + p2);
    pts.push(horizontal ? { x: s, y: c } : { x: c, y: s });
  }
  const half = 22;
  const left = offsetPolyline(pts, half), right = offsetPolyline(pts, -half);
  return { pts, half, left, right, poly: left.concat(right.slice().reverse()) };
}
