// Transit Lines: page wiring (input, HUD, overlays, main loop). The rules live in sim.js.
import { Game, STATION_R, LINE_COLORS, LINE_NAMES, UPGRADES, WEEK, BASE_CAP, CARRIAGE_CAP } from './sim.js';
import { render, setTheme } from './render.js';
import { dist, distToPolyline, sampleAt } from './geom.js';
import { riverWater, gridWater } from './water.js';
import { RANDOM, loadMap, bestKey, notePlay } from './maps.js';
import { mapPicker } from './picker.js';
import { startMenu } from '/solo/common/menu.js';

const MAP_KEY = 'gn.solo.transit.map';      // the last map picked
const STEP = 1 / 60;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TEST = new URLSearchParams(location.search).has('test');
const IN_APP = location.hostname === 'appassets.androidplatform.net'; // running inside the Android app
const ICONS = { line: 'i-line', train: 'i-train', carriage: 'i-car', tunnel: 'i-tunnel', express: 'i-fast', interchange: 'i-xchg' };

const $ = (id) => document.getElementById(id);
const stage = $('stage'), cv = $('cv'), ctx = cv.getContext('2d', { alpha: false });
const el = {
  score: $('score'), best: $('best'), day: $('dayLbl'), week: $('weekLbl'), dial: $('dial'),
  pause: $('btnPause'), paused: $('pausedTag'), toast: $('toast'), chips: $('lineChips'), res: $('resources'),
  pop: $('linePop'), popName: $('popName'), popInfo: $('popInfo'), popSwatch: $('popSwatch'),
  popTrain: $('popTrain'), popCar: $('popCar'), popRemove: $('popRemove'),
  title: $('mapTitle'), menuBtn: $('btnMenu'), upgrade: $('upgrade'), upWeek: $('upWeek'), upOpts: $('upOpts'),
  over: $('over'), overTitle: $('overTitle'), overText: $('overText'), overScore: $('overScore'), overBest: $('overBest'), overNew: $('overNew'),
};

let game = null;
let mode = 'menu';             // menu | play | upgrade | over
let resumeTo = null;           // 'play' or 'upgrade' while a game waits behind the menu
let mapInfo = RANDOM;          // the chosen map (maps.js)
let theme = GNTheme.mode();
let speed = 0, lastSpeed = 1, acc = 0, dirty = true, lastTs = 0;
let best = loadBest();
let insets = { l: 0, r: 0 };
let cam = null;
let activePointer = null;
let popLine = -1;
let paletteKey = '';
const view = { dpr: 1, cw: 1, ch: 1, scale: 1, ox: 0, oy: 0 };
const ui = { drag: null, highlight: -1, hoverStation: null, armInterchange: false };
const hud = {};

function loadBest() {
  try { return Math.max(0, parseInt(localStorage.getItem(bestKey(mapInfo.ref)) || '0', 10) || 0); } catch { return 0; }
}
function saveBest() {
  // another tab may have stored a higher best meanwhile, so never write a lower number
  best = Math.max(best, loadBest(), game ? game.score : 0);
  try { localStorage.setItem(bestKey(mapInfo.ref), String(best)); } catch { /* storage may be blocked */ }
}

// ---------- sizing & camera ----------
function readInsets() {
  const cs = getComputedStyle($('safeProbe'));
  insets = { l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0 };
}

function resize() {
  const r = stage.getBoundingClientRect();
  view.cw = Math.max(1, r.width); view.ch = Math.max(1, r.height);
  let dpr = Math.min(window.devicePixelRatio || 1, 3);
  const maxPx = 9e6; // keep 4K screens from allocating huge canvases
  if (view.cw * view.ch * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (view.cw * view.ch));
  view.dpr = dpr;
  cv.width = Math.max(1, Math.round(view.cw * dpr));
  cv.height = Math.max(1, Math.round(view.ch * dpr));
  readInsets();
  if (game) updateCamera(0, true);
  dirty = true;
}

function worldSize() {
  const w = Math.max(view.cw, 260), h = Math.max(view.ch, 260);
  const aspect = Math.min(2.6, Math.max(0.42, w / h));
  const area = Math.min(1.1e6, Math.max(6e5, w * h * 2.2));
  const W = Math.sqrt(area * aspect);
  return [W, area / W];
}

