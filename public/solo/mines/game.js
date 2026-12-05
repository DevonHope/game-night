import { startMenu } from '/solo/common/menu.js';

(() => {
  const KEY = 'gn.solo.mines.';
  const DIFFS = {
    easy: { rows: 9, cols: 9, mines: 10, label: 'Easy' },
    medium: { rows: 16, cols: 16, mines: 40, label: 'Medium' },
    hard: { rows: 16, cols: 30, mines: 99, label: 'Hard' },
  };
  const MIN_CELL = 28; // keep squares tappable; the board pans if they cannot fit
  const MAX_CELL = 60;
  const GAP = 2;
  const LONG_PRESS_MS = 380;

  const store = {
    get(k, d) {
      try { const v = localStorage.getItem(KEY + k); return v == null ? d : JSON.parse(v); } catch { return d; }
    },
    set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
    del(k) { try { localStorage.removeItem(KEY + k); } catch { /* ignore */ } },
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    stage: $('stage'), board: $('board'), time: $('time'), best: $('best'), left: $('left'), modes: $('modes'),
    menuBtn: $('menuBtn'), newBtn: $('newBtn'), end: $('end'), endTitle: $('endTitle'), endSub: $('endSub'),
    againBtn: $('againBtn'), closeEndBtn: $('closeEndBtn'), tip: $('tip'),
    confirm: $('confirm'), confirmTitle: $('confirmTitle'), confirmYes: $('confirmYes'), confirmNo: $('confirmNo'),
  };

  let g = null; // current game
  let mode = store.get('mode', 'dig') === 'flag' ? 'flag' : 'dig';
  let cursor = 0;
  let kb = false; // show the keyboard cursor
  let view = { tr: false, cs: 0, key: '' };
  let cells = []; // logical index -> element
  let shown = []; // last className per cell
  let tick = 0;

  const fmt = (ms) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  // ---------- game model ----------
  function makeGame(d) {
    const { rows, cols, mines } = DIFFS[d];
    const n = rows * cols;
    const nb = new Array(n);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const list = [];
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            const rr = r + dr, cc = c + dc;
            if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) list.push(rr * cols + cc);
          }
        }
        nb[r * cols + c] = list;
      }
    }
    return {
      d, rows, cols, mines, n, nb,
      mine: new Uint8Array(n), adj: new Uint8Array(n), st: new Uint8Array(n), // st: 0 hidden, 1 open, 2 flagged
      status: 'ready', opened: 0, flags: 0, boom: -1, elapsed: 0, runAt: 0, id: Math.random(),
    };
  }

  function setMines(list) {
    g.mine.fill(0);
    for (const i of list) g.mine[i] = 1;
    for (let i = 0; i < g.n; i++) {
      let a = 0;
      for (const k of g.nb[i]) a += g.mine[k];
      g.adj[i] = a;
    }
  }

  // First dig is safe and opens an area: keep the dug square and its neighbours mine-free.
  function placeMines(safe) {
    let banned = new Set([safe, ...g.nb[safe]]);
    if (g.n - banned.size < g.mines) banned = new Set([safe]);
    const pool = [];
    for (let i = 0; i < g.n; i++) if (!banned.has(i)) pool.push(i);
    for (let k = 0; k < g.mines; k++) {
      const j = k + Math.floor(Math.random() * (pool.length - k));
      [pool[k], pool[j]] = [pool[j], pool[k]];
    }
    setMines(pool.slice(0, g.mines));
  }

  const live = () => g.status === 'ready' || g.status === 'playing';

  function dig(i) {
    if (!live() || g.st[i] !== 0) return;
    if (g.status === 'ready') {
      placeMines(i);
      g.status = 'playing';
      startClock();
    }
    if (g.mine[i]) return lose(i);
    flood(i);
    if (g.opened === g.n - g.mines) win();
  }

  function flood(i) {
    const stack = [i];
    while (stack.length) {
      const j = stack.pop();
      if (g.st[j] !== 0) continue;
      g.st[j] = 1;
      g.opened++;
      if (g.adj[j] === 0) for (const k of g.nb[j]) if (g.st[k] === 0 && !g.mine[k]) stack.push(k);
    }
  }

  // Dig all unflagged neighbours of a number whose mines are all flagged.
  function chord(i) {
    if (g.status !== 'playing' || g.st[i] !== 1 || !g.adj[i]) return;
    let flags = 0;
    for (const k of g.nb[i]) if (g.st[k] === 2) flags++;
    if (flags !== g.adj[i]) return nudge(i);
    const hidden = g.nb[i].filter((k) => g.st[k] === 0);
    const hit = hidden.find((k) => g.mine[k]);
    if (hit !== undefined) return lose(hit);
    for (const k of hidden) flood(k);
    if (g.opened === g.n - g.mines) win();
  }

  function toggleFlag(i) {
    if (!live() || g.st[i] === 1) return;
    if (g.st[i] === 0) { g.st[i] = 2; g.flags++; } else { g.st[i] = 0; g.flags--; }
    if (navigator.vibrate) navigator.vibrate(12);
  }

  function lose(i) {
    g.status = 'lost';
    g.boom = i;
    stopClock();
    finish();
  }

  function win() {
    g.status = 'won';
    stopClock();
    for (let i = 0; i < g.n; i++) if (g.mine[i] && g.st[i] !== 2) { g.st[i] = 2; g.flags++; }
    const t = g.elapsed;
    const best = store.get(`best.${g.d}`, null);
    g.newBest = best == null || t < best;
    if (g.newBest) store.set(`best.${g.d}`, t);
    finish();
  }

  function finish() {
    store.del('game');
    render();
    showBest();
    const lostMsg = ['Boom!', 'Kaboom.', 'That one was live.'];
    if (g.status === 'won') {
      el.endTitle.textContent = g.newBest ? 'Cleared — new best!' : 'Field cleared!';
      const best = store.get(`best.${g.d}`, null);
      el.endSub.textContent = `${DIFFS[g.d].label} in ${fmt(g.elapsed)}` + (g.newBest ? '' : ` · best ${fmt(best)}`);
    } else {
      el.endTitle.textContent = lostMsg[Math.floor(Math.random() * lostMsg.length)];
      const pct = Math.round((g.opened / (g.n - g.mines)) * 100);
      el.endSub.textContent = `${pct}% of the field cleared in ${fmt(g.elapsed)}`;
    }
    el.end.classList.toggle('won', g.status === 'won');
    el.end.hidden = false;
    el.closeEndBtn.focus({ preventScroll: true });
  }

  function nudge(i) {
    const e = cells[i];
    if (!e) return;
    e.classList.remove('nudge');
    void e.offsetWidth;
    e.classList.add('nudge');
  }

  // ---------- clock ----------
  const elapsed = () => g.elapsed + (g.runAt ? performance.now() - g.runAt : 0);
  function startClock() {
    if (g.runAt || g.status !== 'playing' || document.hidden || paused()) return;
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
    const b = store.get(`best.${g.d}`, null);
    el.best.textContent = b == null ? '–' : fmt(b);
  }

  // ---------- persistence ----------
  function save() {
    if (g.status !== 'playing') { if (g.status === 'ready') store.del('game'); return; }
    const mines = [];
    for (let i = 0; i < g.n; i++) if (g.mine[i]) mines.push(i);
    store.set('game', { d: g.d, mines, st: Array.from(g.st).join(''), elapsed: Math.round(elapsed()) });
  }

  function restore() {
    const s = store.get('game', null);
    if (!s || !DIFFS[s.d]) return false;
    const ng = makeGame(s.d);
    if (typeof s.st !== 'string' || s.st.length !== ng.n || !Array.isArray(s.mines) || s.mines.length !== ng.mines) return false;
    g = ng;
    setMines(s.mines);
    for (let i = 0; i < g.n; i++) {
      g.st[i] = +s.st[i] || 0;
      if (g.st[i] === 1) g.opened++;
      if (g.st[i] === 2) g.flags++;
    }
    g.elapsed = s.elapsed || 0;
    g.status = 'playing';
    return true;
  }

  function newGame(d) {
    if (g) stopClock();
    g = makeGame(d);
    store.del('game');
    el.end.hidden = true;
    cursor = Math.floor(g.rows / 2) * g.cols + Math.floor(g.cols / 2);
    showTime();
    showBest();
    syncControls();
    layout(true);
  }

  // ---------- view ----------
  // Logical (r,c) <-> display position; Hard transposes on portrait screens.
  const toDisp = (i) => {
    const r = Math.floor(i / g.cols), c = i % g.cols;
    return view.tr ? [c, r] : [r, c];
  };
  const fromDisp = (dr, dc) => (view.tr ? dc * g.cols + dr : dr * g.cols + dc);

  function layout(force) {
    const cs = getComputedStyle(el.stage);
    const W = el.stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const H = el.stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (W <= 0 || H <= 0) return;
    const fit = (r, c) => Math.floor(Math.min((W - (c - 1) * GAP) / c, (H - (r - 1) * GAP) / r));
    const over = (r, c) => Math.max(0, c * (MIN_CELL + GAP) - W) + Math.max(0, r * (MIN_CELL + GAP) - H);
    let tr = false;
    if (g.rows !== g.cols) {
      const a = fit(g.rows, g.cols), b = fit(g.cols, g.rows);
      if (a >= MIN_CELL || b >= MIN_CELL) tr = b > a;
      else tr = over(g.cols, g.rows) < over(g.rows, g.cols);
    }
    const [R, C] = tr ? [g.cols, g.rows] : [g.rows, g.cols];
    const size = Math.max(MIN_CELL, Math.min(MAX_CELL, fit(R, C)));
    const key = `${g.id}|${tr}`;
    if (force || key !== view.key) {
      view = { tr, cs: size, key };
      build(R, C);
    }
    view.cs = size;
    el.board.style.setProperty('--cs', `${size}px`);
    el.board.style.gridTemplateColumns = `repeat(${C}, ${size}px)`;
    el.board.classList.toggle('pans', C * (size + GAP) > W + GAP || R * (size + GAP) > H + GAP);
  }

  function build(R, C) {
    const frag = document.createDocumentFragment();
    cells = new Array(g.n);
    shown = new Array(g.n).fill('');
    for (let dr = 0; dr < R; dr++) {
      for (let dc = 0; dc < C; dc++) {
        const i = fromDisp(dr, dc);
        const e = document.createElement('div');
        e.className = 'c';
        e.dataset.i = i;
        e.setAttribute('role', 'gridcell');
        cells[i] = e;
        frag.appendChild(e);
      }
    }
    el.board.replaceChildren(frag);
    render();
  }

  function render() {
    const over = g.status === 'won' || g.status === 'lost';
    for (let i = 0; i < g.n; i++) {
      const s = g.st[i];
      let cls = 'c';
      let txt = '';
      if (s === 1) {
        cls += ' o';
        if (g.adj[i]) { cls += ` n${g.adj[i]}`; txt = String(g.adj[i]); }
      } else if (g.status === 'lost' && g.mine[i] && s !== 2) {
        cls += i === g.boom ? ' o m x' : ' o m';
      } else {
        cls += ' h';
        if (s === 2) cls += g.status === 'lost' && !g.mine[i] ? ' f wf' : ' f';
      }
      if (kb && i === cursor && !over) cls += ' cur';
      if (shown[i] !== cls) {
        shown[i] = cls;
        const e = cells[i];
        e.className = cls;
        e.textContent = txt;
        e.setAttribute('aria-label', s === 1 ? (txt || 'clear') : s === 2 ? 'flag' : 'hidden');
      }
    }
    el.board.classList.toggle('won', g.status === 'won');
    el.board.classList.toggle('lost', g.status === 'lost');
    el.left.textContent = String(g.mines - g.flags);
  }

  function syncControls() {
    for (const b of el.modes.children) b.setAttribute('aria-checked', String(b.dataset.m === mode));
  }

  // ---------- actions ----------
  function act(i, kind) {
    if (!live()) return;
    if (g.st[i] === 1) chord(i);
    else if (kind === 'flag' || mode === 'flag') toggleFlag(i);
    else if (g.st[i] === 0) dig(i);
    if (live()) render();
    save();
  }

  function cellIndex(target) {
    const c = target && target.closest ? target.closest('.c') : null;
    return c && el.board.contains(c) ? +c.dataset.i : -1;
  }

  // Pointer input: mouse left = mode action, right = flag; touch tap = mode action, long-press = flag.
  let press = null;
  let lastPointer = 'mouse';
  el.board.addEventListener('pointerdown', (e) => {
    lastPointer = e.pointerType;
    const i = cellIndex(e.target);
    if (i < 0) return;
    if (kb) { kb = false; render(); }
    if (e.pointerType === 'mouse') {
      if (e.button === 2) { act(i, 'flag'); return; }
      if (e.button !== 0 && e.button !== 1) return;
      press = { id: e.pointerId, i, kind: e.button === 1 ? 'chord' : 'primary', mouse: true };
      cells[i].classList.add('pr');
      return;
    }
    if (press && press.timer) clearTimeout(press.timer);
    const p = { id: e.pointerId, i, x: e.clientX, y: e.clientY, kind: 'primary' };
    p.timer = setTimeout(() => {
      if (press !== p) return;
      p.done = true;
      cells[p.i].classList.remove('pr');
      act(p.i, g.st[p.i] === 1 ? 'primary' : 'flag');
    }, LONG_PRESS_MS);
    press = p;
    cells[i].classList.add('pr');
  });

  function endPress() {
    if (!press) return;
    if (press.timer) clearTimeout(press.timer);
    if (cells[press.i]) cells[press.i].classList.remove('pr');
    press = null;
  }

  el.board.addEventListener('pointermove', (e) => {
    if (!press || press.id !== e.pointerId || press.mouse) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) endPress(); // panning, not tapping
  });
  el.board.addEventListener('pointerup', (e) => {
    if (!press || press.id !== e.pointerId) return;
    const p = press;
    endPress();
    if (p.done) return;
    if (p.mouse && cellIndex(document.elementFromPoint(e.clientX, e.clientY)) !== p.i) return; // released elsewhere
    if (p.kind === 'chord') { chord(p.i); if (live()) render(); save(); return; }
    act(p.i, 'primary');
  });
  el.board.addEventListener('pointercancel', endPress);
  el.board.addEventListener('pointerleave', (e) => { if (press && press.mouse && press.id === e.pointerId) endPress(); });
  el.board.addEventListener('contextmenu', (e) => e.preventDefault());
  // Long-press on iOS can start a text selection or callout; suppress it.
  el.board.addEventListener('selectstart', (e) => e.preventDefault());

  // ---------- keyboard ----------
  function moveCursor(dr, dc) {
    const [R, C] = view.tr ? [g.cols, g.rows] : [g.rows, g.cols];
    let [r, c] = toDisp(cursor);
    r = Math.min(R - 1, Math.max(0, r + dr));
    c = Math.min(C - 1, Math.max(0, c + dc));
    cursor = fromDisp(r, c);
    kb = true;
    render();
    const e = cells[cursor];
    if (e) e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  document.addEventListener('keydown', (e) => {
    if (menu.open) return; // the menu handles its own keys (Esc resumes)
    if (!el.confirm.hidden) {
      if (e.key === 'Escape') keepPlaying();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onButton = document.activeElement && document.activeElement.closest && document.activeElement.closest('button, a');
    const k = e.key;
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (moves[k]) {
      if (onButton && document.activeElement.closest('.seg')) return; // let arrow keys move within segmented controls
      e.preventDefault();
      if (!el.end.hidden) return;
      moveCursor(...moves[k]);
      return;
    }
    if ((k === ' ' || k === 'Enter') && !onButton) {
      e.preventDefault();
      if (!el.end.hidden) return;
      kb = true;
      act(cursor, 'primary');
      return;
    }
    if (k === 'f' || k === 'F') { if (el.end.hidden) { kb = true; act(cursor, 'flag'); } return; }
    if (k === 'n' || k === 'N') { newGame(g.d); return; }
    if (k === '?' || k === 'h' || k === 'H') { openMenu(true); return; }
    if (k === 'Escape') {
      if (!el.end.hidden) el.end.hidden = true;
      else openMenu();
    }
  });

  // ---------- controls ----------
  el.modes.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    mode = b.dataset.m === 'flag' ? 'flag' : 'dig';
    store.set('mode', mode);
    syncControls();
  });
  el.newBtn.addEventListener('click', () => newGame(g.d));
  el.againBtn.addEventListener('click', () => newGame(g.d));
  el.closeEndBtn.addEventListener('click', () => { el.end.hidden = true; el.newBtn.focus({ preventScroll: true }); });

  el.menuBtn.addEventListener('click', () => openMenu());

  // ---------- menu ----------
  const paused = () => menu.open || !el.confirm.hidden;
  function blurActive() {
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }
  function openMenu(howTo = false) {
    endPress();
    stopClock();
    menu.show();
    if (howTo) menu.el.querySelector('.sm-how').open = true;
  }
  function resumeGame() {
    blurActive();
    startClock();
  }
  // Play from the menu: a game that has been dug into asks before it is thrown away.
  let pendingDiff = 'easy';
  function play(opts) {
    const d = DIFFS[opts.difficulty] ? opts.difficulty : 'easy';
    if (g.status !== 'playing') { newGame(d); blurActive(); return; }
    pendingDiff = d;
    el.confirmTitle.textContent = `Start a new ${DIFFS[d].label} game?`;
    el.confirm.hidden = false;
    el.confirmYes.focus({ preventScroll: true });
  }
  function keepPlaying() {
    el.confirm.hidden = true;
    resumeGame();
  }
  el.confirmYes.addEventListener('click', () => { el.confirm.hidden = true; newGame(pendingDiff); blurActive(); });
  el.confirmNo.addEventListener('click', keepPlaying);
  el.confirm.addEventListener('click', (e) => { if (e.target === el.confirm) keepPlaying(); });

  const menu = startMenu({
    emoji: '💣', title: 'Mines', tagline: 'Clear the field using the numbers. One wrong tap and it\'s over.',
    options: [{
      key: 'difficulty', label: 'Difficulty', value: DIFFS[store.get('diff', 'easy')] ? store.get('diff', 'easy') : 'easy',
      choices: Object.entries(DIFFS).map(([value, d]) => ({ value, label: d.label })),
    }],
    best: (o) => {
      const b = store.get(`best.${o.difficulty}`, null);
      const { label, rows, cols, mines } = DIFFS[o.difficulty];
      return `${label}: ${rows}×${cols}, ${mines} mines · ${b == null ? 'no best yet' : `best ${fmt(b)}`}`;
    },
    howTo: [
      'Dig every square that has no mine. Your first dig is always safe.',
      'A number shows how many of the 8 squares around it hide a mine.',
      'Flag a mine: right-click, long-press, or switch the bottom toggle to Flag.',
      'Tap a number whose mines are all flagged to dig the rest around it.',
      'Keys: arrows move, Space digs, F flags, N new game, Esc menu.',
    ],
    onPlay: play,
    canResume: () => live() && !g.fresh,
    onResume: resumeGame,
    storageKey: KEY + 'menu',
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopClock(); save(); } else startClock();
  });
  window.addEventListener('pagehide', save);
  new ResizeObserver(() => layout(false)).observe(el.stage);

  const touchFirst = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  el.tip.textContent = touchFirst ? 'Long-press to flag' : 'Right-click to flag';

  // ---------- start ----------
  // A saved game waits behind the menu (Resume); otherwise a board for the chosen difficulty does.
  if (restore()) {
    cursor = Math.floor(g.rows / 2) * g.cols + Math.floor(g.cols / 2);
    syncControls();
    showBest();
    layout(true);
    showTime();
  } else {
    newGame(menu.options().difficulty);
    g.fresh = true; // nothing to resume until a game is started from the menu
  }
  menu.show();

  // Small hook for automated tests and the curious.
  window.__mines = {
    get state() {
      return { d: g.d, rows: g.rows, cols: g.cols, status: g.status, transposed: view.tr, cell: view.cs,
        mine: Array.from(g.mine), st: Array.from(g.st), adj: Array.from(g.adj), opened: g.opened, flags: g.flags };
    },
    cellEl: (i) => cells[i],
    act: (i, kind = 'primary') => act(i, kind),
  };
})();
