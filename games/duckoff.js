'use strict';
const { shuffle } = require('../lib/util');
const { planck, record, num } = require('../lib/physics');

const ROUNDS = 3;
const AIM_SEC = 20;
const RESULT_SEC = 5;
const FPS = 20;
const TABLE = 10;           // table radius at the start of a round; a duck's is DUCK
const DUCK = 1.15;
const SHRINK = 0.88;        // the table after each launch
const SPEED = 20;           // full power
const PER_OUTLASTED = 50;
const KNOCK = 75;
const WINNER = 200;

module.exports = {
  id: 'duckoff',
  name: 'Duck Off',
  emoji: '🦆',
  accent: '#f3d58a',
  tagline: 'Wind up your duck, aim in secret, and shove everyone else off a shrinking table.',
  howTo: [
    'Pull back anywhere on the table to aim your duck, like a slingshot. Nobody sees your aim.',
    'When everyone is ready, all the ducks launch at once.',
    'Off the edge and you are out. The table shrinks after every launch.',
    `+${KNOCK} for each duck you knock off, +${PER_OUTLASTED} for each duck you outlast, +${WINNER} for the last one on the table. ${ROUNDS} rounds.`,
  ],
  minPlayers: 2,
  maxPlayers: 10,
  create: (room) => new DuckOff(room),
  launch, // for tests
};

/**
 * One launch. ducks: [{ pid, x, y, a }], aims: pid -> { a, p }. Returns where every duck ends up
 * and the run: { fps, r: [table radius per frame], tracks: [{ pid, f: [x, y, a, …], out }] },
 * lengths in hundredths. `out` is the frame a duck goes over the edge.
 */
function launch(ducks, aims, r, nextR) {
  const world = new planck.World({ gravity: { x: 0, y: 0 } });
  const all = ducks.map((d) => {
    const aim = aims.get(d.pid);
    const body = world.createBody({ type: 'dynamic', position: { x: d.x, y: d.y }, angle: aim ? aim.a : d.a, linearDamping: 1.2, angularDamping: 1.5, bullet: true });
    body.createFixture({ shape: new planck.Circle(DUCK), density: 1, friction: 0.25, restitution: 0.85 });
    if (aim) body.setLinearVelocity({ x: Math.cos(aim.a) * aim.p * SPEED, y: Math.sin(aim.a) * aim.p * SPEED });
    const duck = { pid: d.pid, body, f: [], out: null, by: null, touched: null };
    body.setUserData(duck);
    return duck;
  });
  world.on('begin-contact', (c) => {
    const a = c.getFixtureA().getBody().getUserData();
    const b = c.getFixtureB().getBody().getUserData();
    a.touched = b.pid;
    b.touched = a.pid;
  });
  const radius = [];
  let now = r;
  const put = (d) => {
    const { x, y } = d.body.getPosition();
    d.f.push(Math.round(x * 100), Math.round(y * 100), Math.round(d.body.getAngle() * 100));
  };
  const drop = (d, t, by) => { d.out = Math.ceil(t * FPS); d.time = t; d.by = by; put(d); };
  const away = (d) => Math.hypot(d.body.getPosition().x, d.body.getPosition().y);
  const end = record(world, {
    seconds: 7, fps: FPS,
    sample() { radius.push(Math.round(now * 100)); for (const d of all) if (d.out == null) put(d); },
    each(step) {
      let moving = false;
      for (const d of all) {
        if (d.out != null) continue;
        if (away(d) > now) { drop(d, step / 60, d.touched); world.destroyBody(d.body); continue; }
        if (d.body.getLinearVelocity().length() > 0.15) moving = true;
      }
      return !moving;
    },
  });
  // then the table shrinks under whoever is left; furthest out goes first
  const frames = Math.round(0.8 * FPS);
  for (let i = 1; i <= frames; i++) {
    now = r + (nextR - r) * (i / frames);
    radius.push(Math.round(now * 100));
    for (const d of all) {
      if (d.out != null) continue;
      if (away(d) > now) drop(d, end + i / FPS + (nextR - away(d)) / 1000, d.touched);
      else put(d);
    }
  }
  return {
    seconds: radius.length / FPS,
    run: { fps: FPS, r: radius, tracks: all.map((d) => ({ pid: d.pid, f: d.f, out: d.out })) },
    fell: all.filter((d) => d.out != null).sort((a, b) => a.time - b.time).map((d) => ({ pid: d.pid, by: d.by })),
    left: all.filter((d) => d.out == null).map((d) => ({ pid: d.pid, x: d.body.getPosition().x, y: d.body.getPosition().y, a: d.body.getAngle() })),
  };
}

