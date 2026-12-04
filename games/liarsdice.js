'use strict';
const crypto = require('crypto');
const { shuffle } = require('../lib/util');

const START_DICE = 5;
const TURN_SEC = 60;
const REVEAL_SEC = 9;

module.exports = {
  id: 'liarsdice',
  name: "Liar's Dice",
  emoji: '🎲',
  accent: '#ef476f',
  tagline: 'Bluff about the dice under everyone\'s cups. Call "liar!" at the right moment.',
  howTo: [
    'Everyone rolls five secret dice. 1s are wild and count as any face.',
    'On your turn, raise the bid: "at least N dice showing F" across ALL cups, or call the last bid a lie.',
    'When someone calls, all dice are shown. If the bid was true the caller loses a die, otherwise the bidder does.',
    'Lose all your dice and you\'re out. Last player with dice wins.',
  ],
  minPlayers: 2,
  maxPlayers: 8,
  create: (room) => new LiarsDice(room),
};

const roll = () => 1 + crypto.randomInt(6);

class LiarsDice {
  constructor(room) {
    this.room = room;
    this.seats = shuffle(room.players.map((p) => p.pid));
    this.count = new Map(this.seats.map((pid) => [pid, START_DICE]));
    this.out = [];
    this.reveal = null;
  }

  alive() { return this.seats.filter((pid) => this.count.get(pid) > 0); }
  total() { return this.alive().reduce((n, pid) => n + this.count.get(pid), 0); }

  nextAlive(pid) {
    const i = this.seats.indexOf(pid);
    for (let k = 1; k <= this.seats.length; k++) {
      const cand = this.seats[(i + k) % this.seats.length];
      if (this.count.get(cand) > 0) return cand;
    }
    return pid;
  }

  start() { this.startRound(this.seats[0]); }

  startRound(first) {
    this.dice = new Map(this.alive().map((pid) => [pid, Array.from({ length: this.count.get(pid) }, roll).sort()]));
    this.bid = null;
    this.history = [];
    this.phase = 'bid';
    this.turn = first;
    this.room.setTimer(TURN_SEC, () => this.timeout());
  }

  // The smallest legal raise (1s are wild, so bids are on faces 2-6).
  minBid() {
    if (!this.bid) return { qty: 1, face: 2 };
    if (this.bid.face < 6) return { qty: this.bid.qty, face: this.bid.face + 1 };
    return { qty: this.bid.qty + 1, face: 2 };
  }

  validBid(qty, face) {
    if (!Number.isInteger(qty) || !Number.isInteger(face) || face < 2 || face > 6 || qty < 1 || qty > this.total()) return false;
    return !this.bid || qty > this.bid.qty || (qty === this.bid.qty && face > this.bid.face);
  }

  placeBid(pid, qty, face) {
    this.bid = { qty, face, pid };
    this.history.push({ name: this.room.name(pid), qty, face });
    this.turn = this.nextAlive(pid);
    this.room.setTimer(TURN_SEC, () => this.timeout());
  }

  call(callerPid) {
    const { qty, face, pid: bidderPid } = this.bid;
    const shown = this.alive().map((pid) => ({ name: this.room.name(pid), pid, dice: this.dice.get(pid) }));
    const matched = shown.reduce((n, s) => n + s.dice.filter((d) => d === face || d === 1).length, 0);
    const bidTrue = matched >= qty;
    const loser = bidTrue ? callerPid : bidderPid;
    this.count.set(loser, this.count.get(loser) - 1);
    if (this.count.get(loser) === 0) this.out.push(loser);
    this.reveal = {
      shown, qty, face, matched, bidTrue,
      caller: this.room.name(callerPid), bidder: this.room.name(bidderPid), loser: this.room.name(loser),
      eliminated: this.count.get(loser) === 0,
    };
    this.loser = loser;
    this.phase = 'reveal';
    this.room.setTimer(REVEAL_SEC, () => this.afterReveal());
  }

  afterReveal() {
    const alive = this.alive();
    if (alive.length <= 1) return this.end(alive[0]);
    // The loser starts the next round (or the next player if they're out).
    this.startRound(this.count.get(this.loser) > 0 ? this.loser : this.nextAlive(this.loser));
    return null;
  }

  end(winner) {
    // Placement points: the winner 1000, then by how long each player lasted.
    this.out.forEach((pid, i) => { const p = this.room.player(pid); if (p) p.score += 100 * (i + 1); });
    const w = this.room.player(winner);
    if (w) w.score += 1000;
    this.winner = winner;
    this.room.finish({ banner: `${this.room.name(winner)} wins!`, reason: 'Last one with dice under the cup.' });
    return null;
  }

  // A player who runs out of time calls if there's a bid, otherwise opens with a safe bid.
  timeout() {
    if (this.phase !== 'bid') return;
    if (this.bid) return this.call(this.turn);
    const mine = this.dice.get(this.turn) || [];
    const best = [2, 3, 4, 5, 6].sort((a, b) => mine.filter((d) => d === b).length - mine.filter((d) => d === a).length)[0];
    this.placeBid(this.turn, 1, best);
    return null;
  }

  advance() {
    if (this.phase === 'bid') return this.timeout();
    return this.afterReveal();
  }

  input(p, value) {
    if (this.phase !== 'bid' || p.pid !== this.turn) return "It's not your turn.";
    if (value?.action === 'call') {
      if (!this.bid) return 'There is no bid to call yet.';
      this.call(p.pid);
      return null;
    }
    if (value?.action === 'bid') {
      const qty = Number(value.qty);
      const face = Number(value.face);
      if (!this.validBid(qty, face)) return 'You have to raise: more dice, or the same number of a higher face.';
      this.placeBid(p.pid, qty, face);
    }
    return null;
  }

  colorOf(pid) { const p = this.room.player(pid); return p ? this.room.colorOf(p) : '#888'; }

  stage() {
    return {
      type: 'dice',
      phase: this.phase,
      total: this.total(),
      players: this.seats.map((pid) => ({
        pid, name: this.room.name(pid), color: this.colorOf(pid), dice: this.count.get(pid),
        out: this.count.get(pid) === 0, turn: this.phase === 'bid' && pid === this.turn,
      })),
      turnName: this.room.name(this.turn),
      bid: this.bid && { qty: this.bid.qty, face: this.bid.face, name: this.room.name(this.bid.pid) },
      history: this.history.slice(-5),
      reveal: this.phase === 'reveal' ? this.reveal : null,
    };
  }

  playerView(p) {
    const myTurn = this.phase === 'bid' && p.pid === this.turn;
    return {
      type: 'dice',
      myDice: this.dice.get(p.pid) || [],
      out: (this.count.get(p.pid) || 0) === 0,
      myTurn,
      canCall: myTurn && !!this.bid,
      minBid: this.minBid(),
      maxQty: this.total(),
      round: this.history.length,
    };
  }
}
