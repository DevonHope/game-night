'use strict';
const crypto = require('crypto');
const { shuffle } = require('../lib/util');
const { planck, record, num } = require('../lib/physics');
const LEVELS = require('./content/inkrun-levels');

const ROUNDS = 3;
const DRAW_SEC = 75;
const RESULT_SEC = 14;
const TESTS = 2;            // practice drops per round, seen only by you
const FPS = 30;
const RUN_SEC = 12;
const W = 1000, H = 700;    // the page
const SCALE = 50;           // page units per metre
const MARBLE = 15;
const STAR = 24;
const CUP = { w: 110, h: 70 };
const MAX_POINTS = 160;
const CUP_POINTS = 200;
const STAR_POINTS = 60;
const PLACE = [75, 50, 25]; // first marbles into the cup

module.exports = {
  id: 'inkrun',
  name: 'Ink Run',
  emoji: '🖍️',
  accent: '#8eb4ec',
  tagline: 'Draw ramps with a little ink. Gravity does the rest, and everyone\'s marble rolls at once.',
  howTo: [
    'A marble drops from the spout. Draw lines to roll it into the cup.',
    'You only get so much ink, so make it count. Undo gives ink back.',
    `Try it out: you get ${TESTS} practice drops each round that nobody else sees.`,
    `The cup scores ${CUP_POINTS}, each star ${STAR_POINTS}, and the first three marbles in get ${PLACE.join('/')} more. ${ROUNDS} pages.`,
  ],
  minPlayers: 2,
  maxPlayers: 8,
  create: (room) => new InkRun(room),
  LEVELS, mirror, roll, cleanLines, // for tests
};

function mirror(l) {
  const flip = (line) => line.map((v, i) => (i % 2 ? v : W - v));
  return {
    ...l, spout: W - l.spout, cup: [W - l.cup[0], l.cup[1]],
    blocks: l.blocks.map(([x, y, w, h]) => [W - x - w, y, w, h]), stars: l.stars.map(flip), solve: l.solve.map(flip),
  };
}

/** What a player drew, made safe: whole numbers on the page, within the ink and point limits. */
function cleanLines(raw, ink) {
  const out = [];
  let left = ink;
  let points = 0;
  for (const line of Array.isArray(raw) ? raw.slice(0, 40) : []) {
    if (!Array.isArray(line)) continue;
    const cut = [];
    for (let i = 0; i + 1 < line.length && points < MAX_POINTS; i += 2) {
      let x = num(line[i], 0, W);
      let y = num(line[i + 1], 0, H);
      if (x == null || y == null) break;
      if (cut.length) {
        const px = cut[cut.length - 2], py = cut[cut.length - 1];
        const d = Math.hypot(x - px, y - py);
        if (d < 2) continue;
        if (d > left) { x = px + (x - px) * (left / d); y = py + (y - py) * (left / d); }
        left -= Math.min(d, left);
      }
      cut.push(Math.round(x), Math.round(y));
      points += 1;
      if (left <= 0) break;
    }
    if (cut.length >= 4) out.push(cut);
    if (left <= 0) break;
  }
  return out;
}

/** Drops the marble on the lines. Returns { f: [x, y, …], stars: [[index, frame], …], cup: seconds or null, seconds }. */
function roll(level, lines) {
  const world = new planck.World({ gravity: { x: 0, y: 11 } });
  const at = (x, y) => ({ x: x / SCALE, y: y / SCALE });
  const ground = world.createBody();
  const wall = (x1, y1, x2, y2, friction = 0.3) => {
    if (Math.hypot(x2 - x1, y2 - y1) > 1) ground.createFixture({ shape: new planck.Edge(at(x1, y1), at(x2, y2)), friction, restitution: 0.1 });
  };
  for (const line of lines) for (let i = 0; i + 3 < line.length; i += 2) wall(line[i], line[i + 1], line[i + 2], line[i + 3]);
  for (const [x, y, w, h] of level.blocks) {
    ground.createFixture({ shape: new planck.Box(w / 2 / SCALE, h / 2 / SCALE, at(x + w / 2, y + h / 2)), friction: 0.3, restitution: 0.15 });
  }
  const [cx, cy] = level.cup;
  const l = cx - CUP.w / 2, r = cx + CUP.w / 2;
  wall(l, cy, l + 12, cy + CUP.h); wall(r, cy, r - 12, cy + CUP.h); wall(l + 12, cy + CUP.h, r - 12, cy + CUP.h);
  const ball = world.createBody({ type: 'dynamic', position: at(level.spout, 40), bullet: true, linearDamping: 0.25, angularDamping: 0.4 });
  ball.createFixture({ shape: new planck.Circle(MARBLE / SCALE), density: 1, friction: 0.3, restitution: 0.15 });
  ball.setLinearVelocity({ x: cx < level.spout ? -0.06 : 0.06, y: 0 }); // so it can't balance on the tip of a line
  const f = [];
  const stars = [];
  let cup = null, still = 0;
  const pos = () => { const p = ball.getPosition(); return [p.x * SCALE, p.y * SCALE]; };
  const seconds = record(world, {
    seconds: RUN_SEC, fps: FPS,
    sample() { const [x, y] = pos(); f.push(Math.round(x), Math.round(y)); },
    each(step) {
      const [x, y] = pos();
      level.stars.forEach(([sx, sy], i) => {
        if (!stars.some((s) => s[0] === i) && Math.hypot(x - sx, y - sy) < STAR + MARBLE) stars.push([i, Math.ceil(step / (60 / FPS))]);
      });
      if (cup == null && x > l && x < r && y > cy + 20 && y < cy + CUP.h) cup = step / 60;
      still = ball.getLinearVelocity().length() < 0.08 ? still + 1 : 0;
      return y > H + 60 || x < -60 || x > W + 60 || still > 45 || (cup != null && step / 60 > cup + 0.8);
    },
  });
  return { f, stars, cup, seconds };
}