class DuckOff {
  constructor(room) {
    this.room = room;
    this.round = 0;
  }

  kicker() { return `Round ${this.round + 1} of ${ROUNDS}`; }

  start() { this.beginRound(); }

  beginRound() {
    this.r = TABLE;
    const seats = shuffle(this.room.players);
    this.ducks = seats.map((p, i) => {
      const a = (i / seats.length) * Math.PI * 2;
      return { pid: p.pid, x: Math.cos(a) * TABLE * 0.52, y: Math.sin(a) * TABLE * 0.52, a: a + Math.PI };
    });
    this.outCount = 0;
    this.beginAim();
  }

  beginAim() {
    this.phase = 'aim';
    this.news = [];
    this.aims = new Map();
    this.ready = new Set();
    this.room.setTimer(AIM_SEC, () => this.fire());
  }

  fire() {
    this.phase = 'run';
    const nextR = this.r * SHRINK;
    this.result = launch(this.ducks, this.aims, this.r, nextR);
    this.nextR = nextR;
    this.room.clearAssets();
    this.run = this.room.asset(this.result.run);
    this.since = Date.now();
    this.room.wait(this.result.seconds + 0.7, () => this.landed());
  }

  // The run has played: only now do the scores move, so nothing is given away.
  landed() {
    const { fell, left } = this.result;
    const add = (pid, n) => { const p = this.room.player(pid); if (p) p.score += n; };
    this.ducks = left;
    this.r = this.nextR;
    this.news = fell.map(({ pid, by }) => {
      add(pid, PER_OUTLASTED * this.outCount);
      this.outCount += 1;
      if (by) add(by, KNOCK);
      return { pid, by };
    });
    let winner = null;
    if (left.length <= 1) {
      // everyone went over in the same launch: the last to fall wins
      winner = left[0] ? left[0].pid : fell[fell.length - 1].pid;
      if (left[0]) add(winner, PER_OUTLASTED * this.outCount);
      add(winner, WINNER);
    }
    this.winner = winner;
    if (!this.news.length) return this.beginAim();
    this.phase = 'result';
    this.room.wait(winner ? RESULT_SEC + 1 : RESULT_SEC - 1.5, () => this.afterResult());
    return null;
  }

  afterResult() {
    if (!this.winner) return this.beginAim();
    this.winner = null;
    this.round += 1;
    if (this.round >= ROUNDS) return this.room.finish();
    return this.beginRound();
  }

  advance() {
    if (this.phase === 'aim') this.fire();
    else if (this.phase === 'run') this.landed();
    else this.afterResult();
  }

  alive(pid) { return this.ducks.some((d) => d.pid === pid); }

  input(p, value) {
    if (this.phase !== 'aim' || !this.alive(p.pid) || this.ready.has(p.pid)) return false;
    const a = num(value?.a, -10, 10);
    const power = num(value?.p, 0, 1);
    if (a != null && power != null) this.aims.set(p.pid, { a, p: power });
    if (!value?.ready) return false; // still aiming: kept in case time runs out
    this.ready.add(p.pid);
    this.onChange();
    return null;
  }

  onChange() {
    if (this.phase !== 'aim') return;
    const active = this.room.connectedPlayers().filter((p) => this.alive(p.pid));
    if (active.length && active.every((p) => this.ready.has(p.pid))) this.fire();
  }

  stage() {
    const who = (pid) => { const p = this.room.player(pid); return p ? { pid, name: p.name, color: this.room.colorOf(p) } : { pid, name: '?', color: '#ccc' }; };
    const s = {
      type: 'duck', kicker: this.kicker(), phase: this.phase, key: `${this.round}`,
      table: TABLE, duck: DUCK, r: this.r,
      ducks: this.ducks.map((d) => ({ ...who(d.pid), x: +d.x.toFixed(3), y: +d.y.toFixed(3), a: +d.a.toFixed(3) })),
    };
    if (this.phase === 'aim') {
      s.progress = this.ducks.map((d) => ({ name: who(d.pid).name, color: who(d.pid).color, done: this.ready.has(d.pid), connected: this.room.connected(this.room.player(d.pid)) }));
    } else if (this.phase === 'run') {
      s.run = this.run;
      s.since = Date.now() - this.since;
    } else {
      s.news = this.news.filter((n) => n.pid !== this.winner).map((n) => ({ who: who(n.pid).name, by: n.by && who(n.by).name }));
      s.winner = this.winner && who(this.winner).name;
    }
    return s;
  }

  playerView(p) {
    return { type: 'duck', alive: this.alive(p.pid), ready: this.phase === 'aim' && this.ready.has(p.pid), aim: (this.phase === 'aim' && this.aims.get(p.pid)) || null };
  }
}
