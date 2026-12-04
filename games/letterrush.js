'use strict';
const { shuffle, cleanText, normalize } = require('../lib/util');

const ROUNDS = 3;
const PER_ROUND = 5;
const ANSWER_SEC = 90;
const REVEAL_SEC = 25;
const MAX_LEN = 30;
const UNIQUE = 100;
const SHARED = 50;
const LETTERS = 'ABCDEFGHIJKLMNOPRSTW'.split('');
const CATEGORIES = [
  'A fruit', 'A vegetable', 'An animal', 'A country', 'A city', 'A boy\'s name', 'A girl\'s name', 'A colour',
  'Something in a kitchen', 'A sport', 'A TV show', 'A movie', 'A band or singer', 'A food you\'d order at a restaurant',
  'A job', 'Something cold', 'Something in a school', 'A brand', 'A body part', 'Something you wear',
  'A thing that flies', 'A drink', 'A dessert', 'A board or card game', 'A hobby', 'An insect', 'A bird',
  'A famous person', 'Something in the ocean', 'A word ending in -ing', 'Something you\'d find in a garage',
  'A car brand or model', 'A musical instrument', 'Something soft', 'A cartoon character', 'A superhero or villain',
  'Something at a birthday party', 'A tool', 'A breakfast food', 'A pizza topping', 'Something green',
  'A reason to be late', 'A thing in a park', 'Something you plug in', 'A holiday destination', 'A snack',
  'Something with wheels', 'A type of shoe', 'A video game', 'Something in a bathroom', 'A spice or herb',
  'A pet name', 'A school subject', 'Something round', 'Something you shout', 'A weather word',
];

module.exports = {
  id: 'letterrush',
  name: 'Letter Rush',
  emoji: '🔤',
  accent: '#ffb703',
  tagline: 'One letter, five categories, one clock. Fill them in before time runs out.',
  howTo: [
    'Each round picks a letter and five categories.',
    'Fill in an answer for each category that starts with the letter.',
    `Unique answers score ${UNIQUE}, answers someone else also gave score ${SHARED}.`,
  ],
  minPlayers: 2,
  maxPlayers: 12,
  create: (room) => new LetterRush(room),
};

// First letter that counts: ignores case, accents, punctuation and a leading "the/a/an".
function firstLetter(text) {
  const key = normalize(text);
  return key ? key[0] : '';
}

class LetterRush {
  constructor(room) {
    this.room = room;
    this.letters = shuffle(LETTERS).slice(0, ROUNDS);
    this.pool = shuffle(CATEGORIES);
    this.round = 0;
  }

  kicker() { return `Round ${this.round + 1} of ${ROUNDS}`; }

  start() { this.beginRound(); }

  beginRound() {
    this.phase = 'answer';
    this.letter = this.letters[this.round];
    this.cats = this.pool.slice(this.round * PER_ROUND, (this.round + 1) * PER_ROUND);
    this.answers = new Map();
    this.done = new Set();
    this.room.setTimer(ANSWER_SEC, () => this.score());
  }

  score() {
    this.phase = 'reveal';
    const L = this.letter.toLowerCase();
    this.gained = new Map();
    this.rows = this.cats.map((label, i) => {
      const entries = [...this.answers].map(([pid, list]) => ({ pid, text: list[i] || '' })).filter((e) => e.text);
      const counts = new Map();
      for (const e of entries) {
        e.valid = firstLetter(e.text) === L;
        e.key = normalize(e.text);
        if (e.valid) counts.set(e.key, (counts.get(e.key) || 0) + 1);
      }
      const cells = entries.map((e) => {
        const points = !e.valid ? 0 : counts.get(e.key) > 1 ? SHARED : UNIQUE;
        const p = this.room.player(e.pid);
        if (p) p.score += points;
        this.gained.set(e.pid, (this.gained.get(e.pid) || 0) + points);
        return { name: this.room.name(e.pid), color: p ? this.room.colorOf(p) : null, text: e.text, points, valid: e.valid };
      }).sort((a, b) => b.points - a.points);
      return { label, cells };
    });
    this.room.setTimer(REVEAL_SEC, () => this.afterReveal());
  }

  afterReveal() {
    this.round += 1;
    if (this.round >= ROUNDS) this.room.finish();
    else this.beginRound();
  }

  advance() {
    if (this.phase === 'answer') this.score();
    else this.afterReveal();
  }

  input(p, value) {
    if (this.phase !== 'answer') return null;
    const list = this.cats.map((_, i) => cleanText(value?.values?.[`c${i}`], MAX_LEN));
    this.answers.set(p.pid, list);
    if (!value?.draft) this.done.add(p.pid);
    this.onChange();
    return null;
  }

  onChange() {
    const active = this.room.connectedPlayers();
    if (this.phase === 'answer' && active.length && active.every((p) => this.done.has(p.pid))) this.score();
  }

  stage() {
    if (this.phase === 'answer') {
      return {
        type: 'prompt', kicker: this.kicker(), title: `Letter ${this.letter}`,
        hint: this.cats.join(' · '),
        progress: this.room.players.map((p) => ({ name: p.name, color: this.room.colorOf(p), done: this.done.has(p.pid), connected: this.room.connected(p) })),
      };
    }
    return { type: 'answers', kicker: this.kicker(), title: `Letter ${this.letter}`, rows: this.rows };
  }

  playerView(p) {
    if (this.phase === 'answer') {
      if (this.done.has(p.pid)) return { type: 'wait', title: 'Done!', body: 'Waiting for the others (or the clock)…' };
      return {
        type: 'form', key: `lr-${this.round}`, kicker: this.kicker(), title: `Letter ${this.letter}`,
        sub: `Every answer must start with ${this.letter}. Whatever you've typed counts when time runs out.`,
        fields: this.cats.map((label, i) => ({ name: `c${i}`, label, max: MAX_LEN, placeholder: `${this.letter}…`, short: true })),
        submit: 'I\'m done', draft: true,
      };
    }
    const g = this.gained.get(p.pid) || 0;
    return { type: 'wait', title: g ? `+${g}` : 'No points this round', body: `Unique answers score ${UNIQUE}, shared ones ${SHARED}.` };
  }
}
