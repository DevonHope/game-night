// The shared pictures of the arcade games: what everyone may see. The players' page adds
// controls on top (controls.js); the TV page shows them as they are. Old syntax only.
import { h } from '/common.js';
import { progressChips } from '/stage.js';
import { live, getAsset, css, at, shade, roundRect } from '/arcade/live.js';
import { paintPaper, paintStroke, paintCreature } from '/arcade/creature.js';

const TAU = Math.PI * 2;
const label = (ctx, text, x, y, size) => {
  ctx.font = `800 ${size}px ui-rounded, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = size * 0.28;
  ctx.strokeStyle = css('--bg2');
  ctx.strokeText(text, x, y);
  ctx.fillStyle = css('--text');
  ctx.fillText(text, x, y);
};
/** Where a recording is, in frames. `lead` holds the first frame for a moment. */
const frameOf = (run, ms, lead) => Math.max(0, (ms - lead) / 1000) * run.fps;

// ---------- Duck Off ----------

export const DUCK_VIEW = 24; // metres across

function paintDuck(ctx, x, y, a, r, color, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = 'rgba(40, 40, 60, .16)';
  ctx.beginPath(); ctx.arc(0.08, 0.16, r, 0, TAU); ctx.fill();
  ctx.rotate(a);
  ctx.lineWidth = 0.09;
  ctx.strokeStyle = shade(color, -0.45);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(-r * 0.75, -r * 0.35); ctx.lineTo(-r * 1.25, 0); ctx.lineTo(-r * 0.75, r * 0.35); ctx.fill(); ctx.stroke(); // tail
  ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.86, 0, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.fillStyle = shade(color, -0.14);
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(-r * 0.15, s * r * 0.56, r * 0.5, r * 0.22, s * 0.15, 0, TAU); ctx.fill(); }
  ctx.fillStyle = '#f0964a';
  ctx.beginPath(); ctx.moveTo(r * 0.85, -r * 0.24); ctx.lineTo(r * 1.32, 0); ctx.lineTo(r * 0.85, r * 0.24); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = shade(color, 0.3);
  ctx.beginPath(); ctx.arc(r * 0.42, 0, r * 0.5, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#34374a';
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(r * 0.62, s * r * 0.26, r * 0.1, 0, TAU); ctx.fill(); }
  ctx.restore();
}

function paintDucks(ctx, p, ms) {
  const s = p.s;
  const run = s.phase === 'run' && getAsset(s.run);
  const frame = run ? frameOf(run, ms, 350) : 0;
  const r = run ? at(run.r, 1, frame)[0] / 100 : s.r;
  ctx.translate(DUCK_VIEW / 2, DUCK_VIEW / 2);
  ctx.fillStyle = shade('#c79a6b', css('--bg2')[1] === '1' ? -0.45 : 0.1); // the edge of the table
  ctx.beginPath(); ctx.arc(0, 0.35, r, 0, TAU); ctx.fill();
  ctx.fillStyle = css('--paper');
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = css('--line');
  ctx.lineWidth = 0.08;
  for (const k of [0.33, 0.66]) { ctx.beginPath(); ctx.arc(0, 0, r * k, 0, TAU); ctx.stroke(); }
  const where = [];
  for (const d of s.ducks) {
    let x = d.x, y = d.y, a = d.a, size = 1;
    const track = run && run.tracks.find((t) => t.pid === d.pid);
    if (track) {
      const v = at(track.f, 3, frame);
      x = v[0] / 100; y = v[1] / 100; a = v[2] / 100;
      if (track.out != null && frame > track.out) { // over the edge: it keeps going, spinning and shrinking
        const since = (frame - track.out) / run.fps;
        size = Math.max(0, 1 - since * 1.6);
        const far = Math.hypot(x, y) || 1;
        x += (x / far) * since * 3; y += (y / far) * since * 3; a += since * 7;
      }
    }
    if (p.aim && d.pid === p.me && s.phase === 'aim') a = p.aim.a;
    if (size > 0) { paintDuck(ctx, x, y, a, s.duck, d.color, size); where.push([d, x, y, size]); }
  }
  for (const [d, x, y, size] of where) if (size === 1) label(ctx, d.pid === p.me ? 'You' : d.name, x, y - s.duck * 1.55, 0.72);
  if (p.aim && s.phase === 'aim' && p.aim.p > 0.03) {
    const d = s.ducks.find((q) => q.pid === p.me);
    if (d) {
      const len = 1.6 + p.aim.p * 7;
      ctx.strokeStyle = ctx.fillStyle = css('--accent-ink');
      ctx.lineWidth = 0.22;
      ctx.setLineDash([0.05, 0.55]);
      ctx.beginPath(); ctx.moveTo(d.x + Math.cos(p.aim.a) * 1.5, d.y + Math.sin(p.aim.a) * 1.5); ctx.lineTo(d.x + Math.cos(p.aim.a) * len, d.y + Math.sin(p.aim.a) * len); ctx.stroke();
      ctx.setLineDash([]);
      ctx.translate(d.x + Math.cos(p.aim.a) * (len + 0.5), d.y + Math.sin(p.aim.a) * (len + 0.5));
      ctx.rotate(p.aim.a);
      ctx.beginPath(); ctx.moveTo(0.55, 0); ctx.lineTo(-0.35, 0.5); ctx.lineTo(-0.35, -0.5); ctx.fill();
    }
  }
  return !!run && frame < run.r.length + 20;
}

export function duckScene(s, me, extra) {
  return live(Object.assign({
    key: `duck-${s.key}-${s.phase === 'run' ? s.run : 'still'}`, w: DUCK_VIEW, h: DUCK_VIEW, cls: 'live-duck', label: 'The table, with everyone\'s duck',
    props: { s, me }, paint: paintDucks, since: s.since,
  }, extra));
}

export function duckNews(s) {
  if (s.phase === 'run') return h('p', { class: 'arc-line' }, 'Quack!');
  if (s.phase !== 'result') return null;
  return h('div', { class: 'arc-news' },
    s.winner ? h('p', { class: 'arc-big' }, `${s.winner} wins the round! 🎉`) : null,
    s.news.map((n) => h('p', null, n.by ? `${n.by} knocked ${n.who} off` : `${n.who} fell off`)));
}

// ---------- Ink Run ----------

function paintLevel(ctx, l, got) {
  ctx.fillStyle = css('--paper');
  ctx.fillRect(0, 0, 1000, 700);
  ctx.strokeStyle = css('--line');
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.6;
  for (let y = 50; y < 700; y += 50) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1000, y); ctx.stroke(); }
  ctx.globalAlpha = 1;
  ctx.fillStyle = css('--muted');
  ctx.beginPath(); ctx.moveTo(l.spout - 34, 0); ctx.lineTo(l.spout + 34, 0); ctx.lineTo(l.spout + 21, 34); ctx.lineTo(l.spout - 21, 34); ctx.fill();
  for (const [x, y, w, h2] of l.blocks) { roundRect(ctx, x, y, w, h2, 6); ctx.fill(); }
  l.stars.forEach(([x, y], i) => {
    ctx.fillStyle = '#f0c04a';
    ctx.globalAlpha = got.has(i) ? 0.25 : 1;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5; const r = k % 2 ? 11 : 25; ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
  });
  const [cx, cy] = l.cup;
  ctx.strokeStyle = css('--good-ink');
  ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(cx - 55, cy); ctx.lineTo(cx - 43, cy + 70); ctx.lineTo(cx + 43, cy + 70); ctx.lineTo(cx + 55, cy); ctx.stroke();
}

export function paintLine(ctx, line, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(line[0], line[1]);
  for (let i = 2; i < line.length; i += 2) ctx.lineTo(line[i], line[i + 1]);
  ctx.stroke();
}

export function paintMarble(ctx, x, y, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = shade(color, -0.45);
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x, y, 15, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, .7)';
  ctx.beginPath(); ctx.arc(x - 5, y - 5, 4, 0, TAU); ctx.fill();
}

// props: { level, tracks, colors: pid -> [color, name], fps, me }
export function paintInk(ctx, p, ms) {
  const frame = p.tracks ? frameOf(p, ms, 500) : 0;
  const got = new Set();
  let last = 0;
  if (p.tracks) for (const t of p.tracks) { last = Math.max(last, t.f.length / 2); for (const [i, f] of t.stars) if (f <= frame) got.add(i); }
  paintLevel(ctx, p.level, got);
  if (!p.tracks) return false;
  for (const t of p.tracks) {
    ctx.globalAlpha = p.me && t.pid !== p.me ? 0.4 : 0.85;
    for (const line of t.lines) paintLine(ctx, line, p.colors[t.pid][0], 8);
  }
  ctx.globalAlpha = 1;
  const names = []; // marbles close together: their names go one above the other
  for (const t of p.tracks) {
    const v = at(t.f, 2, frame);
    paintMarble(ctx, v[0], v[1], p.colors[t.pid][0]);
    if (p.tracks.length < 2 || v[1] > 690) continue;
    const name = p.colors[t.pid][1];
    const wide = name.length * 7;
    let y = v[1] - 34;
    // above every name it would cover, starting from the lowest
    names.sort((m, n) => n[1] - m[1]);
    for (const n of names) if (Math.abs(n[0] - v[0]) < wide + n[2] && Math.abs(n[1] - y) < 26) y = n[1] - 26;
    names.push([v[0], y, wide, name]);
  }
  for (const n of names) label(ctx, n[3], n[0], n[1], 24);
  return frame < last + 2;
}

export function inkScene(s, me) {
  const run = s.run && getAsset(s.run);
  const colors = {};
  (s.racers || []).forEach((r) => { colors[r.pid] = [r.color, r.name]; });
  return live({
    key: `ink-${s.key}-${s.run || 'page'}`, w: 1000, h: 700, cls: 'live-ink', label: 'The page, with everyone\'s lines and marbles',
    props: { level: s.level, tracks: run && run.tracks, fps: run && run.fps, colors, me }, paint: paintInk, since: s.since,
  });
}

export function inkResults(s) {
  if (!s.results) return null;
  return h('ol', { class: 'scoreboard arc-results' }, s.results.map((r) => h('li', { style: { '--c': r.color } },
    h('span', { class: 'who' }, r.name),
    h('span', { class: 'muted' }, `${'⭐'.repeat(r.stars)}${r.cup ? ` in the cup, ${r.time}s` : ' missed the cup'}`),
    h('span', { class: 'pts' }, `+${r.points}`))));
}

// ---------- Wobble Tower ----------

const TOWER_W = 14;
const TOWER_H = 12;

function paintPiece(ctx, shape, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = shade(color, -0.4);
  ctx.lineWidth = 0.09;
  const trace = (flat) => { ctx.moveTo(flat[0], flat[1]); for (let i = 2; i < flat.length; i += 2) ctx.lineTo(flat[i], flat[i + 1]); ctx.closePath(); };
  // outline all the parts first, then fill, so a joined piece shows no seam
  for (const flat of shape) { ctx.beginPath(); trace(flat); ctx.stroke(); }
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.03;
  for (const flat of shape) { ctx.beginPath(); trace(flat); ctx.fill(); ctx.stroke(); }
}

function paintTower(ctx, p, ms) {
  const s = p.s;
  const run = s.phase === 'run' && getAsset(s.run);
  const frame = run ? frameOf(run, ms, 0) : 0;
  let last = 0;
  const places = s.pieces.map((q, i) => {
    if (!run) return [q.x, q.y, q.a];
    last = Math.max(last, run.tracks[i].length / 3);
    return at(run.tracks[i], 3, frame).map((v) => v / 100);
  });
  // zoom out as the tower grows; keep the zoom steady while a piece falls
  let high = s.aim ? s.aim.y + 2 : 0;
  if (!s.aim) for (const v of run ? run.tracks.map((t) => [t[0] / 100, t[1] / 100]) : places) high = Math.max(high, v[1] + 2);
  const target = Math.min(1, (TOWER_H - 2.2) / Math.max(1, high));
  if (p.view.zoom == null) p.view.zoom = target;
  p.view.zoom += (target - p.view.zoom) * 0.12;
  const settled = Math.abs(target - p.view.zoom) < 0.002;
  ctx.fillStyle = css('--paper');
  ctx.fillRect(0, 0, TOWER_W, TOWER_H);
  ctx.translate(TOWER_W / 2, TOWER_H - 1.6);
  ctx.scale(p.view.zoom, -p.view.zoom);
  // the base and its post
  ctx.fillStyle = css('--muted');
  ctx.beginPath(); ctx.rect(-0.5, -4, 1, 3.6); ctx.fill();
  roundRect(ctx, -s.width / 2, -0.8, s.width, 0.8, 0.2); ctx.fill();
  s.pieces.forEach((q, i) => {
    const [x, y, a] = places[i];
    if (y < -30) return;
    ctx.save(); ctx.translate(x, y); ctx.rotate(a); paintPiece(ctx, s.shapes[q.kind], q.color); ctx.restore();
  });
  if (s.aim) {
    const aim = p.aim || s.aim;
    ctx.strokeStyle = css('--muted');
    ctx.lineWidth = 0.05;
    ctx.setLineDash([0.2, 0.25]);
    ctx.beginPath(); ctx.moveTo(aim.x, s.aim.y); ctx.lineTo(aim.x, 0); ctx.stroke();
    ctx.setLineDash([]);
    ctx.save(); ctx.translate(aim.x, s.aim.y); ctx.rotate((aim.turn / s.turns) * TAU); paintPiece(ctx, s.shapes[s.aim.kind], s.turnColor); ctx.restore();
  }
  return !settled || (!!run && frame < last + 1);
}

export const towerView = {}; // the zoom carries over from one canvas to the next
export function towerScene(s, extra) {
  if (towerView.key !== s.key) { towerView.key = s.key; towerView.zoom = null; }
  return live(Object.assign({
    key: `tower-${s.key}-${s.phase === 'run' ? s.run : s.phase === 'aim' ? `aim${s.pieces.length}${s.turnName}` : 'still'}`, w: TOWER_W, h: TOWER_H, cls: 'live-tower', label: 'The tower',
    props: { s, view: towerView }, paint: paintTower, since: s.since,
  }, extra));
}

/** The piece that comes after this one. */
export function nextPiece(s) {
  if (!s.next) return null;
  return h('div', { class: 'arc-next' }, h('span', { class: 'muted small' }, 'Next'), live({
    key: `next-${s.next}`, w: 4, h: 3, cls: 'live-next', label: `Next piece: ${s.next}`, props: s,
    paint(ctx, q) { ctx.translate(2, 1.5); ctx.scale(1, -1); paintPiece(ctx, q.shapes[q.next], css('--muted')); return false; },
  }));
}

export function builders(s) {
  return h('div', { class: 'chips' }, s.builders.map((b) => h('span', { class: `chip${b.turn ? ' done' : ''}${b.lives ? '' : ' away'}`, style: { '--c': b.color } }, `${b.name} `, b.lives ? '❤️'.repeat(b.lives) : 'out')));
}

// ---------- Eyewitness ----------

export function creatureScene(c, key, cls) {
  return live({ key: `creature-${key}`, w: 1000, h: 750, cls: `live-paper ${cls || ''}`, props: c, label: 'The creature', paint(ctx, q, ms) { paintPaper(ctx); paintCreature(ctx, q, ms); return true; } });
}

/** A finished sketch. With `slow`, it draws itself in. */
export function sketch(art, slow) {
  return live({
    key: `sketch-${art}`, w: 1000, h: 750, cls: 'live-paper', props: null, label: 'A sketch',
    paint(ctx, _, ms) {
      paintPaper(ctx);
      const data = getAsset(art);
      if (!data) return false;
      const total = data.strokes.reduce((n, s) => n + s.length, 0);
      let left = slow ? total * (ms / 2000) : Infinity;
      for (const s of data.strokes) {
        if (left <= 4) break;
        paintStroke(ctx, left >= s.length ? s : s.slice(0, 2 + Math.floor((left - 2) / 2) * 2));
        left -= s.length;
      }
      return slow && ms < 2000;
    },
  });
}

export function sketchResults(s) {
  if (!s.results.length) return h('p', { class: 'muted center' }, 'Nobody drew anything. It got away!');
  return h('div', { class: 'arc-gallery' }, s.results.map((r) => h('figure', { class: r.best ? 'best' : '', style: { '--c': r.color } },
    sketch(r.art),
    h('figcaption', null, h('b', null, `${r.best ? '🏆 ' : ''}${r.by}`), h('span', { class: 'pts' }, `+${r.points}`),
      h('span', { class: 'muted voters' }, r.voters.length ? `votes: ${r.voters.join(', ')}` : 'no votes')))));
}

// ---------- the same scenes as TV screens ----------

const kicker = (s) => h('p', { class: 'kicker' }, s.kicker);
export const TV_SCENES = {
  duck: (s) => h('div', { class: 'tv-split' }, duckScene(s), h('div', { class: 'tv-side' }, kicker(s),
    s.phase === 'aim' ? [h('h2', { class: 'prompt' }, 'Aim your duck'), h('p', { class: 'tv-lead' }, 'Everyone launches at once'), progressChips(s.progress)] : duckNews(s))),
  ink: (s) => h('div', { class: 'tv-split' }, inkScene(s), h('div', { class: 'tv-side' }, kicker(s),
    s.phase === 'draw' ? [h('h2', { class: 'prompt' }, 'Draw a way to the cup'), progressChips(s.progress)]
      : s.results ? inkResults(s) : h('h2', { class: 'prompt' }, 'Roll!'))),
  tower: (s) => h('div', { class: 'tv-split' }, towerScene(s), h('div', { class: 'tv-side' }, kicker(s),
    s.news ? h('p', { class: 'tv-turn' }, s.news) : h('p', { class: 'tv-turn', style: { '--c': s.turnColor } }, `${s.turnName}'s turn`),
    builders(s), nextPiece(s))),
  eye(s) {
    if (s.phase === 'look') return [kicker(s), h('h2', { class: 'prompt' }, 'Look closely!'), creatureScene(s.creature, s.key, 'big')];
    if (s.phase === 'draw') return [kicker(s), h('h2', { class: 'prompt' }, 'It got away! Draw what you saw.'), progressChips(s.progress)];
    if (s.phase === 'vote') {
      return h('div', { class: 'arc-lineup' }, h('div', null, kicker(s), h('h2', { class: 'prompt' }, 'Who saw it best?'), creatureScene(s.creature, s.key), progressChips(s.progress)),
        h('div', { class: 'arc-gallery' }, s.entries.map((e, i) => h('figure', null, sketch(e.art, true), h('figcaption', null, h('b', null, String.fromCharCode(65 + i)))))));
    }
    return h('div', { class: 'arc-lineup' }, h('div', null, kicker(s), creatureScene(s.creature, s.key)), sketchResults(s));
  },
};