// Ease the camera toward the part of the city that is open; returns true while it moves.
function updateCamera(dt, snap = false) {
  const r = game.region(), m = 46;
  const t = { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m };
  let moving = false;
  if (!cam || snap) cam = { ...t };
  else {
    const k = 1 - Math.exp(-dt * 2.5);
    for (const key of ['x', 'y', 'w', 'h']) {
      const d = t[key] - cam[key];
      if (Math.abs(d) > 0.05) { cam[key] += d * k; moving = true; } else cam[key] = t[key];
    }
  }
  const L = insets.l + 6, R = insets.r + 6, T = 6, B = 6;
  const aw = Math.max(40, view.cw - L - R), ah = Math.max(40, view.ch - T - B);
  view.scale = Math.min(aw / cam.w, ah / cam.h);
  view.ox = L + aw / 2 - (cam.x + cam.w / 2) * view.scale;
  view.oy = T + ah / 2 - (cam.y + cam.h / 2) * view.scale;
  return moving;
}

// ---------- game lifecycle ----------
function newGame() {
  const [W, H] = worldSize();
  game = new Game(W, H, mapInfo.cells ? gridWater(mapInfo.cells, W, H, mapInfo.outer, true) : riverWater(W, H));
  cam = null; acc = 0; ui.drag = null; ui.highlight = -1; ui.armInterchange = false; popLine = -1;
  el.pop.hidden = true;
  updateCamera(0, true);
  refreshPalette(true);
  dirty = true;
}

function start() {
  mode = 'play'; resumeTo = null;
  el.over.hidden = true; el.upgrade.hidden = true;
  setSpeed(1);
  notePlay(mapInfo.ref);
}

// ---------- start menu, maps, theme ----------
function openMenu() {
  if (mode === 'menu') return;
  cancelInteractions();
  resumeTo = mode === 'play' || mode === 'upgrade' ? mode : null;
  if (mode === 'play') setSpeed(0);
  el.upgrade.hidden = true; el.over.hidden = true; el.paused.hidden = true;
  mode = 'menu';
  picker.notice('');
  menu.show();
}
function resume() {
  mode = resumeTo; resumeTo = null;
  if (mode === 'upgrade') el.upgrade.hidden = false;
  else setSpeed(lastSpeed);
}

async function chooseMap(ref) {
  const info = await loadMap(ref);
  saveBest();
  mapInfo = info;
  if (!info.draft) try { localStorage.setItem(MAP_KEY, info.ref); } catch { /* storage may be blocked */ }
  best = loadBest();
  el.title.textContent = info.ref === 'random' ? 'Transit Lines' : info.name;
  document.title = info.ref === 'random' ? 'Transit Lines · Game Night' : `${info.name} · Transit Lines`;
  // a different map ends the game waiting behind the menu; show the new city instead
  resumeTo = null;
  newGame();
  picker.setCurrent(info);
  menu.show();
}

// day or night comes from the shared switch (theme.js), remembered for this game
function applyTheme(t) {
  theme = t;
  setTheme(theme);
  picker.redraw();
  dirty = true;
}
GNTheme.onChange(applyTheme);

function setSpeed(s) {
  speed = s;
  if (s > 0) lastSpeed = s;
  el.pause.setAttribute('aria-pressed', String(s === 0));
  el.pause.setAttribute('aria-label', s === 0 ? 'Resume' : 'Pause');
  el.pause.firstElementChild.className = s === 0 ? 'i-play' : 'i-pause';
  for (const b of document.querySelectorAll('[data-speed]')) b.setAttribute('aria-pressed', String(+b.dataset.speed === s));
  el.paused.hidden = !(mode === 'play' && s === 0);
}

function openUpgrade() {
  mode = 'upgrade';
  cancelInteractions();
  el.upWeek.textContent = `Week ${game.week} done`;
  el.upOpts.replaceChildren();
  for (const id of game.offers) {
    const u = UPGRADES[id];
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'nt-opt'; b.dataset.upgrade = id;
    const ico = document.createElement('span'); ico.className = 'nt-ico';
    const i = document.createElement('span'); i.className = ICONS[id]; ico.append(i);
    const name = document.createElement('b'); name.textContent = u.name;
    const desc = document.createElement('span'); desc.className = 'd'; desc.textContent = u.desc;
    b.append(ico, name, desc);
    b.addEventListener('click', () => chooseUpgrade(id));
    el.upOpts.append(b);
  }
  el.upgrade.hidden = false;
  el.paused.hidden = true;
}

