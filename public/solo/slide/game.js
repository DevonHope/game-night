import { startMenu } from '/solo/common/menu.js';

(() => {
  // ---------- storage ----------
  const KEY = 'gn.solo.slide.';
  const store = {
    get(k, d) {
      try { const v = localStorage.getItem(KEY + k); return v === null ? d : JSON.parse(v); } catch { return d; }
    },
    set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  const SIZES = [3, 4, 5];
  const TAP_PX = 12;

  // ---------- elements ----------
  const $ = (id) => document.getElementById(id);
  const el = {
    stage: $('stage'), board: $('board'), confetti: $('confetti'), moves: $('moves'), time: $('time'), best: $('best'),
    overlay: $('overlay'), kicker: $('panelKicker'), resMoves: $('resMoves'), resTime: $('resTime'),
    pbMoves: $('pbMoves'), pbTime: $('pbTime'), resBest: $('resBest'), againBtn: $('againBtn'), closeBtn: $('closeBtn'),
    menuBtn: $('menuBtn'), newBtn: $('newBtn'),
  };
  const inner = document.createElement('div');
  inner.className = 'inner';
  el.board.appendChild(inner);

  // ---------- state ----------
  let n = 4;               // board size; set from the menu at boot
  let tiles = [];          // tiles[pos] = tile number, 0 = gap
  let tileEls = [];        // tileEls[number] = element
  let state = 'ready';     // ready | playing | won
  let moves = 0;
  let elapsed = 0, since = 0, running = false, ticker = 0;

  const solvedArr = (size) => Array.from({ length: size * size }, (_, i) => (i + 1) % (size * size));
  const isSolved = (a) => a.every((v, i) => v === (i + 1) % a.length);

  // ---------- puzzle maths ----------
  function solvable(a, size) {
    const t = a.filter((v) => v);
    let inv = 0;
    for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) if (t[i] > t[j]) inv++;
    if (size % 2) return inv % 2 === 0;
    const gapRowFromBottom = size - Math.floor(a.indexOf(0) / size);
    return (inv + gapRowFromBottom) % 2 === 1;
  }

  // uniformly random solvable arrangement: shuffle, then fix parity by swapping two tiles
  function shuffled(size) {
    const N = size * size;
    let a;
    do {
      a = solvedArr(size);
      for (let i = N - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      if (!solvable(a, size)) {
        const [i, j] = a[0] && a[1] ? [0, 1] : [N - 2, N - 1];
        [a[i], a[j]] = [a[j], a[i]];
      }
    } while (a.filter((v, i) => v && v !== i + 1).length < N / 2);
    return a;
  }

  // ---------- timer ----------
  const now = () => performance.now();
  const timeMs = () => elapsed + (running ? now() - since : 0);
  function fmt(ms) {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }
  function runClock(on) {
    if (on && !running) { running = true; since = now(); }
    if (!on && running) { elapsed += now() - since; running = false; }
    clearInterval(ticker);
    ticker = 0;
    // display ticker only; it does not fetch anything
    if (running) ticker = setInterval(updateHud, 250);
    updateHud();
  }

  // ---------- rendering ----------
  function build() {
    inner.textContent = '';
    tileEls = [];
    el.board.style.setProperty('--n', n);
    for (let v = 1; v < n * n; v++) {
      const t = document.createElement('div');
      t.className = 'pz';
      t.dataset.v = v;
      t.dataset.row = Math.floor((v - 1) / n) % 5;
      t.style.setProperty('--i', v);
      const f = document.createElement('div');
      f.className = 'pz-face';
      f.textContent = v;
      t.appendChild(f);
      inner.appendChild(t);
      tileEls[v] = t;
    }
  }

  function render() {
    tiles.forEach((v, pos) => {
      if (!v) return;
      const t = tileEls[v];
      t.style.setProperty('--x', pos % n);
      t.style.setProperty('--y', Math.floor(pos / n));
      t.classList.toggle('home', pos === v - 1);
    });
    el.board.classList.toggle('idle', state !== 'playing');
    updateHud();
  }

  function bestFor(size) {
    const b = store.get('best.' + size, null);
    return b && typeof b === 'object' ? b : null;
  }

  function updateHud() {
    el.moves.textContent = moves;
    el.time.textContent = fmt(timeMs());
    const b = bestFor(n);
    el.best.textContent = b ? `${b.moves} · ${fmt(b.ms)}` : '–';
  }

  // ---------- moves ----------
  // slide the tile at pos (and any tiles between it and the gap) into the gap
  function slideAt(pos) {
    if (state !== 'playing' || pos < 0 || pos >= n * n) return 0;
    const g = tiles.indexOf(0);
    const gr = Math.floor(g / n), gc = g % n, r = Math.floor(pos / n), c = pos % n;
    if (pos === g || (r !== gr && c !== gc)) return 0;
    const stepPos = r === gr ? (c > gc ? 1 : -1) : (r > gr ? n : -n);
    let gap = g, count = 0;
    while (gap !== pos) {
      const next = gap + stepPos;
      tiles[gap] = tiles[next];
      tiles[next] = 0;
      gap = next;
      count++;
    }
    if (!moves && !running) runClock(true);
    moves += count;
    render();
    if (isSolved(tiles)) win();
    return count;
  }

  // arrow semantics: the tile next to the gap moves in direction d
  function push(d) {
    const g = tiles.indexOf(0);
    const gr = Math.floor(g / n), gc = g % n;
    const from = { left: [gr, gc + 1], right: [gr, gc - 1], up: [gr + 1, gc], down: [gr - 1, gc] }[d];
    if (!from) return 0;
    const [r, c] = from;
    if (r < 0 || c < 0 || r >= n || c >= n) return 0;
    return slideAt(r * n + c);
  }

  // ---------- game flow ----------
  function newGame(size = n) {
    n = size;
    build();
    tiles = shuffled(n);
    moves = 0;
    elapsed = 0;
    runClock(false);
    state = 'playing';
    el.board.classList.remove('won');
    stopConfetti();
    hidePanel();
    render();
    blurActive();
  }

  // The solved board for a size, shown behind the menu until Play.
  function showSolved(size) {
    n = size;
    hidePanel();
    el.board.classList.remove('won');
    stopConfetti();
    build();
    tiles = solvedArr(n);
    moves = 0;
    elapsed = 0;
    runClock(false);
    state = 'ready';
    render();
  }

  function win() {
    state = 'won';
    runClock(false);
    const ms = Math.round(elapsed);
    const prev = bestFor(n);
    const best = {
      moves: prev ? Math.min(prev.moves, moves) : moves,
      ms: prev ? Math.min(prev.ms, ms) : ms,
    };
    const pbMoves = !prev || moves < prev.moves;
    const pbTime = !prev || ms < prev.ms;
    store.set('best.' + n, best);
    render();
    el.board.classList.add('won');
    confetti();
    setTimeout(() => {
      if (state !== 'won') return;
      showWon({ ms, best, pbMoves: pbMoves && !!prev, pbTime: pbTime && !!prev, first: !prev });
    }, 750);
  }

  // Solved card; the start screen is the shared menu.
  function showWon(info) {
    el.overlay.hidden = false;
    el.kicker.textContent = `${n}×${n} solved`;
    el.resMoves.textContent = moves;
    el.resTime.textContent = fmt(info.ms);
    el.pbMoves.hidden = !info.pbMoves;
    el.pbTime.hidden = !info.pbTime;
    el.resBest.textContent = info.first
      ? `First ${n}×${n} solve. That's your record to beat.`
      : `Best ${n}×${n}: ${info.best.moves} moves · ${fmt(info.best.ms)}`;
    if (!matchMedia('(pointer: coarse)').matches) el.againBtn.focus({ preventScroll: true });
  }
  function hidePanel() { el.overlay.hidden = true; }

  function blurActive() {
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }

  function abandonOk() {
    return state !== 'playing' || moves < 10 || window.confirm('Abandon this puzzle and shuffle a new one?');
  }

  // ---------- celebration ----------
  let confettiRaf = 0;
  function stopConfetti() {
    cancelAnimationFrame(confettiRaf);
    confettiRaf = 0;
    const c = el.confetti;
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
  }
  function confetti() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const c = el.confetti, ctx = c.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth, h = c.clientHeight;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const colors = ['#b388ff', '#9fa8ff', '#f39ad8', '#ffb38a', '#8fe3d6', '#ffd166'];
    const parts = Array.from({ length: 140 }, () => ({
      x: w / 2 + (Math.random() - 0.5) * w * 0.3, y: h * 0.45,
      vx: (Math.random() - 0.5) * w * 1.6, vy: -(0.6 + Math.random()) * h * 1.1,
      s: 5 + Math.random() * 6, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 12,
      col: colors[Math.floor(Math.random() * colors.length)],
    }));
    const t0 = now();
    let last = t0;
    cancelAnimationFrame(confettiRaf);
    const tick = (t) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const life = (t - t0) / 2600;
      if (life >= 1) { stopConfetti(); return; }
      ctx.globalAlpha = life > 0.7 ? (1 - life) / 0.3 : 1;
      for (const p of parts) {
        p.vy += h * 1.6 * dt;
        p.vx *= 0.985;
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.col;
        ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
        ctx.restore();
      }
      confettiRaf = requestAnimationFrame(tick);
    };
    confettiRaf = requestAnimationFrame(tick);
  }

  // ---------- input ----------
  let ptr = null;
  el.board.addEventListener('pointerdown', (e) => {
    if (state !== 'playing' || (e.button !== undefined && e.button > 0)) return;
    ptr = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try { el.board.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  el.board.addEventListener('pointerup', (e) => {
    if (!ptr || e.pointerId !== ptr.id) return;
    const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
    const start = ptr;
    ptr = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < TAP_PX) {
      const r = inner.getBoundingClientRect();
      const c = Math.floor(((start.x - r.left) / r.width) * n);
      const rr = Math.floor(((start.y - r.top) / r.height) * n);
      if (c >= 0 && rr >= 0 && c < n && rr < n) slideAt(rr * n + c);
    } else {
      push(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    }
  });
  el.board.addEventListener('pointercancel', () => { ptr = null; });
  el.board.addEventListener('contextmenu', (e) => e.preventDefault());

  const KEYS = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right',
  };
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || menu.open) return; // the menu handles its own keys (Esc resumes)
    if (e.key === 'Escape') { openMenu(); return; }
    const d = KEYS[e.key];
    if (d && state === 'playing') { e.preventDefault(); push(d); return; }
    if (d) e.preventDefault();
    if (e.key === 'Enter' && state !== 'playing' && e.target === document.body) { e.preventDefault(); newGame(); }
  });

  el.againBtn.addEventListener('click', () => newGame());
  el.closeBtn.addEventListener('click', hidePanel);
  el.newBtn.addEventListener('click', () => { if (abandonOk()) newGame(); });
  el.menuBtn.addEventListener('click', openMenu);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) runClock(false);
    else resumeClock();
  });

  // ---------- menu ----------
  function openMenu() {
    runClock(false);
    menu.show();
  }
  function resumeClock() {
    if (state === 'playing' && moves > 0 && !menu.open) runClock(true);
  }
  const legacySize = store.get('size', 4);
  const menu = startMenu({
    emoji: '🧩', title: 'Slide', tagline: 'Slide the numbered tiles back into order in as few moves as you can.',
    options: [{
      key: 'size', label: 'Board size', value: SIZES.includes(legacySize) ? legacySize : 4,
      choices: SIZES.map((size) => ({ value: size, label: `${size}×${size}` })),
    }],
    best: (o) => {
      const b = bestFor(o.size);
      return b ? `Best ${o.size}×${o.size}: ${b.moves} moves · ${fmt(b.ms)}` : `No ${o.size}×${o.size} record yet`;
    },
    howTo: [
      'Put the tiles back in order, with the gap in the bottom-right corner.',
      'Tap a tile in line with the gap to slide it (and any tiles between) into the gap.',
      'Or swipe, or use arrow keys / WASD: the tile next to the gap moves that way.',
      'The clock starts with your first move. Fewest moves and fastest time are saved per size.',
    ],
    onPlay: (o) => {
      if (!abandonOk()) { resumeClock(); return; }
      newGame(SIZES.includes(o.size) ? o.size : 4);
    },
    onOption: (key, size) => { if (state !== 'playing') showSolved(size); }, // preview the size between games
    canResume: () => state === 'playing',
    onResume: resumeClock,
    storageKey: KEY + 'menu',
  });

  // ---------- boot ----------
  showSolved(SIZES.includes(menu.options().size) ? menu.options().size : 4);
  menu.show();

  // small hook for automated tests
  window.__slide = {
    get n() { return n; }, get tiles() { return tiles.slice(); }, get moves() { return moves; },
    get state() { return state; }, get timeMs() { return timeMs(); },
    solvable, shuffled, newGame, slideAt, push,
    setTiles(a) { tiles = a.slice(); render(); },
  };
})();
