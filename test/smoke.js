'use strict';
// Plays every game start to finish over real WebSockets with bot players.
// Usage: set -a; . ./.env; set +a; node test/smoke.js [baseUrl [games]]
// (same settings as the server under test; default ws://localhost:18080)
// The Android app's end-to-end test (android/transit/host/test/e2e.js) reuses play().
const WebSocket = require('ws');
const assert = require('assert');

const BASE = (process.argv[2] || 'ws://localhost:18080') + '/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(label, url = BASE) {
    this.label = label;
    this.url = url;
    this.state = null;
    this.errors = [];
    this.inbox = [];
  }
  open(headers = {}) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url, { headers });
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.t === 'state') this.state = m;
        else if (m.t === 'error' || m.t === 'joinError') this.errors.push(m.msg);
        this.inbox.push(m);
      });
    });
  }
  // Paced like a (very fast) human: the server rate-limits each connection to ~10 messages/s.
  send(m) {
    const now = Date.now();
    this.nextSend = Math.max(this.nextSend || 0, now);
    const delay = this.nextSend - now;
    this.nextSend += 110;
    if (delay) setTimeout(() => this.ws.send(JSON.stringify(m)), delay);
    else this.ws.send(JSON.stringify(m));
  }
  async waitMsg(t) {
    for (let i = 0; i < 200; i++) {
      const m = this.inbox.find((x) => x.t === t);
      if (m) return m;
      await sleep(10);
    }
    throw new Error(`${this.label}: no ${t}`);
  }
  close() { this.ws.close(); }
}

// a host's session cookie (made on first use: the server's settings must be in the environment)
let session = null;
const signedIn = () => (session ||= { Cookie: `gn_session=${require('../lib/auth').sign({ sub: 'test', name: 'Test Admin', exp: Date.now() + 10 * 60000 })}` });

// Day or night per game, saved on the signed-in player's account.
async function themePrefs() {
  const HTTP = BASE.replace(/^ws/, 'http').replace(/\/ws$/, '');
  const json = { 'Content-Type': 'application/json' };
  const put = (body, headers = {}) => fetch(`${HTTP}/api/prefs/theme`, { method: 'PUT', headers: { ...json, ...signedIn(), ...headers }, body: JSON.stringify(body) });
  const get = (headers) => fetch(`${HTTP}/api/prefs`, { headers }).then((r) => r.json());
  assert.deepEqual(await get({}), { signedIn: false }, 'guests are told to keep it in the browser');
  assert.equal((await fetch(`${HTTP}/api/prefs/theme`, { method: 'PUT', headers: json, body: '{"key":"home","mode":"night"}' })).status, 401);
  assert.equal((await put({ key: 'solo.mines', mode: 'night' })).status, 200);
  assert.equal((await put({ key: 'room.quartets', mode: 'night' })).status, 200);
  assert.equal((await put({ key: 'room.quartets', mode: 'day' })).status, 200);
  assert.equal((await put({ key: 'solo.nope', mode: 'night' })).status, 400, 'only real games');
  assert.equal((await put({ key: 'room.mines', mode: 'night' })).status, 400, 'mines is not a room game');
  assert.equal((await put({ key: 'home', mode: 'dusk' })).status, 400);
  assert.equal((await put({ key: 'home', mode: 'night' }, { Origin: 'https://evil.example' })).status, 403, 'other sites cannot change it');
  assert.equal((await fetch(`${HTTP}/api/prefs/theme`, { method: 'PUT', headers: signedIn(), body: '{"key":"home","mode":"night"}' })).status, 403, 'JSON only');
  const mine = await get(signedIn());
  assert.equal(mine.signedIn, true);
  assert.equal(mine.theme['solo.mines'], 'night');
  assert.equal(mine.theme['room.quartets'], 'day');
  assert.equal(mine.theme.home, undefined);
  console.log('✓ theme prefs: per game, per account, guests 401, bad keys and other sites refused');
}