function chooseUpgrade(id) {
  if (mode !== 'upgrade') return;
  game.applyUpgrade(id);
  el.upgrade.hidden = true;
  mode = 'play';
  setSpeed(speed || lastSpeed);
  const tips = {
    line: 'New line ready: drag from a station.',
    train: 'Tap a line colour below to add it.',
    carriage: 'Tap a line colour below to attach it.',
    interchange: 'Tap the ring button below, then a station.',
    tunnel: 'Two more tunnels.',
    express: 'Trains are faster now.',
  };
  toast(tips[id]);
  refreshPalette(true);
}

function gameOver() {
  if (mode === 'over') return;
  mode = 'over';
  cancelInteractions();
  const prev = best;
  saveBest();
  const s = game.byId.get(game.lost);
  el.overTitle.textContent = 'Service suspended';
  el.overText.textContent = `A ${s ? s.shape : ''} station overflowed in week ${game.week + 1}. Your network carried ${game.score} rider${game.score === 1 ? '' : 's'}.`;
  el.overScore.textContent = game.score;
  el.overBest.textContent = best;
  el.overNew.hidden = !(game.score > prev && game.score > 0);
  menu.refresh();
  el.over.hidden = false;
  el.paused.hidden = true;
  dirty = true;
}

function hideToast() { clearTimeout(toastTimer); el.toast.hidden = true; }

function cancelInteractions() {
  hideToast();
  finishDrag(true);
  closePop();
  ui.armInterchange = false;
}

// ---------- HUD ----------
function setText(node, key, v) { if (hud[key] !== v) { hud[key] = v; node.textContent = v; } }
function updateHud() {
  const shownBest = Math.max(best, game.score);
  setText(el.score, 'score', String(game.score));
  setText(el.best, 'best', String(shownBest));
  setText(el.day, 'day', DAYS[game.day]);
  setText(el.week, 'week', `Week ${game.week + 1}`);
  const p = Math.round(((game.t % WEEK) / WEEK) * 200) / 2;
  if (hud.p !== p) { hud.p = p; el.dial.style.setProperty('--p', p + '%'); }
}

let toastTimer = 0, lastToast = { msg: '', at: 0 };
function toast(msg, ms = 2400) {
  const now = performance.now();
  if (msg === lastToast.msg && now - lastToast.at < 1200) return;
  lastToast = { msg, at: now };
  el.toast.textContent = msg;
  el.toast.hidden = true; void el.toast.offsetWidth; el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, ms);
}

// ---------- palette (line colours + spare resources) ----------
function badge(icon, n, title, button = false) {
  const b = document.createElement(button ? 'button' : 'span');
  b.className = 'nt-badge' + (n > 0 ? ' has' : '');
  if (button) b.type = 'button';
  b.title = title; b.setAttribute('aria-label', `${title}: ${n}`);
  const i = document.createElement('span'); i.className = icon;
  const c = document.createElement('b'); c.textContent = n;
  b.append(i, c);
  return b;
}

function refreshPalette(force = false) {
  const key = [game.lines.map((l) => l.id).join(), game.linesTotal, game.tunnelsTotal - game.tunnelsUsed(), ui.armInterchange,
    popLine, game.pool.train, game.pool.carriage, game.pool.interchange].join('|');
  if (!force && key === paletteKey) return;
  paletteKey = key;
  const used = new Set(game.lines.map((l) => l.id));
  const chips = [];
  for (let i = 0; i < game.linesTotal; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nt-lchip' + (used.has(i) ? ' used' : '') + (popLine === i ? ' sel' : '');
    b.style.setProperty('--c', LINE_COLORS[i]);
    b.dataset.line = i;
    b.setAttribute('aria-label', `${LINE_NAMES[i]} line${used.has(i) ? '' : ' (not drawn yet)'}`);
    b.title = b.getAttribute('aria-label');
    b.addEventListener('click', () => {
      if (mode !== 'play') return;
      if (!game.lineById(i)) { closePop(); toast(`Drag from a station to draw the ${LINE_NAMES[i]} line.`); return; }
      if (popLine === i) closePop(); else openPop(i);
    });
    chips.push(b);
  }
  el.chips.replaceChildren(...chips);

  const res = [badge('i-tunnel', game.tunnelsTotal - game.tunnelsUsed(), 'Tunnels left')];
  if (game.pool.train) res.push(badge('i-train', game.pool.train, 'Spare trains'));
  if (game.pool.carriage) res.push(badge('i-car', game.pool.carriage, 'Spare carriages'));
  if (game.pool.interchange || ui.armInterchange) {
    const b = badge('i-xchg', game.pool.interchange, 'Interchanges', true);
    if (ui.armInterchange) b.classList.add('armed');
    b.addEventListener('click', () => {
      if (mode !== 'play') return;
      closePop();
      ui.armInterchange = !ui.armInterchange;
      if (ui.armInterchange) toast('Tap a station to turn it into an interchange.');
      refreshPalette(true); dirty = true;
    });
    res.push(b);
  }
  el.res.replaceChildren(...res);
  if (popLine >= 0) fillPop();
}

