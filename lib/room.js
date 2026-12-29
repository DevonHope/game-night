'use strict';
const crypto = require('crypto');
const { cleanText } = require('./util');

// No vowels, so a random code can't spell a word.
const CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
// pastel player colours: they read as fills and borders by day and by night
const COLORS = ['#f2a3bd', '#f3d58a', '#9ed8b6', '#8eb4ec', '#c4aef0', '#f5bd92',
  '#e8a0dc', '#b9d98a', '#86cfc3', '#e6c79a', '#f2a196', '#a8b8f0'];
const NAME_MAX = 16;
const MAX_TVS = 8;

const newToken = () => crypto.randomBytes(16).toString('hex');

function newCode(taken, length = 4) {
  for (;;) {
    let code = '';
    for (let i = 0; i < length; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!taken.has(code)) return code;
  }
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

/**
 * A room is a group of players, each on their own device. The player who created
 * it (signed in) is the admin and runs the game from their own
 * screen; if they drop off, the next connected player gets the controls.
 *
 * The server is authoritative. The current game module describes:
 *  - stage(): what everyone may see (prompt, progress, reveals, the board), and
 *  - playerView(p): what this one player sees and can do (their private info).
 * Both are pushed to every device after each change. TVs (lib/tv.js) get stage() only.
 */
class Room {
  constructor(code, def, registry, creator) {
    this.code = code;
    this.def = def;
    this.registry = registry;
    this.creatorName = creator?.name || 'Someone';
    this.adminPid = null;
    this.players = [];
    this.tvs = new Set(); // WebSockets of the TVs showing this room
    this.state = 'lobby'; // lobby | playing | final
    this.game = null;
    this.timer = null;
    this.deadline = 0;
    this.deadlineTotal = 0;
    this.nextPid = 1;
    this.lastActive = Date.now();
    this.pending = false;
    this.seq = 0; // increases with every push so clients can drop stale state
    this.finalExtra = {};
    this.assets = new Map(); // id -> message: drawings and motion everyone needs, sent once
    this.assetSeq = 0;
  }

  touch() { this.lastActive = Date.now(); }
  connected(p) { return p.sockets.size > 0; }
  connectedPlayers() { return this.players.filter((p) => p.sockets.size > 0); }
  player(pid) { return this.players.find((p) => p.pid === pid); }
  name(pid) { return this.player(pid)?.name ?? '?'; }
  isEmpty() { return this.connectedPlayers().length === 0; }
  // Display colour: team games colour players by their team.
  colorOf(p) { return this.game?.colorFor?.(p) || p.color; }

  // Who holds the game controls right now.
  controller() {
    const admin = this.player(this.adminPid);
    if (admin && this.connected(admin)) return admin;
    return this.connectedPlayers()[0] || null;
  }

  publicInfo() {
    const d = this.def;
    return {
      code: this.code, host: this.creatorName, state: this.state,
      game: { id: d.id, name: d.name, emoji: d.emoji, accent: d.accent, tagline: d.tagline },
      players: this.players.length, maxPlayers: d.maxPlayers,
    };
  }

  join(ws, rawName, token) {
    let p = token ? this.players.find((x) => x.token === token) : null;
    if (!p) {
      const name = cleanText(rawName, NAME_MAX);
      if (!name) return { error: 'Enter a name.' };
      if (this.state !== 'lobby') return { error: 'That game is already under way. Join when it is back in the lobby.' };
      if (this.players.length >= this.def.maxPlayers) return { error: 'That room is full.' };
      if (this.players.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
        return { error: 'Someone in this room already has that name.' };
      }
      const used = new Set(this.players.map((x) => x.color));
      p = {
        pid: 'p' + this.nextPid++,
        token: newToken(),
        name,
        score: 0,
        color: COLORS.find((c) => !used.has(c)) || COLORS[this.players.length % COLORS.length],
        sockets: new Set(),
      };
      this.players.push(p);
    }
    p.sockets.add(ws);
    ws.ctx = { room: this, player: p };
    this.sendAssets(ws);
    this.game?.rejoin?.(p);
    this.touch();
    this.game?.onChange?.();
    this.update();
    return { player: p };
  }

  detach(ws) {
    const ctx = ws.ctx;
    ws.ctx = null;
    if (!ctx) return;
    ctx.player.sockets.delete(ws);
    this.game?.onChange?.();
    this.update();
  }

  // A TV shows the room: it takes no seat, can't act, and doesn't keep an empty room open.
  watch(ws) {
    if (this.tvs.size >= MAX_TVS) return 'That room is already on as many TVs as it can be.';
    this.tvs.add(ws);
    ws.watching = this;
    this.sendAssets(ws);
    this.update();
    return null;
  }

  unwatch(ws) {
    ws.watching = null;
    if (this.tvs.delete(ws)) this.update();
  }

  dropTvs(msg) {
    for (const ws of this.tvs) {
      ws.watching = null;
      send(ws, { t: 'tvGone', msg });
    }
    this.tvs.clear();
  }

  // Something big that never changes (a drawing, a recorded run): sent once to every screen,
  // and to screens that join later, instead of with each state. State refers to it by the id
  // returned. `only` sends it to one player and keeps no copy.
  asset(data, only) {
    const id = `a${++this.assetSeq}`;
    const text = JSON.stringify({ t: 'asset', id, data });
    if (!only) this.assets.set(id, text);
    const to = only ? only.sockets : [...this.players.flatMap((p) => [...p.sockets]), ...this.tvs];
    for (const ws of to) if (ws.readyState === 1) ws.send(text);
    return id;
  }

  sendAssets(ws) {
    for (const text of this.assets.values()) if (ws.readyState === 1) ws.send(text);
  }

  clearAssets() { this.assets.clear(); }

  removePlayer(p, msg) {
    this.players = this.players.filter((x) => x !== p);
    for (const ws of p.sockets) {
      ws.ctx = null;
      if (msg) send(ws, { t: 'error', fatal: true, reason: 'kicked', msg });
    }
    p.sockets.clear();
  }

  handle(ws, msg) {
    const { player } = ws.ctx;
    const canControl = this.controller() === player;
    const reply = (text) => send(ws, { t: 'error', msg: text });

    switch (msg.t) {
      case 'start':
        if (canControl && this.state !== 'playing') {
          const err = this.startGame();
          if (err) reply(err);
        }
        break;
      case 'lobby':
        if (canControl && this.state !== 'lobby') this.toLobby();
        break;
      case 'next':
        if (canControl && this.state === 'playing') {
          const err = this.game.advance?.();
          if (typeof err === 'string') reply(err);
        }
        break;
      case 'switch': {
        const def = this.registry[msg.game];
        if (canControl && this.state !== 'playing' && def) {
          if (this.players.length > def.maxPlayers) reply(`${def.name} takes at most ${def.maxPlayers} players.`);
          else { this.def = def; this.toLobby(); }
        }
        break;
      }
      case 'kick': {
        const p = this.player(msg.pid);
        if (canControl && this.state === 'lobby' && p && p !== player) {
          this.removePlayer(p, 'You were removed from the room.');
        }
        break;
      }
      case 'tvOff':
        if (canControl) this.dropTvs('The game was taken off this TV.');
        break;
      case 'leave':
        if (this.state === 'lobby') this.removePlayer(player, null);
        break;
      case 'input':
        if (this.state === 'playing') {
          const err = this.game.input(player, msg.value);
          if (typeof err === 'string') reply(err);
          if (err === false) { this.touch(); return; } // nothing anyone else needs to see yet
        }
        break;
      default:
        return;
    }
    this.touch();
    this.update();
  }

  startGame() {
    if (this.players.length < this.def.minPlayers) {
      return `${this.def.name} needs at least ${this.def.minPlayers} players.`;
    }
    this.clearTimer();
    for (const p of this.players) p.score = 0;
    this.clearAssets();
    this.state = 'playing';
    this.game = this.def.create(this);
    this.game.start();
    return null;
  }

  // Called by a game module when it is over.
  finish(extra = {}) {
    this.clearTimer();
    this.finalExtra = extra;
    this.state = 'final';
    this.update();
  }

  toLobby() {
    this.clearTimer();
    this.game = null;
    this.finalExtra = {};
    this.clearAssets();
    this.state = 'lobby';
  }

  setTimer(seconds, fn) {
    this.clearTimer();
    this.deadlineTotal = seconds * 1000;
    this.deadline = Date.now() + this.deadlineTotal;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.deadline = 0;
      fn();
      this.update();
    }, this.deadlineTotal);
  }

  // A timer with no countdown on screen: a recorded run is playing, or a result is up.
  wait(seconds, fn) {
    this.setTimer(seconds, fn);
    this.deadline = 0;
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.deadline = 0;
  }

  scoreboard() {
    const sorted = [...this.players].sort((a, b) => b.score - a.score);
    return sorted.map((p) => ({
      pid: p.pid, name: p.name, score: p.score, color: this.colorOf(p),
      rank: sorted.findIndex((x) => x.score === p.score) + 1,
    }));
  }

  // Batch several changes in one tick into one push.
  update() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      this.broadcast();
    });
  }

  stage() {
    if (this.state === 'playing') return this.game.stage();
    if (this.state === 'final') return { type: 'final', ...this.finalExtra };
    return {
      type: 'lobby',
      minPlayers: this.def.minPlayers,
      maxPlayers: this.def.maxPlayers,
      canStart: this.players.length >= this.def.minPlayers,
      needed: Math.max(0, this.def.minPlayers - this.players.length),
      howTo: this.def.howTo,
      games: Object.values(this.registry).map((g) => ({ id: g.id, name: g.name, emoji: g.emoji, min: g.minPlayers, max: g.maxPlayers })),
    };
  }

  playerView(p) {
    if (this.state === 'playing') return this.game.playerView(p);
    if (this.state === 'final') {
      const row = this.scoreboard().find((s) => s.pid === p.pid);
      return { type: 'final', rank: row.rank, score: p.score, count: this.players.length, ...(this.game?.finalFor?.(p) || {}) };
    }
    return { type: 'lobby' };
  }

  broadcast() {
    const controller = this.controller();
    const shared = {
      t: 'state',
      seq: ++this.seq,
      code: this.code,
      game: { id: this.def.id, name: this.def.name, emoji: this.def.emoji, accent: this.def.accent },
      state: this.state,
      deadlineIn: this.deadline ? Math.max(0, this.deadline - Date.now()) : 0,
      deadlineTotal: this.deadline ? this.deadlineTotal : 0,
      admin: this.name(this.adminPid),
      scores: this.scoreboard(),
      players: this.players.map((p) => ({ pid: p.pid, name: p.name, color: this.colorOf(p), connected: this.connected(p) })),
      stage: this.stage(),
      tvs: this.tvs.size,
    };
    if (this.tvs.size) {
      const msg = JSON.stringify(shared);
      for (const ws of this.tvs) if (ws.readyState === 1) ws.send(msg);
    }
    for (const p of this.players) {
      if (!p.sockets.size) continue;
      const msg = JSON.stringify({
        ...shared,
        me: { pid: p.pid, name: p.name, score: p.score, color: this.colorOf(p), admin: p.pid === this.adminPid, controls: p === controller },
        view: this.playerView(p),
      });
      for (const ws of p.sockets) if (ws.readyState === 1) ws.send(msg);
    }
  }

  close(text) {
    this.clearTimer();
    this.dropTvs(text);
    for (const ws of this.players.flatMap((p) => [...p.sockets])) {
      ws.ctx = null;
      send(ws, { t: 'error', fatal: true, reason: 'gone', msg: text });
      ws.close();
    }
  }
}

module.exports = { Room, newCode, send };
