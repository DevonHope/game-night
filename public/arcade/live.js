// Pictures that move: a canvas that keeps running while the page around it is redrawn, and the
// recordings and drawings the server sends once ("assets"). Used by the TV page too, so old
// syntax only: see the note at the top of tv.js.
import { h } from '/common.js';

const assets = new Map(); // id -> data, as sent by Room.asset() (lib/room.js)
const KEEP = 60;
export function putAsset(m) {
  assets.set(m.id, m.data);
  if (assets.size > KEEP) assets.delete(assets.keys().next().value);
}
export const getAsset = (id) => assets.get(id);

let colors = {};
/** A colour of the page (day or night), by its CSS variable. */
export function css(name) {
  if (!colors[name]) colors[name] = getComputedStyle(document.body).getPropertyValue(name).trim() || '#888';
  return colors[name];
}

const running = new Set();
const repaintAll = () => { colors = {}; running.forEach((r) => r.wake()); };
GNTheme.onChange(repaintAll);
addEventListener('resize', repaintAll);
document.addEventListener('visibilitychange', repaintAll);

/**
 * A canvas `w` by `h` units, drawn by paint(ctx, props, ms since it appeared), which returns
 * true to be called again for the next frame. `since` starts that clock at a later moment, for a
 * screen that joins while a recording is already playing. Redrawing the page with the same `key` keeps the
 * canvas and hands it the new props; another key starts a fresh one. setup(canvas, api) runs
 * once, for canvases that take input; api has props(), wake() and at(event) -> [x, y].
 */
export function live({ key, w, h: height, cls, props, paint, setup, label, since }) {
  const el = h('div', { class: `live ${cls || ''}`, 'data-key': key, 'data-live': true }, h('canvas', { role: 'img', 'aria-label': label || '', width: w, height }));
  let current = props;
  let begin = null;
  el._start = () => {
    el._start = null;
    const canvas = el.firstChild;
    const ctx = canvas.getContext('2d');
    let asked = false;
    begin = performance.now() - (since || 0);
    const frame = () => {
      asked = false;
      if (!el.isConnected) { running.delete(me); return; }
      const wide = canvas.clientWidth;
      if (!wide || document.hidden) return;
      const px = Math.min(2000, Math.round(wide * Math.min(3, window.devicePixelRatio || 1)));
      if (canvas.width !== px) { canvas.width = px; canvas.height = Math.round(px * height / w); }
      ctx.setTransform(px / w, 0, 0, px / w, 0, 0);
      ctx.clearRect(0, 0, w, height);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (paint(ctx, current, performance.now() - begin)) me.wake();
    };
    const me = { wake() { if (!asked) { asked = true; requestAnimationFrame(frame); } } };
    el._update = (next) => { current = next._props(); me.wake(); };
    running.add(me);
    if (setup) {
      setup(canvas, {
        props: () => current,
        wake: me.wake,
        at(e) { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * w / r.width, (e.clientY - r.top) * height / r.height]; },
      });
    }
    me.wake();
  };
  el._props = () => current;
  return el;
}

/** Start the canvases that have just been put on the page. */
export function startLive(root) {
  root.querySelectorAll('[data-live]').forEach((el) => { if (el._start) el._start(); });
}

/** Values of a track (n numbers a frame) at a moment, filled in between frames. */
export function at(f, n, frame) {
  const last = f.length / n - 1;
  const a = Math.max(0, Math.min(last, Math.floor(frame)));
  const b = Math.min(last, a + 1);
  const t = Math.max(0, Math.min(1, frame - a));
  const out = [];
  for (let i = 0; i < n; i++) out.push(f[a * n + i] + (f[b * n + i] - f[a * n + i]) * t);
  return out;
}

/** A colour made darker (k < 0) or lighter (k > 0). */
export function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return `rgb(${mix(n >> 16)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

export function roundRect(ctx, x, y, w, h2, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h2, r);
  ctx.arcTo(x + w, y + h2, x, y + h2, r);
  ctx.arcTo(x, y + h2, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