function openPop(id) {
  popLine = id; ui.highlight = id;
  hideToast();
  el.pop.hidden = false;
  refreshPalette(true);
  const chip = el.chips.querySelector(`[data-line="${id}"]`);
  const sr = stage.getBoundingClientRect(), cr = chip.getBoundingClientRect();
  const w = el.pop.offsetWidth;
  const left = Math.max(8, Math.min(sr.width - w - 8, cr.left + cr.width / 2 - sr.left - w / 2));
  el.pop.style.left = left + 'px';
  dirty = true;
}
function fillPop() {
  const L = game.lineById(popLine);
  if (!L) { closePop(); return; }
  const seats = L.trains.reduce((n, t) => n + BASE_CAP + CARRIAGE_CAP * t.carriages, 0);
  el.popSwatch.style.setProperty('--c', L.color);
  el.popName.textContent = `${L.name} line`;
  el.popInfo.textContent = `${L.stations.length} stations · ${L.trains.length} train${L.trains.length > 1 ? 's' : ''} · ${seats} seats`
    + (L.loop ? ' · loop' : '') + (L.tunnels ? ` · ${L.tunnels} tunnel${L.tunnels > 1 ? 's' : ''}` : '');
  el.popTrain.textContent = `+ Train (${game.pool.train})`;
  el.popTrain.disabled = !game.pool.train;
  el.popCar.textContent = `+ Carriage (${game.pool.carriage})`;
  el.popCar.disabled = !game.pool.carriage;
}
function closePop() {
  if (popLine < 0 && el.pop.hidden) return;
  popLine = -1; ui.highlight = -1; el.pop.hidden = true; dirty = true;
  if (game) refreshPalette(true);
}
el.popTrain.addEventListener('click', () => { const L = game.lineById(popLine); if (L && game.addTrain(L)) refreshPalette(true); });
el.popCar.addEventListener('click', () => { const L = game.lineById(popLine); if (L && game.addCarriage(L)) refreshPalette(true); });
el.popRemove.addEventListener('click', () => {
  const L = game.lineById(popLine);
  if (!L) return;
  game.removeLine(L);
  toast(`${L.name} line removed.`);
  closePop();
});
document.addEventListener('pointerdown', (e) => {
  if (popLine >= 0 && !el.pop.contains(e.target) && !e.target.closest('.nt-lchip')) closePop();
});

// ---------- drawing lines ----------
function toWorld(e) {
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left - view.ox) / view.scale, y: (e.clientY - r.top - view.oy) / view.scale };
}
const pxw = (p) => p / view.scale; // screen px -> world units

function stationAt(w, radius) {
  let best = null, bd = radius;
  for (const s of game.stations) { const d = Math.hypot(s.x - w.x, s.y - w.y); if (d < bd) { bd = d; best = s; } }
  return best;
}
function handleAt(w) {
  let best = null, bd = Math.max(18, pxw(22));
  for (const L of game.lines) for (const h of L.handles) {
    const d = Math.hypot(h.x - w.x, h.y - w.y);
    if (d < bd) { bd = d; best = { L, end: h.end }; }
  }
  return best;
}
function segmentAt(w) {
  let best = null, bd = Math.max(10, pxw(14));
  for (const L of game.lines) {
    const k = L.stations.length, n = k - 1 + (L.loop ? 1 : 0);
    for (let j = 0; j < n; j++) {
      const a = game.byId.get(L.stations[j]), b = game.byId.get(L.stations[(j + 1) % k]);
      if (dist(a, w) < STATION_R * 1.6 || dist(b, w) < STATION_R * 1.6) continue;
      const d = distToPolyline(game.segmentLegs(a.id, b.id), w.x, w.y);
      if (d < bd) { bd = d; best = { L, j }; }
    }
  }
  return best;
}
function startExtend(L, end) {
  const list = L.stations.slice();
  if (end === 'head') list.reverse();
  return { mode: 'extend', lineId: L.id, end, list, loop: false, color: L.color };
}
function insertList(L, seg, sid) { const list = L.stations.slice(); list.splice(seg + 1, 0, sid); return list; }
function noTunnel() { toast('No tunnels left. Pick more in a weekly upgrade.'); }

