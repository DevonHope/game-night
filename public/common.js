// Shared browser helpers: DOM builder, the realtime connection, timers, toasts.
// The TV page uses these too, on old browsers: see the note at the top of tv.js.

// Event handlers live on the element (el._on) behind one shared listener, so
// morph() can hand an updated handler to a node that stays on screen.
function dispatch(e) {
  const fn = this._on && this._on[e.type];
  if (fn) fn.call(this, e);
}

// Array.flat(Infinity), which 2018's TV browsers don't have yet.
const flatten = (list) => list.reduce((out, x) => out.concat(Array.isArray(x) ? flatten(x) : [x]), []);

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'value') value = v;
    else if (k === 'class') el.className = v;
    else if (k === 'style') {
      for (const [prop, val] of Object.entries(v)) {
        if (prop.startsWith('--')) el.style.setProperty(prop, val);
        else el.style[prop] = val;
      }
    } else if (k.startsWith('on')) {
      if (!el._on) el._on = {};
      el._on[k.slice(2)] = v;
      el.addEventListener(k.slice(2), dispatch);
    } else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of flatten(kids)) {
    // Empty slots become comments so every element keeps its position between renders.
    if (kid == null || kid === false || kid === '') el.append(document.createComment(''));
    else el.append(kid instanceof Node ? kid : String(kid));
  }
  if (value != null) el.value = value;
  return el;
}

/**
 * Update the live DOM `from` to match a freshly built tree `to`, reusing nodes in
 * place. Inputs keep what the user is typing (value, cursor, focus, keyboard) and
 * <details> keep their open/closed state. Elements whose data-key differs are
 * replaced instead, e.g. the answer box for a new prompt.
 */
export function morph(from, to) {
  if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName
    || (from.nodeType === 1 && from.getAttribute('data-key') !== to.getAttribute('data-key'))) {
    from.replaceWith(to);
    return;
  }
  if (from._update) { from._update(to); return; } // a running canvas looks after itself (arcade/live.js)
  if (from.nodeType !== 1) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
    return;
  }
  const keepOpen = from.tagName === 'DETAILS';
  for (const { name } of [...from.attributes]) {
    if (!to.hasAttribute(name) && !(keepOpen && name === 'open')) from.removeAttribute(name);
  }
  for (const { name, value } of [...to.attributes]) {
    if (name === 'style') {
      // via CSSOM: the CSP (style-src 'self') blocks setAttribute('style', …)
      if (from.style.cssText !== to.style.cssText) from.style.cssText = to.style.cssText;
    } else if (from.getAttribute(name) !== value && !(keepOpen && name === 'open')) from.setAttribute(name, value);
  }
  from._on = to._on;
  for (const type of Object.keys(to._on || {})) from.addEventListener(type, dispatch);
  const oldKids = [...from.childNodes];
  const newKids = [...to.childNodes];
  newKids.forEach((kid, i) => (i < oldKids.length ? morph(oldKids[i], kid) : from.append(kid)));
  for (let i = newKids.length; i < oldKids.length; i++) oldKids[i].remove();
}

// Pictures of the games (public/shots/), found next to this file so they
// get the same versioned address.
const shotUrl = (id) => new URL(`shots/${id}.webp`, import.meta.url).href;
/** A faded picture of a game to lay behind the text of a cartridge (style.css). */
export const shot = (id) => [h('img', { class: 'shot', src: shotUrl(id), alt: '', loading: 'lazy' }), h('span', { class: 'shade' })];
/** The faded picture behind the whole page; null for none. */
export const backdrop = (id) => document.body.style.setProperty('--shot', id ? `url("${shotUrl(id)}")` : 'none');

// The Android app serves these pages from its own files at this address.
export const IN_APP = location.hostname === 'appassets.androidplatform.net';

/**
 * In the Android app the phone is the server: the website's room code runs right here in the
 * page (/host/engine.js) and the app passes other phones' messages in and out. Same interface
 * as connect(), plus `lan`: where other phones can reach this one, kept up to date.
 */
