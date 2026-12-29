// Transit Lines: the map chooser inside the start menu. A card shows the chosen map; "Change"
// opens a sheet with two tabs of tall map cards: World cities (search plus an A-Z strip) and
// Community maps.
import { cityIndex, communityList } from './maps.js';
import { gridWater, riverWater, previewCells } from './water.js';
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
const IN_APP = location.hostname === 'appassets.androidplatform.net'; // the offline Android app: no community maps, no editor
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// "São Paulo" -> "sao paulo", so plain letters find accented names
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const letterOf = (name) => { const c = fold(name).charAt(0).toUpperCase(); return LETTERS.includes(c) ? c : '#'; };

// How well a city matches the search, lower is better; null for no match. One letter means
// "starts with": typing B shows the B cities, not every name with a b in it.
function score(c, q) {
  const n = c.fold, k = c.foldCountry;
  if (n.startsWith(q)) return 0;
  if (q.length === 1) return null;
  if (n.split(/[\s-]+/).some((w) => w.startsWith(q))) return 1;
  if (k.startsWith(q)) return 2;
  if (n.includes(q)) return 3;
  if (k.includes(q)) return 4;
  return null;
}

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
    const water = current && current.cells ? gridWater(current.cells, w, w) : riverWater(w, w, 1);
    drawMapPreview(ctx, water, w, w);
  }
  function setCurrent(info) {
    current = info;
    name.textContent = info.name;
    sub.textContent = info.sub || '';
    share.hidden = !info.ref.startsWith('community:');
    const editId = IN_APP ? null : info.community && info.community.mine ? info.community.id : info.draft ? 'draft' : null;
    edit.hidden = !editId;
    if (editId) edit.href = editId === 'draft' ? `${EDITOR}?draft` : `${EDITOR}?id=${encodeURIComponent(editId)}`;
    drawThumb();
    markSelected();
  }
  async function copyLink() {
    const url = `${location.origin}/solo/transit/?map=${encodeURIComponent(current.ref)}`;
    try { await navigator.clipboard.writeText(url); share.textContent = 'Link copied'; } catch { share.textContent = url; }
    setTimeout(() => { share.textContent = 'Copy link'; }, 2500);
  }

  // ---------- map cards ----------
  // Each card's map is drawn the first time it scrolls near the view, at its real size. The
  // observer watches its own scrolling list, so the look-ahead margin counts inside the list.
  const tiles = new Map(); // ref -> { el, canvas, preview, drawn, io }
  const watcher = (root) => new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const t = tiles.get(e.target.dataset.tile);
      if (t && !t.drawn) drawTile(t);
    }
  }, { root, rootMargin: '400px 0px' });
  const list = el('div', { class: 'mp-list' });     // World cities
  const commList = el('div', { class: 'mp-list' }); // Community maps
  const cityIO = watcher(list), commIO = watcher(commList);

  function drawTile(t) {
    const r = t.canvas.getBoundingClientRect();
    if (!r.width) return; // not laid out yet; the observer calls again when it is
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    t.canvas.width = w; t.canvas.height = h;
    const water = t.preview ? gridWater(previewCells(t.preview), w, h) : riverWater(w, h, 1);
    drawMapPreview(t.canvas.getContext('2d'), water, w, h);
    t.drawn = true;
  }
  // Theme changed: redraw every card; observing again fires at once for the ones in view.
  function redrawTiles() {
    for (const t of tiles.values()) { t.drawn = false; t.io.unobserve(t.el); t.io.observe(t.el); }
  }

  // A tall card: the map inside its border, the name under it. `extra` sits on the map corner.
  function tile(ref, title, meta, preview, label, extra, wide) {
    let t = tiles.get(ref);
    if (t && t.preview === preview && t.title === title && t.meta === meta) return t.el;
    if (t) t.io.unobserve(t.el);
    const canvas = el('canvas', { class: 'mp-tile-map', width: 0, height: 0, 'aria-hidden': 'true' });
    const button = el('button', { type: 'button', class: 'mp-tile-btn', 'aria-label': label || `${title}, ${meta}`, onclick: () => pick(ref) },
      canvas, el('span', { class: 'mp-tile-cap' }, el('b', null, title), el('span', null, meta)));
    const node = el('div', { class: wide ? 'mp-tile wide' : 'mp-tile', 'data-tile': ref, 'data-ref': ref }, button, extra || null);
    const io = ref.startsWith('community:') ? commIO : cityIO;
    t = { el: node, canvas, preview, title, meta, drawn: false, io };
    tiles.set(ref, t);
    io.observe(node);
    return node;
  }
  function markSelected() {
    for (const [ref, t] of tiles) {
      const on = !!current && current.ref === ref;
      t.el.classList.toggle('sel', on);
      t.el.firstElementChild.setAttribute('aria-pressed', String(on));
    }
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

  tabs.hidden = IN_APP;
  for (const [id, label] of IN_APP ? [['cities', 'World cities']] : [['cities', 'World cities'], ['community', 'Community maps']]) {
    tabs.append(el('button', { type: 'button', role: 'tab', 'data-tab': id, onclick: () => { tab = id; render(); load(); } }, label));
  }

  async function load() {
    try {
      if (tab === 'cities' && !cities) {
        status.textContent = 'Loading cities…';
        cities = (await cityIndex()).map((c) => ({ ...c, fold: fold(c.name), foldCountry: fold(c.country), letter: letterOf(c.name) }));
      }
      if (tab === 'community' && !community) { status.textContent = 'Loading community maps…'; community = await communityList(); communityErr = ''; }
      status.textContent = '';
    } catch (err) {
      if (tab === 'community') { communityErr = err.message; status.textContent = ''; } else status.textContent = err.message;
    }
    render();
  }

  async function pick(ref) {
    status.textContent = 'Loading map…';
    try { await onPick(ref); status.textContent = ''; close(); } catch (err) { status.textContent = err.message; }
  }

  // Cities tab parts, built once so typing never rebuilds the search box.
  const search = el('input', {
    class: 'mp-search', type: 'search', placeholder: 'Search cities or countries', 'aria-label': 'Search cities',
    autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go',
    oninput: () => { query = search.value; renderCities(); list.scrollTop = 0; },
    onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      const first = list.querySelector('.mp-tile-btn');
      if (first) { e.preventDefault(); first.click(); }
    },
  });
  const az = el('div', { class: 'mp-az', role: 'toolbar', 'aria-label': 'Jump to a letter' },
    LETTERS.map((L) => el('button', { type: 'button', 'data-letter': L, 'aria-label': `Cities starting with ${L}` }, L)));
  const bubble = el('div', { class: 'mp-bubble', 'aria-hidden': 'true', hidden: true });
  const count = el('p', { class: 'mp-count', 'aria-live': 'polite' });
  // Room under the last letter, so a jump to Z (one city) still puts Z at the top.
  const tail = el('div', { class: 'mp-tail', 'aria-hidden': 'true' });
  function fitTail() {
    const last = tail.previousElementSibling;
    tail.style.height = last && tail.isConnected ? `${Math.max(0, list.clientHeight - last.offsetHeight - 8)}px` : '0px';
  }
  new ResizeObserver(fitTail).observe(list);
  const listWrap = el('div', { class: 'mp-listwrap' }, list, bubble);

  function render() {
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    if (tab === 'cities') {
      body.replaceChildren(search, az, count, listWrap);
      renderCities();
      return;
    }
    body.replaceChildren();
    const sortSeg = el('div', { class: 'sm-seg mp-sort', role: 'group', 'aria-label': 'Sort' },
      ...[['new', 'Newest'], ['popular', 'Most played']].map(([id, label]) => el('button', {
        type: 'button', 'aria-pressed': String(sort === id), onclick: () => { sort = id; render(); },
      }, label)));
    body.append(el('div', { class: 'mp-row' }, el('a', { class: 'sm-play mp-create', href: EDITOR }, '+ Create a map'), sortSeg));
    if (communityErr) { body.append(el('p', { class: 'mp-empty' }, communityErr)); return; }
    if (!community) return;
    if (!community.length) { body.append(el('p', { class: 'mp-empty' }, 'No community maps yet. Make the first one!')); return; }
    const maps = community.slice().sort(sort === 'popular' ? (a, b) => b.players - a.players || b.created - a.created : (a, b) => b.created - a.created);
    commList.replaceChildren(el('div', { class: 'mp-grid' }, maps.map((m) => tile(
      `community:${m.id}`, m.name, `by ${m.author} · ${plural(m.players, 'player')}`, m.preview, null,
      m.mine ? el('a', { class: 'mp-tile-edit', href: `${EDITOR}?id=${encodeURIComponent(m.id)}`, 'aria-label': `Edit ${m.name}` }, 'Edit') : null))));
    body.append(commList);
    markSelected();
  }

  function cityTile(c) { return tile(`city:${c.id}`, c.name, c.country, c.p); }
  // the random river is a short banner above the A-Z cards, not one more tall card
  function randomTile() { return tile('random', 'Random river', 'A new river every game', null, 'Random river, a new river every game', null, true); }

  function renderCities() {
    const q = fold(query.trim());
    const out = [];
    if (!cities) { list.replaceChildren(); count.textContent = ''; return; }
    if (!q) {
      // whole list, one section per first letter (their headings stick while scrolling)
      out.push(el('section', { class: 'mp-sec' }, el('div', { class: 'mp-grid' }, randomTile())));
      const by = new Map();
      for (const c of cities) { if (!by.has(c.letter)) by.set(c.letter, []); by.get(c.letter).push(c); }
      for (const [L, cs] of [...by].sort((a, b) => a[0].localeCompare(b[0]))) {
        out.push(el('section', { class: 'mp-sec', 'data-letter': L },
          el('h3', { class: 'mp-letter' }, L), el('div', { class: 'mp-grid' }, cs.map(cityTile))));
      }
      out.push(tail);
      count.textContent = '';
    } else {
      const hits = [];
      for (const c of cities) { const s = score(c, q); if (s != null) hits.push([s, c]); }
      hits.sort((a, b) => a[0] - b[0] || a[1].fold.localeCompare(b[1].fold));
      const kids = hits.map(([, c]) => cityTile(c));
      if ('random river'.startsWith(q) || (q.length > 1 && 'random river'.includes(q))) kids.unshift(randomTile());
      if (kids.length) out.push(el('section', { class: 'mp-sec' }, el('div', { class: 'mp-grid' }, kids)));
      else out.push(el('p', { class: 'mp-empty' }, 'No city matches that.'));
      count.textContent = hits.length ? `${plural(hits.length, 'city', 'cities')} ${q.length === 1 ? `starting with ${q.toUpperCase()}` : 'found'}` : '';
    }
    list.replaceChildren(...out);
    fitTail();
    const have = new Set(cities.map((c) => c.letter));
    for (const b of az.children) {
      const on = have.has(b.dataset.letter);
      b.classList.toggle('off', !on);
      if (on) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true');
    }
    markSelected();
    if (q) setLetter(q.charAt(0).toUpperCase()); else spy(); // a search shows its first letter at once
  }

  // ---------- A-Z strip: tap a letter, or drag along the strip to scrub ----------
  function jump(L) {
    if (!cities) return;
    const have = new Set(cities.map((c) => c.letter));
    let i = LETTERS.indexOf(L);
    while (i < LETTERS.length && !have.has(LETTERS[i])) i++;        // no X cities: go on to Y
    if (i >= LETTERS.length) { i = LETTERS.indexOf(L); while (i > 0 && !have.has(LETTERS[i])) i--; }
    L = LETTERS[i];
    if (query) { query = ''; search.value = ''; renderCities(); } // jumping means browsing the whole list
    const sec = list.querySelector(`.mp-sec[data-letter="${L}"]`);
    if (!sec) return;
    list.scrollTop += sec.getBoundingClientRect().top - list.getBoundingClientRect().top;
    setLetter(L);
    return L;
  }
  function setLetter(L) {
    for (const b of az.children) {
      if (b.dataset.letter === L) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    }
  }
  // Which letter is at the top of the list right now (runs on scroll events, not a timer).
  let spyQueued = false;
  function spy() {
    if (spyQueued) return;
    spyQueued = true;
    requestAnimationFrame(() => {
      spyQueued = false;
      if (query.trim()) return; // renderCities set the search's letter
      const top = list.getBoundingClientRect().top + 4;
      let L = null;
      for (const sec of list.querySelectorAll('.mp-sec[data-letter]')) {
        if (sec.getBoundingClientRect().top <= top) L = sec.dataset.letter; else break;
      }
      setLetter(L);
    });
  }
  list.addEventListener('scroll', spy, { passive: true });

  let scrubbing = null;
  function letterAt(x) {
    const r = az.getBoundingClientRect();
    const i = Math.max(0, Math.min(LETTERS.length - 1, Math.floor(((x - r.left) / r.width) * LETTERS.length)));
    return LETTERS[i];
  }
  function scrub(x) {
    const L = letterAt(x);
    if (L === scrubbing) return;
    scrubbing = L;
    const got = jump(L);
    if (got) { bubble.textContent = got; bubble.hidden = false; }
  }
  function endScrub() { scrubbing = null; bubble.hidden = true; }
  az.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    e.preventDefault(); // keep the keyboard closed and the focus where it is
    az.setPointerCapture(e.pointerId);
    scrubbing = null;
    scrub(e.clientX);
  });
  az.addEventListener('pointermove', (e) => { if (scrubbing && az.hasPointerCapture(e.pointerId)) scrub(e.clientX); });
  az.addEventListener('pointerup', endScrub);
  az.addEventListener('pointercancel', endScrub);
  az.addEventListener('lostpointercapture', endScrub);
  az.addEventListener('click', (e) => { // keyboard (Enter/Space) arrives as a click with no pointer
    const b = e.target.closest('button[data-letter]');
    if (b && e.detail === 0) jump(b.dataset.letter);
  });

  function open(which) {
    if (which) tab = which;
    sheet.hidden = false;
    community = null; // pick up maps other players made since last time
    query = ''; search.value = ''; // open on the whole list, with the chosen map in view
    render();
    load().then(reveal);
  }
  // Centre the chosen map in the list. Only the list scrolls: scrollIntoView would also
  // shift the clipped panel and push its header and top rows off screen.
  function reveal() {
    const sel = body.querySelector('.mp-tile.sel'), scroller = body.querySelector('.mp-list');
    (sel ? sel.firstElementChild : tabs.firstElementChild).focus({ preventScroll: true });
    if (!sel || !scroller) return;
    const s = sel.getBoundingClientRect(), l = scroller.getBoundingClientRect();
    scroller.scrollTop += s.top - l.top - (l.height - s.height) / 2;
  }
  function close() { sheet.hidden = true; endScrub(); card.querySelector('.mp-change').focus({ preventScroll: true }); }

  return {
    setCurrent, open, close, get isOpen() { return !sheet.hidden; },
    redraw() { drawThumb(); redrawTiles(); },
    notice(msg) { note.textContent = msg || ''; },
  };
}