cv.addEventListener('pointerdown', (e) => {
  if (mode !== 'play' || activePointer !== null || (e.button && e.button !== 0)) return;
  closePop();
  const w = toWorld(e);
  if (ui.armInterchange) {
    const s = stationAt(w, Math.max(STATION_R * 2, pxw(26)));
    if (s) {
      if (game.makeInterchange(s)) toast('Interchange built.');
      ui.armInterchange = false;
    }
    refreshPalette(true); dirty = true;
    return;
  }
  const core = stationAt(w, STATION_R * 1.25);
  const h = core ? null : handleAt(w);
  const s = core || (h ? null : stationAt(w, Math.max(STATION_R * 1.9, pxw(24))));
  let drag = null;
  if (h) drag = startExtend(h.L, h.end);
  else if (s) {
    const slot = game.freeSlot();
    const onLines = game.lines.filter((l) => l.idx.has(s.id));
    const endOf = game.lines.find((l) => !l.loop && (l.stations[0] === s.id || l.stations[l.stations.length - 1] === s.id));
    if (slot >= 0) drag = { mode: 'new', lineId: null, list: [s.id], loop: false, color: LINE_COLORS[slot] };
    else if (endOf) drag = startExtend(endOf, endOf.stations[0] === s.id ? 'head' : 'tail');
    else if (onLines.length) drag = { mode: 'pull', lineId: null, list: [s.id], loop: false, color: null };
    else toast('All lines are in use. Drag a line’s end tab to extend it, or remove a line.');
    // Dragging away from a station that's on a line (without reaching another
    // station) pulls that line off it.
    if (drag && onLines.length) { drag.sid = s.id; drag.startLen = drag.list.length; drag.detach = null; }
  } else {
    const seg = segmentAt(w);
    if (seg) drag = { mode: 'insert', lineId: seg.L.id, seg: seg.j, list: seg.L.stations.slice(), hover: null, color: seg.L.color };
  }
  if (!drag) return;
  drag.cur = w;
  ui.drag = drag;
  activePointer = e.pointerId;
  try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
  cv.classList.add('grab');
  e.preventDefault();
  dirty = true;
});

cv.addEventListener('pointermove', (e) => {
  if (e.pointerId !== activePointer) {
    if (e.pointerType === 'mouse' && activePointer === null && mode === 'play') {
      const s = stationAt(toWorld(e), STATION_R * 1.9);
      const id = s ? s.id : null;
      if (id !== ui.hoverStation) { ui.hoverStation = id; dirty = true; }
    }
    return;
  }
  const d = ui.drag;
  if (!d) return;
  const w = toWorld(e), from = d.cur;
  // walk the movement in short steps so a fast swipe still passes through every station
  const steps = Math.max(1, Math.ceil(dist(from, w) / (STATION_R * 0.8)));
  for (let i = 1; i <= steps && ui.drag === d; i++) {
    const p = { x: from.x + (w.x - from.x) * i / steps, y: from.y + (w.y - from.y) * i / steps };
    d.cur = p;
    visit(d, p);
  }
  if (ui.drag === d) { d.cur = w; if (d.sid !== undefined) updateDetach(d, w); }
  dirty = true;
});

const detachOut = () => Math.max(STATION_R * 2.4, pxw(34)); // pull this far to take the station off
const detachBack = () => Math.max(STATION_R * 1.4, pxw(20)); // come back this close to cancel

// The line left after taking station sid off it (null = the line goes away).
function withoutStation(L, sid) {
  const list = L.stations.filter((id) => id !== sid);
  if (list.length < 2) return { list, loop: false, gone: true };
  return { list, loop: L.loop && list.length >= 3, gone: false };
}

