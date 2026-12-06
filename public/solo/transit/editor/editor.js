// Transit Lines map editor: paint water and land on a 128 × 128 grid, test it, share it with
// everyone as a community map. The draft lives in localStorage until it is published.
import { GRID, START_F, MIN_LAND, decodeGrid, encodeGrid, startLand, gridWater, riverWater } from '../water.js';
import { drawMapPreview, setTheme, currentTheme } from '../render.js';
import { DRAFT_KEY, cityIndex, loadMap } from '../maps.js';

const THEME_KEY = 'gn.solo.transit.theme';
const UNDO_MAX = 60;
const $ = (id) => document.getElementById(id);
const cv = $('ecv'), ctx = cv.getContext('2d');
const nameIn = $('name'), msg = $('msg');

let cells = new Uint8Array(GRID * GRID);
let mapId = null;      // the community map being edited (only its maker can save over it)
let paint = 1;         // 1 = water, 0 = land
let tool = 4;          // brush radius in cells, or 'fill'
let undo = [], redo = [];
let stroke = null;     // { last: {x, y} } while painting
let dirty = true, size = 0, dpr = 1;
let saveTimer = 0, busy = false, deleteArmed = false;

// ---------- theme ----------
let theme = 'day';
try { theme = localStorage.getItem(THEME_KEY) === 'night' ? 'night' : 'day'; } catch { /* storage may be blocked */ }
function applyTheme() {
  setTheme(theme);
  document.body.classList.toggle('night', theme === 'night');
  document.querySelector('meta[name="theme-color"]').content = theme === 'night' ? '#1c1f2c' : '#fdfbf6';
  const b = $('btnTheme');
  b.setAttribute('aria-pressed', String(theme === 'night'));
  b.title = theme === 'night' ? 'Day mode' : 'Dark mode';
  b.firstElementChild.className = theme === 'night' ? 'i-sun' : 'i-moon';
  dirty = true;
}
$('btnTheme').addEventListener('click', () => {
  theme = theme === 'night' ? 'day' : 'night';
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage may be blocked */ }
  applyTheme();
});

// ---------- drawing ----------
function resize() {
  const r = $('wrap').getBoundingClientRect();
  size = Math.max(120, Math.floor(Math.min(r.width, r.height)));
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.style.width = cv.style.height = `${size}px`;
  cv.width = cv.height = Math.round(size * dpr);
  dirty = true;
}

function draw() {
  const S = cv.width;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawMapPreview(ctx, gridWater(cells, S, S), S, S);
  // where the first stations appear
  const T = currentTheme(), a = S * (1 - START_F) / 2;
  ctx.setLineDash([8 * dpr, 6 * dpr]);
  ctx.strokeStyle = T.stationEdge; ctx.globalAlpha = 0.5; ctx.lineWidth = 1.5 * dpr;
  ctx.strokeRect(a, a, S - 2 * a, S - 2 * a);
  ctx.setLineDash([]); ctx.globalAlpha = 1;
}

function meter() {
  const land = startLand(cells), ok = land >= MIN_LAND;
  $('meterFill').style.width = `${Math.round(land * 100)}%`;
  $('meter').classList.toggle('bad', !ok);
  $('meterText').textContent = ok
    ? `Land in the starting area: ${Math.round(land * 100)}%`
    : `Starting area is ${Math.round(land * 100)}% land: needs ${Math.round(MIN_LAND * 100)}%`;
  return ok;
}

function frame() {
  if (dirty) { draw(); dirty = false; }
  requestAnimationFrame(frame);
}

// ---------- editing ----------
function changed() {
  dirty = true;
  meter();
  $('btnUndo').disabled = !undo.length;
  $('btnRedo').disabled = !redo.length;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDraft, 300);
}
function snapshot() {
  undo.push(cells.slice());
  if (undo.length > UNDO_MAX) undo.shift();
  redo = [];
}
function replaceAll(next) { snapshot(); cells = next; changed(); }