class InkRun {
  constructor(room) {
    this.room = room;
    this.round = 0;
    this.levels = shuffle(LEVELS).slice(0, ROUNDS).map((l) => (crypto.randomInt(2) ? mirror(l) : l));
  }

  kicker() { return `Page ${this.round + 1} of ${ROUNDS}`; }

  start() { this.beginDraw(); }

  beginDraw() {
    this.phase = 'draw';
    this.level = this.levels[this.round];
    this.lines = new Map();
    this.tests = new Map();
    this.done = new Set();
    this.room.clearAssets();
    this.room.setTimer(DRAW_SEC, () => this.go());
  }

  go() {
    this.phase = 'run';
    this.rolls = this.room.players.filter((p) => (this.lines.get(p.pid) || []).length)
      .map((p) => ({ pid: p.pid, lines: this.lines.get(p.pid), ...roll(this.level, this.lines.get(p.pid)) }));
    this.run = this.room.asset({ fps: FPS, tracks: this.rolls.map(({ pid, lines, f, stars }) => ({ pid, lines, f, stars })) });
    this.since = Date.now();
    this.room.wait(Math.max(1, ...this.rolls.map((r) => r.seconds)) + 1, () => this.showResult());
  }

  showResult() {
    this.phase = 'result';
    const order = this.rolls.filter((r) => r.cup != null).sort((a, b) => a.cup - b.cup).map((r) => r.pid);
    this.results = this.room.players.map((p) => {
      const r = this.rolls.find((x) => x.pid === p.pid);
      const place = order.indexOf(p.pid);
      const points = r ? r.stars.length * STAR_POINTS + (r.cup != null ? CUP_POINTS + (PLACE[place] || 0) : 0) : 0;
      p.score += points;
      return { pid: p.pid, name: p.name, color: this.room.colorOf(p), points, stars: r ? r.stars.length : 0, cup: !!r && r.cup != null, time: r && r.cup != null ? +r.cup.toFixed(1) : null };
    }).sort((a, b) => b.points - a.points);
    this.room.wait(RESULT_SEC, () => this.afterResult());
  }

  afterResult() {
    this.round += 1;
    if (this.round >= ROUNDS) this.room.finish();
    else this.beginDraw();
  }

  advance() {
    if (this.phase === 'draw') this.go();
    else if (this.phase === 'run') this.showResult();
    else this.afterResult();
  }

  input(p, value) {
    if (this.phase !== 'draw' || this.done.has(p.pid)) return false;
    if (value?.lines) this.lines.set(p.pid, cleanLines(value.lines, this.level.ink));
    const mine = this.lines.get(p.pid) || [];
    if (value?.test) {
      const used = this.tests.get(p.pid)?.used || 0;
      if (used >= TESTS) return 'No practice drops left on this page.';
      const r = roll(this.level, mine);
      this.tests.set(p.pid, { used: used + 1, run: this.room.asset({ fps: FPS, tracks: [{ pid: p.pid, lines: mine, f: r.f, stars: r.stars }] }, p) });
      return null;
    }
    if (!value?.done) return false; // still drawing: kept in case time runs out
    if (!mine.length) return 'Draw at least one line first.';
    this.done.add(p.pid);
    this.onChange();
    return null;
  }

  onChange() {
    const active = this.room.connectedPlayers();
    if (this.phase === 'draw' && active.length && active.every((p) => this.done.has(p.pid))) this.go();
  }

  stage() {
    const { spout, blocks, stars, cup, ink } = this.level;
    const s = { type: 'ink', kicker: this.kicker(), phase: this.phase, key: `${this.round}`, level: { spout, blocks, stars, cup, ink } };
    if (this.phase === 'draw') {
      s.progress = this.room.players.map((p) => ({ name: p.name, color: this.room.colorOf(p), done: this.done.has(p.pid), connected: this.room.connected(p) }));
      return s;
    }
    s.run = this.run;
    s.since = Date.now() - this.since;
    s.racers = this.room.players.map((p) => ({ pid: p.pid, name: p.name, color: this.room.colorOf(p) }));
    if (this.phase === 'result') s.results = this.results;
    return s;
  }

  playerView(p) {
    if (this.phase !== 'draw') return { type: 'ink' };
    const t = this.tests.get(p.pid);
    return { type: 'ink', done: this.done.has(p.pid), lines: this.lines.get(p.pid) || [], tests: TESTS - (t ? t.used : 0), test: t ? t.run : null };
  }
}