// Directions in which line L's drawn track leaves station sid (one per neighbour).
function leavingAngles(L, sid) {
  const P = L.path, st = game.byId.get(sid);
  const at = P.stationDist[L.stations.indexOf(sid)], step = STATION_R * 3;
  const out = [];
  for (const d of [at - step, at + step]) {
    if (!L.loop && (d < 0 || d > P.len)) continue;
    const p = sampleAt(P, L.loop ? ((d % P.len) + P.len) % P.len : d);
    if (Math.hypot(p.x - st.x, p.y - st.y) > 1) out.push(Math.atan2(p.y - st.y, p.x - st.x));
  }
  return out;
}

function updateDetach(d, w) {
  const st = game.byId.get(d.sid);
  if (d.list.length !== d.startLen || d.loop) { d.detach = null; return; } // it became a new line / extension
  const r = dist(st, w);
  if (r < detachBack()) { d.detach = null; return; }
  if (d.detach || r < detachOut()) return;
  // Which line: the one whose track leaves this station closest in angle to the pull.
  const pull = Math.atan2(w.y - st.y, w.x - st.x);
  let best = null, bd = Infinity;
  for (const L of game.lines) {
    if (!L.idx.has(d.sid)) continue;
    for (const a of leavingAngles(L, d.sid)) {
      const diff = Math.abs(Math.atan2(Math.sin(a - pull), Math.cos(a - pull)));
      if (diff < bd) { bd = diff; best = L; }
    }
  }
  if (!best) return;
  const next = withoutStation(best, d.sid);
  const ok = next.gone || game.fitsTunnels(next.list, next.loop, best.id);
  d.detach = { lineId: best.id, color: best.color, ...next, ok };
  if (!ok) noTunnel();
}

function visit(d, p) {
  const s = stationAt(p, Math.max(STATION_R * 1.5, pxw(18)));
  if (d.mode === 'insert') {
    const L = game.lineById(d.lineId);
    if (!s || L.idx.has(s.id)) { d.hover = null; return; }
    if (d.hover === s.id) return;
    if (game.fitsTunnels(insertList(L, d.seg, s.id), L.loop, L.id)) d.hover = s.id;
    else { d.hover = null; noTunnel(); }
    return;
  }
  if (d.mode === 'pull' || !s) return;
  const list = d.list, last = list[list.length - 1];
  const except = d.mode === 'extend' ? d.lineId : -1;
  if (s.id === last) return;
  if (list.length >= 2 && s.id === list[list.length - 2]) { list.pop(); return; }
  if (s.id === list[0] && list.length >= 3) {
    if (game.fitsTunnels(list, true, except)) { d.loop = true; finishDrag(); } else noTunnel();
    return;
  }
  if (list.includes(s.id)) return;
  const next = list.concat(s.id);
  if (game.fitsTunnels(next, false, except)) list.push(s.id); else noTunnel();
}

