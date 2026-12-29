'use strict';
const crypto = require('crypto');
const { shuffle } = require('../lib/util');
const { planck, record, num } = require('../lib/physics');

const LIVES = 2;
const TURN_SEC = 20;
const FPS = 20;
const REACH = 4.5;          // how far either side of the middle a piece can be dropped
const TURNS = 24;           // a full turn is this many steps of 15 degrees
const GOAL = 25;            // a tower this many pieces tall is finished
const PER_PIECE = 20;
const GOAL_BONUS = 100;
const WINNER = 300;
const PLATFORM = [8, 7, 6, 5]; // each new tower stands on a narrower base

// Pieces, as one or more convex outlines around their middle (y up).
const box = (w, h, x = 0, y = 0) => [x - w / 2, y - h / 2, x + w / 2, y - h / 2, x + w / 2, y + h / 2, x - w / 2, y + h / 2];
const SHAPES = {
  box: [box(1.5, 1.5)],
  plank: [box(3.4, 0.6)],
  brick: [box(2.4, 1)],
  wedge: [[-1.2, -0.6, 1.2, -0.6, -1.2, 1]],
  boat: [[-0.8, -0.5, 0.8, -0.5, 1.5, 0.5, -1.5, 0.5]],
  gem: [[-0.5, -0.85, 0.5, -0.85, 1, 0, 0.5, 0.85, -0.5, 0.85, -1, 0]],
  hook: [box(2.2, 0.7, 0, -0.5), box(0.7, 1.2, -0.75, 0.45)],
  tee: [box(2.4, 0.7, 0, 0.4), box(0.7, 1.1, 0, -0.5)],
};
const KINDS = Object.keys(SHAPES);

module.exports = {
  id: 'wobble',
  name: 'Wobble Tower',
  emoji: '🏗️',
  accent: '#f5bd92',
  tagline: 'One tower, odd-shaped pieces, real gravity. Don\'t be the one who brings it down.',
  howTo: [
    'Take turns to drop one piece on the tower. Slide it, turn it, let go.',
    `If anything falls off the base on your turn, you lose one of your ${LIVES} lives and a new tower starts on a smaller base.`,
    `Each piece you place safely scores ${PER_PIECE}. The last player with a life left wins ${WINNER} more.`,
    `A tower of ${GOAL} pieces is finished: +${GOAL_BONUS} for everyone still in.`,
  ],
  minPlayers: 2,
  maxPlayers: 8,
  create: (room) => new Wobble(room),
  KINDS,
};

/** The tower: a physics world that lives from drop to drop. The base's top is y = 0. */
class Tower {
  constructor(width) {
    this.width = width;
    this.world = new planck.World({ gravity: { x: 0, y: -10 } });
    this.world.createBody().createFixture({ shape: new planck.Box(width / 2, 0.4, { x: 0, y: -0.4 }), friction: 1 });
    this.pieces = [];
  }

  // The highest point of the tower.
  top() {
    let top = 0;
    for (const { body } of this.pieces) {
      for (let f = body.getFixtureList(); f; f = f.getNext()) for (const v of f.getShape().m_vertices) top = Math.max(top, body.getWorldPoint(v).y);
    }
    return top;
  }

  hover() { return this.top() + 2; }

  /** Drops a piece; returns { seconds, fell, run }. Track numbers are hundredths. */
  drop(kind, x, turn, color) {
    const body = this.world.createBody({ type: 'dynamic', position: { x, y: this.hover() }, angle: (turn / TURNS) * Math.PI * 2, linearDamping: 0.1, angularDamping: 1 });
    for (const flat of SHAPES[kind]) {
      const points = [];
      for (let i = 0; i < flat.length; i += 2) points.push({ x: flat[i], y: flat[i + 1] });
      body.createFixture({ shape: new planck.Polygon(points), density: 1, friction: 0.9, restitution: 0 });
    }
    this.pieces.push({ kind, color, body });
    const tracks = this.pieces.map(() => []);
    const low = () => this.pieces.some((p) => p.body.getPosition().y < -1.5);
    let calm = 0, fellAt = null;
    const seconds = record(this.world, {
      seconds: 8, fps: FPS,
      sample: () => this.pieces.forEach(({ body: b }, i) => {
        const { x: px, y: py } = b.getPosition();
        tracks[i].push(Math.round(px * 100), Math.round(Math.max(py, -40) * 100), Math.round(b.getAngle() * 100));
      }),
      each: (step) => {
        if (fellAt == null && low()) fellAt = step;
        const moving = this.pieces.some(({ body: b }) => b.getLinearVelocity().length() > 0.06 || Math.abs(b.getAngularVelocity()) > 0.06);
        calm = moving ? 0 : calm + 1;
        return calm > 20 || (fellAt != null && step > fellAt + 100);
      },
    });
    // pieces that never moved need only one frame
    const still = (f) => f.every((v, i) => Math.abs(v - f[i % 3]) <= 1);
    return { seconds, fell: fellAt != null, run: { fps: FPS, tracks: tracks.map((f) => (still(f) ? f.slice(0, 3) : f)) } };
  }

  list() {
    return this.pieces.map(({ kind, color, body }) => {
      const { x, y } = body.getPosition();
      return { kind, color, x: +x.toFixed(2), y: +y.toFixed(2), a: +body.getAngle().toFixed(2) };
    });
  }
}

