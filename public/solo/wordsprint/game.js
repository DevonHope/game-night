import { h, morph } from '/common.js';
import { startMenu } from '/solo/common/menu.js';
import { board, keyboard, bindKeys, typeKey } from '/wordsprint/ui.js';

const C = window.WordSprintCore;
const KEY = 'gn.solo.wordsprint.';
const CLOCK_MS = 3 * 60 * 1000;
const MODES = { daily: 'Daily', endless: 'Endless', clock: 'Against the clock' };
const SHARE = { hit: '🟦', near: '🟧', miss: '⬛' };
const TEST = new URLSearchParams(location.search).has('test');

const store = {
  get(k, d) { try { const v = localStorage.getItem(KEY + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

const $ = (id) => document.getElementById(id);
const el = {
  play: $('play'), menuBtn: $('menuBtn'), newBtn: $('newBtn'), statLbl: $('statLbl'), statVal: $('statVal'),
  clockStat: $('clockStat'), clock: $('clock'),
  done: $('done'), doneKicker: $('doneKicker'), doneTitle: $('doneTitle'), doneWord: $('doneWord'), doneStats: $('doneStats'),
  doneDist: $('doneDist'), doneNext: $('doneNext'), doneShare: $('doneShare'), doneClose: $('doneClose'),
};

const words = await fetch('/solo/wordsprint/words.json').then((r) => r.json());
const ANSWERS = C.unpack(words.answers);
const GUESSES = new Set(C.unpack(words.guesses));
const ORDER = C.seededOrder(ANSWERS.length, 20260101);
const randomWord = () => ANSWERS[Math.floor(Math.random() * ANSWERS.length)];
const today = () => C.dayNumber();
const dailyWord = (day) => ANSWERS[ORDER[(((day - 1) % ORDER.length) + ORDER.length) % ORDER.length]];

let g = null; // the game on screen
let msg = { text: '', kind: '' };
let msgTimer = null;
let clockTimer = null;

// ---------- stats ----------
const dailyStats = () => store.get('stats', { played: 0, won: 0, streak: 0, best: 0, last: 0, dist: [0, 0, 0, 0, 0, 0] });
function recordDaily(day, won, tries) {
  const s = dailyStats();
  if (s.last === day) return s; // already counted (a reload after finishing)
  s.played++;
  if (won) { s.won++; s.dist[tries - 1]++; s.streak = s.last === day - 1 ? s.streak + 1 : 1; s.best = Math.max(s.best, s.streak); } else s.streak = 0;
  s.last = day;
  store.set('stats', s);
  return s;
}

// ---------- games ----------
function newGame(mode) {
  clearInterval(clockTimer);
  hideDone();
  if (mode === 'daily') {
    const day = today();
    const saved = store.get('daily', null);
    g = { mode, day, answer: dailyWord(day), rows: saved && saved.day === day ? saved.rows : [], typed: '', shake: 0, over: false, won: false };
    const last = g.rows[g.rows.length - 1];
    if (last && (last.word === g.answer || g.rows.length >= C.TRIES)) { g.over = true; g.won = last.word === g.answer; }
  } else if (mode === 'endless') {
    g = { mode, answer: randomWord(), rows: [], typed: '', shake: 0, over: false, won: false, run: g && g.mode === 'endless' && g.won ? g.run : 0 };
  } else {
    g = { mode, answer: randomWord(), rows: [], typed: '', shake: 0, over: false, won: false, solved: 0, left: CLOCK_MS, endAt: 0 };
    runClock();
  }
  say('');
  render();
  if (g.over) showDone();
}

function nextClockWord() {
  g.answer = randomWord(); g.rows = []; g.typed = ''; g.won = false;
}

function runClock() {
  if (!g || g.mode !== 'clock' || g.over) return;
  g.endAt = performance.now() + g.left;
  clearInterval(clockTimer);
  clockTimer = setInterval(() => { // a display ticker; it fetches nothing
    g.left = Math.max(0, g.endAt - performance.now());
    paintClock();
    if (g.left <= 0) { clearInterval(clockTimer); g.over = true; finishClock(); }
  }, 200);
}
function pauseClock() {
  if (g && g.mode === 'clock' && !g.over) { g.left = Math.max(0, g.endAt - performance.now()); clearInterval(clockTimer); }
}
function paintClock() {
  const s = Math.ceil(g.left / 1000);
  el.clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  el.clock.classList.toggle('low', s <= 15);
}

function guess() {
  const word = g.typed;
  if (!GUESSES.has(word)) { say(`${word.toUpperCase()} isn't in the word list`, 'bad'); g.shake++; render(); return; }
  const marks = C.mark(word, g.answer);
  g.rows.push({ word, marks });
  g.typed = '';
  const won = word === g.answer;
  const lost = !won && g.rows.length >= C.TRIES;
  if (g.mode === 'clock') {
    if (won) { g.solved++; say(`${g.answer.toUpperCase()}! ${g.solved} solved`, 'good'); } else if (lost) say(`It was ${g.answer.toUpperCase()}`, 'bad');
    if (won || lost) { render(); setTimeout(() => { if (g.mode === 'clock' && !g.over) { nextClockWord(); render(); } }, 700); return; }
    render();
    return;
  }
  if (g.mode === 'daily') store.set('daily', { day: g.day, rows: g.rows });
  if (won || lost) {
    g.over = true; g.won = won;
    if (g.mode === 'daily') recordDaily(g.day, won, g.rows.length);
    if (g.mode === 'endless') {
      g.run = won ? (g.run || 0) + 1 : 0;
      if (g.run > store.get('bestRun', 0)) store.set('bestRun', g.run);
    }
    say(won ? ['Genius!', 'Superb!', 'Great!', 'Nice!', 'Good!', 'Phew!'][g.rows.length - 1] : `It was ${g.answer.toUpperCase()}`, won ? 'good' : 'bad');
    render();
    setTimeout(showDone, 900);
    return;
  }
  render();
}

function onKey(k) {
  if (!g || g.over || menu.open || !el.done.hidden) return;
  const next = typeKey(g.typed, k);
  if (next === 'submit') { guess(); return; }
  if (k === 'enter' && g.typed.length < C.LEN) { say('Five letters, please', 'bad'); g.shake++; render(); return; }
  if (next !== g.typed) { g.typed = next; render(); }
}

function say(text, kind = '') {
  msg = { text, kind };
  clearTimeout(msgTimer);
  if (text && kind === 'bad') msgTimer = setTimeout(() => { msg = { text: '', kind: '' }; render(); }, 2200);
}

// ---------- drawing ----------
function render() {
  if (!g) return;
  const keys = C.keyMarks(g.rows);
  const tag = g.mode === 'daily' ? `Daily #${g.day}` : g.mode === 'endless' ? `Endless${g.run ? ` · run of ${g.run}` : ''}` : 'Against the clock';
  morph(el.play, h('main', { class: 'play', id: 'play', 'aria-live': 'polite' },
    h('span', { class: 'tag' }, tag),
    h('p', { class: `msg ${msg.kind}` }, msg.text),
    board({ rows: g.rows, typed: g.typed, tries: C.TRIES, active: !g.over, shake: g.shake }),
    keyboard(keys, onKey, { disabled: g.over })));
  // the bar
  el.clockStat.hidden = g.mode !== 'clock';
  if (g.mode === 'daily') { el.statLbl.textContent = 'Streak'; el.statVal.textContent = dailyStats().streak; }
  else if (g.mode === 'endless') { el.statLbl.textContent = 'Run'; el.statVal.textContent = g.run || 0; }
  else { el.statLbl.textContent = 'Solved'; el.statVal.textContent = g.solved; paintClock(); }
  el.newBtn.hidden = g.mode === 'daily';
}

function stat(label, value) { return h('div', null, h('span', { class: 'lbl' }, label), h('b', null, value)); }

function showDone() {
  if (!g || !g.over) return;
  el.doneShare.hidden = g.mode !== 'daily';
  el.doneNext.textContent = g.mode === 'clock' ? 'Go again' : g.mode === 'daily' ? 'Play endless' : 'Next word';
  el.doneWord.replaceChildren('The word was ', h('b', null, g.answer.toUpperCase()));
  el.doneDist.replaceChildren();
  if (g.mode === 'daily') {
    const s = dailyStats();
    el.doneKicker.textContent = `Daily #${g.day}`;
    el.doneTitle.textContent = g.won ? `Solved in ${g.rows.length}!` : 'Not this time';
    el.doneStats.replaceChildren(stat('Played', s.played), stat('Won', `${s.played ? Math.round((100 * s.won) / s.played) : 0}%`),
      stat('Streak', s.streak), stat('Best', s.best));
    const top = Math.max(1, ...s.dist);
    el.doneDist.replaceChildren(...s.dist.map((n, i) => h('div', { class: 'dist-row' }, h('span', null, i + 1),
      h('span', { class: `dist-bar${g.won && g.rows.length === i + 1 ? ' mine' : ''}`, style: { '--w': `${Math.max(8, (100 * n) / top)}%` } }, n))));
  } else if (g.mode === 'endless') {
    el.doneKicker.textContent = 'Endless';
    el.doneTitle.textContent = g.won ? `Solved in ${g.rows.length}!` : 'Run over';
    el.doneStats.replaceChildren(stat('Run', g.run || 0), stat('Best run', store.get('bestRun', 0)));
  }
  el.done.hidden = false;
  el.doneNext.focus({ preventScroll: true });
}

function finishClock() {
  const best = Math.max(store.get('bestClock', 0), g.solved);
  store.set('bestClock', best);
  say("Time's up!", 'good');
  render();
  el.doneShare.hidden = true;
  el.doneNext.textContent = 'Go again';
  el.doneKicker.textContent = 'Against the clock';
  el.doneTitle.textContent = `${g.solved} word${g.solved === 1 ? '' : 's'} in 3 minutes`;
  el.doneWord.replaceChildren('The last word was ', h('b', null, g.answer.toUpperCase()));
  el.doneStats.replaceChildren(stat('Solved', g.solved), stat('Best', best));
  el.doneDist.replaceChildren();
  el.done.hidden = false;
  el.doneNext.focus({ preventScroll: true });
}

function hideDone() { el.done.hidden = true; }

el.doneNext.addEventListener('click', () => newGame(g.mode === 'daily' ? 'endless' : g.mode));
el.doneClose.addEventListener('click', hideDone);
el.doneShare.addEventListener('click', async () => {
  const text = `Word Sprint #${g.day} ${g.won ? g.rows.length : 'X'}/${C.TRIES}\n${g.rows.map((r) => r.marks.map((m) => SHARE[m]).join('')).join('\n')}`;
  try { await navigator.clipboard.writeText(text); el.doneShare.textContent = 'Copied!'; } catch { el.doneShare.textContent = 'Copy failed'; }
  setTimeout(() => { el.doneShare.textContent = 'Copy result'; }, 1600);
});
el.newBtn.addEventListener('click', () => { if (g && g.mode !== 'daily') newGame(g.mode); });
el.menuBtn.addEventListener('click', openMenu);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || menu.open) return;
  if (!el.done.hidden) { hideDone(); return; }
  openMenu();
});

function openMenu() { pauseClock(); hideDone(); menu.show(); }

bindKeys(onKey);

const menu = startMenu({
  emoji: '🏁', title: 'Word Sprint',
  tagline: 'Find the five-letter word in six guesses. Or race your friends to it.',
  storageKey: 'gn.solo.wordsprint.menu',
  options: [{ key: 'mode', label: 'Mode', value: 'daily', choices: Object.entries(MODES).map(([value, label]) => ({ value, label })) }],
  best: ({ mode }) => {
    if (mode === 'daily') { const s = dailyStats(); return s.played ? `Streak ${s.streak} · best ${s.best} · won ${s.won} of ${s.played}` : 'A new word every day, the same for everyone.'; }
    if (mode === 'endless') return `Best run: ${store.get('bestRun', 0)} words in a row`;
    return `Best: ${store.get('bestClock', 0)} words in 3 minutes`;
  },
  howTo: [
    'Type a five-letter word and press Enter. You have six guesses.',
    'Teal tile: right letter in the right spot. Striped amber: the letter is in the word, somewhere else. Dark: not in the word.',
    'Daily is the same word for everyone today. Endless keeps going. Against the clock: as many words as you can in 3 minutes.',
    'Race friends opens a room where everyone hunts the same words at once.',
  ],
  onPlay: ({ mode }) => newGame(mode),
  canResume: () => !!g && !g.over,
  onResume: () => { runClock(); render(); },
});
menu.extra.append(h('a', { class: 'btn race-link', href: '/play.html?new=wordsprint' }, '🏁 Race friends'));

if (TEST) window.__ws = Object.freeze({ state: () => g && { ...g, rows: g.rows.slice() }, menuOpen: () => menu.open });
menu.show();
