// End to end, on this computer: a phone hosting a game for others on its hotspot or Wi-Fi.
// The room engine exactly as bundled into the app (www/host/engine.js) runs here in place of
// the host's room page; the app's own guest server and relay (gradle :lan:harness) carry the
// other players, who are the website's smoke-test bots, over real WebSockets.
//
//   node e2e.js <www> <guest port> <bridge port>     (with the harness running on those ports)
import assert from 'node:assert';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');
const { Client, play } = require('../../../../test/smoke.js');

const [www, guestPort, bridgePort] = process.argv.slice(2);
const GUEST_WS = `ws://127.0.0.1:${guestPort}/ws`;
const GUEST_HTTP = `http://127.0.0.1:${guestPort}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The app's message channel to the page (window.GameNightHost), here over the harness's socket.
const bridge = new WebSocket(`ws://127.0.0.1:${bridgePort}/ws`);
await new Promise((ok, fail) => { bridge.once('open', ok); bridge.once('error', fail); });
globalThis.GameNightHost = { postMessage: (text) => bridge.send(text), onmessage: null };
bridge.on('message', (raw) => globalThis.GameNightHost.onmessage?.({ data: raw.toString() }));
let finished = false;
bridge.on('close', (code) => { if (!finished) { console.error(`FAILED: the app's channel to the page closed (${code})`); process.exit(1); } });
const engine = await import(path.resolve(www, 'host/engine.js'));

let lan = null;

/** The host's own player, in the page with the rooms (no socket in between). */
class HostPlayer {
  constructor() { this.label = 'P0'; this.state = null; this.errors = []; this.inbox = []; }
  async open() {
    this.link = engine.startHost((text) => {
      const m = JSON.parse(text);
      if (m.t === 'state') this.state = m;
      else if (m.t === 'error' || m.t === 'joinError') this.errors.push(m.msg);
      this.inbox.push(m);
    }, (l) => { lan = l; });
  }
  send(m) { this.link.send(JSON.stringify(m)); }
  waitMsg(t) { return Client.prototype.waitMsg.call(this, t); }
  close() {}
}

const host = async () => { const p = new HostPlayer(); await p.open(); return p; };
const guest = async (label) => { const c = new Client(label, GUEST_WS); await c.open(); return c; };

async function until(what, test) {
  for (let i = 0; i < 300; i++) { if (test()) return; await sleep(10); }
  throw new Error(`timed out waiting for ${what}`);
}

// ---------- the room page says hello; the app answers with where guests can reach it
const first = await host();
await until('the app to start serving guests', () => lan?.ready);
assert.deepEqual(lan.urls, [`http://127.0.0.1:${guestPort}`]);
console.log(`✓ hosting: guests reach this phone at ${lan.urls[0]}`);

// ---------- only the host phone starts rooms
{
  const c = await guest('guest');
  c.send({ t: 'create', game: 'punchline', name: 'Guest' });
  const err = await c.waitMsg('error');
  assert.equal(err.reason, 'auth');
  c.close();
  console.log('✓ guests cannot start rooms');
}

// ---------- invite info and the page links come from the app's server
{
  first.send({ t: 'create', game: 'liarsdice', name: 'Host' });
  const { code } = await first.waitMsg('joined');
  const g = await guest('P1');
  g.send({ t: 'join', code, name: 'Pat' });
  await g.waitMsg('joined');
  await sleep(100);
  const info = await (await fetch(`${GUEST_HTTP}/api/room/${code.toLowerCase()}`)).json();
  assert.equal(info.code, code);
  assert.equal(info.host, 'Host');
  assert.equal(info.players, 2);
  assert.equal(info.game.id, 'liarsdice');
  assert.equal((await fetch(`${GUEST_HTTP}/api/room/ZZZZ`)).status, 404);
  const link = await fetch(`${GUEST_HTTP}/${code}`, { redirect: 'manual' });
  assert.equal(link.headers.get('location'), `/play.html?code=${code}`);

  // a guest who drops off shows as away, and comes back as the same player
  const token = g.inbox.find((m) => m.t === 'joined').token;
  g.close();
  await until('the host to see Pat away', () => first.state.players.some((p) => p.name === 'Pat' && !p.connected));
  const back = await guest('P1b');
  back.send({ t: 'join', code, token });
  assert.equal((await back.waitMsg('joined')).name, 'Pat');
  await until('Pat to be back', () => first.state.players.some((p) => p.name === 'Pat' && p.connected));
  assert.equal(first.state.players.length, 2);
  back.close();
  console.log('✓ invite info, invite links, and rejoining after a dropped connection');
}

// ---------- every room game, start to finish, with guests over the app's server
for (const [id, n, opts] of [
  ['punchline', 3], ['fakeout', 3], ['samebrain', 3], ['wordheist', 4], ['wordheist', 4, { board: 'random' }],
  ['truths', 3], ['letterrush', 2], ['wordsprint', 3], ['quartets', 2], ['liarsdice', 3], ['dotsboxes', 2],
  ['duckoff', 3], ['inkrun', 2], ['wobble', 2], ['eyewitness', 3],
]) await play(id, n, { ...opts, host, guest });

// ---------- the host leaves: the others are told, and the app stops serving
{
  const h = await host();
  h.send({ t: 'create', game: 'dotsboxes', name: 'Host' });
  const { code } = await h.waitMsg('joined');
  const g = await guest('P1');
  g.send({ t: 'join', code, name: 'Pat' });
  await g.waitMsg('joined');
  engine.stopHosting();
  const err = await g.waitMsg('error');
  assert.equal(err.fatal, true);
  assert.equal(err.msg, 'The host closed the room.');
  await until('the guest to be hung up on', () => g.ws.readyState === WebSocket.CLOSED);
  await sleep(200);
  await assert.rejects(fetch(`${GUEST_HTTP}/play.html`), 'the server stopped');
  console.log('✓ when the host leaves, guests are told and the server stops');
}

finished = true;
bridge.close();
console.log('all good');
process.exit(0);
