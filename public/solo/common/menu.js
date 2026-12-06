// Shared start menu for solo games. Usage:
//
//   import { startMenu } from '/solo/common/menu.js';
//   const menu = startMenu({
//     emoji: '🐍', title: 'Snake', tagline: 'Eat, grow, …',
//     options: [{ key: 'mode', label: 'Mode', value: 'walls',
//                 choices: [{ value: 'walls', label: 'Walls' }, { value: 'wrap', label: 'Wrap' }] }],
//     best: (opts) => 'Best: 42',          // text under the title; re-run when an option changes
//     howTo: ['Arrow keys or swipe …', …],  // list items (plain text)
//     onPlay: (opts) => { … },             // start a game with the chosen options
//     canResume: () => bool,               // optional: show "Resume" (calls onResume) when true
//     onResume: () => { … },
//     storageKey: 'gn.solo.snake.menu',    // remembers the chosen options
//   });
//   menu.show();  menu.hide();  menu.el (the overlay), menu.extra (a slot for game-specific content)
//
// Pages must not use inline scripts or styles (CSP); this builds DOM nodes only.

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}

export function startMenu(cfg) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(cfg.storageKey) || '{}') || {}; } catch { saved = {}; }
  const opts = {};
  for (const o of cfg.options || []) {
    opts[o.key] = o.choices.some((c) => String(c.value) === String(saved[o.key])) ? o.choices.find((c) => String(c.value) === String(saved[o.key])).value : o.value;
  }
  const best = el('div', { class: 'sm-best', 'aria-live': 'polite' });
  const refreshBest = () => { best.textContent = cfg.best ? cfg.best({ ...opts }) || '' : ''; };
  const save = () => { try { localStorage.setItem(cfg.storageKey, JSON.stringify(opts)); } catch { /* private mode */ } };

  const groups = (cfg.options || []).map((o) => {
    const seg = el('div', { class: 'sm-seg', role: 'group', 'aria-label': o.label });
    const paint = () => { for (const b of seg.children) b.setAttribute('aria-pressed', String(String(b.dataset.value) === String(opts[o.key]))); };
    for (const c of o.choices) {
      seg.append(el('button', {
        type: 'button', 'data-value': c.value,
        onclick: () => { opts[o.key] = c.value; paint(); save(); refreshBest(); cfg.onOption?.(o.key, c.value, { ...opts }); },
      }, c.label));
    }
    paint();
    return el('div', { class: 'sm-group' }, el('span', { class: 'sm-label' }, o.label), seg);
  });

  const extra = el('div', { class: 'sm-extra' });
  const playBtn = el('button', { class: 'sm-play', type: 'button', onclick: () => { hide(); cfg.onPlay({ ...opts }); } }, cfg.playLabel || 'Play');
  const resumeBtn = el('button', { class: 'sm-ghost', type: 'button', onclick: () => { hide(); cfg.onResume?.(); } }, 'Resume');
  const how = cfg.howTo?.length
    ? el('details', { class: 'sm-how' }, el('summary', null, 'How to play'), el('ul', null, cfg.howTo.map((t) => el('li', null, t))))
    : null;
  const inApp = location.hostname === 'appassets.androidplatform.net'; // the Android app has no site to go back to
  const back = inApp ? el('span') : el('a', { class: 'back-btn', href: '/#solo', 'aria-label': 'Back to Game Night', title: 'Back to Game Night' }, el('span', { class: 'i-back' }));
  const top = el('div', { class: 'sm-top' }, back, GNTheme.button());
  // the same switch at the end of the game's top bar
  document.querySelector('header.bar')?.append(GNTheme.button());

  const card = el('div', { class: 'sm-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': `${cfg.title} menu` },
    top,
    el('div', { class: 'sm-emoji', 'aria-hidden': 'true' }, cfg.emoji),
    el('h1', { class: 'sm-title' }, cfg.title),
    cfg.tagline && el('p', { class: 'sm-tag' }, cfg.tagline),
    best, groups, extra,
    el('div', { class: 'sm-row' }, resumeBtn, playBtn),
    how);
  const root = el('div', { class: 'sm', hidden: true }, card);
  document.body.append(root);

  function show() {
    resumeBtn.hidden = !(cfg.canResume && cfg.canResume());
    refreshBest();
    root.hidden = false;
    (resumeBtn.hidden ? playBtn : resumeBtn).focus({ preventScroll: true });
  }
  function hide() { root.hidden = true; }
  root.addEventListener('keydown', (e) => {
    // stopPropagation: the game's own Esc handler (often "open the menu") must not see this keypress too.
    if (e.key === 'Escape' && cfg.canResume && cfg.canResume()) { e.preventDefault(); e.stopPropagation(); hide(); cfg.onResume?.(); }
  });
  return { el: root, extra, show, hide, get open() { return !root.hidden; }, options: () => ({ ...opts }), refresh: refreshBest };
}
