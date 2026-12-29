// Drawing what everyone in a room may see. Shared by the players' page (play.js) and the TV
// page (tv.js). TVs run old browsers: see the note at the top of tv.js.
import { h } from '/common.js';

export function progressChips(progress) {
  if (!progress || !progress.length) return null;
  return h('div', { class: 'chips' }, progress.map((p) => h('span', {
    class: `chip${p.done ? ' done' : ''}${p.connected === false ? ' away' : ''}`, style: { '--c': p.color },
  }, p.done ? '✓ ' : '', p.name, p.quota != null ? ` ${p.count}/${p.quota}` : '')));
}

// The shared part of the game that everyone sees.
export const STAGE = {
  prompt: (s) => [
    h('p', { class: 'kicker' }, s.kicker),
    h('h2', { class: 'prompt' }, s.title),
    h('p', { class: 'muted' }, s.hint),
    progressChips(s.progress),
  ],
  options: (s) => [
    h('p', { class: 'kicker' }, s.kicker),
    h('h2', { class: 'prompt' }, s.title),
    h('ol', { class: 'option-list' }, s.options.map((o) => h('li', null, o.label))),
    progressChips(s.progress),
  ],
  answers: (s) => [
    h('p', { class: 'kicker' }, s.kicker),
    h('h2', { class: 'prompt' }, s.title),
    h('div', { class: 'answer-rows' }, s.rows.map((r) => h('div', { class: 'answer-row' },
      h('h3', null, r.label),
      r.cells.length
        ? h('div', { class: 'answer-cells' }, r.cells.map((c) => h('span', {
          class: `answer-cell${c.valid ? '' : ' invalid'}${c.points === 100 ? ' unique' : ''}`, style: { '--c': c.color },
        }, h('b', null, c.text), h('span', { class: 'who' }, c.name), h('i', null, c.points ? `+${c.points}` : '✗'))))
        : h('p', { class: 'muted small' }, 'No answers')))),
  ],
  reveal: (s) => [
    h('p', { class: 'kicker' }, s.kicker),
    h('h2', { class: 'prompt' }, s.title),
    s.items.length
      ? h('div', { class: 'reveal-list' }, s.items.map((it, i) => h('div', {
        class: `reveal-item${it.highlight ? ' highlight' : ''}`, style: { animationDelay: `${i * 0.35}s` },
      },
        h('div', { class: 'reveal-main' },
          h('p', { class: 'reveal-label' }, it.label),
          it.by && h('p', { class: 'reveal-by' }, it.by),
          it.voters.length ? h('p', { class: 'voters' }, `${it.votersLabel || 'votes'}: ${it.voters.join(', ')}`) : null),
        h('div', { class: 'reveal-side' },
          it.points != null && h('p', { class: 'points' }, `+${it.points}`),
          it.note && h('p', { class: 'note' }, it.note)),
      )))
      : h('p', { class: 'muted' }, s.empty || 'Nothing to show.'),
  ],
};

export function scoreboard(scores) {
  return h('ol', { class: 'scoreboard' }, scores.map((s) => h('li', { style: { '--c': s.color } },
    h('span', { class: 'rank' }, `#${s.rank}`), h('span', { class: 'who' }, s.name), h('span', { class: 'pts' }, s.score))));
}

const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
export function die(face, hit) {
  return h('span', { class: `die${hit ? ' hit' : ''}`, role: 'img', 'aria-label': String(face) },
    Array.from({ length: 9 }, (_, i) => h('span', { class: PIPS[face].includes(i) ? 'pip on' : 'pip' })));
}

export function diceReveal(r) {
  return h('div', { class: 'dice-reveal' },
    h('p', null, `${r.caller} called ${r.bidder}'s bid: at least ${r.qty} × ${r.face}`),
    h('p', { class: 'result' }, `There were ${r.matched}. ${r.bidTrue ? 'The bid was true!' : 'It was a bluff!'}`),
    h('p', { class: 'muted' }, `${r.loser} loses a die${r.eliminated ? ' and is out' : ''}.`),
    h('div', { class: 'all-dice' }, r.shown.map((sh) => h('div', { class: 'shown' }, h('b', null, sh.name),
      h('div', { class: 'dice-row small' }, sh.dice.map((d) => die(d, d === r.face || d === 1)))))));
}

// onDraw(edge) makes the free gaps tappable; leave it out to only show the board.
export function dotsBoard(s, onDraw) {
  const n = s.n;
  const cells = [];
  for (let r = 0; r <= 2 * n; r++) {
    for (let c = 0; c <= 2 * n; c++) {
      if (r % 2 === 0 && c % 2 === 0) { cells.push(h('span', { class: 'dot' })); continue; }
      if (r % 2 === 1 && c % 2 === 1) {
        const b = s.boxes[(r - 1) / 2][(c - 1) / 2];
        cells.push(h('span', { class: `box${b ? ' taken' : ''}`, style: b ? { '--c': b.color } : null }, b ? b.initial : ''));
        continue;
      }
      const id = r % 2 === 0 ? `h-${r / 2}-${(c - 1) / 2}` : `v-${(r - 1) / 2}-${c / 2}`;
      const color = r % 2 === 0 ? s.h[r / 2][(c - 1) / 2] : s.v[(r - 1) / 2][c / 2];
      const cls = `edge ${r % 2 === 0 ? 'eh' : 'ev'}${color ? ' taken' : ''}${id === s.last ? ' last' : ''}`;
      cells.push(!color && onDraw
        ? h('button', { class: `${cls} free`, 'aria-label': 'Draw line', onclick: () => onDraw(id) })
        : h('span', { class: cls, style: color ? { '--c': color } : null }));
    }
  }
  const tracks = `repeat(${n}, var(--dot) 1fr) var(--dot)`;
  return h('div', { class: 'dots-board', style: { gridTemplateColumns: tracks, gridTemplateRows: tracks } }, cells);
}
