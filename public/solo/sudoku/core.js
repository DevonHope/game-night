// Sudoku generator and solvers. Works in the browser (window.SudokuCore) and in Node (require).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SudokuCore = api;
})(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const ROW = new Uint8Array(81), COL = new Uint8Array(81), BOX = new Uint8Array(81);
  for (let i = 0; i < 81; i++) {
    ROW[i] = (i / 9) | 0;
    COL[i] = i % 9;
    BOX[i] = ((ROW[i] / 3) | 0) * 3 + ((COL[i] / 3) | 0);
  }
  const UNITS = [];
  for (let k = 0; k < 9; k++) {
    const r = [], c = [], b = [];
    for (let i = 0; i < 81; i++) {
      if (ROW[i] === k) r.push(i);
      if (COL[i] === k) c.push(i);
      if (BOX[i] === k) b.push(i);
    }
    UNITS.push(r, c, b);
  }
  const PEERS = [];
  for (let i = 0; i < 81; i++) {
    const p = [];
    for (let j = 0; j < 81; j++) {
      if (j !== i && (ROW[j] === ROW[i] || COL[j] === COL[i] || BOX[j] === BOX[i])) p.push(j);
    }
    PEERS.push(p);
  }

  const ALL = 0x1ff;
  const popcount = (m) => { let c = 0; while (m) { m &= m - 1; c++; } return c; };
  const digitOf = (bit) => 32 - Math.clz32(bit); // 1..9

  // Seeded PRNG (mulberry32) so a puzzle can be regenerated from its seed.
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Backtracking search with bitmasks and fewest-candidates-first.
  // Returns the number of solutions found (stops at `limit`); `out` receives the first one.
  function search(grid, limit, rand, out) {
    const g = Int8Array.from(grid);
    const rows = new Int16Array(9), cols = new Int16Array(9), boxes = new Int16Array(9);
    for (let i = 0; i < 81; i++) {
      const v = g[i];
      if (!v) continue;
      const bit = 1 << (v - 1);
      if ((rows[ROW[i]] | cols[COL[i]] | boxes[BOX[i]]) & bit) return 0; // already contradictory
      rows[ROW[i]] |= bit; cols[COL[i]] |= bit; boxes[BOX[i]] |= bit;
    }
    let count = 0;
    const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    function rec() {
      let best = -1, bestMask = 0, bestN = 10;
      for (let i = 0; i < 81; i++) {
        if (g[i]) continue;
        const m = ~(rows[ROW[i]] | cols[COL[i]] | boxes[BOX[i]]) & ALL;
        if (!m) return;
        const n = popcount(m);
        if (n < bestN) { best = i; bestMask = m; bestN = n; if (n === 1) break; }
      }
      if (best < 0) {
        if (count === 0 && out) for (let i = 0; i < 81; i++) out[i] = g[i];
        count++;
        return;
      }
      const r = ROW[best], c = COL[best], b = BOX[best];
      let order = digits;
      if (rand) {
        order = digits.slice();
        for (let k = 8; k > 0; k--) { const j = Math.floor(rand() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
      }
      for (const d of order) {
        const bit = 1 << d;
        if (!(bestMask & bit)) continue;
        g[best] = d + 1;
        rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
        rec();
        rows[r] &= ~bit; cols[c] &= ~bit; boxes[b] &= ~bit;
        g[best] = 0;
        if (count >= limit) return;
      }
    }
    rec();
    return count;
  }

  const countSolutions = (grid, limit = 2) => search(grid, limit, null, null);

  function solve(grid, rand) {
    const out = new Array(81).fill(0);
    return search(grid, 1, rand || null, out) ? out : null;
  }

  // Human-style solver using only naked and hidden singles. True if that alone finishes the grid.
  function solvableBySingles(grid) {
    const g = Int8Array.from(grid);
    const rows = new Int16Array(9), cols = new Int16Array(9), boxes = new Int16Array(9);
    let empty = 0;
    const place = (i, v) => {
      const bit = 1 << (v - 1);
      g[i] = v; rows[ROW[i]] |= bit; cols[COL[i]] |= bit; boxes[BOX[i]] |= bit;
    };
    for (let i = 0; i < 81; i++) { if (g[i]) place(i, g[i]); else empty++; }
    const cand = (i) => ~(rows[ROW[i]] | cols[COL[i]] | boxes[BOX[i]]) & ALL;
    let progress = true;
    while (empty && progress) {
      progress = false;
      for (let i = 0; i < 81; i++) {
        if (g[i]) continue;
        const m = cand(i);
        if (!m) return false;
        if (!(m & (m - 1))) { place(i, digitOf(m)); empty--; progress = true; }
      }
      for (const unit of UNITS) {
        for (let d = 0; d < 9; d++) {
          const bit = 1 << d;
          let spot = -1, n = 0, placed = false;
          for (const i of unit) {
            if (g[i] === d + 1) { placed = true; break; }
            if (!g[i] && (cand(i) & bit)) { spot = i; n++; }
          }
          if (placed) continue;
          if (n === 0) return false;
          if (n === 1) { place(spot, d + 1); empty--; progress = true; }
        }
      }
    }
    return empty === 0;
  }

  const LEVELS = {
    easy: { target: 40, singles: true, tries: 1 },
    medium: { target: 32, singles: true, tries: 1 },
    hard: { target: 0, singles: false, tries: 6 }, // as few givens as removal allows; prefer needing more than singles
  };

  // Full random grid, then remove symmetric pairs of cells while the solution stays unique
  // (and, for easier levels, while singles alone can still solve it).
  function carve(solution, cfg, rand) {
    const puzzle = solution.slice();
    const order = [];
    for (let i = 0; i <= 40; i++) order.push(i);
    for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(rand() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
    let givens = 81;
    for (const i of order) {
      const pair = i === 40 ? [40] : [i, 80 - i];
      if (givens - pair.length < cfg.target) continue;
      for (const j of pair) puzzle[j] = 0;
      if (countSolutions(puzzle, 2) !== 1 || (cfg.singles && !solvableBySingles(puzzle))) {
        for (const j of pair) puzzle[j] = solution[j];
      } else {
        givens -= pair.length;
      }
    }
    return { puzzle, givens };
  }

  function generate(seed, level) {
    const cfg = LEVELS[level] || LEVELS.easy;
    const rand = rng(seed);
    let best = null;
    for (let t = 0; t < cfg.tries; t++) {
      const solution = solve(new Array(81).fill(0), rand);
      const { puzzle, givens } = carve(solution, cfg, rand);
      const singles = solvableBySingles(puzzle);
      const cand = { puzzle, solution, givens, singles, level, seed };
      if (!best || (!singles && best.singles) || (singles === best.singles && givens < best.givens)) best = cand;
      if (level === 'hard' && !singles) break;
    }
    return best;
  }

  return { generate, countSolutions, solve, solvableBySingles, PEERS, ROW, COL, BOX, UNITS, LEVELS };
});
