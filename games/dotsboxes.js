'use strict';
const crypto = require('crypto');
const { shuffle } = require('../lib/util');

const TURN_SEC = 30;
const BOX_POINTS = 100;

module.exports = {
  id: 'dotsboxes',
  name: 'Dots & Boxes',
  emoji: '🔲',
  accent: '#4cc9f0',
  tagline: 'The classic pen-and-paper game. Close a box to claim it and go again.',
  howTo: [
    'Take turns joining two neighbouring dots with a line.',
    'Draw the fourth side of a box and it\'s yours, and you go again.',
    'When every box is claimed, the most boxes wins. Don\'t hand out the third side!',
  ],
  minPlayers: 2,
  maxPlayers: 6,
  create: (room) => new DotsBoxes(room),
};

class DotsBoxes {
  constructor(room) {
    this.room = room;
    this.seats = shuffle(room.players.map((p) => p.pid));
    const n = this.seats.length;
    this.n = n <= 2 ? 4 : n <= 4 ? 5 : 6; // boxes per side
    this.h = Array.from({ length: this.n + 1 }, () => Array(this.n).fill(null)); // horizontal edges
    this.v = Array.from({ length: this.n }, () => Array(this.n + 1).fill(null)); // vertical edges
    this.boxes = Array.from({ length: this.n }, () => Array(this.n).fill(null));
    this.boxCount = new Map(this.seats.map((pid) => [pid, 0]));
    this.lastEdge = null;
  }

  start() {
    this.turn = this.seats[0];
    this.room.setTimer(TURN_SEC, () => this.timeout());
  }

  parseEdge(id) {
    const m = /^([hv])-(\d+)-(\d+)$/.exec(String(id));
    if (!m) return null;
    const [, kind, r, c] = [m[0], m[1], Number(m[2]), Number(m[3])];
    const grid = kind === 'h' ? this.h : this.v;
    if (!grid[r] || c >= grid[r].length) return null;
    return { kind, r, c, grid };
  }

  freeEdges() {
    const out = [];
    this.h.forEach((row, r) => row.forEach((o, c) => { if (!o) out.push(`h-${r}-${c}`); }));
    this.v.forEach((row, r) => row.forEach((o, c) => { if (!o) out.push(`v-${r}-${c}`); }));
    return out;
  }

  closed(r, c) {
    return r >= 0 && c >= 0 && r < this.n && c < this.n && this.h[r][c] && this.h[r + 1][c] && this.v[r][c] && this.v[r][c + 1];
  }

  draw(pid, id) {
    const e = this.parseEdge(id);
    if (!e || e.grid[e.r][e.c]) return 'That line is already drawn.';
    e.grid[e.r][e.c] = pid;
    this.lastEdge = id;
    const around = e.kind === 'h' ? [[e.r - 1, e.c], [e.r, e.c]] : [[e.r, e.c - 1], [e.r, e.c]];
    let scored = 0;
    for (const [r, c] of around) {
      if (this.closed(r, c) && !this.boxes[r][c]) {
        this.boxes[r][c] = pid;
        scored += 1;
      }
    }
    if (scored) {
      this.boxCount.set(pid, this.boxCount.get(pid) + scored);
      const p = this.room.player(pid);
      if (p) p.score += scored * BOX_POINTS;
    }
    if (!this.freeEdges().length) return this.end();
    if (!scored) this.turn = this.seats[(this.seats.indexOf(pid) + 1) % this.seats.length];
    this.room.setTimer(TURN_SEC, () => this.timeout());
    return null;
  }

  end() {
    const best = Math.max(...this.boxCount.values());
    const winners = this.seats.filter((pid) => this.boxCount.get(pid) === best).map((pid) => this.room.name(pid));
    this.room.finish({
      banner: winners.length > 1 ? `Tie: ${winners.join(' & ')}` : `${winners[0]} wins!`,
      reason: `${best} box${best === 1 ? '' : 'es'}.`,
      dots: this.dotsInfo(),
    });
    return null;
  }

  timeout() {
    const free = this.freeEdges();
    if (free.length) this.draw(this.turn, free[crypto.randomInt(free.length)]);
  }

  advance() { this.timeout(); }

  input(p, value) {
    if (p.pid !== this.turn) return "It's not your turn.";
    return this.draw(p.pid, value?.edge);
  }

  color(pid) { const p = pid && this.room.player(pid); return p ? this.room.colorOf(p) : null; }

  dotsInfo() {
    return {
      n: this.n,
      h: this.h.map((row) => row.map((pid) => this.color(pid))),
      v: this.v.map((row) => row.map((pid) => this.color(pid))),
      boxes: this.boxes.map((row) => row.map((pid) => pid && { color: this.color(pid), initial: this.room.name(pid).slice(0, 1).toUpperCase() })),
      last: this.lastEdge,
    };
  }

  stage() {
    return {
      type: 'dots',
      ...this.dotsInfo(),
      turnName: this.room.name(this.turn),
      turnColor: this.color(this.turn),
      tally: this.seats.map((pid) => ({ name: this.room.name(pid), color: this.color(pid), boxes: this.boxCount.get(pid), turn: pid === this.turn })),
    };
  }

  playerView(p) { return { type: 'dots', myTurn: p.pid === this.turn }; }
}
