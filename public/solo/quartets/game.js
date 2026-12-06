import { h, morph } from '/common.js';
import { startMenu } from '/solo/common/menu.js';
import { grid, foundRow, mistakes, toggle, keepOrder, shuffled } from '/quartets/ui.js';

const C = window.QuartetsCore;
const KEY = 'gn.solo.quartets.';
const MODES = { daily: 'Daily', endless: 'Endless', clock: 'Against the clock' };
const SHARE = ['', '🟦', '🟩', '🟧', '🟪'];
const PENALTY_MS = 15000; // added to the clock for each wrong guess
const TEST = new URLSearchParams(location.search).has('test');

const store = {
  get(k, d) { try { const v = localStorage.getItem(KEY + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

const $ = (id) => document.getElementById(id);
const el = {
  play: $('play'), menuBtn: $('menuBtn'), newBtn: $('newBtn'), statLbl: $('statLbl'), statVal: $('statVal'),
  clockStat: $('clockStat'), clock: $('clock'),
  done: $('done'), doneKicker: $('doneKicker'), doneTitle: $('doneTitle'), doneGroups: $('doneGroups'), doneStats: $('doneStats'),
  doneDist: $('doneDist'), doneNext: $('doneNext'), doneShare: $('doneShare'), doneClose: $('doneClose'),
};

const bank = await fetch('/solo/quartets/bank.json').then((r) => r.json());
const P = C.prepare(bank);
const today = () => C.dayNumber();
const dailyPuzzle = (day) => C.makePuzzle(P, C.rng(C.daySeed(day)));

let g = null; // the game on screen
let msg = { text: '', kind: '' };
let msgTimer = null;
let clockTimer = null;

// ---------- stats ----------
const dailyStats = () => store.get('stats', { played: 0, won: 0, streak: 0, best: 0, last: 0, dist: [0, 0, 0, 0] });
function recordDaily(day, won, misses) {
  const s = dailyStats();
  if (s.last === day) return s; // already counted (a reload after finishing)
  s.played++;
  if (won) { s.won++; s.dist[misses]++; s.streak = s.last === day - 1 ? s.streak + 1 : 1; s.best = Math.max(s.best, s.streak); } else s.streak = 0;
  s.last = day;
  store.set('stats', s);
  return s;
}

// ---------- games ----------
function fresh(mode, puzzle) {
  return { mode, puzzle, order: puzzle.tiles.slice(), sel: new Set(), found: [], mistakes: 0, tried: [], picks: [], rows: [], shake: 0, over: false, won: false };
}

function newGame(mode) {
  clearInterval(clockTimer);
  hideDone();
  const prev = g;
  if (mode === 'daily') {
    const day = today();
    g = { ...fresh(mode, dailyPuzzle(day)), day };
    const saved = store.get('daily', null);
    if (saved && saved.day === day) replay(saved.picks);
  } else if (mode === 'endless') {
    g = { ...fresh(mode, C.makePuzzle(P, Math.random)), run: prev && prev.mode === 'endless' && prev.won ? prev.run : 0 };
  } else {
    g = { ...fresh(mode, C.makePuzzle(P, Math.random)), spent: 0, startAt: 0 };
    runClock();
  }
  say('');
  render();
  if (g.over) showDone();
}

// Daily progress is saved as the picks made, and replayed on load.
function replay(picks) {
  for (const pick of picks) apply(pick);
  g.sel = new Set();
  g.shake = 0;
}

// One guess. Returns the result for the caller to announce.
function apply(pick) {
  const res = C.check(g.puzzle, pick);
  g.tried.push(C.pickKey(pick));
  g.picks.push(pick);
  g.rows.push(pick.map((w) => g.puzzle.groups.find((x) => x.words.includes(w)).d));
  if (res.group !== undefined) {
    g.found.push(res.group);
    g.sel = new Set();
    g.order = g.order.filter((w) => !pick.includes(w));
    if (g.found.length === C.SIZE) { g.over = true; g.won = true; }
  } else {
    g.mistakes++;
    g.shake++;
    if (g.mode === 'clock') g.spent += PENALTY_MS;
    if (g.mistakes >= C.MISTAKES) g.over = true;
  }
  return res;
}

function runClock() {
  if (!g || g.mode !== 'clock' || g.over) return;
  g.startAt = performance.now();
  clearInterval(clockTimer);
  clockTimer = setInterval(paintClock, 250); // a display ticker; it fetches nothing
}
function pauseClock() {
  if (g && g.mode === 'clock' && !g.over && g.startAt) { g.spent += performance.now() - g.startAt; g.startAt = 0; clearInterval(clockTimer); }
}
const elapsed = () => g.spent + (g.startAt ? performance.now() - g.startAt : 0);
const fmt = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function paintClock() { if (g && g.mode === 'clock') el.clock.textContent = fmt(elapsed()); }

function submit() {
  if (!g || g.over || g.sel.size !== C.SIZE || menu.open) return;
  const pick = [...g.sel];
  if (g.tried.includes(C.pickKey(pick))) { say('You already tried those four', 'bad'); render(); return; }
  const res = apply(pick);
  if (g.mode === 'daily') store.set('daily', { day: g.day, picks: g.picks });
  if (res.group !== undefined) say(g.won ? ['Flawless!', 'Great!', 'Nice!', 'Phew!'][g.mistakes] : g.puzzle.groups[res.group].label, 'good');
  else say(res.away ? 'One away…' : g.over ? 'Out of mistakes' : 'Not a group', 'bad');
  if (g.over) finish();
  render();
}

function finish() {
  if (g.mode === 'clock') {
    pauseClock();
    g.time = g.spent;
    if (g.won && (!store.get('bestClock', 0) || g.time < store.get('bestClock', 0))) store.set('bestClock', Math.round(g.time));
    paintClock();
  }
  if (g.mode === 'daily') recordDaily(g.day, g.won, g.mistakes);
  if (g.mode === 'endless') {
    g.run = g.won ? (g.run || 0) + 1 : 0;
    if (g.run > store.get('bestRun', 0)) store.set('bestRun', g.run);
  }
  setTimeout(showDone, 1100);
}

function tap(w) {
  if (!g || g.over || menu.open) return;
  g.sel = toggle(g.sel, w);
  g.shake = 0;
  render();
}

function say(text, kind = '') {
  msg = { text, kind };
  clearTimeout(msgTimer);
  if (text) msgTimer = setTimeout(() => { msg = { text: '', kind: '' }; render(); }, 2200);
}

// ---------- drawing ----------
function render() {
  if (!g) return;
  const tag = g.mode === 'daily' ? `Daily #${g.day}` : g.mode === 'endless' ? `Endless${g.run ? ` · run of ${g.run}` : ''}` : 'Against the clock';
  const found = g.found.map((i) => foundRow(g.puzzle.groups[i]));
  const missed = g.over ? g.puzzle.groups.filter((_, i) => !g.found.includes(i)).map((x) => foundRow(x, { missed: true })) : [];
  morph(el.play, h('main', { class: 'play', id: 'play', 'aria-live': 'polite' },
    h('span', { class: 'tag' }, tag),
    h('p', { class: `msg ${msg.kind}` }, msg.text),
    h('div', { class: 'qt-board' }, found, missed,
      g.over ? null : grid({ tiles: g.order, selected: g.sel, onTap: tap, shake: g.shake })),
    g.over
      ? h('div', { class: 'qt-actions' }, h('button', { class: 'btn primary', type: 'button', onclick: showDone }, 'See result'))
      : [
        mistakes(g.mistakes, C.MISTAKES),
        h('div', { class: 'qt-actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { g.order = shuffled(g.order); render(); } }, 'Shuffle'),
          h('button', { class: 'btn', type: 'button', disabled: !g.sel.size, onclick: () => { g.sel = new Set(); render(); } }, 'Deselect'),
          h('button', { class: 'btn primary', type: 'button', disabled: g.sel.size !== C.SIZE, onclick: submit }, 'Submit')),
      ]));
  // the bar
  el.clockStat.hidden = g.mode !== 'clock';
  if (g.mode === 'daily') { el.statLbl.textContent = 'Streak'; el.statVal.textContent = dailyStats().streak; }
  else if (g.mode === 'endless') { el.statLbl.textContent = 'Run'; el.statVal.textContent = g.run || 0; }
  else { el.statLbl.textContent = 'Best'; el.statVal.textContent = store.get('bestClock', 0) ? fmt(store.get('bestClock', 0)) : '–'; paintClock(); }
  el.newBtn.hidden = g.mode === 'daily';
}

function stat(label, value) { return h('div', null, h('span', { class: 'lbl' }, label), h('b', null, value)); }

function showDone() {
  if (!g || !g.over) return;
  el.doneShare.hidden = g.mode !== 'daily';
  el.doneNext.textContent = g.mode === 'daily' ? 'Play endless' : 'Next board';
  el.doneGroups.replaceChildren(...g.puzzle.groups.map((x, i) => foundRow(x, { missed: !g.found.includes(i) })));
  el.doneDist.replaceChildren();
  const title = g.won ? (g.mistakes ? `Solved with ${g.mistakes} mistake${g.mistakes === 1 ? '' : 's'}` : 'Solved, no mistakes!') : `Found ${g.found.length} of 4`;
  el.doneTitle.textContent = title;
  if (g.mode === 'daily') {
    const s = dailyStats();
    el.doneKicker.textContent = `Daily #${g.day}`;
    el.doneStats.replaceChildren(stat('Played', s.played), stat('Won', `${s.played ? Math.round((100 * s.won) / s.played) : 0}%`),
      stat('Streak', s.streak), stat('Best', s.best));
    const top = Math.max(1, ...s.dist);
    el.doneDist.replaceChildren(...s.dist.map((n, i) => h('div', { class: 'dist-row' }, h('span', null, `${i} mistake${i === 1 ? '' : 's'}`),
      h('span', { class: `dist-bar${g.won && g.mistakes === i ? ' mine' : ''}`, style: { '--w': `${Math.max(8, (100 * n) / top)}%` } }, n))));
  } else if (g.mode === 'endless') {
    el.doneKicker.textContent = 'Endless';
    el.doneStats.replaceChildren(stat('Run', g.run || 0), stat('Best run', store.get('bestRun', 0)));
  } else {
    el.doneKicker.textContent = 'Against the clock';
    if (g.won) el.doneTitle.textContent = `Solved in ${fmt(g.time)}`;
    el.doneStats.replaceChildren(stat('Time', g.won ? fmt(g.time) : '–'), stat('Mistakes', g.mistakes),
      stat('Best', store.get('bestClock', 0) ? fmt(store.get('bestClock', 0)) : '–'));
  }
  el.done.hidden = false;
  el.doneNext.focus({ preventScroll: true });
}

function hideDone() { el.done.hidden = true; }

el.doneNext.addEventListener('click', () => newGame(g.mode === 'daily' ? 'endless' : g.mode));
el.doneClose.addEventListener('click', hideDone);
el.doneShare.addEventListener('click', async () => {
  const text = `Quartets #${g.day} ${g.won ? `${g.mistakes} mistake${g.mistakes === 1 ? '' : 's'}` : `${g.found.length}/4`}\n${g.rows.map((r) => r.map((d) => SHARE[d]).join('')).join('\n')}`;
  try { await navigator.clipboard.writeText(text); el.doneShare.textContent = 'Copied!'; } catch { el.doneShare.textContent = 'Copy failed'; }
  setTimeout(() => { el.doneShare.textContent = 'Copy result'; }, 1600);
});
el.newBtn.addEventListener('click', () => { if (g && g.mode !== 'daily') newGame(g.mode); });
el.menuBtn.addEventListener('click', openMenu);
document.addEventListener('keydown', (e) => {
  if (menu.open) return;
  if (e.key === 'Escape') { if (!el.done.hidden) hideDone(); else openMenu(); return; }
  if (e.key === 'Enter' && el.done.hidden && g && g.sel.size === C.SIZE && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); submit(); }
});

function openMenu() { pauseClock(); hideDone(); menu.show(); }

const menu = startMenu({
  emoji: '🔗', title: 'Quartets',
  tagline: 'Sixteen words, four hidden groups of four. Find them before your mistakes run out.',
  storageKey: 'gn.solo.quartets.menu',
  options: [{ key: 'mode', label: 'Mode', value: 'daily', choices: Object.entries(MODES).map(([value, label]) => ({ value, label })) }],
  best: ({ mode }) => {
    if (mode === 'daily') { const s = dailyStats(); return s.played ? `Streak ${s.streak} · best ${s.best} · won ${s.won} of ${s.played}` : 'A new board every day, the same for everyone.'; }
    if (mode === 'endless') return `Best run: ${store.get('bestRun', 0)} boards in a row`;
    const best = store.get('bestClock', 0);
    return best ? `Fastest board: ${fmt(best)}` : 'Solve one board as fast as you can.';
  },
  howTo: [
    'The 16 words make four groups of four with something in common. Tap four and press Submit.',
    `A right group locks in. A wrong one costs one of your ${C.MISTAKES} mistakes; "One away" means three of the four belong together.`,
    'Groups run from plain (●○○○) to wordplay (●●●●), like words that go before "ball". Watch for words that fit two groups.',
    `Daily is the same board for everyone today. Endless keeps going. Against the clock times one board; each mistake adds ${PENALTY_MS / 1000} s.`,
    'Race friends opens a room where everyone plays the same boards at once.',
  ],
  onPlay: ({ mode }) => newGame(mode),
  canResume: () => !!g && !g.over,
  onResume: () => { runClock(); render(); },
});
menu.extra.append(h('a', { class: 'btn race-link', href: '/play.html?new=quartets' }, '🔗 Race friends'));

if (TEST) {
  window.__qt = Object.freeze({
    state: () => g && { mode: g.mode, day: g.day, found: g.found.slice(), mistakes: g.mistakes, over: g.over, won: g.won, order: g.order.slice(), sel: [...g.sel] },
    groups: () => g && g.puzzle.groups.map((x) => x.words.slice()),
    menuOpen: () => menu.open,
  });
}
menu.show();
