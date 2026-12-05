import { startMenu } from '/solo/common/menu.js';

(() => {
  const { generate, PEERS, ROW, COL, BOX } = window.SudokuCore;
  const KEY = 'gn.solo.sudoku.';
  const LEVELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
  const UNDO_MAX = 300;

  const store = {
    get(k, d) {
      try { const v = localStorage.getItem(KEY + k); return v == null ? d : JSON.parse(v); } catch { return d; }
    },
    set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
    del(k) { try { localStorage.removeItem(KEY + k); } catch { /* ignore */ } },
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    play: $('play'), board: $('board'), side: $('side'), pad: $('pad'),
    time: $('time'), best: $('best'), mistakes: $('mistakes'), levelTag: $('levelTag'),
    menuBtn: $('menuBtn'), newBtn: $('newBtn'), undoBtn: $('undoBtn'), eraseBtn: $('eraseBtn'), notesBtn: $('notesBtn'),
    notesState: $('notesState'), win: $('win'), winKicker: $('winKicker'), winTitle: $('winTitle'), winTime: $('winTime'),
    winBest: $('winBest'), winMistakes: $('winMistakes'), winNew: $('winNew'), winClose: $('winClose'),
    confirm: $('confirm'), confirmText: $('confirmText'), confirmYes: $('confirmYes'), confirmNo: $('confirmNo'),
  };

  let g = null;
  let sel = 40;
  let notesMode = false;
  let tick = 0;
  const cellEls = [];
  const valEls = [];
  const noteEls = []; // noteEls[i][d-1]
  const padBtns = [];
  const shown = new Array(81).fill(null);

  const fmt = (ms) => {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60));
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  };

  // ---------- build DOM ----------
  function buildBoard() {
    const frag = document.createDocumentFragment();
    for (let b = 0; b < 9; b++) {
      const box = document.createElement('div');
      box.className = 'box';
      for (let k = 0; k < 9; k++) {
        const r = Math.floor(b / 3) * 3 + Math.floor(k / 3);
        const c = (b % 3) * 3 + (k % 3);
        const i = r * 9 + c;
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.i = i;
        cell.setAttribute('role', 'gridcell');
        const v = document.createElement('span');
        v.className = 'v';
        const notes = document.createElement('span');
        notes.className = 'notes';
        noteEls[i] = [];
        for (let d = 1; d <= 9; d++) {
          const n = document.createElement('span');
          notes.appendChild(n);
          noteEls[i].push(n);
        }
        cell.append(v, notes);
        cellEls[i] = cell;
        valEls[i] = v;
        box.appendChild(cell);
      }
      frag.appendChild(box);
    }
    el.board.replaceChildren(frag);

    for (let d = 1; d <= 9; d++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key';
      b.dataset.d = d;
      b.innerHTML = `<span class="dg">${d}</span><span class="rem"></span>`;
      padBtns.push(b);
      el.pad.appendChild(b);
    }
  }

  // ---------- game state ----------
  // fresh: generated behind the menu on a first visit; not saved and not resumable until Play.
  function newGame(level, fresh = false) {
    if (g) stopClock();
    const seed = (Math.random() * 2 ** 32) >>> 0;
    const p = generate(seed, level);
    g = {
      level, seed, puzzle: p.puzzle, solution: p.solution, values: p.puzzle.slice(), notes: new Array(81).fill(0),
      mistakes: 0, elapsed: 0, runAt: 0, status: 'playing', undo: [], fresh,
    };
    sel = g.puzzle.findIndex((v) => !v);
    el.win.hidden = true;
    save();
    syncControls();
    render();
    showBest();
    if (!fresh) startClock();
  }

  function restore() {
    const s = store.get('game', null);
    if (!s || !LEVELS[s.level]) return false;
    const parse = (str) => (typeof str === 'string' && /^[0-9]{81}$/.test(str) ? Array.from(str, Number) : null);
    const puzzle = parse(s.puzzle), solution = parse(s.solution), values = parse(s.values);
    if (!puzzle || !solution || !values || !Array.isArray(s.notes) || s.notes.length !== 81) return false;
    if (puzzle.some((v, i) => v && values[i] !== v)) return false;
    g = {
      level: s.level, seed: s.seed, puzzle, solution, values, notes: s.notes.map((n) => n & 0x1ff),
      mistakes: s.mistakes | 0, elapsed: s.elapsed || 0, runAt: 0, status: 'playing',
      undo: Array.isArray(s.undo) ? s.undo : [],
    };
    sel = Number.isInteger(s.sel) && s.sel >= 0 && s.sel < 81 ? s.sel : 40;
    notesMode = !!s.notesMode;
    return true;
  }

  function save() {
    if (g && g.fresh) return;
    if (!g || g.status !== 'playing') { store.del('game'); return; }
    store.set('game', {
      level: g.level, seed: g.seed, puzzle: g.puzzle.join(''), solution: g.solution.join(''), values: g.values.join(''),
      notes: g.notes, mistakes: g.mistakes, elapsed: Math.round(elapsed()), undo: g.undo.slice(-100), sel, notesMode,
    });
  }

  const hasProgress = () => g && g.status === 'playing' && (g.values.some((v, i) => v !== g.puzzle[i]) || g.notes.some(Boolean));

  // Apply a set of cell changes as one undoable step.
  function apply(changes) {
    if (!changes.length) return;
    g.undo.push(changes.map(({ i }) => ({ i, v: g.values[i], n: g.notes[i] })));
    if (g.undo.length > UNDO_MAX) g.undo.shift();
    for (const { i, v, n } of changes) { g.values[i] = v; g.notes[i] = n; }
  }

  function input(d, asNote) {
    if (g.status !== 'playing' || sel < 0 || g.puzzle[sel]) return nudge(sel);
    const i = sel;
    if (asNote || notesMode) {
      if (g.values[i]) return nudge(i);
      apply([{ i, v: 0, n: g.notes[i] ^ (1 << (d - 1)) }]);
    } else if (g.values[i] === d) {
      apply([{ i, v: 0, n: 0 }]);
    } else {
      const bit = 1 << (d - 1);
      const changes = [{ i, v: d, n: 0 }];
      for (const p of PEERS[i]) if (g.notes[p] & bit) changes.push({ i: p, v: g.values[p], n: g.notes[p] & ~bit });
      apply(changes);
      if (d !== g.solution[i]) g.mistakes++;
    }
    after();
  }

  function erase() {
    if (g.status !== 'playing' || sel < 0 || g.puzzle[sel]) return;
    if (!g.values[sel] && !g.notes[sel]) return;
    apply([{ i: sel, v: 0, n: 0 }]);
    after();
  }

  function undo() {
    if (g.status !== 'playing') return;
    const step = g.undo.pop();
    if (!step) return;
    for (const { i, v, n } of step) { g.values[i] = v; g.notes[i] = n; }
    sel = step[0].i;
    after();
  }

  function after() {
    if (g.values.every((v, i) => v === g.solution[i])) return win();
    save();
    render();
  }

  function win() {
    g.status = 'won';
    stopClock();
    const t = Math.round(g.elapsed);
    const best = store.get(`best.${g.level}`, null);
    const isBest = best == null || t < best;
    if (isBest) store.set(`best.${g.level}`, t);
    store.del('game');
    render();
    showBest();
    el.winKicker.textContent = `${LEVELS[g.level]} solved`;
    el.winTitle.textContent = isBest ? 'New best time!' : 'Nicely done!';
    el.winTime.textContent = fmt(t);
    el.winBest.textContent = fmt(isBest ? t : best);
    el.winMistakes.textContent = String(g.mistakes);
    setTimeout(() => { el.win.hidden = false; el.winNew.focus({ preventScroll: true }); }, 650);
  }

  function nudge(i) {
    const c = cellEls[i];
    if (!c) return;
    c.classList.remove('nudge');
    void c.offsetWidth;
    c.classList.add('nudge');
  }

  // ---------- clock ----------
  const elapsed = () => g.elapsed + (g.runAt ? performance.now() - g.runAt : 0);
  const overlayOpen = () => menu.open || !el.confirm.hidden;
  function startClock() {
    if (g.runAt || g.status !== 'playing' || document.hidden || overlayOpen()) return;
    g.runAt = performance.now();
    clearInterval(tick);
    tick = setInterval(showTime, 250); // display ticker only, no data fetch
    showTime();
  }
  function stopClock() {
    if (g.runAt) { g.elapsed = elapsed(); g.runAt = 0; }
    clearInterval(tick);
    showTime();
  }
  function showTime() { el.time.textContent = fmt(elapsed()); }
  function showBest() {
    const b = store.get(`best.${g.level}`, null);
    el.best.textContent = b == null ? '–' : fmt(b);
  }

  // ---------- render ----------
  function render() {
    const v = g.values;
    const selV = sel >= 0 ? v[sel] : 0;
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 81; i++) counts[v[i]]++;
    for (let i = 0; i < 81; i++) {
      let cls = 'cell';
      if (g.puzzle[i]) cls += ' given';
      else if (v[i]) cls += ' user';
      if (i === sel) cls += ' sel';
      else if (sel >= 0 && (ROW[i] === ROW[sel] || COL[i] === COL[sel] || BOX[i] === BOX[sel])) cls += ' peer';
      if (selV && v[i] === selV && i !== sel) cls += ' same';
      if (v[i]) {
        for (const p of PEERS[i]) if (v[p] === v[i]) { cls += ' bad'; break; }
      }
      const notes = v[i] ? 0 : g.notes[i];
      const key = `${cls}|${v[i]}|${notes}|${selV}`;
      if (shown[i] === key) continue;
      shown[i] = key;
      cellEls[i].className = cls;
      valEls[i].textContent = v[i] ? String(v[i]) : '';
      for (let d = 1; d <= 9; d++) {
        const on = (notes >> (d - 1)) & 1;
        const n = noteEls[i][d - 1];
        n.textContent = on ? String(d) : '';
        n.className = on && d === selV ? 'hl' : '';
      }
      cellEls[i].setAttribute('aria-label', `Row ${ROW[i] + 1} column ${COL[i] + 1}: ${v[i] || 'empty'}${g.puzzle[i] ? ' (given)' : ''}`);
    }
    for (const b of padBtns) {
      const d = +b.dataset.d;
      const left = 9 - counts[d];
      b.querySelector('.rem').textContent = left > 0 ? String(left) : '';
      b.classList.toggle('done', left <= 0);
      b.classList.toggle('on', d === selV);
    }
    el.mistakes.textContent = String(g.mistakes);
    el.board.classList.toggle('won', g.status === 'won');
    el.notesBtn.setAttribute('aria-pressed', String(notesMode));
    el.notesState.textContent = notesMode ? 'on' : 'off';
    el.pad.classList.toggle('noting', notesMode);
    el.undoBtn.disabled = !g.undo.length || g.status !== 'playing';
  }

  function syncControls() {
    el.levelTag.textContent = `${LEVELS[g.level]} · ${g.puzzle.filter(Boolean).length} givens`;
  }

  // ---------- layout ----------
  function layout() {
    const cs = getComputedStyle(el.play);
    const W = el.play.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const H = el.play.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (W <= 0 || H <= 0) return;
    const gap = Math.max(10, Math.min(24, Math.round(Math.min(W, H) * 0.03)));
    const side = W > H * 1.15;
    el.play.classList.toggle('side-by-side', side);
    el.play.style.gap = `${gap}px`;
    let bs;
    if (side) {
      const sw = Math.round(Math.max(190, Math.min(340, W * 0.34)));
      const keyH = Math.max(40, Math.min(84, (H - 110) / 3.6));
      el.side.style.width = `${sw}px`;
      el.side.style.setProperty('--kh', `${keyH}px`);
      bs = Math.min(H, W - sw - gap, 820);
    } else {
      bs = Math.min(W, 640);
      const keyH = Math.max(46, Math.min(72, (bs / 9) * 1.45));
      el.side.style.setProperty('--kh', `${keyH}px`);
      el.side.style.width = `${bs}px`;
      const sideH = el.side.offsetHeight;
      bs = Math.min(bs, H - sideH - gap);
      el.side.style.width = `${Math.max(bs, Math.min(W, 420))}px`;
    }
    bs = Math.max(200, Math.floor(bs));
    el.board.style.width = `${bs}px`;
    el.board.style.height = `${bs}px`;
    el.board.style.setProperty('--cs', `${bs / 9}px`);
  }

  // ---------- input ----------
  function select(i) {
    sel = i;
    render();
  }

  el.board.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('.cell');
    if (!c) return;
    e.preventDefault(); // keep focus on the board so keyboard input keeps working
    el.board.focus({ preventScroll: true });
    select(+c.dataset.i);
  });
  el.board.addEventListener('contextmenu', (e) => e.preventDefault());

  el.pad.addEventListener('click', (e) => {
    const b = e.target.closest('.key');
    if (b) input(+b.dataset.d, false);
  });
  el.undoBtn.addEventListener('click', undo);
  el.eraseBtn.addEventListener('click', erase);
  el.notesBtn.addEventListener('click', () => { notesMode = !notesMode; render(); save(); });

  document.addEventListener('keydown', (e) => {
    if (menu.open) return; // the menu handles its own keys (Esc resumes)
    for (const o of [el.confirm, el.win]) {
      if (!o.hidden) {
        if (e.key === 'Escape') closeOverlay(o);
        return;
      }
    }
    if (e.metaKey || e.altKey) return;
    if (e.ctrlKey) {
      if (e.key === 'z' || e.key === 'Z') { e.preventDefault(); undo(); }
      return;
    }
    const k = e.key;
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (moves[k]) {
      e.preventDefault();
      const [dr, dc] = moves[k];
      const r = sel < 0 ? 4 : ROW[sel], c = sel < 0 ? 4 : COL[sel];
      select(((r + dr + 9) % 9) * 9 + ((c + dc + 9) % 9));
      return;
    }
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (m || /^[1-9]$/.test(k)) {
      e.preventDefault();
      input(m ? +m[1] : +k, e.shiftKey);
      return;
    }
    if (k === 'Backspace' || k === 'Delete' || k === '0') { e.preventDefault(); erase(); return; }
    if (k === 'n' || k === 'N' || k === 'p' || k === 'P') { notesMode = !notesMode; render(); save(); return; }
    if (k === 'z' || k === 'Z' || k === 'u' || k === 'U') { undo(); return; }
    if (k === '?' || k === 'h' || k === 'H') openMenu(true);
    if (k === 'Escape') openMenu();
  });

  // ---------- overlays & controls ----------
  let overlayReturn = null;
  let pendingLevel = null;
  function openOverlay(o) {
    overlayReturn = document.activeElement;
    o.hidden = false;
    stopClock();
    const btn = o.querySelector('.btn.primary');
    if (btn) btn.focus({ preventScroll: true });
  }
  function closeOverlay(o) {
    o.hidden = true;
    startClock();
    if (overlayReturn && overlayReturn.focus) overlayReturn.focus({ preventScroll: true });
  }
  for (const o of [el.confirm, el.win]) o.addEventListener('click', (e) => { if (e.target === o) closeOverlay(o); });

  function askNew(level) {
    if (!hasProgress()) return newGame(level);
    pendingLevel = level;
    el.confirmText.textContent = `Start a new ${LEVELS[level]} puzzle? Your current one will be lost.`;
    openOverlay(el.confirm);
  }
  el.confirmYes.addEventListener('click', () => { el.confirm.hidden = true; newGame(pendingLevel || g.level); });
  el.confirmNo.addEventListener('click', () => closeOverlay(el.confirm));
  el.newBtn.addEventListener('click', () => askNew(g.level));
  el.winNew.addEventListener('click', () => newGame(g.level));
  el.winClose.addEventListener('click', () => closeOverlay(el.win));
  el.menuBtn.addEventListener('click', () => openMenu());

  // ---------- menu ----------
  function openMenu(howTo = false) {
    stopClock();
    menu.show();
    if (howTo) menu.el.querySelector('.sm-how').open = true;
  }
  // Play: the puzzle made behind the menu on a first visit is used as is; otherwise a new one,
  // asking first if the current puzzle has progress.
  function play(opts) {
    const level = LEVELS[opts.level] ? opts.level : 'easy';
    if (g.fresh && g.level === level) {
      g.fresh = false;
      save();
      startClock();
      return;
    }
    askNew(level);
  }
  const savedLevel = store.get('level', 'easy');
  const menu = startMenu({
    emoji: '🔢', title: 'Sudoku', tagline: 'Fill the grid so every row, column and box has 1 to 9.',
    options: [{
      key: 'level', label: 'Difficulty', value: LEVELS[savedLevel] ? savedLevel : 'easy',
      choices: Object.entries(LEVELS).map(([value, label]) => ({ value, label })),
    }],
    best: (o) => {
      const b = store.get(`best.${o.level}`, null);
      return `${LEVELS[o.level]} · ${b == null ? 'no best time yet' : `best ${fmt(b)}`}`;
    },
    howTo: [
      'Every row, column and 3×3 box must hold 1 to 9 exactly once.',
      'Pick a square, then a number on the pad. Clashing digits turn red.',
      'Notes mode pencils small candidates into a square instead.',
      'The small number on a pad key is how many of that digit are left.',
      'Keys: arrows move, 1–9 enter, Shift+digit notes, Backspace erases, N notes, Z undo, Esc menu.',
      'Your game is saved on this device, so you can come back to it.',
    ],
    onPlay: play,
    canResume: () => !!g && g.status === 'playing' && !g.fresh,
    onResume: startClock,
    storageKey: KEY + 'menu',
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopClock(); save(); } else startClock();
  });
  window.addEventListener('pagehide', save);

  // ---------- start ----------
  // A saved game waits behind the menu (Resume); otherwise a puzzle for the chosen level does.
  buildBoard();
  if (restore()) {
    syncControls();
    render();
    showBest();
    showTime();
  } else {
    newGame(menu.options().level, true);
  }
  layout();
  new ResizeObserver(layout).observe(el.play);
  menu.show();

  // Small hook for automated tests and the curious.
  window.__sudoku = {
    get state() {
      return { level: g.level, status: g.status, puzzle: g.puzzle.slice(), solution: g.solution.slice(), values: g.values.slice(),
        notes: g.notes.slice(), mistakes: g.mistakes, sel, notesMode, undo: g.undo.length };
    },
  };
})();
