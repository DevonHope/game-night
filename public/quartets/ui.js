// Quartets pieces shared by the solo page and race rooms.
import { h } from '/common.js';

const PIPS = (d) => '●'.repeat(d) + '○'.repeat(4 - d);
const LEVEL = ['', 'plain', 'specific', 'lateral', 'wordplay'];

// Words get smaller type as they get longer, so "screwdriver" fits a phone tile.
const fit = (w) => (w.length > 9 ? ' xlong' : w.length > 6 ? ' long' : '');

// The 16 (or fewer) words still in play.
export function grid({ tiles, selected, onTap, disabled = false, shake = 0 }) {
  return h('div', { class: 'qt-grid', role: 'group', 'aria-label': 'Words' },
    tiles.map((w) => {
      const on = selected.has(w);
      return h('button', {
        type: 'button', class: `qt-tile${on ? ' on' : ''}${on && shake ? ' shake' : ''}${fit(w)}`, 'aria-pressed': on ? 'true' : 'false', disabled,
        // a new key after a wrong guess restarts the wiggle on the picked tiles
        'data-key': `${w}|${on ? shake : 0}`,
        onclick: () => onTap(w),
      }, w.toUpperCase());
    }));
}

// A group that has been found (or shown at the end).
export function foundRow(g, { missed = false } = {}) {
  return h('div', { class: `qt-found d${g.d}${missed ? ' missed' : ''}`, 'data-key': `found-${g.label}` },
    h('div', { class: 'qt-found-head' },
      h('b', null, g.label),
      h('span', { class: 'qt-pips', title: `Difficulty ${g.d} of 4 (${LEVEL[g.d]})`, 'aria-label': `difficulty ${g.d} of 4` }, PIPS(g.d))),
    h('div', { class: 'qt-found-words' }, g.words.map((w) => w.toUpperCase()).join(', ')));
}

// Mistakes left, as dots.
export function mistakes(used, max) {
  return h('div', { class: 'qt-mistakes', 'aria-label': `${max - used} mistakes left` },
    h('span', null, 'Mistakes left'),
    Array.from({ length: max }, (_, i) => h('span', { class: `qt-life${i < max - used ? '' : ' gone'}` })));
}

// A racer's progress: one bar per group found, coloured by difficulty; no words.
export function racerCard(r, { me = false, max = 4 } = {}) {
  const medal = ['🥇', '🥈', '🥉'][r.place - 1] || '✓';
  const status = r.solved ? `${medal} done` : r.out ? 'out of mistakes' : r.found.length || r.mistakes ? `${r.found.length} of 4` : 'thinking…';
  const bars = r.found.slice();
  while (bars.length < 4) bars.push(0);
  return h('div', { class: `qt-racer${me ? ' me' : ''}${r.solved ? ' solved' : ''}${r.out ? ' out' : ''}${r.connected === false ? ' away' : ''}`, style: { '--c': r.color } },
    h('div', { class: 'qt-racer-head' }, h('span', { class: 'dot' }), h('b', null, me ? `${r.name} (you)` : r.name)),
    h('div', { class: 'qt-bars', 'aria-label': `${r.name}: ${status}, ${r.mistakes} mistakes` },
      bars.map((d) => h('span', { class: `qt-bar${d ? ` d${d}` : ''}` }))),
    h('div', { class: 'qt-racer-foot' },
      h('span', { class: 'qt-x' }, '✕'.repeat(r.mistakes) || '·'),
      ' ', status, r.points ? h('b', null, ` +${r.points}`) : null));
}

// Toggle a word in the pick (at most four).
export function toggle(selected, w) {
  const next = new Set(selected);
  if (next.has(w)) next.delete(w);
  else if (next.size < 4) next.add(w);
  return next;
}

// Keep the player's own tile order across updates: drop words that left, add new ones at the end.
export function keepOrder(order, tiles) {
  const now = new Set(tiles);
  const kept = order.filter((w) => now.has(w));
  const have = new Set(kept);
  return kept.concat(tiles.filter((w) => !have.has(w)));
}

export function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
