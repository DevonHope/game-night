// The players' side of the arcade games: aiming, drawing and dropping on a phone.
import { h, toast } from '/common.js';
import { progressChips } from '/stage.js';
import { live, getAsset } from '/arcade/live.js';
import { duckScene, duckNews, inkScene, inkResults, paintInk, paintLine, towerScene, towerView, nextPiece, builders, creatureScene, sketch, sketchResults } from '/arcade/scenes.js';
import { PENS, NIBS, paintPaper, paintStroke } from '/arcade/creature.js';

const PULL = 9; // metres of pull for full power (Duck Off)

/** Follows one finger (or the mouse) on a canvas. */
function drag(canvas, api, { down, move, up }) {
  let id = null;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    if (id != null || (e.button && e.button !== 0)) return;
    if (down(api.at(e)) === false) return;
    id = e.pointerId;
    canvas.setPointerCapture(id);
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    for (const p of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) move(api.at(p));
    api.wake();
  });
  const end = (e) => { if (e.pointerId === id) { id = null; up(e.type === 'pointerup'); api.wake(); } };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}

const length = (line) => { let n = 0; for (let i = 2; i < line.length; i += 2) n += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1]); return n; };

/** Drops points that hardly bend the line (Ramer-Douglas-Peucker). */
function simplify(line, slack) {
  const n = line.length / 2;
  if (n < 3) return line;
  const [ax, ay, bx, by] = [line[0], line[1], line[line.length - 2], line[line.length - 1]];
  const d = Math.hypot(bx - ax, by - ay);
  let far = 0, k = 0;
  for (let i = 1; i < n - 1; i++) {
    const x = line[i * 2] - ax, y = line[i * 2 + 1] - ay;
    const off = d ? Math.abs(x * (by - ay) - y * (bx - ax)) / d : Math.hypot(x, y);
    if (off > far) { far = off; k = i; }
  }
  if (far <= slack) return [ax, ay, bx, by];
  return [...simplify(line.slice(0, k * 2 + 2), slack), ...simplify(line.slice(k * 2), slack).slice(2)];
}

