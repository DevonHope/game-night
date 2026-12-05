// Transit Lines: the map chooser inside the start menu. A card shows the chosen map; "Change"
// opens a sheet with two tabs, World cities and Community maps.
import { cityIndex, communityList } from './maps.js';
import { gridWater, riverWater } from './water.js';
import { drawMapPreview } from './render.js';

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}

const EDITOR = '/solo/transit/editor/';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function mapPicker({ host, onPick }) {
  let current = null;        // the loaded map shown on the card
  let tab = 'cities', sort = 'new', query = '';
  let cities = null, community = null, communityErr = '';

  // ---------- the card in the menu ----------
  const thumb = el('canvas', { class: 'mp-thumb', width: 96, height: 96, 'aria-hidden': 'true' });
  const name = el('b', { class: 'mp-name' }), sub = el('span', { class: 'mp-sub' });
  const share = el('button', { class: 'mp-mini', type: 'button', hidden: true, onclick: copyLink }, 'Copy link');
  const edit = el('a', { class: 'mp-mini', hidden: true }, 'Edit in editor');
  const card = el('div', { class: 'mp-card' },
    thumb,
    el('div', { class: 'mp-text' }, el('span', { class: 'sm-label' }, 'Map'), name, sub, el('div', { class: 'mp-links' }, share, edit)),
    el('button', { class: 'mp-change', type: 'button', onclick: () => open() }, 'Change'));
  const note = el('p', { class: 'mp-note', role: 'status' });
  host.append(card, note);

  function drawThumb() {
    const ctx = thumb.getContext('2d'), w = thumb.width;
    const water = current && current.cells ? gridWater(current.cells, w, w) : riverWater(w, w);
    drawMapPreview(ctx, water, w, w);
  }
  function setCurrent(info) {
    current = info;
    name.textContent = info.name;
    sub.textContent = info.sub || '';
    share.hidden = !info.ref.startsWith('community:');
    const editId = info.community && info.community.mine ? info.community.id : info.draft ? 'draft' : null;
    edit.hidden = !editId;
    if (editId) edit.href = editId === 'draft' ? `${EDITOR}?draft` : `${EDITOR}?id=${encodeURIComponent(editId)}`;
    drawThumb();
    if (!sheet.hidden) render();
  }
  async function copyLink() {
    const url = `${location.origin}/solo/transit/?map=${encodeURIComponent(current.ref)}`;
    try { await navigator.clipboard.writeText(url); share.textContent = 'Link copied'; } catch { share.textContent = url; }
    setTimeout(() => { share.textContent = 'Copy link'; }, 2500);
  }

  // ---------- the sheet ----------
  const tabs = el('div', { class: 'sm-seg mp-tabs', role: 'tablist' });
  const body = el('div', { class: 'mp-body' });
  const status = el('p', { class: 'mp-status', 'aria-live': 'polite' });
  const sheet = el('div', { class: 'mp-sheet', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose a map' },
    el('div', { class: 'mp-panel' },
      el('div', { class: 'mp-head' }, el('h2', null, 'Choose a map'), el('button', { class: 'mp-close', type: 'button', 'aria-label': 'Close', onclick: close }, '✕')),
      tabs, status, body));
  document.body.append(sheet);
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });

  for (const [id, label] of [['cities', 'World cities'], ['community', 'Community maps']]) {
    tabs.append(el('button', { type: 'button', role: 'tab', 'data-tab': id, onclick: () => { tab = id; render(); load(); } }, label));
  }

  async function load() {
    try {
      if (tab === 'cities' && !cities) { status.textContent = 'Loading cities…'; cities = await cityIndex(); }
      if (tab === 'community' && !community) { status.textContent = 'Loading community maps…'; community = await communityList(); communityErr = ''; }
      status.textContent = '';
    } catch (err) {
      if (tab === 'community') { communityErr = err.message; status.textContent = ''; } else status.textContent = err.message;
    }
    render();
  }

  function item(ref, title, meta, extra) {
    const selected = current && current.ref === ref;
    return el('li', null, el('button', {
      type: 'button', class: 'mp-item' + (selected ? ' sel' : ''), 'aria-pressed': String(selected), 'data-ref': ref,
      onclick: () => pick(ref),
    }, el('b', null, title), meta && el('span', null, meta)), extra || null);
  }

  async function pick(ref) {
    status.textContent = 'Loading map…';
    try { await onPick(ref); status.textContent = ''; close(); } catch (err) { status.textContent = err.message; }
  }

  function render() {
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    body.replaceChildren();
    if (tab === 'cities') {
      const search = el('input', {
        class: 'mp-search', type: 'search', placeholder: 'Search cities or countries', 'aria-label': 'Search cities', value: query,
        oninput: (e) => { query = e.target.value; renderCities(list); },
      });
      const list = el('div', { class: 'mp-list' });
      body.append(search, list);
      renderCities(list);
      return;
    }
    const sortSeg = el('div', { class: 'sm-seg mp-sort', role: 'group', 'aria-label': 'Sort' },
      ...[['new', 'Newest'], ['popular', 'Most played']].map(([id, label]) => el('button', {
        type: 'button', 'aria-pressed': String(sort === id), onclick: () => { sort = id; render(); },
      }, label)));
    body.append(el('div', { class: 'mp-row' }, el('a', { class: 'sm-play mp-create', href: EDITOR }, '+ Create a map'), sortSeg));
    if (communityErr) { body.append(el('p', { class: 'mp-empty' }, communityErr)); return; }
    if (!community) return;
    if (!community.length) { body.append(el('p', { class: 'mp-empty' }, 'No community maps yet. Make the first one!')); return; }
    const maps = community.slice().sort(sort === 'popular' ? (a, b) => b.players - a.players || b.created - a.created : (a, b) => b.created - a.created);
    body.append(el('ul', { class: 'mp-list' }, maps.map((m) => item(`community:${m.id}`, m.name,
      `by ${m.author} · ${plural(m.players, 'player')}`,
      m.mine ? el('a', { class: 'mp-mini', href: `${EDITOR}?id=${encodeURIComponent(m.id)}` }, 'Edit') : null))));
  }

  function renderCities(list) {
    const q = query.trim().toLowerCase();
    const match = (c) => !q || c.name.toLowerCase().includes(q) || c.country.toLowerCase().includes(q);
    const groups = new Map();
    for (const c of cities || []) {
      if (!match(c)) continue;
      if (!groups.has(c.continent)) groups.set(c.continent, []);
      groups.get(c.continent).push(c);
    }
    const out = [];
    if (!q || 'random river'.includes(q)) out.push(el('ul', null, item('random', 'Random river', 'A new river every game')));
    for (const cont of [...groups.keys()].sort()) {
      out.push(el('h3', { class: 'mp-group' }, cont),
        el('ul', null, groups.get(cont).map((c) => item(`city:${c.id}`, c.name, c.country))));
    }
    if (cities && !out.length) out.push(el('p', { class: 'mp-empty' }, 'No city matches that.'));
    list.replaceChildren(...out);
  }

  function open(which) {
    if (which) tab = which;
    sheet.hidden = false;
    community = null; // pick up maps other players made since last time
    render();
    load().then(reveal);
  }
  // Centre the chosen map in the list. Only the list scrolls: scrollIntoView would also
  // shift the clipped panel and push its header and top rows off screen.
  function reveal() {
    const sel = body.querySelector('.mp-item.sel'), list = body.querySelector('.mp-list');
    (sel || tabs.firstElementChild).focus({ preventScroll: true });
    if (!sel || !list) return;
    const s = sel.getBoundingClientRect(), l = list.getBoundingClientRect();
    list.scrollTop += s.top - l.top - (l.height - s.height) / 2;
  }
  function close() { sheet.hidden = true; card.querySelector('.mp-change').focus({ preventScroll: true }); }

  return {
    setCurrent, open, close, redraw: drawThumb, get isOpen() { return !sheet.hidden; },
    notice(msg) { note.textContent = msg || ''; },
  };
}
