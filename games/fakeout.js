'use strict';
const { shuffle, cleanText, normalize } = require('../lib/util');
const WORDS = require('./content/fakeout-words');

const ROUNDS = 4;
const WRITE_SEC = 75;
const GUESS_SEC = 40;
const REVEAL_SEC = 18;
const MAX_LEN = 100;
const TRUTH_POINTS = 1000;
const FOOL_POINTS = 500;

module.exports = {
  id: 'fakeout',
  name: 'Fakeout',
  emoji: '🕵️',
  accent: '#4cc9f0',
  tagline: 'Invent fake meanings for real weird words. Spot the truth, fool your friends.',
  howTo: [
    'A real but obscure word appears.',
    'Write a believable fake meaning for it.',
    'Then find the real meaning among everyone\'s fakes.',
    `+${TRUTH_POINTS} for finding the truth, +${FOOL_POINTS} for each friend you fool. Last round is worth double.`,
  ],
  minPlayers: 2,
  maxPlayers: 10,
  create: (room) => new Fakeout(room),
};

class Fakeout {
  constructor(room) {
    this.room = room;
    this.items = shuffle(WORDS).slice(0, ROUNDS);
    this.round = 0;
  }

  get last() { return this.round === this.items.length - 1; }
  kicker() { return `Round ${this.round + 1} of ${this.items.length}${this.last ? ' · Double points!' : ''}`; }

  start() { this.beginWrite(); }

  beginWrite() {
    this.phase = 'write';
    this.item = this.items[this.round];
    this.fakes = new Map();
    this.guesses = new Map();
    this.options = [];
    this.room.setTimer(WRITE_SEC, () => this.beginGuess());
  }

  beginGuess() {
    const groups = new Map();
    for (const [pid, text] of this.fakes) {
      const key = normalize(text);
      if (!groups.has(key)) groups.set(key, { text, authors: [] });
      groups.get(key).authors.push(pid);
    }
    this.options = shuffle([{ text: this.item.def, authors: [], truth: true }, ...groups.values()])
      .map((o, i) => ({ truth: false, ...o, id: 'o' + i }));
    if (this.options.length < 2) return this.reveal();
    this.phase = 'guess';
    this.room.setTimer(GUESS_SEC, () => this.reveal());
  }

  reveal() {
    this.phase = 'reveal';
    const mult = this.last ? 2 : 1;
    this.gained = new Map();
    const add = (pid, pts) => {
      const p = this.room.player(pid);
      if (p) p.score += pts * mult;
      this.gained.set(pid, (this.gained.get(pid) || 0) + pts * mult);
    };
    for (const [pid, id] of this.guesses) {
      const o = this.options.find((x) => x.id === id);
      if (o.truth) add(pid, TRUTH_POINTS);
      else for (const a of o.authors) add(a, FOOL_POINTS);
    }
    const pickers = (o) => [...this.guesses].filter(([, id]) => id === o.id).map(([pid]) => pid);
    const fakes = this.options.filter((o) => !o.truth).map((o) => ({ ...o, pickers: pickers(o) }))
      .sort((a, b) => a.pickers.length - b.pickers.length);
    const truth = this.options.find((o) => o.truth) || { text: this.item.def, truth: true };
    this.results = [...fakes, { ...truth, pickers: truth.id ? pickers(truth) : [] }];
    this.room.setTimer(REVEAL_SEC, () => this.afterReveal());
  }

  afterReveal() {
    this.round += 1;
    if (this.round >= this.items.length) this.room.finish();
    else this.beginWrite();
  }

  advance() {
    if (this.phase === 'write') this.beginGuess();
    else if (this.phase === 'guess') this.reveal();
    else this.afterReveal();
  }

  input(p, value) {
    if (this.phase === 'write') {
      const text = cleanText(value, MAX_LEN);
      if (!text) return 'Write a fake meaning first.';
      if (normalize(text) === normalize(this.item.def)) {
        return 'Whoa, that\'s the real meaning! Write a fake one instead.';
      }
      this.fakes.set(p.pid, text);
    } else if (this.phase === 'guess') {
      const o = this.options.find((x) => x.id === value);
      if (!o) return null;
      if (o.authors.includes(p.pid)) return "That's your own fake!";
      this.guesses.set(p.pid, o.id);
    }
    this.onChange();
    return null;
  }

  onChange() {
    const active = this.room.connectedPlayers();
    if (!active.length) return;
    if (this.phase === 'write' && active.every((p) => this.fakes.has(p.pid))) this.beginGuess();
    else if (this.phase === 'guess' && active.every((p) => this.guesses.has(p.pid))) this.reveal();
  }

  progress(done) {
    return this.room.players.map((p) => ({ name: p.name, color: this.room.colorOf(p), done: done(p), connected: this.room.connected(p) }));
  }

  stage() {
    const base = { kicker: this.kicker(), title: this.item.word };
    if (this.phase === 'write') {
      return { type: 'prompt', ...base, hint: 'Everyone is writing a fake meaning…', progress: this.progress((p) => this.fakes.has(p.pid)) };
    }
    if (this.phase === 'guess') {
      return {
        type: 'options', ...base, hint: 'Guessing the real meaning…',
        options: this.options.map((o) => ({ label: o.text })),
        progress: this.progress((p) => this.guesses.has(p.pid)),
      };
    }
    return {
      type: 'reveal', ...base,
      items: this.results.map((r) => ({
        label: r.text,
        by: r.truth ? 'THE TRUTH' : r.authors.map((a) => this.room.name(a)).join(' & '),
        voters: r.pickers.map((pid) => this.room.name(pid)),
        votersLabel: r.truth ? 'found it' : 'fooled',
        highlight: r.truth,
      })),
    };
  }

  playerView(p) {
    if (this.phase === 'write') {
      if (this.fakes.has(p.pid)) return { type: 'wait', title: 'Fake submitted', body: 'Waiting for the other liars…', quote: this.fakes.get(p.pid) };
      return {
        type: 'text', kicker: this.kicker(), title: this.item.word, sub: 'Write a believable fake meaning',
        max: MAX_LEN, placeholder: 'It means…', submit: 'Submit fake',
      };
    }
    if (this.phase === 'guess') {
      if (this.guesses.has(p.pid)) return { type: 'wait', title: 'Locked in', body: 'Fingers crossed…' };
      return {
        type: 'choice', kicker: this.kicker(), title: this.item.word, sub: 'Pick the REAL meaning',
        choices: this.options.map((o) => ({
          id: o.id, label: o.text, disabled: o.authors.includes(p.pid), note: o.authors.includes(p.pid) ? 'your fake' : '',
        })),
      };
    }
    const id = this.guesses.get(p.pid);
    const picked = this.options.find((o) => o.id === id);
    const gained = this.gained.get(p.pid) || 0;
    let body = 'You didn\'t guess this round.';
    if (picked?.truth) body = 'You found the real meaning!';
    else if (picked) body = `You fell for ${picked.authors.map((a) => this.room.name(a)).join(' & ')}'s fake.`;
    return { type: 'wait', title: gained ? `+${gained}` : 'Round over', body, quote: `${this.item.word}: ${this.item.def}` };
  }
}
