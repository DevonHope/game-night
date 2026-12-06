// Word Sprint board, keyboard and racer cards. Shared by the solo page and race rooms
// (play.js); styles in /wordsprint/style.css.
import { h } from '/common.js';

const LEN = 5;
const SAY = { hit: 'right spot', near: 'in the word, wrong spot', miss: 'not in the word' };

// The guess grid: finished rows, the row being typed, then empty rows.
// `shake` marks the typed row as rejected (it wiggles once).
export function board({ rows, typed = '', tries = 6, active = true, shake = 0 }) {
  const out = rows.map((r, i) => h('div', { class: 'ws-row', role: 'row', 'aria-label': `Guess ${i + 1}` },
    r.marks.map((m, j) => {
      const c = r.word ? r.word[j].toUpperCase() : '';
      return h('div', { class: `ws-tile ${m}`, role: 'gridcell', 'aria-label': c ? `${c}, ${SAY[m]}` : SAY[m] }, c);
    })));
  if (active && out.length < tries) {
    out.push(h('div', { class: `ws-row typing${shake ? ' shake' : ''}`, role: 'row', 'aria-label': 'Your guess', 'data-key': `shake-${shake}` },
      Array.from({ length: LEN }, (_, j) => h('div', { class: `ws-tile${typed[j] ? ' typed' : ''}`, role: 'gridcell' }, (typed[j] || '').toUpperCase()))));
  }
  while (out.length < tries) {
    out.push(h('div', { class: 'ws-row', role: 'row' }, Array.from({ length: LEN }, () => h('div', { class: 'ws-tile', role: 'gridcell' }))));
  }
  return h('div', { class: 'ws-board', role: 'grid', 'aria-label': 'Guesses' }, out);
}

const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', '+zxcvbnm-'];

// On-screen keyboard; keys coloured by the best mark seen. onKey gets a letter, 'enter' or 'back'.
export function keyboard(keys, onKey, { disabled = false } = {}) {
  return h('div', { class: `ws-keys${disabled ? ' off' : ''}`, 'aria-label': 'Keyboard' }, KEY_ROWS.map((row) => h('div', { class: 'ws-krow' },
    [...row].map((c) => {
      if (c === '+') return h('button', { type: 'button', class: 'ws-key wide', disabled, onclick: () => onKey('enter') }, 'Enter');
      if (c === '-') return h('button', { type: 'button', class: 'ws-key wide', disabled, 'aria-label': 'Delete', onclick: () => onKey('back') }, '⌫');
      return h('button', { type: 'button', class: `ws-key ${keys[c] || ''}`, disabled, 'aria-label': keys[c] ? `${c}, ${SAY[keys[c]]}` : c, onclick: () => onKey(c) }, c.toUpperCase());
    }))));
}

// Typing from a real keyboard. One listener for the page; the latest handler wins, and
// bindKeys(null) stops it.
let keyHandler = null;
let listening = false;
export function bindKeys(fn) {
  if (!listening) {
    listening = true;
    document.addEventListener('keydown', (e) => {
      if (!keyHandler || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const k = e.key === 'Enter' ? 'enter' : e.key === 'Backspace' ? 'back' : /^[a-zA-Z]$/.test(e.key) ? e.key.toLowerCase() : null;
      if (!k) return;
      // Enter on a focused button would also click it
      if (k === 'enter' && e.target.tagName === 'BUTTON' && !e.target.classList.contains('ws-key')) return;
      e.preventDefault();
      keyHandler(k);
    });
  }
  keyHandler = fn;
}

// Apply one key to the word being typed. Returns the new text, or 'submit'.
export function typeKey(typed, k) {
  if (k === 'enter') return typed.length === LEN ? 'submit' : typed;
  if (k === 'back') return typed.slice(0, -1);
  return typed.length < LEN ? typed + k : typed;
}

// A racer's progress: colours only while a round runs (rows carry no word), letters after.
export function racerCard(r, { me = false, tries = 6 } = {}) {
  const status = r.solved ? `${r.place === 1 ? '🥇' : r.place === 2 ? '🥈' : r.place === 3 ? '🥉' : '✓'} in ${r.rows.length}`
    : r.out ? 'out of guesses' : r.rows.length ? `${r.rows.length} of ${tries}` : 'thinking…';
  const rows = r.rows.slice();
  while (rows.length < tries) rows.push(null);
  return h('div', { class: `ws-racer${me ? ' me' : ''}${r.solved ? ' solved' : ''}${r.out ? ' out' : ''}${r.connected === false ? ' away' : ''}`, style: { '--c': r.color } },
    h('div', { class: 'ws-racer-head' }, h('span', { class: 'dot' }), h('b', null, me ? `${r.name} (you)` : r.name)),
    h('div', { class: 'ws-mini', 'aria-label': `${r.name}: ${status}` }, rows.map((row) => h('div', { class: 'ws-mrow' },
      Array.from({ length: LEN }, (_, j) => h('span', { class: `ws-mcell ${row ? row.marks[j] : ''}` }, row && row.word ? row.word[j].toUpperCase() : ''))))),
    h('div', { class: 'ws-racer-foot' }, status, r.points ? h('b', null, ` +${r.points}`) : null));
}