function cellAt(e) {
  const r = cv.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * GRID, y: ((e.clientY - r.top) / r.height) * GRID };
}
function dab(c) {
  const R = tool, r2 = R * R;
  for (let y = Math.floor(c.y - R); y <= Math.ceil(c.y + R); y++) {
    if (y < 0 || y >= GRID) continue;
    for (let x = Math.floor(c.x - R); x <= Math.ceil(c.x + R); x++) {
      if (x < 0 || x >= GRID) continue;
      const dx = x + 0.5 - c.x, dy = y + 0.5 - c.y;
      if (dx * dx + dy * dy <= r2) cells[y * GRID + x] = paint;
    }
  }
}
function line(a, b) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.5, tool / 2)));
  for (let i = 1; i <= n; i++) dab({ x: a.x + (b.x - a.x) * (i / n), y: a.y + (b.y - a.y) * (i / n) });
}
function fill(c) {
  const x0 = Math.floor(c.x), y0 = Math.floor(c.y);
  if (x0 < 0 || y0 < 0 || x0 >= GRID || y0 >= GRID) return false;
  const from = cells[y0 * GRID + x0];
  if (from === paint) return false;
  const stack = [y0 * GRID + x0];
  while (stack.length) {
    const i = stack.pop();
    if (cells[i] !== from) continue;
    cells[i] = paint;
    const x = i % GRID;
    if (x > 0) stack.push(i - 1);
    if (x < GRID - 1) stack.push(i + 1);
    if (i >= GRID) stack.push(i - GRID);
    if (i < GRID * (GRID - 1)) stack.push(i + GRID);
  }
  return true;
}

cv.addEventListener('pointerdown', (e) => {
  if (stroke || (e.button && e.button !== 0)) return;
  e.preventDefault();
  const c = cellAt(e);
  if (tool === 'fill') {
    const before = cells.slice();
    if (fill(c)) { undo.push(before); if (undo.length > UNDO_MAX) undo.shift(); redo = []; changed(); }
    return;
  }
  cv.setPointerCapture(e.pointerId);
  snapshot();
  stroke = { id: e.pointerId, last: c };
  dab(c);
  changed();
});
cv.addEventListener('pointermove', (e) => {
  if (!stroke || e.pointerId !== stroke.id) return;
  const pts = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const p of pts.length ? pts : [e]) { const c = cellAt(p); line(stroke.last, c); stroke.last = c; }
  changed();
});
const endStroke = (e) => { if (stroke && e.pointerId === stroke.id) stroke = null; };
cv.addEventListener('pointerup', endStroke);
cv.addEventListener('pointercancel', endStroke);
cv.addEventListener('contextmenu', (e) => e.preventDefault());

function doUndo() { if (!undo.length) return; redo.push(cells); cells = undo.pop(); changed(); }
function doRedo() { if (!redo.length) return; undo.push(cells); cells = redo.pop(); changed(); }
$('btnUndo').addEventListener('click', doUndo);
$('btnRedo').addEventListener('click', doRedo);
window.addEventListener('keydown', (e) => {
  if (e.target === nameIn) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
  else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); doRedo(); }
});

for (const b of document.querySelectorAll('[data-paint]')) {
  b.addEventListener('click', () => {
    paint = +b.dataset.paint;
    for (const o of document.querySelectorAll('[data-paint]')) o.setAttribute('aria-pressed', String(o === b));
  });
}
for (const b of document.querySelectorAll('[data-tool]')) {
  b.addEventListener('click', () => {
    tool = b.dataset.tool === 'fill' ? 'fill' : +b.dataset.tool;
    for (const o of document.querySelectorAll('[data-tool]')) o.setAttribute('aria-pressed', String(o === b));
  });
}

// ---------- starting points ----------
function riverCells() {
  const S = 1024, w = riverWater(S, S, 1), flip = Math.random() < 0.5, out = new Uint8Array(GRID * GRID);
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const px = ((x + 0.5) / GRID) * S, py = ((y + 0.5) / GRID) * S;
      out[y * GRID + x] = (flip ? w.isWater(py, px) : w.isWater(px, py)) ? 1 : 0;
    }
  }
  return out;
}
$('from').addEventListener('change', async (e) => {
  const v = e.target.value;
  e.target.value = '';
  if (!v) return;
  if (v === 'blank') replaceAll(new Uint8Array(GRID * GRID));
  else if (v === 'river') replaceAll(riverCells());
  else {
    try {
      const m = await loadMap(v);
      replaceAll(m.cells.slice());
      if (!nameIn.value.trim()) { nameIn.value = `My ${m.name}`; saveDraft(); }
    } catch (err) { say(err.message, true); }
  }
});
cityIndex().then((list) => {
  const g = $('fromCities');
  for (const c of list) {
    const o = document.createElement('option');
    o.value = `city:${c.id}`; o.textContent = `${c.name}, ${c.country}`;
    g.append(o);
  }
}).catch(() => { $('fromCities').remove(); });