// Other sites on the same domain can leave cookies we can't read: they must not get in the way.
async function strangeCookies() {
  const HTTP = BASE.replace(/^ws/, 'http').replace(/\/ws$/, '');
  const Cookie = `other=100%; ${signedIn().Cookie}; x=%zz`;
  const me = await fetch(`${HTTP}/api/me`, { headers: { Cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.name, 'Test Admin', 'still signed in');
  assert.equal((await fetch(`${HTTP}/api/me`, { headers: { Cookie: 'gn_session=%' } })).status, 200);
  const c = new Client('cookies');
  await c.open({ Cookie });
  c.close();
  console.log('✓ unreadable cookies are ignored');
}

async function guestCannotCreate() {
  const c = new Client('guest');
  await c.open();
  c.send({ t: 'create', game: 'punchline', name: 'Guest' });
  const err = await c.waitMsg('error');
  assert.equal(err.reason, 'auth');
  c.close();
  console.log('✓ starting a room needs a sign-in');
}

// Who starts the room and how the others connect can be swapped (the app's test hosts on a phone).
async function websiteHost() {
  const c = new Client('P0');
  await c.open(signedIn());
  return c;
}
async function websiteGuest(label) {
  const c = new Client(label);
  await c.open();
  return c;
}

async function play(gameId, nPlayers, { board = 'custom', host = websiteHost, guest = websiteGuest } = {}) {
  const admin = await host();
  admin.send({ t: 'create', game: gameId, name: 'Bot 0' });
  const { code } = await admin.waitMsg('joined');
  const players = [admin];
  for (let i = 1; i < nPlayers; i++) {
    const c = await guest(`P${i}`);
    c.send({ t: 'join', code, name: `Bot ${i}` });
    await c.waitMsg('joined');
    players.push(c);
  }
  // duplicate name rejected
  const dup = await guest('dup');
  dup.send({ t: 'join', code, name: 'bot 1' });
  assert.match((await dup.waitMsg('joinError')).msg, /already has that name|room is full/);
  dup.close();

  await sleep(50);
  assert.equal(admin.state.view.type, 'lobby');
  assert.ok(admin.state.me.controls && !players[1].state.me.controls, 'only the admin has controls');
  players[1].send({ t: 'start' }); // ignored: not the admin
  await sleep(30);
  assert.equal(admin.state.state, 'lobby');
  admin.send({ t: 'start' });

  // a TV sees the same shared state as the players, and nothing else
  const tv = host === websiteHost ? new Client('TV') : null;
  if (tv) {
    await tv.open();
    tv.send({ t: 'tv', code });
  }

  const acted = new Map();
  const seen = new Set();
  let wordCounter = 0;
  const started = Date.now();
  while (admin.state.state !== 'final') {
    if (Date.now() - started > 60000) { console.error(JSON.stringify({ stage: admin.state.stage, views: players.map((x) => [x.label, x.state.view, x.errors.slice(-3)]) }, null, 1).slice(0, 3000)); throw new Error(`${gameId} stuck on ${admin.state.stage.type}/${admin.state.view.type}`); }
    await sleep(15);
    for (const p of players) {
      const s = p.state;
      if (!s || acted.get(p) === s.seq) continue;
      acted.set(p, s.seq);
      const v = s.view;
      seen.add(v.type);
      if (p === admin && (s.stage.type === 'reveal' || s.stage.type === 'answers' || s.stage.reveal || ['look', 'run', 'result'].includes(s.stage.phase))) p.send({ t: 'next' });
      if (v.type === 'text') p.send({ t: 'input', value: `${p.label} says ${s.seq}` });
      else if (v.type === 'form') {
        const letter = (v.title.match(/^Letter (\w)$/) || [])[1] || 'X';
        const values = Object.fromEntries(v.fields.map((f, i) => [f.name, `${letter}${p.label.toLowerCase()} ${i}`]));
        if (v.pick) values[v.pick.name] = v.pick.options[1].value;
        p.send({ t: 'input', value: { draft: true, values } });
        p.send({ t: 'input', value: { values } });
      } else if (v.type === 'dice' && v.myTurn) {
        if (v.canCall && (Math.random() < 0.4 || v.minBid.qty > v.maxQty)) p.send({ t: 'input', value: { action: 'call' } });
        else p.send({ t: 'input', value: { action: 'bid', qty: v.minBid.qty, face: v.minBid.face } });
      } else if (v.type === 'dots' && v.myTurn) {
        const free = [];
        s.stage.h.forEach((row, r) => row.forEach((c, i) => { if (!c) free.push(`h-${r}-${i}`); }));
        s.stage.v.forEach((row, r) => row.forEach((c, i) => { if (!c) free.push(`v-${r}-${i}`); }));
        p.send({ t: 'input', value: { edge: free[Math.floor(Math.random() * free.length)] } });
      }
      else if (v.type === 'duck' && s.stage.phase === 'aim' && v.alive && !v.ready) p.send({ t: 'input', value: { a: Math.random() * 6, p: Math.random(), ready: true } });
      else if (v.type === 'ink' && s.stage.phase === 'draw' && !v.done) {
        const { LEVELS, mirror } = require('../games').inkrun;
        const { solve } = [...LEVELS, ...LEVELS.map(mirror)].find((l) => JSON.stringify([l.spout, l.stars]) === JSON.stringify([s.stage.level.spout, s.stage.level.stars]));
        p.send({ t: 'input', value: { lines: solve, ...(v.tests === 2 ? { test: true } : { done: true }) } });
      } else if (v.type === 'tower' && v.myTurn) p.send({ t: 'input', value: { x: Math.random() * 3 - 1.5, turn: Math.floor(Math.random() * 24), drop: true } });
      else if (v.type === 'eye' && s.stage.phase === 'draw' && !v.done) {
        p.send({ t: 'input', value: { stroke: [2, 1, 200, 200, 500, 300, 700, 600] } });
        p.send({ t: 'input', value: { done: true } });
      } else if (v.type === 'eye' && s.stage.phase === 'vote' && v.voted == null) p.send({ t: 'input', value: { vote: s.stage.entries.find((e) => e.id !== v.own).id } });
      else if (v.type === 'choice') p.send({ t: 'input', value: v.choices.find((c) => !c.disabled).id });
      else if (v.type === 'teams' && s.me.controls && !v.problem) {
        if (v.boardMode !== board) p.send({ t: 'input', value: { action: 'board', mode: board } });
        else p.send({ t: 'input', value: { action: 'go' } });
      }
      else if (v.type === 'words' && v.mine.length < v.quota) {
        if (p === admin) p.send({ t: 'input', value: { action: 'random' } });
        else p.send({ t: 'input', value: { action: 'word', word: `W${wordCounter++}X` } });
      } else if (v.type === 'sprint' && v.phase === 'play' && !v.solved && !v.out) {
        // a bot guesses common words; now and then a non-word, which must bounce
        const W = require('../games').wordsprint;
        const guess = Math.random() < 0.15 ? 'qzxjv' : W.ANSWERS[Math.floor(Math.random() * W.ANSWERS.length)];
        p.send({ t: 'input', value: { guess } });
      } else if (v.type === 'quartets' && v.phase === 'play' && !v.solved && !v.out) {
        // a bot taps four random words, never the same four twice in a round
        if (p.qtKey !== v.key) { p.qtKey = v.key; p.qtTried = new Set(); }
        let pick;
        do pick = v.tiles.slice().sort(() => Math.random() - 0.5).slice(0, 4); while (p.qtTried.has(pick.slice().sort().join('|')));
        p.qtTried.add(pick.slice().sort().join('|'));
        p.send({ t: 'input', value: { pick } });
      } else if (v.type === 'board') {
        if (v.canClue) p.send({ t: 'input', value: { action: 'clue', word: 'QUUX', count: '2' } });
        else if (v.canGuess) {
          const i = v.cards.findIndex((c) => !c.revealed);
          p.send({ t: 'input', value: { action: 'guess', index: i } });
        }
      }
    }
  }
  if (tv) {
    for (let i = 0; i < 100 && tv.state?.state !== 'final'; i++) await sleep(10);
    const shots = tv.inbox.filter((m) => m.t === 'state');
    assert.equal(tv.state.state, 'final', 'the TV follows the game to the end');
    for (const m of shots) {
      assert.ok(!('view' in m) && !('me' in m), 'no private view on the TV');
      const same = admin.inbox.find((x) => x.t === 'state' && x.seq === m.seq);
      if (same) assert.deepEqual(m.stage, same.stage);
      if (m.stage.type === 'board') assert.ok(m.stage.cards.every((c) => c.revealed || c.kind === null), 'the key stays off the TV');
      if (m.stage.type === 'eye' && m.stage.phase === 'draw') assert.ok(!m.stage.creature, 'the creature is gone while people draw');
      // a drawing or recording always arrives before the state that shows it
      const uses = [m.stage.run, ...(m.stage.entries || []).map((e) => e.art)].filter(Boolean);
      for (const id of uses) assert.ok(tv.inbox.slice(0, tv.inbox.indexOf(m)).some((x) => x.t === 'asset' && x.id === id), `${id} came late`);
      if (m.stage.type === 'dice' && !m.stage.reveal) assert.ok(m.stage.players.every((p) => typeof p.dice === 'number'), 'dice stay off the TV');
    }
    tv.close();
  }
  const fv = admin.state.view;
  console.log(`✓ ${gameId} with ${nPlayers}: ${fv.banner || admin.state.scores[0].name}  [${[...seen].sort().join(' ')}]`);
  for (const c of players) c.close();
}

// TVs: pairing by code, watching without a seat, and what they may not do.
async function tvs() {
  const admin = await websiteHost();
  admin.send({ t: 'create', game: 'dotsboxes', name: 'Ann' });
  const { code } = await admin.waitMsg('joined');
  const tv = await websiteGuest('TV');
  tv.send({ t: 'tv' });
  const { code: pair } = await tv.waitMsg('tvWait');
  assert.match(pair, /^[A-Z]{6}$/);

  const stranger = await websiteGuest('stranger');
  stranger.send({ t: 'linkTv', code: pair });
  admin.send({ t: 'linkTv', code: 'BADBAD' });
  assert.match((await admin.waitMsg('error')).msg, /No TV is showing that code/);
  assert.equal(tv.state, null, 'only a player in a room can link a TV');
  admin.send({ t: 'linkTv', code: ` ${pair.toLowerCase()} ` });
  await admin.waitMsg('tvLinked');
  await sleep(60);
  assert.equal(tv.state.code, code);
  assert.equal(tv.state.players.length, 1, 'a TV is not a player');
  assert.equal(admin.state.tvs, 1);
  admin.errors.length = 0;
  admin.inbox.length = 0;
  admin.send({ t: 'linkTv', code: pair });
  assert.match((await admin.waitMsg('error')).msg, /No TV/, 'a code works once');

  const guest = await websiteGuest('guest');
  guest.send({ t: 'join', code, name: 'Bea' });
  await guest.waitMsg('joined');
  for (const m of [{ t: 'start' }, { t: 'input', value: { edge: 'h-0-0' } }, { t: 'kick', pid: 'p2' }, { t: 'linkTv', code: pair }]) tv.send(m);
  guest.send({ t: 'tvOff' });
  await sleep(700);
  assert.equal(admin.state.state, 'lobby', 'a TV cannot start the game');
  assert.equal(admin.state.players.length, 2);
  assert.equal(admin.state.tvs, 1, 'only whoever runs the game takes it off the TV');
  admin.send({ t: 'tvOff' });
  await tv.waitMsg('tvGone');
  await sleep(60);
  assert.equal(admin.state.tvs, 0);

  const wrong = await websiteGuest('TV2');
  wrong.send({ t: 'tv', code: 'ZZZZ' });
  assert.match((await wrong.waitMsg('tvWait')).msg, /no room with code ZZZZ/);

  // a TV doesn't keep an empty room open, and is told when its room closes
  const { Room } = require('../lib/room');
  const GAMES = require('../games');
  const sent = [];
  const fakeTv = { readyState: 1, send: (t) => sent.push(JSON.parse(t)) };
  const room = new Room('TEST', GAMES.punchline, GAMES, { name: 'Admin' });
  assert.equal(room.watch(fakeTv), null);
  assert.ok(room.isEmpty());
  for (let i = 0; i < 7; i++) room.watch({ readyState: 1, send() {} });
  assert.match(room.watch({ readyState: 1, send() {} }), /as many TVs/);
  room.close('Closed.');
  assert.deepEqual(sent.pop(), { t: 'tvGone', msg: 'Closed.' });
  assert.equal(fakeTv.watching, null);

  const HTTP = BASE.replace(/^ws/, 'http').replace(/\/ws$/, '');
  for (const p of ['/tv', '/tv/', `/tv/${code}`]) assert.match(await (await fetch(HTTP + p)).text(), /src="\/v\/\w+\/tv\.js"/, p);
  for (const c of [admin, tv, stranger, guest, wrong]) c.close();
  console.log('✓ TVs: pairing code works once and only for players, no seat, no actions, host can take it off, room limit');
}

// TV browsers are years old: the TV page and what it imports must not use newer syntax.
function tvSyntax() {
  const fs = require('fs');
  const path = require('path');
  const PUBLIC = path.join(__dirname, '..', 'public');
  const seen = new Set();
  (function check(file) {
    if (seen.has(file)) return;
    seen.add(file);
    const src = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
    const code = src.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const found = code.match(/\?\.(?=[a-zA-Z_[(])|\?\?|\|\|=|&&=|\.(?:at|flat|flatMap|replaceAll|replaceChildren)\(|Object\.fromEntries/);
    assert.ok(!found, `${file}: "${found}" does not run on older TVs`);
    for (const [, dep] of src.matchAll(/^import .* from '(\/[^']+)'/gm)) check(dep);
  })('/tv.js');
  assert.ok(seen.size >= 5);
  console.log(`✓ TV page syntax: ${seen.size} files run on older TV browsers`);
}

// Every script and style a page loads, and everything those import, has a versioned address:
// one plain address would let a caching proxy mix old files into a new release.
async function versionedFiles() {
  const HTTP = BASE.replace(/^ws/, 'http').replace(/\/ws$/, '');
  const { soloList } = require('../games/solo');
  const seen = new Set();
  const load = async (url) => {
    if (seen.has(url)) return;
    seen.add(url);
    const res = await fetch(HTTP + url, { headers: signedIn() });
    assert.equal(res.status, 200, url);
    const page = !/\.\w+$/.test(url) || url.endsWith('.html');
    if (!page) {
      assert.match(url, /^\/v\/[0-9a-f]{10}\//, `${url} has no version`);
      assert.match(res.headers.get('cache-control'), /immutable/);
    }
    const text = await res.text();
    const found = page ? text.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css|svg|webp))"/g) : url.endsWith('.css') ? text.matchAll(/url\("([^"]+)"\)/g) : url.endsWith('.js') ? text.matchAll(/^import .* from '([^']+)'/gm) : [];
    for (const [, ref] of found) await load(new URL(ref, HTTP + url).pathname);
  };
  for (const page of ['/', '/play.html', '/tv', '/tv-cast.html', '/solo/transit/editor/', ...soloList().map((g) => g.url)]) await load(page);
  const guarded = [...seen].find((u) => /^\/v\/\w+\/solo\/.*game\.js$/.test(u));
  assert.equal((await fetch(HTTP + guarded)).status, 401, 'solo files still need a sign-in');
  assert.equal((await fetch(`${HTTP}/v/0123456789/play.js`)).headers.get('cache-control'), 'no-cache', 'an old version is not kept');
  assert.equal((await fetch(`${HTTP}/v/0123456789/..%2f..%2fserver.js`)).status, 404);
  console.log(`✓ versioned files: ${seen.size} pages and files, none at a plain address`);
}

function sprintRules() {
  const core = require('../public/wordsprint/core.js');
  const t = (g, a) => core.mark(g, a).map((m) => m[0]).join('');
  // repeated letters: only as many "near" marks as the answer has spare copies
  for (const [g, a, want] of [['crane', 'crane', 'hhhhh'], ['eerie', 'three', 'nmhmh'], ['speed', 'abide', 'mmnmn'],
    ['llama', 'hello', 'nnmmm'], ['abbey', 'babes', 'nnhhm'], ['geese', 'eerie', 'mhnmh'], ['robot', 'proto', 'nnmnn']]) {
    assert.equal(t(g, a), want, `${g} vs ${a}`);
  }
  const { Room } = require('../lib/room');
  const GAMES = require('../games');
  const W = GAMES.wordsprint;
  assert.ok(W.ANSWERS.length > 1500 && W.ANSWERS.every((w) => W.GUESSES.has(w)), 'every answer is a valid guess');
  const fakeWs = () => ({ readyState: 1, send() {}, close() {} });
  const room = new Room('TEST', W, GAMES, { name: 'Admin' });
  for (let i = 0; i < 3; i++) room.join(fakeWs(), `P${i}`);
  room.startGame();
  const g = room.game;
  const [a, b, c] = room.players;
  const wrong = W.ANSWERS.find((w) => w !== g.answer);
  assert.match(g.input(a, { guess: 'qzxjv' }), /isn't in the word list/);
  assert.match(g.input(a, { guess: 'abc' }), /five letters/);
  assert.equal(g.input(a, { guess: wrong }), null);
  // while the round runs, the shared stage shows colours but never letters
  const st = JSON.stringify(room.stage());
  assert.ok(!st.includes(wrong) && !st.includes(g.answer), 'stage leaks letters');
  assert.ok(room.playerView(b).rows.length === 0 && room.playerView(a).rows[0].word === wrong, 'each player sees only their own words');
  // b finds it first in 1 (100 + 5*20 + 50), a second in 2 (100 + 4*20 + 30)
  g.input(b, { guess: g.answer });
  g.input(a, { guess: g.answer });
  assert.equal(b.score, 250);
  assert.equal(a.score, 210);
  assert.equal(g.phase, 'play', 'c is still guessing');
  for (let i = 0; i < 6; i++) g.input(c, { guess: W.ANSWERS.find((w) => w !== g.answer) });
  assert.equal(room.playerView(c).out, true);
  assert.equal(g.phase, 'reveal', 'round ends when everyone is done');
  assert.ok(JSON.stringify(room.stage()).includes(g.answer), 'the answer shows after the round');
  assert.equal(g.input(c, { guess: g.answer }), null);
  assert.equal(c.score, 0, 'no guesses after the round');
  room.clearTimer();
  console.log('✓ wordsprint rules: marks with repeated letters, word list, hidden letters, scoring by tries and place, round end');
}

function quartetsRules() {
  const core = require('../public/quartets/core.js');
  const { Room } = require('../lib/room');
  const GAMES = require('../games');
  const Q = GAMES.quartets;
  // every generated board has 16 different words, one group per difficulty, and one answer
  for (let s = 1; s <= 300; s++) {
    const p = core.makePuzzle(Q.PREPARED, core.rng(core.daySeed(s)));
    assert.equal(new Set(p.tiles).size, 16, `seed ${s}: 16 different words`);
    assert.deepEqual(p.groups.map((g) => g.d), [1, 2, 3, 4]);
    const cats = p.groups.map((g) => Q.BANK.findIndex((c) => c.id === g.id));
    assert.ok(core.judge(Q.PREPARED, cats, p.groups.map((g) => g.words)) >= 0, `seed ${s}: one answer`);
  }
  const daily = (P) => JSON.stringify(core.makePuzzle(P, core.rng(core.daySeed(7))));
  assert.equal(daily(Q.PREPARED), daily(core.prepare(Q.BANK)), 'the same day gives the same board');
  const pz = core.makePuzzle(Q.PREPARED, core.rng(1));
  const [w0, w1] = pz.groups.map((g) => g.words);
  assert.deepEqual(core.check(pz, w0.slice().reverse()), { group: 0 });
  assert.deepEqual(core.check(pz, [...w0.slice(0, 3), w1[0]]), { away: true });
  assert.deepEqual(core.check(pz, [w0[0], w0[1], w1[0], w1[1]]), { away: false });

  const fakeWs = () => ({ readyState: 1, send() {}, close() {} });
  const room = new Room('TEST', Q, GAMES, { name: 'Admin' });
  for (let i = 0; i < 3; i++) room.join(fakeWs(), `P${i}`);
  room.startGame();
  const g = room.game;
  const groups = g.puzzle.groups.map((x) => x.words);
  const [a, b, c] = room.players;
  assert.match(g.input(a, { pick: ['x', 'y', 'z', 'w'] }), /still on the board/);
  assert.match(g.input(a, { pick: groups[0].slice(0, 3) }), /still on the board/);
  const wrong = groups.map((x) => x[0]);
  assert.equal(g.input(a, { pick: wrong }), null);
  assert.match(g.input(a, { pick: wrong.slice().reverse() }), /already tried/);
  assert.equal(room.playerView(a).mistakes, 1);
  // while the round runs, nobody else's words (or the groups) are on the shared stage
  const st = JSON.stringify(room.stage());
  assert.ok(!groups.flat().some((w) => st.includes(`"${w}"`)), 'stage leaks words');
  // b finishes first with no mistakes (100 + 4*25 + 50); a second with one (100 + 3*25 + 30)
  for (const x of groups) g.input(b, { pick: x });
  assert.equal(room.playerView(b).solved, true);
  assert.equal(room.playerView(b).tiles.length, 0);
  g.input(a, { pick: groups[0] });
  assert.equal(room.playerView(a).tiles.length, 12);
  assert.equal(room.playerView(a).found[0].label, g.puzzle.groups[0].label);
  assert.equal(room.playerView(c).found.length, 0, 'each player sees only their own finds');
  for (const x of groups.slice(1)) g.input(a, { pick: x });
  assert.equal(b.score, 250);
  assert.equal(a.score, 205);
  assert.deepEqual(room.stage().racers.find((r) => r.pid === a.pid).found, [1, 2, 3, 4]);
  assert.equal(g.phase, 'play', 'c is still playing');
  // c finds one group, then runs out of mistakes: 20 for the group
  g.input(c, { pick: groups[3] });
  for (let i = 0; i < 4; i++) assert.equal(g.input(c, { pick: [groups[0][i], groups[1][i], groups[2][i], groups[0][(i + 1) % 4]] }), null);
  assert.equal(room.playerView(c).out, true);
  assert.equal(c.score, 20);
  assert.equal(g.phase, 'reveal', 'round ends when everyone is done');
  assert.ok(JSON.stringify(room.stage()).includes(`"${groups[0][0]}"`), 'the groups show after the round');
  assert.equal(g.input(c, { pick: groups[0] }), null);
  assert.equal(c.score, 20, 'no guesses after the round');
  room.clearTimer();
  console.log('✓ quartets rules: 300 boards with one answer each, daily boards repeat, one away, hidden picks, scoring by mistakes and place, round end');
}

// A room of n players with the game started, and what each was sent.
function table(id, n) {
  const { Room } = require('../lib/room');
  const GAMES = require('../games');
  const room = new Room('TEST', GAMES[id], GAMES, { name: 'Admin' });
  const sent = [];
  for (let i = 0; i < n; i++) {
    const mine = [];
    sent.push(mine);
    room.join({ readyState: 1, send: (t) => mine.push(JSON.parse(t)), close() {} }, `P${i}`);
  }
  room.startGame();
  return { room, g: room.game, sent };
}

function arcadeRules() {
  const GAMES = require('../games');

  // Duck Off: a push knocks a still duck off and gets the credit; recordings stay small
  const { launch } = GAMES.duckoff;
  const hit = launch([{ pid: 'a', x: 0, y: 0, a: 0 }, { pid: 'b', x: 6, y: 0, a: 0 }], new Map([['a', { a: 0, p: 1 }]]), 10, 8.8);
  assert.deepEqual(hit.fell.find((f) => f.pid === 'b'), { pid: 'b', by: 'a' });
  assert.ok(JSON.stringify(hit.run).length < 20000);
  {
    const { room, g } = table('duckoff', 3);
    const [a, b, c] = room.players;
    assert.equal(g.input(a, { a: 'x', p: 1 }), false);
    assert.equal(g.aims.size, 0, 'nonsense is not an aim');
    g.input(a, { a: 1.234, p: 0.777, ready: true });
    assert.ok(!JSON.stringify(room.stage()).includes('0.777') && room.playerView(b).aim === null, 'aims are secret');
    g.input(b, { a: 0, p: 0, ready: true });
    assert.equal(g.phase, 'aim');
    g.input(c, { a: 0, p: 0, ready: true });
    assert.equal(g.phase, 'run', 'launches when all are ready');
    assert.equal(a.score + b.score + c.score, 0, 'no scores until the run has played');
    // nobody aims at all: the shrinking table still ends every round
    for (let i = 0; i < 200 && room.state !== 'final'; i++) g.advance();
    assert.equal(room.state, 'final');
    room.clearTimer();
  }

  // Ink Run: every level can be done, both ways round, and none does itself
  const { LEVELS, mirror, roll, cleanLines } = GAMES.inkrun;
  for (const l of [...LEVELS, ...LEVELS.map(mirror)]) {
    const lines = cleanLines(l.solve, l.ink);
    assert.deepEqual(lines, l.solve, 'the solution is within the ink');
    assert.ok(roll(l, lines).cup != null, `level with spout ${l.spout} can be done`);
    assert.equal(roll(l, []).cup, null);
  }
  const [long] = cleanLines([[0, 0, 1000, 0, 1000, 700]], 300);
  assert.deepEqual(long, [0, 0, 300, 0], 'lines stop when the ink runs out');
  assert.deepEqual(cleanLines([['a', 1, 2, 3], 'x', null, [1e9, -5, 20, 20]], 5000), [[1000, 0, 20, 20]]);
  assert.deepEqual(cleanLines({ length: 9 }, 100), []);
  {
    const { room, g, sent } = table('inkrun', 2);
    const [a, b] = room.players;
    assert.match(g.input(a, { done: true }), /Draw at least one line/);
    const lines = g.level.solve;
    g.input(a, { lines, test: true });
    assert.ok(sent[0].some((m) => m.t === 'asset') && !sent[1].some((m) => m.t === 'asset'), 'practice drops are private');
    g.input(a, { test: true });
    assert.match(g.input(a, { test: true }), /No practice drops left/);
    g.input(a, { done: true });
    assert.ok(!JSON.stringify(room.stage()).includes(JSON.stringify(lines[0])), 'lines are secret until the run');
    g.input(b, { lines: [[0, 690, 50, 690]], done: true });
    assert.equal(g.phase, 'run');
    g.advance();
    const stars = g.results.find((r) => r.pid === a.pid).stars;
    assert.equal(a.score, 200 + 75 + stars * 60);
    assert.equal(b.score, 0);
    room.clearTimer();
  }

  // Wobble Tower: flat pieces stack, a piece dropped past the edge falls, and that costs a life
  const { Tower } = GAMES.wobble;
  const t = new Tower(8);
  for (let i = 0; i < 6; i++) assert.equal(t.drop('brick', 0, 0, '#fff').fell, false, `brick ${i + 1} stays up`);
  assert.ok(t.top() > 5.5 && t.top() < 6.5);
  assert.equal(new Tower(5).drop('box', 4.5, 0, '#fff').fell, true);
  {
    const { room, g } = table('wobble', 2);
    const first = room.player(g.turn);
    const other = room.players.find((p) => p !== first);
    assert.match(g.input(other, { drop: true }), /not your turn/);
    g.input(first, { x: 99, turn: 7.4 });
    assert.deepEqual(g.aim, { x: 4.5, turn: 7 });
    g.input(first, { x: 0, turn: 0, drop: true });
    g.advance();
    assert.equal(first.score, 20);
    for (let i = 0; i < 2; i++) {
      while (g.turn !== other.pid || g.phase !== 'aim') { g.aim = { x: 0, turn: 0 }; g.advance(); }
      g.tower = new Tower(5);
      g.input(other, { x: 4.5, drop: true });
      g.advance();
      assert.equal(g.lives.get(other.pid), 1 - i);
      g.advance();
    }
    assert.equal(room.state, 'final');
    room.clearTimer();
  }

  // Eyewitness: strokes are checked, sketches come back after a reload, votes score
  const { cleanStroke } = GAMES.eyewitness;
  assert.deepEqual(cleanStroke([99, -4, 1.6, 2, 5000, 9]), [9, 0, 2, 2, 1000, 9]);
  for (const bad of [null, [1, 1], [1, 1, 'a', 2], new Array(900).fill(1), { length: 4 }]) assert.equal(cleanStroke(bad), null);
  assert.equal(cleanStroke([null, 0, 1, 1]), null, 'no pen');
  {
    const { room, g, sent } = table('eyewitness', 3);
    const [a, b, c] = room.players;
    g.advance();
    assert.ok(!JSON.stringify(room.stage()).includes('creature'), 'the creature is gone');
    const stroke = [2, 1, 100, 100, 300, 300];
    g.input(a, { stroke });
    g.input(a, { stroke });
    g.input(a, { undo: 1 });
    const back = [];
    room.join({ readyState: 1, send: (x) => back.push(JSON.parse(x)), close() {} }, a.name, a.token);
    assert.deepEqual(back.find((m) => m.t === 'asset')?.data, { strokes: [stroke] }, 'a reload keeps the sketch');
    assert.ok(!sent[1].some((m) => m.t === 'asset'), 'and only its owner gets it');
    g.input(a, { done: true });
    assert.match(g.input(b, { done: true }), /Draw something/);
    g.input(b, { stroke, done: true });
    g.input(b, { done: true });
    g.advance();
    assert.equal(g.entries.length, 2, 'c drew nothing');
    const of = (p) => g.entries.find((e) => e.pid === p.pid).id;
    assert.match(g.input(a, { vote: of(a) }), /your own/);
    g.input(a, { vote: of(b) });
    g.input(c, { vote: of(b) });
    g.input(b, { vote: of(a) });
    assert.deepEqual([a.score, b.score, c.score], [100, 300, 0]);
    room.clearTimer();
  }
  console.log('✓ arcade rules: knock-offs, secret aims and lines, 16 levels solvable, ink limits, stacking and lives, stroke checks, votes');
}

async function heistRules() {
  // The 25 words are split evenly: 4 players -> 7,6,6,6; key = 9/8/7/1.
  const { Room } = require('../lib/room');
  const GAMES = require('../games');
  const fakeWs = () => ({ readyState: 1, send() {}, close() {} });
  for (const n of [4, 5, 7, 12]) {
    const room = new Room('TEST', GAMES.wordheist, GAMES, { name: 'Admin' });
    for (let i = 0; i < n; i++) room.join(fakeWs(), `P${i}`);
    room.startGame();
    const g = room.game;
    assert.equal(g.beginWords(), null);
    const quotas = Object.values(g.quota).sort((a, b) => b - a);
    assert.equal(quotas.reduce((a, b) => a + b, 0), 25);
    assert.ok(quotas[0] - quotas[quotas.length - 1] <= 1, `uneven split ${quotas}`);
    // duplicate words rejected
    const [a, b] = room.players;
    assert.equal(g.addWord(a, 'Rocket'), null);
    assert.match(g.addWord(b, 'rockets'), /already on the board/);
    g.buildBoard();
    const counts = {};
    for (const c of g.cards) counts[c.kind] = (counts[c.kind] || 0) + 1;
    assert.equal(counts[g.starter], 9);
    assert.equal(counts[g.starter === 'coral' ? 'teal' : 'coral'], 8);
    assert.equal(counts.empty, 7);
    assert.equal(counts.alarm, 1);
    // clue validation
    const cap = room.player(g.captain[g.turn]);
    const boardWord = g.cards.find((c) => !c.revealed).word;
    assert.match(g.giveClue(cap, { word: boardWord, count: 1 }), /can't use a word on the board/);
    assert.match(g.giveClue(cap, { word: 'two words', count: 1 }), /single word/);
    assert.equal(g.giveClue(cap, { word: 'ZZYZX', count: '0' }), null);
    assert.equal(g.guessesLeft, Infinity);
    // secret key only on clue-giver phones
    const guesser = room.players.find((p) => g.team[p.pid] === g.turn && p.pid !== cap.pid);
    assert.ok(g.playerView(cap).cards.every((c) => c.kind));
    assert.ok(g.playerView(guesser).cards.every((c) => c.kind === null));
    assert.ok(g.stage().cards.every((c) => c.kind === null));
    // must guess once before passing
    assert.match(g.input(guesser, { action: 'pass' }), /at least one guess/);
    // alarm ends the game for the guessing crew
    const turn = g.turn;
    g.guess(guesser, g.cards.findIndex((c) => c.kind === 'alarm'));
    assert.equal(room.state, 'final');
    assert.notEqual(g.winner, turn);
    room.clearTimer();
  }
  // A crew with two words left can always win in one turn, whatever number the clue had.
  for (const count of ['1', '2', 'inf']) {
    const room = new Room('END', GAMES.wordheist, GAMES, { name: 'Admin' });
    for (let i = 0; i < 4; i++) room.join(fakeWs(), `P${i}`);
    room.startGame();
    const g = room.game;
    g.beginWords();
    g.buildBoard();
    const t = g.turn;
    g.cards.filter((c) => c.kind === t).slice(2).forEach((c) => { c.revealed = true; });
    const cap = room.player(g.captain[t]);
    const guesser = room.players.find((p) => g.team[p.pid] === t && p !== cap);
    assert.equal(g.giveClue(cap, { word: 'ZZYZX', count }), null);
    const own = g.cards.map((c, i) => (c.kind === t && !c.revealed ? i : -1)).filter((i) => i >= 0);
    g.guess(guesser, own[0]);
    assert.equal(g.turn, t, 'turn must not end after the first correct guess');
    g.guess(guesser, own[1]);
    assert.equal(room.state, 'final');
    assert.equal(g.winner, t);
    room.clearTimer();
  }
  // Random board: only the host picks it, and the board is dealt straight from the word bank.
  {
    const BANK = new Set(require('../games/content/wordheist-bank').map((w) => w.toUpperCase()));
    const room = new Room('RAND', GAMES.wordheist, GAMES, { name: 'Admin' });
    for (let i = 0; i < 4; i++) room.join(fakeWs(), `P${i}`);
    room.startGame();
    const g = room.game;
    const host = room.controller(), guest = room.players.find((p) => p !== host);
    assert.equal(g.playerView(guest).boardMode, 'custom');
    g.input(guest, { action: 'board', mode: 'random' });
    assert.equal(g.boardMode, 'custom', 'only the host picks the board');
    g.input(host, { action: 'board', mode: 'nonsense' });
    assert.equal(g.boardMode, 'custom');
    g.input(host, { action: 'board', mode: 'random' });
    assert.equal(g.playerView(guest).boardMode, 'random');
    assert.equal(g.input(host, { action: 'go' }), null);
    assert.equal(g.phase, 'clue', 'random board skips the typing phase');
    assert.equal(g.cards.length, 25);
    assert.equal(new Set(g.cards.map((c) => c.word)).size, 25);
    assert.ok(g.cards.every((c) => BANK.has(c.word)));
    room.clearTimer();
  }
  console.log('✓ wordheist rules: even word split, 9/8/7/1 key, clue checks, hidden key, alarm, win from 2 left, random board');
}

module.exports = { Client, play };

if (require.main === module) (async () => {
  // with a list of games ("duckoff,inkrun") only those are played; "checks" is everything else
  const only = process.argv[3] ? process.argv[3].split(',') : null;
  if (!only || only.includes('checks')) {
    sprintRules();
    quartetsRules();
    arcadeRules();
    await heistRules();
    await guestCannotCreate();
    await strangeCookies();
    await themePrefs();
    tvSyntax();
    await versionedFiles();
    await tvs();
  }
  const GAMES = [
    ['punchline', 3], ['fakeout', 2], ['fakeout', 5], ['samebrain', 4],
    ['wordheist', 4], ['wordheist', 7], ['wordheist', 5, { board: 'random' }],
    ['truths', 3], ['truths', 5], ['letterrush', 2], ['letterrush', 4],
    ['wordsprint', 2], ['wordsprint', 5], ['quartets', 2], ['quartets', 6],
    ['liarsdice', 2], ['liarsdice', 5], ['dotsboxes', 2], ['dotsboxes', 6],
    ['duckoff', 2], ['duckoff', 7], ['inkrun', 2], ['inkrun', 5],
    ['wobble', 2], ['wobble', 5], ['eyewitness', 3], ['eyewitness', 6],
  ];
  for (const [id, n, options] of GAMES) if (!only || only.includes(id)) await play(id, n, options);
  console.log('all good');
  process.exit(0);
})().catch((err) => { console.error('FAILED:', err); process.exit(1); });
