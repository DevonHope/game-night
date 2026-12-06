'use strict';
const { shuffle, cleanText } = require('../lib/util');

const WRITE_SEC = 150;
const VOTE_SEC = 35;
const REVEAL_SEC = 12;
const MAX_LEN = 90;
const SPOT_POINTS = 500;
const FOOL_POINTS = 250;

module.exports = {
  id: 'truths',
  name: 'Two Truths & a Lie',
  emoji: '🤥',
  accent: '#e8a0dc',
  tagline: 'Tell two truths and one lie about yourself. Can your friends spot the fib?',
  howTo: [
    'Everyone writes three statements about themselves: two true, one made up.',
    'Then each player\'s three are shown in turn and everyone votes on the lie.',
    `+${SPOT_POINTS} for spotting a lie, +${FOOL_POINTS} for each friend your lie fools.`,
  ],
  minPlayers: 3,
  maxPlayers: 10,
  create: (room) => new Truths(room),
};

class Truths {
  constructor(room) {
    this.room = room;
    this.drafts = new Map();
    this.sets = new Map();
  }

  start() {
    this.phase = 'write';
    this.room.setTimer(WRITE_SEC, () => this.closeWriting());
  }

  parse(values) {
    const st = ['s1', 's2', 's3'].map((k) => cleanText(values?.[k], MAX_LEN));
    const lie = ['1', '2', '3'].indexOf(String(values?.lie));
    return { st, lie };
  }

  closeWriting() {
    // Anyone who filled everything in but didn't press the button still plays.
    for (const [pid, d] of this.drafts) {
      if (!this.sets.has(pid) && d.st.every(Boolean) && d.lie >= 0) this.sets.set(pid, d);
    }
    this.order = shuffle([...this.sets.keys()]);
    this.turn = -1;
    this.nextSubject();
  }

  nextSubject() {
    this.turn += 1;
    if (this.turn >= this.order.length) return this.room.finish();
    this.subject = this.order[this.turn];
    this.perm = shuffle([0, 1, 2]); // shown position -> original statement
    this.votes = new Map();
    this.phase = 'vote';
    this.room.setTimer(VOTE_SEC, () => this.reveal());
    return null;
  }

  shown() {
    const set = this.sets.get(this.subject);
    return this.perm.map((i) => set.st[i]);
  }

  lieAt() { return this.perm.indexOf(this.sets.get(this.subject).lie); }

  reveal() {
    this.phase = 'reveal';
    const lie = this.lieAt();
    this.gained = new Map();
    const add = (pid, pts) => {
      const p = this.room.player(pid);
      if (p) p.score += pts;
      this.gained.set(pid, (this.gained.get(pid) || 0) + pts);
    };
    for (const [pid, pick] of this.votes) {
      if (pick === lie) add(pid, SPOT_POINTS);
      else add(this.subject, FOOL_POINTS);
    }
    this.room.setTimer(REVEAL_SEC, () => this.nextSubject());
  }

  advance() {
    if (this.phase === 'write') this.closeWriting();
    else if (this.phase === 'vote') this.reveal();
    else this.nextSubject();
  }

  input(p, value) {
    if (this.phase === 'write') {
      const d = this.parse(value?.values);
      if (value?.draft) { this.drafts.set(p.pid, d); return null; }
      if (d.st.some((x) => !x)) return 'Fill in all three statements.';
      if (d.lie < 0) return 'Pick which one is the lie.';
      this.sets.set(p.pid, d);
    } else if (this.phase === 'vote') {
      if (p.pid === this.subject) return 'These are your own statements!';
      const pick = Number(value);
      if (![0, 1, 2].includes(pick)) return null;
      this.votes.set(p.pid, pick);
    }
    this.onChange();
    return null;
  }

  voters() { return this.room.connectedPlayers().filter((p) => p.pid !== this.subject); }

  onChange() {
    const active = this.room.connectedPlayers();
    if (!active.length) return;
    if (this.phase === 'write' && active.every((p) => this.sets.has(p.pid))) this.closeWriting();
    else if (this.phase === 'vote' && this.voters().every((p) => this.votes.has(p.pid))) this.reveal();
  }

  progress(players, done) {
    return players.map((p) => ({ name: p.name, color: this.room.colorOf(p), done: done(p), connected: this.room.connected(p) }));
  }

  kicker() { return `${this.turn + 1} of ${this.order.length}`; }

  stage() {
    if (this.phase === 'write') {
      return {
        type: 'prompt', kicker: 'Get writing', title: 'Two truths and a lie',
        hint: 'Everyone is writing three statements about themselves…',
        progress: this.progress(this.room.players, (p) => this.sets.has(p.pid)),
      };
    }
    const name = this.room.name(this.subject);
    if (this.phase === 'vote') {
      return {
        type: 'options', kicker: this.kicker(), title: `${name}'s statements`, hint: 'Which one is the lie?',
        options: this.shown().map((label) => ({ label })),
        progress: this.progress(this.room.players.filter((p) => p.pid !== this.subject), (p) => this.votes.has(p.pid)),
      };
    }
    const lie = this.lieAt();
    return {
      type: 'reveal', kicker: this.kicker(), title: `${name}'s lie was…`,
      items: this.shown().map((label, i) => ({
        label,
        by: i === lie ? 'THE LIE' : 'true',
        voters: [...this.votes].filter(([, v]) => v === i).map(([pid]) => this.room.name(pid)),
        votersLabel: 'picked by',
        highlight: i === lie,
      })),
    };
  }

  playerView(p) {
    if (this.phase === 'write') {
      if (this.sets.has(p.pid)) return { type: 'wait', title: 'Locked in', body: 'Waiting for everyone else to finish fibbing…' };
      return {
        type: 'form', key: 'truths', kicker: 'About you', title: 'Two truths and a lie',
        sub: 'Make the lie believable and the truths surprising.',
        fields: [1, 2, 3].map((n) => ({ name: `s${n}`, label: `Statement ${n}`, max: MAX_LEN, placeholder: n === 1 ? 'I once…' : '' })),
        pick: { name: 'lie', label: 'Which one is the lie?', options: ['1', '2', '3'].map((v) => ({ value: v, label: `#${v}` })) },
        submit: 'Lock it in', draft: true,
      };
    }
    if (this.phase === 'vote') {
      if (p.pid === this.subject) return { type: 'wait', title: 'Your turn in the hot seat', body: 'Everyone is deciding which one is your lie. Keep a straight face!' };
      if (this.votes.has(p.pid)) return { type: 'wait', title: 'Vote in', body: 'Waiting for the others…' };
      return {
        type: 'choice', kicker: `${this.room.name(this.subject)}'s statements`, title: 'Which one is the lie?',
        choices: this.shown().map((label, i) => ({ id: i, label })),
      };
    }
    const gained = this.gained.get(p.pid) || 0;
    if (p.pid === this.subject) {
      return { type: 'wait', title: gained ? `+${gained}` : 'They saw through you!', body: gained ? 'Your lie fooled some of them.' : 'Nobody fell for it.' };
    }
    const pick = this.votes.get(p.pid);
    return {
      type: 'wait', title: gained ? `+${gained}` : (pick == null ? 'Missed it' : 'Fooled!'),
      body: pick == null ? 'You didn\'t vote this time.' : gained ? 'You spotted the lie.' : 'That one was actually true.',
    };
  }
}
