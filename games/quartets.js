'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('../public/quartets/core.js');

// The same category bank the solo page uses.
const BANK = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'solo', 'quartets', 'bank.json'), 'utf8'));
const PREPARED = core.prepare(BANK);

const ROUNDS = 3;
const ROUND_SEC = 240;
const REVEAL_SEC = 20;
const SOLVE = 100;          // for finding all four groups
const PER_SPARE = 25;       // for each mistake left unused
const PER_GROUP = 20;       // for each group found, if the puzzle isn't finished
const PLACE = [50, 30, 15]; // first, second and third to finish

module.exports = {
  id: 'quartets',
  name: 'Quartets',
  emoji: '🔗',
  accent: '#c77dff',
  tagline: 'Sixteen words, four hidden groups of four. Everyone races through the same board.',
  howTo: [
    'Each round is one board of 16 words, the same for everyone. They make four groups of four with something in common.',
    `Tap four words and press Submit. A right group locks in; a wrong one costs one of your ${core.MISTAKES} mistakes. "One away" means three of the four go together.`,
    'Groups run from plain (1 dot) to wordplay (4 dots). Watch for words that seem to fit two groups.',
    `Finishing scores ${SOLVE}, plus ${PER_SPARE} for each mistake left, plus ${PLACE.join('/')} for the first three to finish. Otherwise ${PER_GROUP} per group found.`,
    'You see how far everyone else has got, never which words they picked.',
  ],
  minPlayers: 2,
  maxPlayers: 12,
  create: (room) => new Quartets(room),
  BANK, PREPARED, // for tests
};

class Quartets {
  constructor(room) {
    this.room = room;
    this.round = 0;
  }

  kicker() { return `Round ${this.round + 1} of ${ROUNDS}`; }

  start() { this.beginRound(); }

  beginRound() {
    this.phase = 'play';
    this.puzzle = core.makePuzzle(PREPARED, core.rng(crypto.randomInt(2 ** 31)));
    this.boards = new Map(); // pid -> { found: [group], mistakes, tried: Set, solved, place, points, last }
    this.finishers = 0;
    this.room.setTimer(ROUND_SEC, () => this.reveal());
  }

  board(pid) {
    if (!this.boards.has(pid)) this.boards.set(pid, { found: [], mistakes: 0, tried: new Set(), solved: false, place: 0, points: 0, scored: false, last: null, n: 0 });
    return this.boards.get(pid);
  }

  out(b) { return !b.solved && b.mistakes >= core.MISTAKES; }
  done(b) { return b.solved || this.out(b); }

  score(p, b) {
    if (b.scored) return;
    b.scored = true;
    b.points = b.solved
      ? SOLVE + PER_SPARE * (core.MISTAKES - b.mistakes) + (PLACE[b.place - 1] || 0)
      : PER_GROUP * b.found.length;
    p.score += b.points;
  }

  input(p, value) {
    if (this.phase !== 'play') return null;
    const b = this.board(p.pid);
    if (this.done(b)) return null;
    const pick = Array.isArray(value?.pick) ? value.pick.map((w) => String(w)) : [];
    const onBoard = new Set(this.puzzle.tiles);
    const taken = new Set(b.found.flatMap((g) => this.puzzle.groups[g].words));
    if (pick.length !== core.SIZE || new Set(pick).size !== core.SIZE || pick.some((w) => !onBoard.has(w) || taken.has(w))) {
      return 'Pick four words that are still on the board.';
    }
    const key = core.pickKey(pick);
    if (b.tried.has(key)) return 'You already tried those four.';
    b.tried.add(key);
    const res = core.check(this.puzzle, pick);
    b.n += 1;
    if (res.group !== undefined) {
      b.found.push(res.group);
      b.last = { n: b.n, kind: 'hit' };
      if (b.found.length === core.SIZE) {
        b.solved = true;
        b.place = ++this.finishers;
        this.score(p, b);
      }
    } else {
      b.mistakes += 1;
      b.last = { n: b.n, kind: res.away ? 'away' : 'miss' };
      if (this.out(b)) this.score(p, b);
    }
    this.onChange();
    return null;
  }

  onChange() {
    const active = this.room.connectedPlayers();
    if (this.phase === 'play' && active.length && active.every((p) => this.done(this.board(p.pid)))) this.reveal();
  }

  reveal() {
    if (this.phase !== 'play') return;
    this.phase = 'reveal';
    for (const p of this.room.players) this.score(p, this.board(p.pid));
    this.room.setTimer(REVEAL_SEC, () => this.afterReveal());
  }

  afterReveal() {
    this.round += 1;
    if (this.round >= ROUNDS) this.room.finish();
    else this.beginRound();
  }

  advance() {
    if (this.phase === 'play') this.reveal();
    else this.afterReveal();
  }

  // Everyone's progress: the difficulty of each group found, in order, and mistakes made.
  // Never the words, so nobody can copy.
  racers() {
    return this.room.players.map((p) => {
      const b = this.board(p.pid);
      return {
        pid: p.pid, name: p.name, color: this.room.colorOf(p), connected: this.room.connected(p),
        found: b.found.map((g) => this.puzzle.groups[g].d), mistakes: b.mistakes,
        solved: b.solved, out: this.out(b), place: b.place, points: b.points,
      };
    });
  }

  group(g) { const x = this.puzzle.groups[g]; return { label: x.label, d: x.d, words: x.words }; }

  stage() {
    const s = { kicker: this.kicker(), round: this.round, max: core.MISTAKES, racers: this.racers() };
    if (this.phase === 'play') return { type: 'quartets', ...s };
    return { type: 'reveal', ...s, groups: this.puzzle.groups.map((_, g) => this.group(g)) };
  }

  playerView(p) {
    const b = this.board(p.pid);
    const taken = new Set(b.found.flatMap((g) => this.puzzle.groups[g].words));
    return {
      type: 'quartets', key: `qt-${this.round}`, kicker: this.kicker(), phase: this.phase,
      tiles: this.puzzle.tiles.filter((w) => !taken.has(w)),
      found: b.found.map((g) => this.group(g)),
      mistakes: b.mistakes, max: core.MISTAKES, last: b.last,
      solved: b.solved, out: this.out(b), place: b.place, points: b.points,
      groups: this.phase === 'reveal' ? this.puzzle.groups.map((_, g) => this.group(g)) : null,
    };
  }
}