function finishDrag(cancel = false) {
  const d = ui.drag;
  ui.drag = null;
  if (activePointer !== null) { try { cv.releasePointerCapture(activePointer); } catch { /* already released */ } }
  activePointer = null;
  cv.classList.remove('grab');
  dirty = true;
  if (!d || cancel || !game) return;
  if (d.detach) {
    const L = game.lineById(d.detach.lineId);
    const st = game.byId.get(d.sid);
    if (L && d.detach.ok) {
      if (d.detach.gone) { game.removeLine(L); toast(`${L.name} line removed.`); }
      else { game.updateLine(L, d.detach.list, d.detach.loop); toast(`Station taken off the ${L.name} line.`); }
    }
    refreshPalette(true);
    return;
  }
  if (d.mode === 'new') {
    if (d.list.length >= 2) game.createLine(d.list, d.loop);
  } else if (d.mode === 'extend') {
    const L = game.lineById(d.lineId);
    if (!L) return;
    const list = d.end === 'head' ? d.list.slice().reverse() : d.list;
    if (list.length < 2) { game.removeLine(L); toast(`${L.name} line removed.`); }
    else if (d.loop !== L.loop || list.join() !== L.stations.join()) game.updateLine(L, list, d.loop);
  } else if (d.mode === 'insert' && d.hover) {
    const L = game.lineById(d.lineId);
    if (L) game.updateLine(L, insertList(L, d.seg, d.hover), L.loop);
  }
  refreshPalette(true);
}
cv.addEventListener('pointerup', (e) => { if (e.pointerId === activePointer) finishDrag(); });
cv.addEventListener('pointercancel', (e) => { if (e.pointerId === activePointer) finishDrag(true); });
cv.addEventListener('lostpointercapture', (e) => { if (e.pointerId === activePointer) finishDrag(); });
cv.addEventListener('pointerleave', () => { if (ui.hoverStation !== null) { ui.hoverStation = null; dirty = true; } });
cv.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- buttons, keys, visibility ----------
$('btnRestart').addEventListener('click', () => { newGame(); start(); });
$('btnOverMenu').addEventListener('click', openMenu);
el.menuBtn.addEventListener('click', openMenu);
document.querySelector('.nt-bar').append(GNTheme.button('nt-theme'));
el.pause.addEventListener('click', () => { if (mode === 'play') setSpeed(speed ? 0 : lastSpeed); });
for (const b of document.querySelectorAll('[data-speed]')) {
  b.addEventListener('click', () => { if (mode === 'play') setSpeed(+b.dataset.speed); });
}
window.addEventListener('keydown', (e) => {
  if (mode !== 'play' || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code === 'Space') { e.preventDefault(); setSpeed(speed ? 0 : lastSpeed); }
  else if (e.key === '1') setSpeed(1);
  else if (e.key === '2') setSpeed(2);
  else if (e.key === 'Escape') {
    // first Esc lets go of whatever is in hand; with nothing in hand it opens the menu
    if (ui.drag || popLine >= 0 || ui.armInterchange) { cancelInteractions(); refreshPalette(true); } else openMenu();
  }
});
function pauseForBackground() {
  if (mode === 'play' && speed > 0) setSpeed(0);
  finishDrag(true);
  saveBest();
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { lastTs = 0; return; }
  pauseForBackground();
});
// The Android app calls these: Back closes what is open, then pauses into the menu, and only
// leaves the app from the menu; pause runs when the app goes to the background.
if (IN_APP) {
  window.TransitHooks = Object.freeze({
    back() {
      if (picker.isOpen) { picker.close(); return true; }
      if (mode === 'menu') return false;
      if (ui.drag || popLine >= 0 || ui.armInterchange) { cancelInteractions(); refreshPalette(true); return true; }
      openMenu();
      return true;
    },
    pause: pauseForBackground,
  });
}
window.addEventListener('pagehide', saveBest);

// ---------- main loop: fixed-step simulation, draw on demand ----------
function frame(ts) {
  const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0;
  lastTs = ts;
  let stepped = false;
  if (mode === 'play' && speed > 0) {
    acc += dt * speed;
    let n = 0;
    while (acc >= STEP && n < 16) {
      game.step(STEP); acc -= STEP; n++;
      if (game.over || game.weekPending) break;
    }
    if (n >= 16) acc = 0;
    stepped = n > 0;
    if (game.over) gameOver();
    else if (game.weekPending) openUpgrade();
  }
  const moving = updateCamera(dt);
  if (stepped || moving || dirty || ui.drag || ui.highlight >= 0 || ui.armInterchange || mode === 'over') {
    render(ctx, game, view, ui, ts / 1000);
    dirty = false;
  }
  updateHud();
  refreshPalette();
  requestAnimationFrame(frame);
}

