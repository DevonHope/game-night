// Quartets rules, shared by the server (race rooms) and the solo page.
// Plain script: require() it in Node, or load it with <script defer> to get window.QuartetsCore.
(function (root) {
  'use strict';

  const SIZE = 4;      // groups per puzzle, and words per group
  const MISTAKES = 4;  // wrong guesses allowed

  function rng(seed) { // mulberry32
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(list, rand) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // Index the bank once: word -> categories it is listed in, and which pairs may not meet.
  function prepare(bank) {
    const byWord = new Map();
    const banned = new Set();
    bank.forEach((c, i) => {
      for (const w of c.w) {
        if (!byWord.has(w)) byWord.set(w, []);
        byWord.get(w).push(i);
      }
      for (const other of c.no || []) {
        const j = bank.findIndex((x) => x.id === other);
        banned.add(`${i}|${j}`); banned.add(`${j}|${i}`);
      }
    });
    return { bank, byWord, banned, levels: [1, 2, 3, 4].map((d) => bank.map((c, i) => (c.d === d ? i : -1)).filter((i) => i >= 0)) };
  }

  // A board has exactly one answer when every chosen category meets the board in exactly
  // its own four words and every other category in at most three. A category with three
  // words on the board, spread over two or more groups, is a red herring: it looks like a
  // group but can't be completed.
  function judge(P, cats, groups) {
    const hits = new Map(); // category -> [group index of each board word in it]
    groups.forEach((words, g) => {
      for (const w of words) for (const c of P.byWord.get(w)) {
        if (!hits.has(c)) hits.set(c, []);
        hits.get(c).push(g);
      }
    });
    let herrings = 0;
    for (const [c, gs] of hits) {
      const own = cats.indexOf(c);
      if (own >= 0) { if (gs.length !== SIZE || gs.some((g) => g !== own)) return -1; }
      else if (gs.length >= SIZE) return -1;
      else if (gs.length === SIZE - 1 && new Set(gs).size > 1) herrings++;
    }
    return herrings;
  }

  // One puzzle: a category from each difficulty (1 plain, 2 specific, 3 lateral, 4 wordplay),
  // four words from each, checked to have one answer. Words that also sit in other
  // categories are picked more often, which is what makes red herrings.
  function makePuzzle(prepared, rand) {
    const P = prepared;
    let best = null;
    for (let attempt = 0; attempt < 400 && !(best && best.herrings >= 2); attempt++) {
      const cats = [];
      for (const level of P.levels) {
        const choices = level.filter((c) => !cats.some((x) => P.banned.has(`${x}|${c}`)));
        if (!choices.length) break;
        cats.push(choices[Math.floor(rand() * choices.length)]);
      }
      if (cats.length < SIZE) continue;
      const used = new Set();
      const groups = [];
      for (const c of cats) {
        const pool = P.bank[c].w.filter((w) => !used.has(w));
        const picked = [];
        while (picked.length < SIZE && pool.length) {
          const weights = pool.map((w) => (P.byWord.get(w).length > 1 ? 3 : 1));
          let r = rand() * weights.reduce((a, b) => a + b, 0);
          let i = 0;
          while (r >= weights[i]) r -= weights[i++];
          picked.push(pool.splice(i, 1)[0]);
        }
        if (picked.length < SIZE) break;
        picked.forEach((w) => used.add(w));
        groups.push(picked);
      }
      if (groups.length < SIZE) continue;
      const herrings = judge(P, cats, groups);
      if (herrings < 0) continue;
      if (!best || herrings > best.herrings) best = { cats, groups, herrings };
    }
    if (!best) throw new Error('no puzzle found');
    const out = best.groups.map((w, g) => {
      const c = P.bank[best.cats[g]];
      return { id: c.id, label: c.l, d: c.d, words: w };
    });
    return { groups: out, tiles: shuffle(out.flatMap((g) => g.words), rand), herrings: best.herrings };
  }

  // Is this pick of four one of the groups? Returns { group } for a find, or { away }:
  // true when three of the four belong together.
  function check(puzzle, pick) {
    const key = new Set(pick);
    let most = 0;
    for (let g = 0; g < puzzle.groups.length; g++) {
      const n = puzzle.groups[g].words.filter((w) => key.has(w)).length;
      if (n === SIZE) return { group: g };
      most = Math.max(most, n);
    }
    return { away: most === SIZE - 1 };
  }

  const pickKey = (pick) => pick.slice().sort().join('|');

  const EPOCH = Date.UTC(2026, 0, 1);
  // Day number of a local calendar date (puzzle #1 is 1 Jan 2026).
  function dayNumber(date = new Date()) {
    return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - EPOCH) / 864e5) + 1;
  }
  const daySeed = (day) => Math.imul(day, 2654435761) ^ 0x51a7e7;

  const api = { SIZE, MISTAKES, rng, shuffle, prepare, judge, makePuzzle, check, pickKey, dayNumber, daySeed };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.QuartetsCore = Object.freeze(api);
})(typeof self !== 'undefined' ? self : this);
