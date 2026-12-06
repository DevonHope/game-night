'use strict';
const { shuffle, cleanText } = require('../lib/util');
const PROMPTS = require('./content/punchline-prompts');

const ROUNDS = 3;
const ANSWER_SEC = 75;
const VOTE_SEC = 40;
const REVEAL_SEC = 15;
const MAX_LEN = 80;
const SWEEP_BONUS = 250;

module.exports = {
  id: 'punchline',
  name: 'Punchline',
  emoji: '🎤',
  accent: '#f2a3bd',
  tagline: 'Everyone answers the same silly prompt, then votes for the funniest.',
  howTo: [
    'Everyone answers the same prompt.',
    'Then vote for your favourite answer (not your own).',
    'Votes are worth more each round. Win every vote for a sweep bonus.',
  ],
  minPlayers: 3,
  maxPlayers: 10,
  create: (room) => new Punchline(room),
};

class Punchline {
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
    this.votes = new Map();
    this.entries = [];
    this.results = [];
    this.room.setTimer(ANSWER_SEC, () => this.beginVote());
  }

  beginVote() {
    this.entries = shuffle([...this.answers].map(([pid, text]) => ({ pid, text }))).map((e, i) => ({ ...e, id: 'e' + i }));
    if (this.entries.length < 2) return this.reveal();
    this.phase = 'vote';
    this.room.setTimer(VOTE_SEC, () => this.reveal());
  }

  reveal() {
    this.phase = 'reveal';
    const perVote = 100 * (this.round + 1);
    const cast = this.votes.size;
    this.results = this.entries.map((e) => {
      const voters = [...this.votes].filter(([, id]) => id === e.id).map(([pid]) => pid);
      let points = voters.length * perVote;
      const sweep = cast >= 2 && voters.length === cast;
      if (sweep) points += SWEEP_BONUS;
      const author = this.room.player(e.pid);
      if (author) author.score += points;
      return { ...e, voters, points, sweep };
    }).sort((a, b) => b.voters.length - a.voters.length);
    this.room.setTimer(REVEAL_SEC, () => this.afterReveal());
  }

  afterReveal() {
    this.round += 1;
    if (this.round >= this.prompts.length) this.room.finish();
    else this.beginAnswer();
  }

  advance() {
    if (this.phase === 'answer') this.beginVote();
    else if (this.phase === 'vote') this.reveal();
    else this.afterReveal();
  }

  input(p, value) {
    if (this.phase === 'answer') {
      const text = cleanText(value, MAX_LEN);
      if (!text) return 'Type an answer first.';
      this.answers.set(p.pid, text);
    } else if (this.phase === 'vote') {
      const e = this.entries.find((x) => x.id === value);
      if (!e) return null;
      if (e.pid === p.pid) return "You can't vote for your own answer.";
      this.votes.set(p.pid, e.id);
    }
    this.onChange();
    return null;
  }

  onChange() {
    const active = this.room.connectedPlayers();
    if (!active.length) return;
    if (this.phase === 'answer' && active.every((p) => this.answers.has(p.pid))) this.beginVote();
    else if (this.phase === 'vote' && active.every((p) => this.votes.has(p.pid))) this.reveal();
  }

  progress(done) {
    return this.room.players.map((p) => ({ name: p.name, color: this.room.colorOf(p), done: done(p), connected: this.room.connected(p) }));
  }

  stage() {
    const base = { kicker: this.kicker(), title: this.prompt };
    if (this.phase === 'answer') {
      return { type: 'prompt', ...base, hint: 'Waiting for answers…', progress: this.progress((p) => this.answers.has(p.pid)) };
    }
    if (this.phase === 'vote') {
      return {
        type: 'options', ...base, hint: 'Voting on the funniest…',
        options: this.entries.map((e) => ({ label: e.text })),
        progress: this.progress((p) => this.votes.has(p.pid)),
      };
    }
    return {
      type: 'reveal', ...base,
      empty: 'Not enough answers to vote on this round.',
      items: this.results.map((r, i) => ({
        label: r.text,
        by: this.room.name(r.pid),
        voters: r.voters.map((pid) => this.room.name(pid)),
        points: r.points,
        note: r.sweep ? 'Clean sweep!' : '',
        highlight: i === 0 && r.voters.length > 0,
      })),
    };
  }

  playerView(p) {
    if (this.phase === 'answer') {
      if (this.answers.has(p.pid)) {
        return { type: 'wait', title: 'Answer locked in', body: 'Waiting for everyone else…', quote: this.answers.get(p.pid) };
      }
      return { type: 'text', kicker: this.kicker(), title: this.prompt, max: MAX_LEN, placeholder: 'Your answer', submit: 'Send' };
    }
    if (this.phase === 'vote') {
      if (this.votes.has(p.pid)) return { type: 'wait', title: 'Vote counted', body: 'Waiting for the others…' };
      return {
        type: 'choice', kicker: this.kicker(), title: 'Which answer is funniest?', sub: this.prompt,
        choices: this.entries.map((e) => ({ id: e.id, label: e.text, disabled: e.pid === p.pid, note: e.pid === p.pid ? 'yours' : '' })),
      };
    }
    const mine = this.results.find((r) => r.pid === p.pid);
    if (!mine) return { type: 'wait', title: 'Round over', body: 'Here is how everyone voted.' };
    const n = mine.voters.length;
    return {
      type: 'wait', title: mine.points ? `+${mine.points}` : 'No votes this time',
      body: `${n} vote${n === 1 ? '' : 's'} for your answer${mine.sweep ? ' — clean sweep!' : '.'}`, quote: mine.text,
    };
  }
}
