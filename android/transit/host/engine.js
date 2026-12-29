// The room server, run by the hosting phone inside its own room page, so a game needs no
// internet: the website's room code unchanged (lib/room.js and games/*), bundled for the page
// by build.mjs. The app (android/transit/lan/.../HostRelay.kt) passes other players' WebSocket
// messages in through window.GameNightHost and sends the answers back out. The rules for
// starting and joining rooms are server.js's, except that only this phone starts rooms.
import roomLib from '../../../lib/room.js';
import GAMES from '../../../games/index.js';

const { Room, newCode, send } = roomLib;

// Token bucket per guest, as on the website: 20-message burst, refilled at 10/s.
const RATE_BURST = 20;
const RATE_PER_SEC = 10;

/** Stands in for a server-side WebSocket: Room only uses readyState, send, close and ctx. */
class Link {
  constructor(isHost, deliver, hangUp) {
    this.isHost = isHost;
    this.readyState = 1;
    this.ctx = null;
    this.tokens = RATE_BURST;
    this.lastRefill = Date.now();
    this.deliver = deliver;
    this.hangUp = hangUp;
  }

  send(text) { if (this.readyState === 1) this.deliver(text); }

  close() {
    if (this.readyState !== 1) return;
    this.hangUp();
    this.gone();
  }

  // The connection is over (we closed it, or the guest went away).
  gone() {
    this.readyState = 3;
    if (this.ctx) this.ctx.room.detach(this);
  }
}

const rooms = new Map();
const guests = new Map(); // relay connection id -> Link
const reported = new Map(); // room code -> last invite info sent to the app
const native = globalThis.GameNightHost; // set by the app (WebViewCompat.addWebMessageListener)
let lan = { native: !!native, ready: false, urls: [], error: null };
let onLan = () => {};
let started = false;

const post = (m) => native?.postMessage(JSON.stringify(m));

function allow(link) {
  const now = Date.now();
  link.tokens = Math.min(RATE_BURST, link.tokens + ((now - link.lastRefill) / 1000) * RATE_PER_SEC);
  link.lastRefill = now;
  if (link.tokens < 1) return false;
  link.tokens -= 1;
  return true;
}

// Guests' phones fetch a room's invite page (/api/room/ABCD) from the app, which keeps the
// latest info we send it. Sent after every push to the players, when it changed.
function report(code, info) {
  const text = JSON.stringify(info);
  if (reported.get(code) === text) return;
  if (info) reported.set(code, text); else reported.delete(code);
  post({ t: 'room', code, info });
}

function watch(room) {
  const broadcast = room.broadcast.bind(room);
  room.broadcast = () => {
    broadcast();
    if (rooms.get(room.code) === room) report(room.code, room.publicInfo());
  };
}

function closeRooms(text) {
  for (const [code, room] of rooms) {
    // invite info goes first, so guests who look the room up after the news find it gone
    rooms.delete(code);
    report(code, null);
    room.close(text);
  }
}

function dispatch(link, msg) {
  if (msg.t === 'create') {
    if (!link.isHost) return send(link, { t: 'error', fatal: true, reason: 'auth', msg: 'Only the host phone can start a game.' });
    const def = GAMES[msg.game];
    if (!def) return send(link, { t: 'error', fatal: true, reason: 'nogame', msg: 'Unknown game.' });
    if (link.ctx) link.ctx.room.detach(link);
    closeRooms('The host started a new room.'); // one room per phone
    const room = new Room(newCode(rooms), def, GAMES, null);
    const result = room.join(link, msg.name);
    if (result.error) return send(link, { t: 'joinError', msg: result.error });
    room.adminPid = result.player.pid;
    room.creatorName = result.player.name;
    rooms.set(room.code, room);
    watch(room);
    send(link, { t: 'joined', code: room.code, token: result.player.token, name: result.player.name });
    return;
  }
  if (msg.t === 'join') {
    const code = String(msg.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return send(link, { t: 'joinError', gone: true, msg: `There's no room with code ${code || '…'}.` });
    if (link.ctx) link.ctx.room.detach(link);
    const result = room.join(link, msg.name, typeof msg.token === 'string' ? msg.token : null);
    if (result.error) return send(link, { t: 'joinError', msg: result.error });
    send(link, { t: 'joined', code, token: result.player.token, name: result.player.name });
    return;
  }
  if (link.ctx) link.ctx.room.handle(link, msg);
}

function handle(link, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  if (!msg || typeof msg.t !== 'string') return;
  if (msg.t === 'ping') return send(link, { t: 'pong' });
  try {
    dispatch(link, msg);
  } catch (err) {
    console.error(err);
    send(link, { t: 'error', msg: 'Something went wrong on the host phone.' });
  }
}

function fromApp(e) {
  let m;
  try { m = JSON.parse(e.data); } catch { return; }
  if (m.t === 'lan') {
    lan = { native: true, ready: true, urls: Array.isArray(m.urls) ? m.urls : [], error: m.error || null };
    onLan({ ...lan });
  } else if (m.t === 'open') {
    const id = m.id;
    guests.set(id, new Link(false, (data) => post({ t: 'send', id, data }), () => post({ t: 'close', id })));
  } else if (m.t === 'msg') {
    const link = guests.get(m.id);
    if (link && allow(link)) handle(link, m.data);
  } else if (m.t === 'gone') {
    const link = guests.get(m.id);
    guests.delete(m.id);
    link?.gone();
  }
}

/** Closes this phone's room for everyone and tells the app to stop serving guests. */
export function stopHosting(text = 'The host closed the room.') {
  if (!started) return;
  closeRooms(text);
  post({ t: 'bye' });
  started = false;
}

/**
 * Starts hosting from this page. `onText` gets the host's own messages (as a WebSocket
 * would); `onLanChange` gets where other phones can reach this one, now and on every change.
 * Returns { send } for the host's own messages.
 */
export function startHost(onText, onLanChange) {
  const link = new Link(true, (text) => queueMicrotask(() => onText(text)), () => {});
  onLan = onLanChange || (() => {});
  onLan({ ...lan });
  if (!started) {
    started = true;
    if (native) native.onmessage = fromApp;
    post({ t: 'hello' });
  }
  return { send: (text) => handle(link, text) };
}

// Leaving the room page (or reloading it) ends its rooms: tell the guests rather than vanish.
globalThis.addEventListener?.('pagehide', () => stopHosting());
