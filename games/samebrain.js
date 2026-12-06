'use strict';
const { shuffle, cleanText, normalize } = require('../lib/util');
const PROMPTS = require('./content/samebrain-prompts');

const ROUNDS = 5;
const ANSWER_SEC = 35;
const REVEAL_SEC = 14;
const MAX_LEN = 30;
const PER_MATCH = 100;
const BIGGEST_BONUS = 100;

module.exports = {
  id: 'samebrain',
  name: 'Same Brain',
  emoji: '🧠',
  accent: '#9ed8b6',
  tagline: 'Think like the crowd. Score by giving the same answer as everyone else.',
  howTo: [
    'A prompt like "Name a pizza topping" appears.',
    'Answer what you think most people will say.',
    `+${PER_MATCH} for each player who matches you, plus a bonus for the biggest group.`,
  ],
  minPlayers: 3,
  maxPlayers: 12,
  create: (room) => new SameBrain(room),
};

class SameBrain {
  constructor(room) {
    this.room = room;
    this.prompts = shuffle(PROMPTS).slice(0, ROUNDS);
    this.round = 0;
  }

  kicker() { return `Round ${this.round + 1} of ${this.prompts.length}`; }

  start() { this.beginAnswer(); }

  beginAnswer() {
    this.phase = 'answer';
    this.prompt = this.prompts[this.round];
    this.answers = new Map();
    this.room.setTimer(ANSWER_SEC, () => this.reveal());
  }

  reveal() {
    this.phase = 'reveal';
    const groups = new Map();
    for (const [pid, text] of this.answers) {
      const key = normalize(text) || text.toLowerCase();
      if (!groups.has(key)) groups.set(key, { spellings: new Map(), pids: [] });
      const g = groups.get(key);
      g.pids.push(pid);
      g.spellings.set(text, (g.spellings.get(text) || 0) + 1);
    }
    const list = [...groups.values()].map((g) => ({
      label: [...g.spellings].sort((a, b) => b[1] - a[1])[0][0],
      pids: g.pids,
    })).sort((a, b) => b.pids.length - a.pids.length);
    const top = list[0]?.pids.length || 0;
    const biggest = top >= 2 && list.filter((g) => g.pids.length === top).length === 1 ? list[0] : null;
    this.gained = new Map();
    for (const g of list) {
      g.points = PER_MATCH * (g.pids.length - 1) + (g === biggest ? BIGGEST_BONUS : 0);
      g.biggest = g === biggest;
      for (const pid of g.pids) {
        const p = this.room.player(pid);
        if (p) p.score += g.points;
        this.gained.set(pid, g);
      }
    }
    this.groups = list;
    this.room.setTimer(REVEAL_SEC, () => this.afterReveal());
  }

  afterReveal() {
    this.round += 1;
    if (this.round >= this.prompts.length) this.room.finish();
    else this.beginAnswer();
  }

  advance() {
    if (this.phase === 'answer') this.reveal();
    else this.afterReveal();
  }

  input(p, value) {
    if (this.phase !== 'answer') return null;
    const text = cleanText(value, MAX_LEN);
    if (!text) return 'Type an answer first.';
    this.answers.set(p.pid, text);
    this.onChange();
    return null;
  }

  onChange() {
    const active = this.room.connectedPlayers();
    if (this.phase === 'answer' && active.length && active.every((p) => this.answers.has(p.pid))) this.reveal();
  }

  stage() {
    const base = { kicker: this.kicker(), title: this.prompt };
    if (this.phase === 'answer') {
      return {
        type: 'prompt', ...base, hint: 'Waiting for answers…',
        progress: this.room.players.map((p) => ({ name: p.name, color: this.room.colorOf(p), done: this.answers.has(p.pid), connected: this.room.connected(p) })),
      };
    }
    return {
      type: 'reveal', ...base, empty: 'Nobody answered this round.',
      items: this.groups.map((g) => ({
        label: g.label,
        voters: g.pids.map((pid) => this.room.name(pid)),
        votersLabel: g.pids.length > 1 ? 'same brain' : 'all alone',
        points: g.points,
        note: g.biggest ? 'Biggest group!' : '',
        highlight: g.biggest,
      })),
    };
  }

  playerView(p) {
    if (this.phase === 'answer') {
      if (this.answers.has(p.pid)) return { type: 'wait', title: 'Locked in', body: 'Did everyone think the same thing?', quote: this.answers.get(p.pid) };
      return { type: 'text', kicker: this.kicker(), title: this.prompt, sub: 'Say what most people will say', max: MAX_LEN, placeholder: 'Your answer', submit: 'Send' };
    }
    const g = this.gained.get(p.pid);
    if (!g) return { type: 'wait', title: 'Round over', body: 'You didn\'t answer this round.' };
    const others = g.pids.filter((x) => x !== p.pid).map((x) => this.room.name(x));
    return {
      type: 'wait', title: g.points ? `+${g.points}` : 'All alone!',
      body: others.length ? `Same brain as ${others.join(', ')}${g.biggest ? ' — biggest group!' : '.'}` : 'Nobody else said that.',
      quote: this.answers.get(p.pid),
    };
  }
}
