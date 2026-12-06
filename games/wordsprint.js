'use strict';
const fs = require('fs');
const path = require('path');
const { shuffle } = require('../lib/util');
const core = require('../public/wordsprint/core.js');

// The same lists the solo page uses (built by tools/words/build.py).
const WORDS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'solo', 'wordsprint', 'words.json'), 'utf8'));
const ANSWERS = core.unpack(WORDS.answers);
const GUESSES = new Set(core.unpack(WORDS.guesses));

const ROUNDS = 3;
const ROUND_SEC = 180;
const REVEAL_SEC = 20;
const SOLVE = 100;         // for finding the word at all
const PER_SPARE_TRY = 20;  // for each of the 6 tries left unused
const PLACE = [50, 30, 15]; // first, second and third to find it

module.exports = {
  id: 'wordsprint',
  name: 'Word Sprint',
  emoji: '🏁',
  accent: '#86cfc3',
  tagline: 'Everyone hunts the same five-letter word. Fewest guesses and fastest finds win.',
  howTo: [
    `Each round has one secret five-letter word, the same for everyone. You get ${core.TRIES} guesses.`,
    'After each guess the tiles show: teal = right letter, right spot; striped amber = in the word, another spot; dark = not in it.',
    `Finding it scores ${SOLVE}, plus ${PER_SPARE_TRY} for every guess you didn't need, plus ${PLACE.join('/')} for the first three to finish.`,
    'You see everyone else\'s tiles as they go, but never their letters.',
  ],
  minPlayers: 2,
  maxPlayers: 12,
  create: (room) => new WordSprint(room),
  ANSWERS, GUESSES, // for tests
};

class WordSprint {
  constructor(room) {
    this.room = room;
    this.words = shuffle(ANSWERS).slice(0, ROUNDS);
    this.round = 0;
  }

  kicker() { return `Round ${this.round + 1} of ${ROUNDS}`; }

  start() { this.beginRound(); }

  beginRound() {
    this.phase = 'play';
    this.answer = this.words[this.round];
    this.boards = new Map(); // pid -> { rows: [{ word, marks }], solved, place, points }
    this.finishers = 0;
    this.room.setTimer(ROUND_SEC, () => this.reveal());
  }

  board(pid) {
    if (!this.boards.has(pid)) this.boards.set(pid, { rows: [], solved: false, place: 0, points: 0 });
    return this.boards.get(pid);
  }

  done(b) { return b.solved || b.rows.length >= core.TRIES; }

  input(p, value) {
    if (this.phase !== 'play') return null;
    const b = this.board(p.pid);
    if (this.done(b)) return null;
    const word = String(value?.guess || '').toLowerCase();
    if (!/^[a-z]{5}$/.test(word)) return 'Guesses are five letters.';
    if (!GUESSES.has(word)) return `${word.toUpperCase()} isn't in the word list.`;
    const marks = core.mark(word, this.answer);
    b.rows.push({ word, marks });
    if (word === this.answer) {
      b.solved = true;
      b.place = ++this.finishers;
      b.points = SOLVE + PER_SPARE_TRY * (core.TRIES - b.rows.length) + (PLACE[b.place - 1] || 0);
      p.score += b.points;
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

  // Everyone's progress. While a round runs only the colours show; the letters come out
  // with the answer.
  racers(withLetters) {
    return this.room.players.map((p) => {
      const b = this.board(p.pid);
      return {
        pid: p.pid, name: p.name, color: this.room.colorOf(p), connected: this.room.connected(p),
        rows: b.rows.map((r) => (withLetters ? r : { marks: r.marks })),
        solved: b.solved, out: !b.solved && b.rows.length >= core.TRIES, place: b.place, points: b.points,
      };
    });
  }

  stage() {
    if (this.phase === 'play') return { type: 'sprint', kicker: this.kicker(), round: this.round, racers: this.racers(false) };
    return { type: 'reveal', kicker: this.kicker(), round: this.round, answer: this.answer, racers: this.racers(true) };
  }

  playerView(p) {
    const b = this.board(p.pid);
    return {
      type: 'sprint', key: `ws-${this.round}`, kicker: this.kicker(), phase: this.phase, tries: core.TRIES,
      rows: b.rows, keys: core.keyMarks(b.rows), solved: b.solved, out: !b.solved && b.rows.length >= core.TRIES,
      place: b.place, points: b.points,
      answer: this.phase === 'reveal' ? this.answer : null,
    };
  }
}