class Wobble {
  constructor(room) {
    this.room = room;
    this.seats = shuffle(room.players.map((p) => p.pid));
    this.lives = new Map(this.seats.map((pid) => [pid, LIVES]));
    this.towers = 0;
  }

  start() {
    this.turn = this.seats[0];
    this.newTower();
    this.beginTurn();
  }

  newTower() {
    this.tower = new Tower(PLATFORM[Math.min(this.towers, PLATFORM.length - 1)]);
    this.towers += 1;
    this.next = this.pick();
  }

  pick() { return KINDS[crypto.randomInt(KINDS.length)]; }
  alive() { return this.seats.filter((pid) => this.lives.get(pid) > 0); }
  add(pid, n) { const p = this.room.player(pid); if (p) p.score += n; }

  nextSeat(from) {
    for (let i = 1; i <= this.seats.length; i++) {
      const pid = this.seats[(this.seats.indexOf(from) + i) % this.seats.length];
      if (this.lives.get(pid) > 0) return pid;
    }
    return from;
  }

  beginTurn() {
    this.phase = 'aim';
    this.kind = this.next;
    this.next = this.pick();
    this.aim = { x: 0, turn: 0 };
    this.news = null;
    // someone who dropped out shouldn't hold everyone up for the whole turn
    this.room.setTimer(this.room.connected(this.room.player(this.turn)) ? TURN_SEC : 5, () => this.drop());
  }

  drop() {
    this.phase = 'run';
    const p = this.room.player(this.turn);
    const before = this.tower.list();
    this.result = this.tower.drop(this.kind, this.aim.x, this.aim.turn, this.room.colorOf(p));
    this.pieces = [...before, { kind: this.kind, color: this.room.colorOf(p) }];
    this.room.clearAssets();
    this.run = this.room.asset(this.result.run);
    this.since = Date.now();
    this.room.wait(this.result.seconds + 0.3, () => this.landed());
  }

  landed() {
    const { fell } = this.result;
    const dropper = this.turn;
    const name = this.room.name(dropper);
    this.fresh = false;
    if (fell) {
      this.lives.set(dropper, this.lives.get(dropper) - 1);
      const left = this.lives.get(dropper);
      this.news = left ? `${name} brought it down! ${left} ${left === 1 ? 'life' : 'lives'} left.` : `${name} brought it down and is out!`;
      this.fresh = true;
    } else {
      this.add(dropper, PER_PIECE);
      if (this.tower.pieces.length >= GOAL) {
        for (const pid of this.alive()) this.add(pid, GOAL_BONUS);
        this.news = `${GOAL} pieces! The tower is finished: +${GOAL_BONUS} for everyone still in.`;
        this.fresh = true;
      }
    }
    if (!this.news) return this.afterResult();
    this.phase = 'result';
    this.room.wait(3.5, () => this.afterResult());
    return null;
  }

  afterResult() {
    const alive = this.alive();
    if (alive.length <= 1) {
      this.add(alive[0], WINNER);
      return this.room.finish({ banner: `${this.room.name(alive[0])} wins!`, reason: 'Last builder standing.' });
    }
    if (this.fresh) this.newTower();
    this.turn = this.nextSeat(this.turn);
    return this.beginTurn();
  }

  advance() {
    if (this.phase === 'aim') this.drop();
    else if (this.phase === 'run') this.landed();
    else this.afterResult();
  }

  input(p, value) {
    if (p.pid !== this.turn) return "It's not your turn.";
    if (this.phase !== 'aim') return false;
    const x = num(value?.x, -REACH, REACH);
    const turn = num(value?.turn, 0, TURNS - 1);
    if (x != null) this.aim.x = +x.toFixed(2);
    if (turn != null) this.aim.turn = Math.round(turn);
    if (value?.drop) this.drop();
    return null;
  }

  stage() {
    const p = this.room.player(this.turn);
    const s = {
      type: 'tower', phase: this.phase, key: `${this.towers}`, kicker: `Tower ${this.towers} · ${this.tower.pieces.length} piece${this.tower.pieces.length === 1 ? '' : 's'}`,
      width: this.tower.width, reach: REACH, turns: TURNS, shapes: SHAPES, turnName: p ? p.name : '?', turnColor: p ? this.room.colorOf(p) : '#ccc',
      builders: this.seats.map((pid) => { const x = this.room.player(pid); return { name: this.room.name(pid), color: x ? this.room.colorOf(x) : '#ccc', lives: this.lives.get(pid), turn: pid === this.turn }; }),
    };
    if (this.phase === 'aim') Object.assign(s, { pieces: this.tower.list(), aim: { ...this.aim, y: +this.tower.hover().toFixed(2), kind: this.kind }, next: this.next });
    else if (this.phase === 'run') Object.assign(s, { pieces: this.pieces, run: this.run, since: Date.now() - this.since });
    else Object.assign(s, { pieces: this.tower.list(), news: this.news });
    return s;
  }

  playerView(p) { return { type: 'tower', myTurn: this.phase === 'aim' && p.pid === this.turn, lives: this.lives.get(p.pid) || 0 }; }
}

module.exports.Tower = Tower; // for tests
