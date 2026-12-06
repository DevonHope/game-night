import { startMenu } from '/solo/common/menu.js';

(() => {
  // ---------- storage ----------
  const KEY = 'gn.solo.snake.';
  const store = {
    get(k, d) {
      try { const v = localStorage.getItem(KEY + k); return v === null ? d : JSON.parse(v); } catch { return d; }
    },
    set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  // ---------- constants ----------
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
  const SHORT_SIDE = 18;           // cells along the shorter side of the play area
  const MAX_LONG = 32;             // cap for the longer side
  const BASE_TICK = 150;           // ms per step at the start
  const TICK_STEP = 3;             // ms faster per berry
  const MIN_TICK = 65;
  const MAX_QUEUE = 2;
  const SWIPE_PX = 22;
  const MODES = {
    walls: 'Hitting the edge ends the game.',
    wrap: 'Go off one edge, come back on the other.',
  };

  // ---------- elements ----------
  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const canvas = $('board');
  const ctx = canvas.getContext('2d');
  const el = {
    score: $('score'), best: $('best'), menuBtn: $('menuBtn'), newBtn: $('newBtn'), modeTag: $('modeTag'),
    overlay: $('overlay'), kicker: $('panelKicker'), title: $('panelTitle'), resScore: $('resScore'),
    resBest: $('resBest'), newBest: $('newBest'), againBtn: $('againBtn'), overMenuBtn: $('overMenuBtn'), dpad: $('dpad'),
  };

  // ---------- state ----------
  let mode = 'walls'; // set from the menu at boot
  let state = 'ready'; // ready | playing | paused (menu open mid-game) | over
  let cols = SHORT_SIDE, rows = SHORT_SIDE;
  let snake = [], dir = 'right', queue = [], food = null, score = 0, tickMs = BASE_TICK;
  let acc = 0, lastT = 0, raf = 0, frozen = false, cell = 16, dpr = 1, overAt = 0;

  const bestOf = (m) => Number(store.get('best.' + m, 0)) || 0;

  // ---------- grid & sizing ----------
  function stageSize() {
    const r = stage.getBoundingClientRect();
    return { w: Math.max(80, r.width), h: Math.max(80, r.height) };
  }

  function pickGrid() {
    const { w, h } = stageSize();
    const ratio = Math.max(w, h) / Math.min(w, h);
    const long = Math.max(SHORT_SIDE, Math.min(MAX_LONG, Math.round(SHORT_SIDE * ratio)));
    if (w >= h) { cols = long; rows = SHORT_SIDE; } else { cols = SHORT_SIDE; rows = long; }
  }

  function fitCanvas() {
    const { w, h } = stageSize();
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    // whole device pixels per cell keeps the grid crisp
    const devCell = Math.max(4, Math.floor(Math.min(w / cols, h / rows) * dpr));
    cell = devCell;
    canvas.width = cols * devCell;
    canvas.height = rows * devCell;
    canvas.style.width = (canvas.width / dpr) + 'px';
    canvas.style.height = (canvas.height / dpr) + 'px';
    draw(performance.now());
  }

  // ---------- game logic ----------
  function reset() {
    pickGrid();
    const y = Math.floor(rows / 2);
    const x = Math.max(3, Math.floor(cols / 3));
    snake = [{ x, y }, { x: x - 1, y }, { x: x - 2, y }];
    dir = 'right';
    queue = [];
    score = 0;
    tickMs = BASE_TICK;
    acc = 0;
    spawnFood();
    fitCanvas();
    updateHud();
  }

  function spawnFood() {
    const taken = new Set(snake.map((c) => c.y * cols + c.x));
    const free = [];
    for (let i = 0; i < cols * rows; i++) if (!taken.has(i)) free.push(i);
    if (!free.length) { food = null; return; }
    const i = free[Math.floor(Math.random() * free.length)];
    food = { x: i % cols, y: Math.floor(i / cols), born: performance.now() };
  }

  function turn(d) {
    if (!DIRS[d]) return false;
    // a key still held from the crash shouldn't skip the game-over screen
    if (state === 'over' && performance.now() - overAt < 700) return false;
    if (state === 'ready' || state === 'over') start();
    if (state === 'paused') resume();
    if (state !== 'playing') return false;
    const last = queue.length ? queue[queue.length - 1] : dir;
    if (d === last || d === OPP[last] || queue.length >= MAX_QUEUE) return false;
    queue.push(d);
    return true;
  }

  function step() {
    if (queue.length) dir = queue.shift();
    const [dx, dy] = DIRS[dir];
    const head = snake[0];
    let nx = head.x + dx, ny = head.y + dy;
    if (mode === 'wrap') {
      nx = (nx + cols) % cols;
      ny = (ny + rows) % rows;
    } else if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) {
      return die();
    }
    const eating = food && food.x === nx && food.y === ny;
    // the tail cell frees up this step unless we are growing
    const body = eating ? snake : snake.slice(0, -1);
    if (body.some((c) => c.x === nx && c.y === ny)) return die();
    snake.unshift({ x: nx, y: ny });
    if (eating) {
      score++;
      tickMs = Math.max(MIN_TICK, BASE_TICK - score * TICK_STEP);
      spawnFood();
      updateHud();
      if (!food) return die(true); // filled the whole board
    } else {
      snake.pop();
    }
  }

  function die(won = false) {
    state = 'over';
    overAt = performance.now();
    stopLoop();
    const prev = bestOf(mode);
    const isBest = score > prev;
    if (isBest) store.set('best.' + mode, score);
    updateHud();
    draw(performance.now());
    showOver({ isBest, won });
    if (navigator.vibrate && !won) { try { navigator.vibrate(60); } catch { /* ignore */ } }
  }

  // ---------- flow ----------
  function start() {
    reset();
    state = 'playing';
    menu.hide();
    hidePanel();
    blurActive();
    startLoop();
    updateHud();
  }

  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    stopLoop();
    draw(performance.now());
    updateHud();
    menu.show();
  }

  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    menu.hide();
    hidePanel();
    blurActive();
    startLoop();
    updateHud();
  }

  function startLoop() {
    cancelAnimationFrame(raf);
    lastT = performance.now();
    acc = 0;
    raf = requestAnimationFrame(frame);
  }
  function stopLoop() { cancelAnimationFrame(raf); raf = 0; }

  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (state === 'playing' && !frozen) {
      acc += Math.min(t - lastT, 250); // don't fast-forward after a stall
      while (acc >= tickMs && state === 'playing') { acc -= tickMs; step(); }
    }
    lastT = t;
    draw(t);
  }

  function blurActive() {
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }

  // ---------- HUD & panels ----------
  function updateHud() {
    el.score.textContent = score;
    el.best.textContent = Math.max(bestOf(mode), state === 'over' ? 0 : score);
    el.modeTag.textContent = mode === 'wrap' ? 'Wrap' : 'Walls';
  }

  // Game-over card; the start/pause screen is the shared menu.
  function showOver(info) {
    el.overlay.hidden = false;
    el.kicker.textContent = info.won ? 'Board cleared' : 'Game over';
    el.title.textContent = info.won ? 'You filled it!' : 'Ouch!';
    el.resScore.textContent = score;
    el.resBest.textContent = bestOf(mode);
    el.newBest.hidden = !info.isBest;
    if (!matchMedia('(pointer: coarse)').matches) el.againBtn.focus({ preventScroll: true });
  }
  function hidePanel() { el.overlay.hidden = true; }

  // Mode changes apply between games only; mid-game (paused) the menu's choice waits for Play.
  function setMode(m) {
    if (!MODES[m] || state === 'playing' || state === 'paused') return;
    mode = m;
    if (state === 'over') { state = 'ready'; hidePanel(); reset(); }
    updateHud();
    draw(performance.now());
  }

  function setDpad(on) {
    el.dpad.hidden = !on;
    requestAnimationFrame(fitCanvas);
  }

  function openMenu() {
    if (state === 'playing') pause();
    else menu.show();
  }

  // ---------- drawing ----------
  // pastels by day and by night (theme.js); redrawn when the player switches
  const PALETTES = {
    day: {
      board: '#f8f4ec', boardAlt: '#f1ece2', walls: 'rgba(229,128,138,0.5)', wrap: 'rgba(95,180,140,0.5)',
      head: '#6cc49a', tail: '#8aaee6', food: '#ef93ae', leaf: '#93c870', dead: '#e5808a',
      shine: 'rgba(255,255,255,0.65)', eye: '#ffffff', pupil: '#2f3446',
    },
    night: {
      board: '#1c1f2c', boardAlt: '#212538', walls: 'rgba(242,160,168,0.4)', wrap: 'rgba(158,216,182,0.35)',
      head: '#9ed8b6', tail: '#7f9fd4', food: '#f2a3bd', leaf: '#b9d98a', dead: '#f2a0a8',
      shine: 'rgba(255,255,255,0.5)', eye: '#ffffff', pupil: '#1c1f2c',
    },
  };
  let COLORS = PALETTES[GNTheme.mode()];
  GNTheme.onChange((m) => { COLORS = PALETTES[m]; draw(performance.now()); });

  function mix(a, b, t) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = (s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
    return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }

  function draw(t) {
    const c = cell;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.board;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = COLORS.boardAlt;
    for (let y = 0; y < rows; y++) for (let x = (y & 1); x < cols; x += 2) ctx.fillRect(x * c, y * c, c, c);
    if (mode === 'walls') {
      ctx.strokeStyle = COLORS.walls;
      ctx.lineWidth = Math.max(2, c * 0.08);
      ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, canvas.width - ctx.lineWidth, canvas.height - ctx.lineWidth);
    } else {
      ctx.setLineDash([c * 0.3, c * 0.3]);
      ctx.strokeStyle = COLORS.wrap;
      ctx.lineWidth = Math.max(2, c * 0.06);
      ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, canvas.width - ctx.lineWidth, canvas.height - ctx.lineWidth);
      ctx.setLineDash([]);
    }

    // food
    if (food) {
      const pulse = state === 'playing' ? 0.5 + 0.5 * Math.sin((t - food.born) / 180) : 0.5;
      const cx = (food.x + 0.5) * c, cy = (food.y + 0.55) * c;
      const r = c * (0.3 + 0.04 * pulse);
      ctx.save();
      ctx.shadowColor = COLORS.food;
      ctx.shadowBlur = c * (0.4 + 0.4 * pulse);
      ctx.fillStyle = COLORS.food;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.fillStyle = COLORS.shine;
      ctx.beginPath(); ctx.arc(cx - r * 0.35, cy - r * 0.35, r * 0.25, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COLORS.leaf;
      ctx.beginPath(); ctx.ellipse(cx + r * 0.3, cy - r * 1.05, r * 0.42, r * 0.2, -0.5, 0, Math.PI * 2); ctx.fill();
    }

    // snake: rounded cells joined by bridges to the next segment
    const n = snake.length;
    const pad = Math.max(1, Math.round(c * 0.1));
    const dead = state === 'over';
    for (let i = n - 1; i >= 0; i--) {
      const s = snake[i];
      const col = dead && i === 0 ? COLORS.dead : mix(COLORS.head, COLORS.tail, n > 1 ? i / (n - 1) : 0);
      ctx.fillStyle = col;
      roundRect(s.x * c + pad, s.y * c + pad, c - 2 * pad, c - 2 * pad, c * 0.28);
      ctx.fill();
      if (i > 0) {
        const p = snake[i - 1];
        const dx = p.x - s.x, dy = p.y - s.y;
        if (Math.abs(dx) + Math.abs(dy) === 1) { // skip across a wrap seam
          const x = Math.min(p.x, s.x) * c + (dx ? c / 2 : pad);
          const y = Math.min(p.y, s.y) * c + (dy ? c / 2 : pad);
          ctx.fillRect(x, y, dx ? c : c - 2 * pad, dy ? c : c - 2 * pad);
        }
      }
    }
    if (n) drawEyes(snake[0], c, dead);
  }

  function drawEyes(h, c, dead) {
    const [dx, dy] = DIRS[dir];
    const cx = (h.x + 0.5) * c, cy = (h.y + 0.5) * c;
    const fwd = c * 0.14, side = c * 0.19, r = c * 0.11;
    for (const sgn of [-1, 1]) {
      const ex = cx + dx * fwd + -dy * side * sgn;
      const ey = cy + dy * fwd + dx * side * sgn;
      if (dead) {
        ctx.strokeStyle = COLORS.pupil; ctx.lineWidth = Math.max(1.5, c * 0.06);
        ctx.beginPath();
        ctx.moveTo(ex - r, ey - r); ctx.lineTo(ex + r, ey + r);
        ctx.moveTo(ex + r, ey - r); ctx.lineTo(ex - r, ey + r);
        ctx.stroke();
      } else {
        ctx.fillStyle = COLORS.eye;
        ctx.beginPath(); ctx.arc(ex, ey, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = COLORS.pupil;
        ctx.beginPath(); ctx.arc(ex + dx * r * 0.4, ey + dy * r * 0.4, r * 0.55, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  // ---------- input ----------
  const KEYS = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right',
  };

  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const d = KEYS[e.key];
    if (d) {
      if (e.target.closest && e.target.closest('summary, details') && state !== 'playing') return;
      e.preventDefault();
      turn(d);
      return;
    }
    if (e.key === ' ' || e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
      // Space on a focused menu button presses that button instead.
      const onButton = e.key === ' ' && e.target.closest && e.target.closest('button, a, summary');
      if (state === 'playing') { e.preventDefault(); pause(); }
      else if (state === 'paused' && e.key !== 'Escape' && !onButton) { e.preventDefault(); resume(); }
      else if ((state === 'ready' || state === 'over') && e.key === ' ' && e.target === document.body) { e.preventDefault(); start(); }
      else if (state === 'over' && e.key === 'Escape' && !menu.open) openMenu();
      return;
    }
    if (e.key === 'Enter' && (state === 'ready' || state === 'over') && e.target === document.body) {
      e.preventDefault(); start();
    }
  });

  // swipes anywhere on the board; one gesture can chain several turns
  let swipe = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.panel')) return;
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_PX) return;
    const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    if (state === 'playing') turn(d);
    swipe.x = e.clientX; swipe.y = e.clientY;
  });
  const endSwipe = (e) => { if (swipe && e.pointerId === swipe.id) swipe = null; };
  stage.addEventListener('pointerup', endSwipe);
  stage.addEventListener('pointercancel', endSwipe);

  el.dpad.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.pad');
    if (!b) return;
    e.preventDefault();
    b.classList.add('active');
    setTimeout(() => b.classList.remove('active'), 120);
    turn(b.dataset.dir);
  });
  el.dpad.addEventListener('contextmenu', (e) => e.preventDefault());

  el.againBtn.addEventListener('click', start);
  el.overMenuBtn.addEventListener('click', openMenu);
  el.newBtn.addEventListener('click', start); // quick restart, same mode
  el.menuBtn.addEventListener('click', openMenu);

  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('blur', () => pause());

  // keep the board fitted; only re-pick the grid shape between games
  let resizeQueued = false;
  new ResizeObserver(() => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      if (state === 'ready') reset(); else fitCanvas();
    });
  }).observe(stage);

  // ---------- menu ----------
  const legacyMode = store.get('mode', 'walls');
  const menu = startMenu({
    emoji: '🐍', title: 'Snake', tagline: 'Eat, grow, and don\'t bite yourself. It only gets faster.',
    options: [
      { key: 'mode', label: 'Mode', value: MODES[legacyMode] ? legacyMode : 'walls',
        choices: [{ value: 'walls', label: 'Walls' }, { value: 'wrap', label: 'Wrap' }] },
      { key: 'dpad', label: 'On-screen D-pad', value: store.get('dpad', matchMedia('(pointer: coarse)').matches) ? 'on' : 'off',
        choices: [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }] },
    ],
    best: (o) => `Best in ${o.mode === 'wrap' ? 'Wrap' : 'Walls'}: ${bestOf(o.mode)}`,
    howTo: [
      'Eat the berries to grow. Each one speeds you up a little.',
      'Don\'t run into yourself (or the walls, in Walls mode).',
      'Steer with arrow keys or WASD, swipe on the board, or use the D-pad.',
      'Space, P or Esc pauses and opens this menu.',
    ],
    onPlay: (o) => { mode = MODES[o.mode] ? o.mode : 'walls'; start(); },
    onOption: (key, value) => {
      if (key === 'mode') setMode(value);
      if (key === 'dpad') setDpad(value === 'on');
    },
    canResume: () => state === 'paused',
    onResume: resume,
    storageKey: KEY + 'menu',
  });

  // ---------- boot ----------
  mode = MODES[menu.options().mode] ? menu.options().mode : 'walls';
  setDpad(menu.options().dpad === 'on');
  reset();
  menu.show();

  // small hook for automated tests
  window.__snake = {
    get state() { return state; }, get mode() { return mode; }, get dir() { return dir; },
    get queue() { return queue.slice(); }, get snake() { return snake.map((c) => ({ ...c })); },
    get food() { return food && { x: food.x, y: food.y }; }, get score() { return score; },
    get grid() { return { cols, rows }; }, get tickMs() { return tickMs; },
    freeze(on = true) { frozen = on; },
    step() { if (state === 'playing') step(); draw(performance.now()); },
    turn, start, pause, resume, setMode,
    set(cells, d, f) {
      snake = cells.map((c) => ({ x: c.x, y: c.y })); dir = d; queue = [];
      if (f) food = { x: f.x, y: f.y, born: performance.now() };
      draw(performance.now());
    },
  };
})();