// ---------- test hook (read-only, plus fast-forward with ?test) ----------
function toClient(x, y) {
  const r = cv.getBoundingClientRect();
  return { x: r.left + view.ox + x * view.scale, y: r.top + view.oy + y * view.scale };
}
const hook = {
  get mode() { return mode; },
  get speed() { return speed; },
  state() {
    return {
      t: game.t, score: game.score, best, over: game.over, week: game.week, day: game.day,
      linesTotal: game.linesTotal, tunnelsTotal: game.tunnelsTotal, tunnelsUsed: game.tunnelsUsed(),
      pool: { ...game.pool }, offers: game.offers && game.offers.slice(),
      stations: game.stations.map((s) => ({ id: s.id, shape: s.shape, x: s.x, y: s.y, client: toClient(s.x, s.y), waiting: s.waiting.length, crowd: s.crowd })),
      lines: game.lines.map((L) => ({ id: L.id, stations: L.stations.slice(), loop: L.loop, tunnels: L.tunnels, trains: L.trains.length, handles: L.handles.map((h) => ({ end: h.end, sector: h.sector, client: toClient(h.x, h.y) })), leaving: Object.fromEntries(L.stations.map((sid) => [sid, leavingAngles(L, sid)])) })),
      trains: game.trains.map((t) => ({ line: t.line.id, cargo: t.cargo.length, state: t.state, client: toClient(t.x, t.y) })),
      map: mapInfo.ref, theme,
    };
  },
};
if (TEST) {
  hook.advance = (sec) => {
    if (mode !== 'play') return { t: game.t, score: game.score };
    for (let n = Math.round(sec / STEP); n > 0 && !game.over && !game.weekPending; n--) game.step(STEP);
    if (game.over) gameOver(); else if (game.weekPending) openUpgrade();
    dirty = true;
    return { t: game.t, score: game.score };
  };
  // grow the city to f times its first size (as weeks of play would)
  hook.grow = (f) => { game.grow(f); updateCamera(0, true); dirty = true; return { regionF: game.regionF, maxF: game.maxF, z: game.z }; };
  // a station at an exact world point, for route checks
  hook.addStation = (x, y, shape = 'circle') => {
    const s = { id: game.nextId++, x, y, shape, waiting: [], crowd: 0, interchange: false, born: game.t };
    game.stations.push(s); game.byId.set(s.id, s); game.version++; dirty = true;
    return { id: s.id, client: toClient(x, y) };
  };
  hook.world = () => ({ W: game.W, H: game.H, regionF: game.regionF, maxF: game.maxF, z: game.z, region: game.region() });
  hook.isWater = (x, y) => game.water.isWater(x, y);
  hook.legs = (a, b) => ({ legs: game.segmentLegs(a, b), crossings: game.water.crossings(game.segmentLegs(a, b)) });
  hook.crossingsOf = (pts) => game.water.crossings(pts);
  hook.clear = (x, y) => game.water.clear(x, y, STATION_R + 14);
}
window.__transit = Object.freeze(hook);

// ---------- boot ----------
const menu = startMenu({
  emoji: '🚇', title: 'Transit Lines',
  tagline: 'Rush hour is coming. Wire up the stations before the platforms overflow.',
  storageKey: 'gn.solo.transit.menu',
  best: () => `Best on this map: ${best}`,
  howTo: [
    'Drag from a station through others to lay a line. Every line gets a train.',
    'Each rider shows the shape of the station they want. They change trains where lines meet.',
    "Drag a line's end tab to extend it. Drag the middle of a line onto a station to add a stop. Close a line on its first station to make a loop.",
    'To take a station off a line, press it and pull away into open space, then let go.',
    'Crossing water takes a tunnel. Tap a colour at the bottom to add trains or remove a line.',
    'More than 6 riders waiting fills a red ring. If it closes, service is suspended and the game ends.',
    'Every week you pick an upgrade. Esc or Menu pauses.',
  ],
  onPlay: () => { newGame(); start(); },
  canResume: () => !!resumeTo,
  onResume: resume,
});
const picker = mapPicker({ host: menu.extra, onPick: chooseMap });

// On the site: offer the Android app when one has been built (android/transit/build.sh).
// One request per page load; nothing shows if there is no app to download.
if (!IN_APP) {
  fetch('/solo/transit/download/info.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((app) => {
      if (!app || !app.versionName) return;
      const a = document.createElement('a');
      a.className = 'nt-get-app';
      a.href = '/solo/transit/download/transit-lines.apk';
      a.setAttribute('download', '');
      const t = document.createElement('b'), s = document.createElement('span');
      t.textContent = 'Get the Android app';
      s.textContent = `Plays offline · v${app.versionName} · ${(app.size / 1048576).toFixed(1)} MB`;
      a.append(t, s);
      menu.extra.append(a);
    })
    .catch(() => { /* no app on offer */ });
}

let savedMap = 'random';
try { savedMap = localStorage.getItem(MAP_KEY) || 'random'; } catch { /* storage may be blocked */ }
applyTheme(GNTheme.mode());
resize();
newGame();
setSpeed(0);
picker.setCurrent(mapInfo);
menu.show();
const wanted = new URLSearchParams(location.search).get('map') || savedMap;
if (wanted !== 'random') {
  chooseMap(wanted).catch((err) => { picker.notice(`${err.message} Playing the random river instead.`); });
}
new ResizeObserver(resize).observe(stage);
window.addEventListener('orientationchange', resize);
requestAnimationFrame(frame);
