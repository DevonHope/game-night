// Shared browser helpers: DOM builder, the realtime connection, timers, toasts.

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') {
      for (const [prop, val] of Object.entries(v)) {
        if (prop.startsWith('--')) el.style.setProperty(prop, val);
        else el.style[prop] = val;
      }
    }
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

/**
 * One WebSocket to the game server. The server pushes the full state for this
 * screen after every change; we only send player actions. Reconnects with
 * exponential backoff + jitter, and pings so a dead link is noticed quickly.
 */
export function connect({ onOpen, onMessage, onStatus }) {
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
      onStatus?.(true);
      pingTimer = setInterval(() => {
        send({ t: 'ping' });
        clearTimeout(pongTimer);
        pongTimer = setTimeout(() => ws.close(), 8000);
      }, 20000);
      onOpen?.();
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
      onStatus?.(false);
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
    stop() { stopped = true; clearTimers(); ws?.close(); },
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
function tick() {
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