function hostHere({ onOpen, onMessage, onStatus }) {
  let link = null;
  let lastSeq = 0;
  const changes = [];
  const lan = { native: false, ready: false, urls: [], error: null, onChange: (fn) => changes.push(fn) };
  import('/host/engine.js').then(({ startHost }) => {
    link = startHost((text) => {
      const m = JSON.parse(text);
      if (m.t === 'joined') lastSeq = 0; // a new room counts from 1
      if (m.t === 'state') {
        if (m.seq <= lastSeq) return;
        lastSeq = m.seq;
      }
      onMessage(m);
    }, (info) => {
      Object.assign(lan, info);
      for (const fn of changes) fn();
    });
    if (onStatus) onStatus(true);
    if (onOpen) onOpen();
  });
  return {
    send(m) {
      if (!link) return false;
      link.send(JSON.stringify(m));
      return true;
    },
    stop() {},
    lan,
  };
}

/**
 * One WebSocket to the game server. The server pushes the full state for this
 * screen after every change; we only send player actions. Reconnects with
 * exponential backoff + jitter, and pings so a dead link is noticed quickly.
 */
export function connect({ onOpen, onMessage, onStatus }) {
  if (IN_APP) return hostHere({ onOpen, onMessage, onStatus });
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  let ws = null;
  let attempt = 0;
  let stopped = false;
  let retryTimer = null;
  let pingTimer = null;
  let pongTimer = null;
  let lastSeq = 0;

  function clearTimers() {
    clearTimeout(retryTimer);
    clearInterval(pingTimer);
    clearTimeout(pongTimer);
  }

  function open() {
    clearTimers();
    lastSeq = 0;
    ws = new WebSocket(url);
    ws.onopen = () => {
      attempt = 0;
      if (onStatus) onStatus(true);
      pingTimer = setInterval(() => {
        send({ t: 'ping' });
        clearTimeout(pongTimer);
        pongTimer = setTimeout(() => ws.close(), 8000);
      }, 20000);
      if (onOpen) onOpen();
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'pong') { clearTimeout(pongTimer); return; }
      if (m.t === 'state') {
        if (m.seq <= lastSeq) return; // stale
        lastSeq = m.seq;
      }
      onMessage(m);
    };
    ws.onclose = () => {
      clearTimers();
      if (onStatus) onStatus(false);
      if (!stopped) scheduleRetry();
    };
  }

  function scheduleRetry() {
    if (document.hidden) return; // resume when the screen is back on
    const base = Math.min(10000, 500 * 2 ** attempt++);
    retryTimer = setTimeout(open, base / 2 + Math.random() * base / 2);
  }

  function send(m) {
    if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(m)); return true; }
    return false;
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !stopped && (!ws || ws.readyState === WebSocket.CLOSED)) {
      attempt = 0;
      open();
    }
  });

  open();
  return {
    send,
    stop() { stopped = true; clearTimers(); if (ws) ws.close(); },
  };
}

// Countdown display. Server sends "ms remaining", so phone clocks don't matter.
let deadline = 0;
let total = 0;
export function setDeadline(inMs, totalMs) {
  deadline = inMs ? performance.now() + inMs : 0;
  total = totalMs || 0;
  tick();
}
export function tick() {
  const left = deadline ? Math.max(0, deadline - performance.now()) : 0;
  for (const el of document.querySelectorAll('.timer')) {
    el.hidden = !deadline;
    el.textContent = Math.ceil(left / 1000);
    el.style.setProperty('--pct', total ? (left / total) * 100 + '%' : '0%');
    el.classList.toggle('urgent', deadline && left < 10000);
  }
}
setInterval(tick, 250);

export function toast(text) {
  const el = h('div', { class: 'toast', role: 'status' }, text);
  document.body.append(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3700);
}

export function withoutTiming(m) {
  const { deadlineIn, deadlineTotal, seq, ...rest } = m;
  return JSON.stringify(rest);
}

export const TEAM_LABEL = { coral: 'Coral Crew', teal: 'Teal Crew' };
