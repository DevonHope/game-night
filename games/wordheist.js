'use strict';
/**
 * Word Heist: two crews, a 5x5 board of words. The host picks the board: custom
 * (the players type the words in themselves) or random (dealt from the word bank).
 * Each crew's clue-giver sees which words belong to which crew and gives a
 * one-word clue plus a number; their crew guesses on their own screens.
 *
 * Rules: the starting crew has 9 words, the other 8; 7 empty vaults end the turn;
 * 1 alarm loses the game for whoever trips it. A clue of N allows up to N+1 guesses
 * (0 or "unlimited" means no limit); the crew must make at least one guess.
 */
const { shuffle, cleanText, normalize } = require('../lib/util');
const BANK = require('./content/wordheist-bank');

const BOARD_SIZE = 25;
const WORDS_SEC = 180;
const WORD_MAX = 20;
const CLUE_MAX = 24;
const TEAMS = ['coral', 'teal'];
const TEAM_NAMES = { coral: 'Coral Crew', teal: 'Teal Crew' };
const TEAM_COLORS = { coral: '#f2a196', teal: '#86cfc3' }; // match --coral / --teal in style.css
const BOARD_MODES = ['custom', 'random'];
const other = (team) => (team === 'coral' ? 'teal' : 'coral');

module.exports = {
  id: 'wordheist',
  name: 'Word Heist',
  emoji: '🗝️',
  accent: '#f5bd92',
  tagline: 'Two crews, one board of your own words or random ones. Give one-word clues and crack the vault.',
  howTo: [
    'Split into two crews. Each crew picks a clue-giver.',
    'The host picks the board: everyone types in some of the 25 words, or a random board is dealt.',
    'Clue-givers see the secret key and give a one-word clue plus a number.',
    'Find all your crew\'s words first. Avoid the alarm!',
  ],
  minPlayers: 4,
  maxPlayers: 12,
  create: (room) => new WordHeist(room),
};

class WordHeist {
  constructor(room) {
    this.room = room;
    this.phase = 'teams';
    this.boardMode = 'custom'; // 'custom' (players type the words) or 'random' (dealt from the bank)
    this.team = {};
    this.captain = {};
    this.shuffleTeams();
  }

  start() {}

  // ---- teams -------------------------------------------------------------
  shuffleTeams() {
    const players = shuffle(this.room.players);
    this.team = {};
    players.forEach((p, i) => { this.team[p.pid] = TEAMS[i % 2]; });
    for (const t of TEAMS) this.captain[t] = this.members(t)[0]?.pid ?? null;
  }

  colorFor(p) { return TEAM_COLORS[this.team[p.pid]] || null; }

  members(team) { return this.room.players.filter((p) => this.team[p.pid] === team); }

  teamProblem() {
    for (const t of TEAMS) {
      if (this.members(t).length < 2) return `${TEAM_NAMES[t]} needs at least 2 players.`;
    }
    return null;
  }

  ensureCaptains() {
    for (const t of TEAMS) {
      if (!this.captain[t] || this.team[this.captain[t]] !== t) this.captain[t] = this.members(t)[0]?.pid ?? null;
    }
  }

  // ---- words -------------------------------------------------------------
  beginWords() {
    const problem = this.teamProblem();
    if (problem) return problem;
    this.ensureCaptains();
    if (this.boardMode === 'random') {
      this.dealBoard(shuffle(BANK).slice(0, BOARD_SIZE).map((w) => w.toUpperCase()));
      return null;
    }
    this.phase = 'words';
    // Split 25 words as evenly as possible; the first (25 mod n) players get one extra.
    const players = shuffle(this.room.players);
    const base = Math.floor(BOARD_SIZE / players.length);
    const extra = BOARD_SIZE % players.length;
    this.quota = {};
    this.entries = {};
    players.forEach((p, i) => {
      this.quota[p.pid] = base + (i < extra ? 1 : 0);
      this.entries[p.pid] = [];
    });
    this.room.setTimer(WORDS_SEC, () => this.buildBoard());
    return null;
  }

  allWords() { return Object.values(this.entries).flat(); }

  isTaken(word) {
    const key = normalize(word);
    return this.allWords().some((w) => normalize(w) === key);
  }

