'use strict';
const crypto = require('crypto');
const { shuffle } = require('../lib/util');
const { num } = require('../lib/physics');

const ROUNDS = 3;
const LOOK_SEC = 7;
const DRAW_SEC = 75;
const VOTE_SEC = 35;
const RESULT_SEC = 14;
const PER_VOTE = 100;
const BEST = 100;
const W = 1000, H = 750;    // the paper
const COLORS = 10;          // pens (the page picks the shades)
const SIZES = 3;
const MAX_STROKE = 400;     // points in one message (the server takes 8 KB)
const MAX_POINTS = 3000;    // in one drawing

module.exports = {
  id: 'eyewitness',
  name: 'Eyewitness',
  emoji: '👁️',
  accent: '#c4aef0',
  tagline: 'A strange creature dashes past. Draw what you saw before you forget it.',
  howTo: [
    `Everyone gets ${LOOK_SEC} seconds to look at a creature nobody has ever seen.`,
    'Then it is gone. Draw it from memory: how many eyes? What was on its head?',
    'The creature comes back, next to everyone\'s sketches. Vote for the best likeness (not your own).',
    `Each vote scores ${PER_VOTE}, and the most-voted sketch gets ${BEST} more. ${ROUNDS} sightings.`,
  ],
  minPlayers: 3,
  maxPlayers: 10,
  create: (room) => new Eyewitness(room),
  cleanStroke, creature, // for tests
};

/** A creature, as choices the page knows how to draw (public/arcade/creature.js). */
function creature() {
  const n = (k) => crypto.randomInt(k);
  const [skin, trim, extra] = shuffle([0, 1, 2, 3, 4, 5, 6, 7]);
  return {
    body: n(5), skin, trim, eyes: 1 + n(5), lids: n(3), mouth: n(5), head: n(6), arms: n(4), legs: n(5),
    pattern: n(4), extra: n(6), extraColor: extra, tail: n(3), seed: n(1000),
  };
}

/** One pen stroke from a player: [colour, size, x, y, x, y, …] in whole numbers, or null. */
function cleanStroke(raw) {
  if (!Array.isArray(raw) || raw.length < 4 || raw.length > 2 + MAX_STROKE * 2) return null;
  const pen = num(raw[0], 0, COLORS - 1);
  const size = num(raw[1], 0, SIZES - 1);
  if (pen == null || size == null) return null;
  const out = [Math.floor(pen), Math.floor(size)];
  for (let i = 2; i + 1 < raw.length; i += 2) {
    const x = num(raw[i], 0, W);
    const y = num(raw[i + 1], 0, H);
    if (x == null || y == null) return null;
    out.push(Math.round(x), Math.round(y));
  }
  return out;
}

class Eyewitness {
  constructor(room) {
    this.room = room;
    this.round = 0;
  }

  kicker() { return `Sighting ${this.round + 1} of ${ROUNDS}`; }

  start() { this.beginLook(); }

  beginLook() {
    this.phase = 'look';
    this.creature = creature();
    this.room.clearAssets();
    this.room.setTimer(LOOK_SEC, () => this.beginDraw());
  }

  beginDraw() {
    this.phase = 'draw';
    this.drawings = new Map(); // pid -> strokes
    this.done = new Set();
    this.mine = new Map();
    this.room.setTimer(DRAW_SEC, () => this.beginVote());
  }

  beginVote() {
    this.phase = 'vote';
    this.votes = new Map();
    this.entries = shuffle([...this.drawings].filter(([, strokes]) => strokes.length))
      .map(([pid, strokes], id) => ({ id, pid, art: this.room.asset({ strokes }) }));
    if (this.entries.length < 2) return this.showResult();
    this.room.setTimer(VOTE_SEC, () => this.showResult());
    return null;
  }

  showResult() {
    this.phase = 'result';
    const voters = (id) => [...this.votes].filter(([, v]) => v === id).map(([pid]) => pid);
    const most = Math.max(0, ...this.entries.map((e) => voters(e.id).length));
    this.results = this.entries.map((e) => {
      const from = voters(e.id);
      const best = most > 0 && from.length === most;
      const points = from.length * PER_VOTE + (best ? BEST : 0);
      const p = this.room.player(e.pid);
      if (p) p.score += points;
      return { art: e.art, pid: e.pid, by: this.room.name(e.pid), color: p ? this.room.colorOf(p) : '#ccc', voters: from.map((pid) => this.room.name(pid)), points, best };
    }).sort((a, b) => b.points - a.points);
    this.room.wait(RESULT_SEC, () => this.afterResult());
    return null;
  }

  afterResult() {
    this.round += 1;
    if (this.round >= ROUNDS) this.room.finish();
    else this.beginLook();
  }

  advance() {
    if (this.phase === 'look') this.beginDraw();
    else if (this.phase === 'draw') this.beginVote();
    else if (this.phase === 'vote') this.showResult();
    else this.afterResult();
  }

  // Back after a reload or a lost connection: send this player what they had drawn.
  rejoin(p) {
    const strokes = this.phase === 'draw' && this.drawings.get(p.pid);
    if (strokes) this.mine.set(p.pid, this.room.asset({ strokes }, p));
  }

  input(p, value) {
    if (this.phase === 'draw') {
      if (this.done.has(p.pid)) return false;
      if (!this.drawings.has(p.pid)) this.drawings.set(p.pid, []);
      const strokes = this.drawings.get(p.pid);
      if (value?.stroke) {
        const stroke = cleanStroke(value.stroke);
        if (stroke && strokes.reduce((n, s) => n + s.length / 2, 0) + stroke.length / 2 <= MAX_POINTS) strokes.push(stroke);
      } else if (value?.undo) strokes.splice(-Math.max(1, Math.min(50, value.undo | 0)));
      else if (value?.clear) strokes.length = 0;
      else if (value?.done) {
        if (!strokes.length) return 'Draw something first!';
        this.done.add(p.pid);
        this.onChange();
        return null;
      }
      return false;
    }
    if (this.phase === 'vote') {
      const e = this.entries.find((x) => x.id === value?.vote);
      if (!e) return null;
      if (e.pid === p.pid) return "You can't vote for your own sketch.";
      this.votes.set(p.pid, e.id);
      this.onChange();
    }
    return null;
  }

  onChange() {
    const active = this.room.connectedPlayers();
    if (!active.length) return;
    if (this.phase === 'draw' && active.every((p) => this.done.has(p.pid))) this.beginVote();
    else if (this.phase === 'vote' && active.every((p) => this.votes.has(p.pid))) this.showResult();
  }

  progress(set) {
    return this.room.players.map((p) => ({ name: p.name, color: this.room.colorOf(p), done: set.has(p.pid), connected: this.room.connected(p) }));
  }

  stage() {
    const s = { type: 'eye', kicker: this.kicker(), phase: this.phase, key: `${this.round}` };
    if (this.phase === 'look') return { ...s, creature: this.creature };
    if (this.phase === 'draw') return { ...s, progress: this.progress(this.done) }; // the creature is gone
    if (this.phase === 'vote') return { ...s, creature: this.creature, entries: this.entries.map(({ id, art }) => ({ id, art })), progress: this.progress(this.votes) };
    return { ...s, creature: this.creature, results: this.results };
  }

  playerView(p) {
    if (this.phase === 'draw') return { type: 'eye', done: this.done.has(p.pid), mine: this.mine.get(p.pid) || null };
    if (this.phase === 'vote') return { type: 'eye', own: this.entries.find((e) => e.pid === p.pid)?.id ?? null, voted: this.votes.get(p.pid) ?? null };
    return { type: 'eye' };
  }
}