export function arcadeViews({ input, rerender }) {
  const duck = { key: '', aim: null };
  const ink = { key: '', lines: [], now: null, test: null, seen: null };
  const tower = { key: '', aim: null, sent: 0, timer: null };
  const pad = { key: '', strokes: [], groups: [], now: null, pen: 0, nib: 0, sheet: null };

  // ---------- Duck Off ----------
  function duckView(v, m) {
    const s = m.stage;
    const key = `${s.key}|${s.phase}|${s.ducks.length}|${s.r}`;
    if (duck.key !== key) { duck.key = key; duck.aim = v.aim; }
    const aiming = s.phase === 'aim' && v.alive && !v.ready;
    const scene = duckScene(s, m.me.pid, {
      props: { s, me: m.me.pid, aim: v.alive ? duck.aim : null, aiming },
      setup(canvas, api) {
        let from = null;
        drag(canvas, api, {
          down(p) { if (!api.props().aiming) return false; from = p; return true; },
          move([x, y]) {
            const dx = from[0] - x, dy = from[1] - y; // pull back, like a slingshot
            const d = Math.hypot(dx, dy);
            if (d < 0.4) return;
            duck.aim = { a: Math.atan2(dy, dx), p: Math.min(1, d / PULL) };
            api.props().aim = duck.aim;
          },
          up() { if (duck.aim) input(duck.aim); rerender(); },
        });
      },
    });
    return [
      h('p', { class: 'kicker' }, s.kicker),
      s.phase === 'aim'
        ? h('p', { class: `turn-status${aiming ? ' mine' : ''}` }, !v.alive ? 'You’re off the table. Watch the rest!' : v.ready ? 'Ready! Waiting for the others…' : 'Pull back on the table to aim')
        : duckNews(s),
      scene,
      aiming ? h('button', { class: 'btn primary big', disabled: !duck.aim, onclick: () => input({ ...duck.aim, ready: true }) }, duck.aim ? `Ready (${Math.round(duck.aim.p * 100)}% power)` : 'Aim first') : null,
      progressChips(s.progress),
    ];
  }

  // ---------- Ink Run ----------
  const inkUsed = () => ink.lines.reduce((n, l) => n + length(l), 0);
  const sendLines = (extra) => input({ lines: ink.lines, ...extra });

  function inkPad(s, v, m) {
    return live({
      key: `inkpad-${s.key}-${ink.test || ''}`, w: 1000, h: 700, cls: `live-ink${v.done ? '' : ' pad'}`, label: 'Draw here',
      props: { level: s.level, done: v.done, color: m.me.color, me: m.me.pid },
      paint(ctx, p, ms) {
        const test = ink.test && getAsset(ink.test);
        const more = paintInk(ctx, { level: p.level, tracks: test && test.tracks, fps: test && test.fps, colors: { [p.me]: [p.color, ''] } }, ms);
        if (!test) {
          for (const l of ink.lines) paintLine(ctx, l, p.color, 9);
          if (ink.now) paintLine(ctx, ink.now, p.color, 9);
        }
        return more;
      },
      setup(canvas, api) {
        drag(canvas, api, {
          down(p) {
            if (api.props().done) return false;
            if (ink.test) { ink.test = null; rerender(); return false; } // the first touch clears the practice run
            if (inkUsed() >= api.props().level.ink - 5) { toast('Out of ink. Undo a line to get some back.'); return false; }
            ink.now = p.map(Math.round);
            return true;
          },
          move([x, y]) {
            const l = ink.now;
            const room = api.props().level.ink - inkUsed() - length(l);
            const px = l[l.length - 2], py = l[l.length - 1];
            const d = Math.hypot(x - px, y - py);
            if (d < 4 || room <= 0) return;
            const k = Math.min(1, room / d);
            l.push(Math.round(Math.max(0, Math.min(1000, px + (x - px) * k))), Math.round(Math.max(0, Math.min(700, py + (y - py) * k))));
            const bar = document.querySelector('.ink-left');
            if (bar) bar.style.width = `${Math.max(0, (room - d * k) / api.props().level.ink) * 100}%`;
          },
          up() {
            const l = simplify(ink.now, 2);
            ink.now = null;
            if (l.length >= 4 && length(l) > 8) { ink.lines.push(l); sendLines(); }
            rerender();
          },
        });
      },
    });
  }

  function inkView(v, m) {
    const s = m.stage;
    if (s.phase !== 'draw') {
      return [h('p', { class: 'kicker' }, s.kicker), inkScene(s, m.me.pid), s.results ? inkResults(s) : h('p', { class: 'turn-status' }, 'Roll!')];
    }
    if (ink.key !== s.key) Object.assign(ink, { key: s.key, lines: v.lines.map((l) => [...l]), now: null, test: null, seen: v.test });
    if (v.test && v.test !== ink.seen) { ink.seen = v.test; ink.test = v.test; }
    const left = Math.max(0, 1 - inkUsed() / s.level.ink);
    return [
      h('p', { class: 'kicker' }, s.kicker),
      h('p', { class: `turn-status${v.done ? '' : ' mine'}` }, v.done ? 'Locked in. Waiting for the others…' : ink.test ? 'Practice drop. Tap the page to keep drawing.' : 'Draw a way to the cup'),
      inkPad(s, v, m),
      v.done ? null : [
        h('div', { class: 'meter', role: 'img', 'aria-label': `${Math.round(left * 100)}% ink left` }, h('div', { class: 'meter-fill ink-left', style: { width: `${left * 100}%` } })),
        h('div', { class: 'row' },
          h('button', { class: 'btn', disabled: !ink.lines.length, onclick: () => { ink.lines.pop(); ink.test = null; sendLines(); rerender(); } }, 'Undo'),
          h('button', { class: 'btn', disabled: !ink.lines.length || !v.tests, onclick: () => sendLines({ test: true }) }, `Try it (${v.tests})`),
          h('button', { class: 'btn primary', disabled: !ink.lines.length, onclick: () => sendLines({ done: true }) }, 'Done')),
      ],
      progressChips(s.progress),
    ];
  }

  // ---------- Wobble Tower ----------
  // Everyone watches the piece move, a few times a second.
  function sendAim(now) {
    clearTimeout(tower.timer);
    const wait = now ? 0 : Math.max(0, tower.sent + 180 - Date.now());
    tower.timer = setTimeout(() => { tower.sent = Date.now(); input({ x: tower.aim.x, turn: tower.aim.turn }); }, wait);
  }

  function towerPlay(v, m) {
    const s = m.stage;
    const key = `${s.key}|${s.pieces.length}|${s.turnName}|${s.phase}`;
    if (tower.key !== key) { clearTimeout(tower.timer); tower.key = key; tower.aim = s.aim ? { x: s.aim.x, turn: s.aim.turn } : null; }
    const turn = (by) => { tower.aim.turn = (tower.aim.turn + by + s.turns) % s.turns; sendAim(); rerender(); };
    const slide = (x) => { tower.aim.x = Math.max(-s.reach, Math.min(s.reach, +x.toFixed(2))); };
    const scene = towerScene(s, v.myTurn ? {
      props: { s, view: towerView, aim: tower.aim },
      setup(canvas, api) {
        let from = 0, start = 0;
        drag(canvas, api, {
          down([x]) { from = x; start = tower.aim.x; return true; },
          move([x]) { slide(start + (x - from) / (api.props().view.zoom || 1)); api.props().aim = tower.aim; sendAim(); },
          up() { sendAim(true); },
        });
      },
    } : null);
    return [
      h('p', { class: 'kicker' }, s.kicker),
      h('p', { class: `turn-status${v.myTurn ? ' mine' : ''}` }, s.news || (v.myTurn ? 'Your turn: slide it, turn it, drop it' : `${s.turnName}'s turn`)),
      scene,
      v.myTurn ? h('div', { class: 'row' },
        h('button', { class: 'btn', 'aria-label': 'Turn left', onclick: () => turn(1) }, '⟲'),
        h('button', { class: 'btn primary big', onclick: () => { clearTimeout(tower.timer); input({ ...tower.aim, drop: true }); } }, 'Drop'),
        h('button', { class: 'btn', 'aria-label': 'Turn right', onclick: () => turn(-1) }, '⟳')) : null,
      nextPiece(s),
      builders(s),
    ];
  }

  // ---------- Eyewitness ----------
  function sketchPad(s, v) {
    return live({
      key: `pad-${s.key}`, w: 1000, h: 750, cls: `live-paper${v.done ? '' : ' pad'}`, label: 'Your sketch', props: { done: v.done },
      paint(ctx) {
        // finished strokes are kept as a picture, so a busy drawing stays quick
        const { width, height } = ctx.canvas;
        if (!pad.sheet || pad.sheet.width !== width || pad.sheet.drawn > pad.strokes.length || pad.sheet.key !== pad.key) {
          pad.sheet = Object.assign(document.createElement('canvas'), { width, height, drawn: 0, key: pad.key });
          pad.sheet.getContext('2d').setTransform(width / 1000, 0, 0, width / 1000, 0, 0);
          paintPaper(pad.sheet.getContext('2d'));
        }
        while (pad.sheet.drawn < pad.strokes.length) paintStroke(pad.sheet.getContext('2d'), pad.strokes[pad.sheet.drawn++]);
        ctx.drawImage(pad.sheet, 0, 0, 1000, 750);
        if (pad.now) paintStroke(ctx, pad.now);
        return false;
      },
      setup(canvas, api) {
        let parts = 0;
        const flush = () => { // to the server, in pieces small enough for one message
          const raw = pad.now;
          const out = [raw[0], raw[1], ...simplify(raw.slice(2), 1.5)];
          pad.strokes.push(out);
          parts += 1;
          input({ stroke: out });
        };
        drag(canvas, api, {
          down(p) {
            if (api.props().done) return false;
            parts = 0;
            pad.now = [pad.pen, pad.nib, ...p.map(Math.round)];
            return true;
          },
          move([x, y]) {
            const l = pad.now;
            x = Math.round(Math.max(0, Math.min(1000, x))); y = Math.round(Math.max(0, Math.min(750, y)));
            if (Math.hypot(x - l[l.length - 2], y - l[l.length - 1]) < 4) return;
            l.push(x, y);
            if (l.length >= 600) { flush(); pad.now = [l[0], l[1], x, y]; }
          },
          up() { flush(); pad.now = null; pad.groups.push(parts); rerender(); },
        });
      },
    });
  }

  function eyeView(v, m) {
    const s = m.stage;
    const top = h('p', { class: 'kicker' }, s.kicker);
    if (s.phase === 'look') return [top, h('h2', { class: 'prompt center' }, 'Look closely!'), creatureScene(s.creature, s.key)];
    if (s.phase === 'draw') {
      if (pad.key !== s.key) {
        const kept = v.mine && getAsset(v.mine);
        Object.assign(pad, { key: s.key, strokes: kept ? [...kept.strokes] : [], groups: kept ? kept.strokes.map(() => 1) : [], now: null });
      }
      return [
        top,
        h('p', { class: `turn-status${v.done ? '' : ' mine'}` }, v.done ? 'Handed in. Waiting for the others…' : 'Draw what you saw'),
        sketchPad(s, v),
        v.done ? null : [
          h('div', { class: 'pens', role: 'group', 'aria-label': 'Pens' },
            PENS.map((c, i) => h('button', { type: 'button', class: `pen${pad.pen === i ? ' on' : ''}`, style: { '--c': c }, 'aria-label': `Pen ${i + 1}`, 'aria-pressed': String(pad.pen === i), onclick: () => { pad.pen = i; rerender(); } }))),
          h('div', { class: 'row' },
            NIBS.map((n, i) => h('button', { type: 'button', class: `nib${pad.nib === i ? ' on' : ''}`, 'aria-label': ['Thin', 'Medium', 'Thick'][i], 'aria-pressed': String(pad.nib === i), onclick: () => { pad.nib = i; rerender(); } }, h('span', { style: { width: `${8 + i * 7}px`, height: `${8 + i * 7}px` } }))),
            h('button', { class: 'btn', disabled: !pad.strokes.length, onclick: () => { const n = pad.groups.pop() || 1; pad.strokes.splice(-n); input({ undo: n }); rerender(); } }, 'Undo'),
            h('button', { class: 'btn primary', disabled: !pad.strokes.length, onclick: () => input({ done: true }) }, 'Done')),
        ],
        progressChips(s.progress),
      ];
    }
    if (s.phase === 'vote') {
      return [
        top,
        h('p', { class: 'turn-status mine' }, v.voted == null ? 'Tap the best likeness' : 'Vote in. Tap another to change it.'),
        creatureScene(s.creature, s.key, 'small'),
        h('div', { class: 'arc-gallery' }, s.entries.map((e, i) => h('button', {
          type: 'button', class: `arc-pick${v.voted === e.id ? ' on' : ''}`, disabled: e.id === v.own, 'aria-pressed': String(v.voted === e.id), onclick: () => input({ vote: e.id }),
        }, sketch(e.art), h('span', null, h('b', null, String.fromCharCode(65 + i)), e.id === v.own ? ' yours' : '')))),
        progressChips(s.progress),
      ];
    }
    return [top, creatureScene(s.creature, s.key, 'small'), sketchResults(s)];
  }

  return { duck: duckView, ink: inkView, tower: towerPlay, eye: eyeView };
}