// ---------- draft, publish, delete ----------
function saveDraft() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ name: nameIn.value.trim(), water: encodeGrid(cells), id: mapId })); } catch { /* storage may be blocked */ }
}
nameIn.addEventListener('input', () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveDraft, 300); });

function say(text, bad = false, link = null) {
  msg.replaceChildren(text);
  msg.classList.toggle('bad', bad);
  if (link) {
    const a = document.createElement('a');
    a.href = link.href; a.textContent = link.text; a.className = 'ed-link';
    msg.append(' ', a);
  }
}

function setMode() {
  $('btnPublish').textContent = mapId ? 'Save changes' : 'Publish';
  $('btnDelete').hidden = !mapId;
}

$('btnTest').addEventListener('click', () => {
  saveDraft();
  location.href = '/solo/transit/?map=draft';
});

async function api(method, path, body) {
  const r = await fetch(path, {
    method, headers: { 'Content-Type': 'application/json' }, // the server only takes JSON writes
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Something went wrong (${r.status}).`);
  return data;
}

$('btnPublish').addEventListener('click', async () => {
  if (busy) return;
  const name = nameIn.value.trim();
  if (!name) { say('Give your map a name first.', true); nameIn.focus(); return; }
  if (!meter()) { say('Add more land in the dashed square so the first stations have room.', true); return; }
  busy = true;
  say(mapId ? 'Saving…' : 'Publishing…');
  try {
    const body = { name, water: encodeGrid(cells) };
    const { map } = mapId ? await api('PUT', `/api/transit/maps/${mapId}`, body) : await api('POST', '/api/transit/maps', body);
    const fresh = !mapId;
    mapId = map.id; nameIn.value = map.name;
    saveDraft(); setMode();
    history.replaceState(null, '', `?id=${encodeURIComponent(map.id)}`);
    say(fresh ? 'Published! Everyone can find it in Community maps.' : 'Saved. Everyone gets the new version.', false,
      { href: `/solo/transit/?map=community:${map.id}`, text: 'Play it' });
  } catch (err) { say(err.message, true); }
  busy = false;
});

$('btnDelete').addEventListener('click', async () => {
  if (busy || !mapId) return;
  if (!deleteArmed) {
    deleteArmed = true;
    $('btnDelete').textContent = 'Tap again to delete';
    setTimeout(() => { deleteArmed = false; $('btnDelete').textContent = 'Delete'; }, 3000);
    return;
  }
  busy = true;
  try {
    await api('DELETE', `/api/transit/maps/${mapId}`);
    mapId = null; saveDraft(); setMode();
    history.replaceState(null, '', location.pathname);
    say('Deleted from Community maps. Your drawing is still here as a draft.');
  } catch (err) { say(err.message, true); }
  deleteArmed = false; $('btnDelete').textContent = 'Delete';
  busy = false;
});

// ---------- boot ----------
async function boot() {
  const q = new URLSearchParams(location.search);
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { draft = null; }
  if (q.get('id')) {
    try {
      const { map } = await api('GET', `/api/transit/maps/${encodeURIComponent(q.get('id'))}`);
      cells = decodeGrid(map.water);
      if (map.mine) { mapId = map.id; nameIn.value = map.name; } else {
        nameIn.value = `Copy of ${map.name}`.slice(0, 40);
        say(`This is ${map.author}'s map. Publishing makes your own copy.`);
        history.replaceState(null, '', location.pathname);
      }
    } catch (err) { say(err.message, true); }
  } else if (draft && typeof draft.water === 'string') {
    try { cells = decodeGrid(draft.water); nameIn.value = draft.name || ''; mapId = draft.id || null; } catch { cells = riverCells(); }
    if (!q.has('draft')) say('Picked up your last draft. Use "Start from" for a fresh map.');
  } else {
    cells = riverCells();
  }
  setMode();
  changed();
}

applyTheme();
resize();
new ResizeObserver(resize).observe($('wrap'));
boot();
requestAnimationFrame(frame);

window.__editor = Object.freeze({
  get cells() { return cells; }, get mapId() { return mapId; }, startLand: () => startLand(cells),
});
