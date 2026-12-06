// Word Sprint rules, shared by the server (race rooms) and the solo page.
// Plain script: require() it in Node, or load it with <script defer> to get window.WordSprintCore.
(function (root) {
  'use strict';

  const LEN = 5;
  const TRIES = 6;
  const RANK = { miss: 1, near: 2, hit: 3 };

  // Marks for one guess: 'hit' (right letter, right spot), 'near' (in the word, another
  // spot) or 'miss'. A letter is only 'near' as many times as the answer has it spare,
  // so a guess with two Es against an answer with one E gets one mark, not two.
  function mark(guess, answer) {
    const out = Array(LEN).fill('miss');
    const spare = {};
    for (let i = 0; i < LEN; i++) {
      if (guess[i] === answer[i]) out[i] = 'hit';
      else spare[answer[i]] = (spare[answer[i]] || 0) + 1;
    }
    for (let i = 0; i < LEN; i++) {
      if (out[i] === 'hit') continue;
      const c = guess[i];
      if (spare[c] > 0) { out[i] = 'near'; spare[c]--; }
    }
    return out;
  }

  // Best mark seen for each letter, for colouring the keyboard.
  function keyMarks(rows) {
    const keys = {};
    for (const { word, marks } of rows) {
      for (let i = 0; i < LEN; i++) {
        const c = word[i], m = marks[i];
        if (!keys[c] || RANK[m] > RANK[keys[c]]) keys[c] = m;
      }
    }
    return keys;
  }

  // words.json packs each list as 5-letter words run together.
  function unpack(s) {
    const out = [];
    for (let i = 0; i + LEN <= s.length; i += LEN) out.push(s.slice(i, i + LEN));
    return out;
  }

  // A fixed shuffle of the answers, so a date maps to the same word for everyone.
  function seededOrder(n, seed) {
    let a = seed >>> 0;
    const rand = () => { // mulberry32
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const idx = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    return idx;
  }

  const EPOCH = Date.UTC(2026, 0, 1);
  // Day number of a local calendar date (puzzle #1 is 1 Jan 2026).
  function dayNumber(date = new Date()) {
    return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - EPOCH) / 864e5) + 1;
  }

  const api = { LEN, TRIES, mark, keyMarks, unpack, seededOrder, dayNumber };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WordSprintCore = Object.freeze(api);
})(typeof self !== 'undefined' ? self : this);