  addWord(p, raw) {
    const list = this.entries[p.pid];
    if (!list) return 'You joined after the words were handed out.';
    if (list.length >= this.quota[p.pid]) return 'You have entered all your words.';
    const word = cleanText(raw, WORD_MAX).toUpperCase();
    if (!word) return 'Type a word first.';
    if (!/^[\p{L}\p{N}][\p{L}\p{N}' -]*$/u.test(word)) return 'Use letters and numbers only.';
    if (word.split(' ').length > 2) return 'Keep it to one or two words.';
    if (this.isTaken(word)) return `${word} is already on the board. Pick another.`;
    list.push(word);
    this.checkWordsDone();
    return null;
  }

  fillRandom(pid) {
    const list = this.entries[pid];
    for (const w of shuffle(BANK)) {
      if (list.length >= this.quota[pid]) break;
      if (!this.isTaken(w)) list.push(w.toUpperCase());
    }
  }

  checkWordsDone() {
    const total = this.allWords().length;
    const waiting = this.room.connectedPlayers().some((p) => this.entries[p.pid] && this.entries[p.pid].length < this.quota[p.pid]);
    if (total >= BOARD_SIZE || !waiting) this.buildBoard();
  }

  buildBoard() {
    if (this.phase !== 'words') return;
    this.room.clearTimer();
    // Anyone who ran out of time or left gets their remaining words from the bank.
    for (const pid of Object.keys(this.entries)) this.fillRandom(pid);
    this.dealBoard(shuffle(this.allWords()).slice(0, BOARD_SIZE));
  }

  dealBoard(words) {
    this.starter = TEAMS[Math.floor(Math.random() * 2)];
    const kinds = shuffle([
      ...Array(9).fill(this.starter),
      ...Array(8).fill(other(this.starter)),
      ...Array(7).fill('empty'),
      'alarm',
    ]);
    this.cards = words.map((word, i) => ({ word, kind: kinds[i], revealed: false, by: null }));
    this.turn = this.starter;
    this.log = [];
    this.beginClue();
  }

  // ---- play --------------------------------------------------------------
  remaining(team) { return this.cards.filter((c) => c.kind === team && !c.revealed).length; }

  beginClue() {
    this.phase = 'clue';
    this.clue = null;
  }

  giveClue(p, value) {
    if (p.pid !== this.captain[this.turn]) return 'It is not your turn to give a clue.';
    const word = cleanText(value?.word, CLUE_MAX).toUpperCase();
    if (!word) return 'Type a clue word.';
    if (/\s/.test(word)) return 'A clue has to be a single word.';
    const key = normalize(word);
    const clash = this.cards.find((c) => {
      if (c.revealed) return false;
      const w = normalize(c.word).replace(/ /g, '');
      return w === key || (key.length >= 3 && (w.includes(key) || key.includes(w)));
    });
    if (clash) return `You can't use a word on the board (${clash.word}) or part of one.`;
    const unlimited = value?.count === 'inf' || Number(value?.count) === 0;
    const count = unlimited ? 0 : Math.trunc(Number(value?.count));
    if (!unlimited && !(count >= 1 && count <= 9)) return 'Pick a number from 0 to 9, or unlimited.';
    this.clue = { word, count, unlimited: value?.count === 'inf', team: this.turn, guesses: [] };
    this.guessesLeft = unlimited ? Infinity : count + 1;
    this.log.push(this.clue);
    this.phase = 'guess';
    return null;
  }

  canGuess(p) {
    return this.phase === 'guess' && this.team[p.pid] === this.turn && this.captain[this.turn] !== p.pid;
  }

  guess(p, index) {
    if (!this.canGuess(p)) return "It's not your crew's turn to guess.";
    const card = this.cards[Number(index)];
    if (!card || card.revealed) return null;
    card.revealed = true;
    card.by = this.turn;
    this.clue.guesses.push({ word: card.word, kind: card.kind, by: p.name });
    const team = this.turn;
    if (card.kind === 'alarm') return this.end(other(team), `${TEAM_NAMES[team]} tripped the alarm on ${card.word}!`);
    if (this.remaining(team) === 0) return this.end(team, `${TEAM_NAMES[team]} found all their words!`);
    if (this.remaining(other(team)) === 0) {
      return this.end(other(team), `${TEAM_NAMES[team]} revealed the last ${TEAM_NAMES[other(team)]} word.`);
    }
    if (card.kind === team) {
      this.guessesLeft -= 1;
      if (this.guessesLeft <= 0) this.endTurn();
    } else {
      this.endTurn();
    }
    return null;
  }

  endTurn() {
    this.turn = other(this.turn);
    this.beginClue();
  }

  end(winner, reason) {
    this.phase = 'over';
    for (const p of this.members(winner)) p.score += 1000;
    this.winner = winner;
    this.reason = reason;
    this.room.finish({ banner: `${TEAM_NAMES[winner]} wins!`, team: winner, reason, ...this.boardInfo(true) });
    return null;
  }

  // ---- input -------------------------------------------------------------
  input(p, value) {
    const action = value && value.action;
    const ctl = this.room.controller() === p;
    if (this.phase === 'teams') {
      if (action === 'team' && TEAMS.includes(value.team)) {
        this.team[p.pid] = value.team;
        this.ensureCaptains();
      } else if (action === 'captain') {
        this.captain[this.team[p.pid]] = p.pid;
      } else if (action === 'shuffle' && ctl) {
        this.shuffleTeams();
      } else if (action === 'board' && ctl && BOARD_MODES.includes(value.mode)) {
        this.boardMode = value.mode;
      } else if (action === 'go' && ctl) {
        return this.beginWords();
      }
      return null;
    }
    if (this.phase === 'words') {
      if (action === 'word') return this.addWord(p, value.word);
      if (action === 'remove') {
        const list = this.entries[p.pid];
        if (list) list.splice(Number(value.index), 1);
        return null;
      }
      if (action === 'random') {
        if (this.entries[p.pid]) { this.fillRandom(p.pid); this.checkWordsDone(); }
        return null;
      }
      return null;
    }
    if (action === 'captain') {
      // Take over as clue-giver if the current one has dropped off.
      const t = this.team[p.pid];
      const cur = this.room.player(this.captain[t]);
      if (!cur || !this.room.connected(cur)) this.captain[t] = p.pid;
      return null;
    }
    if (this.phase === 'clue' && action === 'clue') return this.giveClue(p, value);
    if (this.phase === 'guess' && action === 'guess') return this.guess(p, value.index);
    if (this.phase === 'guess' && action === 'pass') {
      if (!this.canGuess(p)) return null;
      if (!this.clue.guesses.length) return 'Your crew has to make at least one guess.';
      this.endTurn();
    }
    return null;
  }

  // Host (or VIP via "next") pushes things along.
  advance() {
    if (this.phase === 'teams') return this.beginWords();
    if (this.phase === 'words') return this.buildBoard();
    return null;
  }

  onChange() {
    if (this.phase === 'words') this.checkWordsDone();
  }

  // ---- views -------------------------------------------------------------
  teamsInfo() {
    const info = {};
    for (const t of TEAMS) {
      info[t] = {
        name: TEAM_NAMES[t],
        members: this.members(t).map((p) => ({
          pid: p.pid, name: p.name, color: this.room.colorOf(p),
          captain: this.captain[t] === p.pid, connected: this.room.connected(p),
        })),
      };
    }
    return info;
  }

  boardInfo(showKey) {
    return {
      cards: this.cards.map((c) => ({
        word: c.word, revealed: c.revealed, kind: c.revealed || showKey ? c.kind : null,
      })),
      remaining: { coral: this.remaining('coral'), teal: this.remaining('teal') },
      teams: this.teamsInfo(),
    };
  }

  turnInfo() {
    return {
      team: this.turn,
      teamName: TEAM_NAMES[this.turn],
      phase: this.phase,
      captain: this.room.name(this.captain[this.turn]),
      clue: this.clue && { word: this.clue.word, count: this.clue.unlimited ? '∞' : this.clue.count },
      guessesLeft: this.phase === 'guess' ? (Number.isFinite(this.guessesLeft) ? this.guessesLeft : '∞') : null,
      guessesMade: this.clue ? this.clue.guesses.length : 0,
    };
  }

  wordsProgress() {
    return this.room.players.filter((p) => this.entries[p.pid]).map((p) => ({
      name: p.name, color: this.room.colorOf(p), done: this.entries[p.pid].length >= this.quota[p.pid],
      count: this.entries[p.pid].length, quota: this.quota[p.pid], connected: this.room.connected(p),
    }));
  }

  logInfo() {
    return this.log.map((c) => ({ team: c.team, word: c.word, count: c.unlimited ? '∞' : c.count, guesses: c.guesses }));
  }

  stage() {
    if (this.phase === 'teams') {
      return { type: 'teams', teams: this.teamsInfo(), problem: this.teamProblem(), boardMode: this.boardMode };
    }
    if (this.phase === 'words') {
      return { type: 'words', progress: this.wordsProgress(), total: this.allWords().length, size: BOARD_SIZE };
    }
    return {
      type: 'board', ...this.boardInfo(false), turn: this.turnInfo(), starter: this.starter, log: this.logInfo(),
    };
  }

  playerView(p) {
    const myTeam = this.team[p.pid] || null;
    const amCaptain = !!myTeam && this.captain[myTeam] === p.pid;
    if (this.phase === 'teams') {
      return { type: 'teams', teams: this.teamsInfo(), myTeam, amCaptain, problem: this.teamProblem(), boardMode: this.boardMode };
    }
    if (this.phase === 'words') {
      return {
        type: 'words', mine: this.entries[p.pid] || [], quota: this.quota[p.pid] || 0,
        total: this.allWords().length, size: BOARD_SIZE, max: WORD_MAX,
      };
    }
    if (!myTeam) return { type: 'wait', title: 'Spectating', body: 'You joined after the crews were picked. You can play the next round.' };
    const cur = this.room.player(this.captain[myTeam]);
    return {
      type: 'board',
      ...this.boardInfo(amCaptain),
      turn: this.turnInfo(),
      myTeam, amCaptain,
      canClue: this.phase === 'clue' && amCaptain && this.turn === myTeam,
      canGuess: this.canGuess(p),
      canPass: this.canGuess(p) && this.clue.guesses.length > 0,
      captainOffline: !amCaptain && (!cur || !this.room.connected(cur)),
      log: this.logInfo(),
    };
  }

  finalFor(p) {
    const myTeam = this.team[p.pid];
    return {
      banner: `${TEAM_NAMES[this.winner]} wins!`,
      team: this.winner,
      won: myTeam === this.winner,
      reason: this.reason,
      ...this.boardInfo(true),
    };
  }
}
