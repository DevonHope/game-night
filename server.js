'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { Room, newCode, send } = require('./lib/room');
const GAMES = require('./games');
const auth = require('./lib/auth');
const { soloList } = require('./games/solo');
const communityMaps = require('./lib/maps');
const prefs = require('./lib/prefs');
const tv = require('./lib/tv');

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC_DIR = path.join(__dirname, 'public');
const LINKS_FILE = process.env.LINKS_FILE || path.join(__dirname, 'config', 'links.json');
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 100;
const EMPTY_ROOM_MS = 15 * 60 * 1000; // nobody connected
const IDLE_ROOM_MS = 3 * 60 * 60 * 1000; // connected but nobody doing anything

// Google Cast application ID (cast.google.com/publish), to offer "Cast to TV" in rooms.
const CAST_APP_ID = /^[0-9A-F]{8}$/i.test(process.env.CAST_APP_ID || '') ? process.env.CAST_APP_ID.toUpperCase() : null;
if (process.env.CAST_APP_ID && !CAST_APP_ID) console.error('CAST_APP_ID ignored: it should be 8 letters and digits (0-9, A-F).');

const rooms = new Map();

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; style-src 'self'; script-src 'self'; frame-ancestors 'self'",
};

// Google's Cast scripts only come from gstatic.com, so with casting on, the two pages that use
// them may load it: the room page (starts a cast) and the page a Chromecast opens.
const CAST_CSP = CAST_APP_ID ? {
  '/play.html': "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; style-src 'self'; script-src 'self' https://www.gstatic.com; frame-ancestors 'self'",
  '/tv-cast.html': "default-src 'self'; img-src 'self' data: https://www.gstatic.com; connect-src 'self' ws: wss: https://www.gstatic.com; style-src 'self' 'unsafe-inline' https://www.gstatic.com; font-src 'self' https://www.gstatic.com https://fonts.gstatic.com; script-src 'self' https://www.gstatic.com; frame-ancestors 'self'",
} : {};

function respond(res, status, type, body, cache = 'no-cache', csp) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': cache, ...SECURITY_HEADERS, ...(csp && { 'Content-Security-Policy': csp }) });
  res.end(body);
}

function gameList() {
  return Object.values(GAMES).map((g) => ({
    id: g.id, name: g.name, emoji: g.emoji, accent: g.accent, tagline: g.tagline,
    minPlayers: g.minPlayers, maxPlayers: g.maxPlayers,
  }));
}

// Links to games hosted elsewhere on this server; edited by hand, read on each request.
function readLinks() {
  try {
    const data = JSON.parse(fs.readFileSync(LINKS_FILE, 'utf8'));
    return (Array.isArray(data) ? data : []).filter((l) => l && l.name && /^https?:\/\//.test(l.url));
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('links.json:', err.message);
    return [];
  }
}

// The Game Night Android app: android/transit/build.sh --publish puts transit-lines.apk and
// info.json in DATA_DIR/downloads (a volume, so it survives image rebuilds and stays out of git).
const DOWNLOAD_DIR = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'downloads');
const DOWNLOADS = { 'transit-lines.apk': 'application/vnd.android.package-archive', 'info.json': TYPES['.json'] };

function serveDownload(name, req, res) {
  const file = path.join(DOWNLOAD_DIR, name);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return respond(res, 404, 'text/plain', 'Not built yet', 'no-store');
    const headers = { 'Content-Type': DOWNLOADS[name], 'Content-Length': st.size, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS };
    if (name.endsWith('.apk')) {
      let version = '';
      try { version = JSON.parse(fs.readFileSync(path.join(DOWNLOAD_DIR, 'info.json'), 'utf8')).versionName || ''; } catch { /* no version known */ }
      const safe = String(version).replace(/[^0-9A-Za-z.-]/g, '');
      headers['Content-Disposition'] = `attachment; filename="GameNight${safe ? `-${safe}` : ''}.apk"`;
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}

// Scripts and styles are served at /v/<version>/…, where the version changes whenever any file in
// public/ does. A proxy or browser that keeps old copies, whatever our headers say, then can't mix
// them with a new release. Pages and scripts get the versioned addresses as they are sent.
const VERSION = (() => {
  const hash = crypto.createHash('sha256');
  const files = fs.readdirSync(PUBLIC_DIR, { recursive: true }).filter((f) => /\.(js|css|svg|html|webp|woff2)$/.test(f)).sort();
  for (const f of files) hash.update(f).update(fs.readFileSync(path.join(PUBLIC_DIR, f)));
  return hash.digest('hex').slice(0, 10);
})();
const VERSIONED = /^\/v\/([0-9a-f]{10})(\/.+\.(?:js|css|svg|webp|woff2))$/;

function withVersion(ext, data) {
  if (ext === '.html') return data.toString('utf8').replace(/(\s(?:src|href)=")(\/[^"/][^"]*\.(?:js|css|svg|webp)")/g, `$1/v/${VERSION}$2`);
  if (ext === '.js') return data.toString('utf8').replace(/^(import .* from ')(\/[^']+\.js')/gm, `$1/v/${VERSION}$2`);
  return data;
}

function serveStatic(pathname, res, cache) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return respond(res, 400, 'text/plain', 'Bad path'); }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return respond(res, 404, 'text/plain', 'Not found');
  fs.readFile(file, (err, data) => {
    if (err?.code === 'EISDIR') {
      res.writeHead(301, { Location: `${pathname}/` });
      return res.end();
    }
    if (err) return respond(res, 404, 'text/plain', 'Not found');
    const ext = path.extname(file);
    respond(res, 200, TYPES[ext] || 'application/octet-stream', withVersion(ext, data), cache, CAST_CSP[pathname]);
  });
}

function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      // past the limit: stop keeping it, but let the upload finish so the client gets the answer
      if (size > limit) { chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (size > limit) return reject(new communityMaps.MapError(413, 'That is too big.'));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new communityMaps.MapError(400, 'Bad request.')); }
    });
    req.on('error', reject);
  });
}

// Transit Lines community maps: /api/transit/maps[/<id>[/play]]. Signed-in players only.
// Writes must be JSON from our own pages (with SameSite=Lax cookies that stops cross-site posts).
async function mapsApi(req, res, p) {
  const json = (status, data) => respond(res, status, TYPES['.json'], JSON.stringify(data), 'no-store');
  const user = auth.userFrom(req);
  if (!user) return json(401, { error: 'Sign in first.' });
  const m = p.match(/^\/api\/transit\/maps(?:\/([a-z0-9]{1,16})(\/play)?)?\/?$/);
  if (!m) return json(404, { error: 'Not found.' });
  const [, id, play] = m;
  const method = req.method;
  if (method !== 'GET' && method !== 'HEAD') {
    if (!sameOrigin(req) || !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(403, { error: 'Not allowed.' });
  }
  try {
    if (!id && method === 'GET') return json(200, { maps: communityMaps.list(user) });
    if (!id && method === 'POST') return json(201, { map: communityMaps.create(user, await readJson(req)) });
    if (id && play && method === 'POST') return json(200, { players: communityMaps.played(id, user) });
    if (id && !play && method === 'GET') return json(200, { map: communityMaps.get(id, user) });
    if (id && !play && method === 'PUT') return json(200, { map: communityMaps.update(id, user, await readJson(req)) });
    if (id && !play && method === 'DELETE') { communityMaps.remove(id, user); return json(200, { ok: true }); }
    return json(405, { error: 'Method not allowed.' });
  } catch (err) {
    if (err instanceof communityMaps.MapError) return json(err.status, { error: err.message });
    throw err;
  }
}

// Day or night per game, saved to the player's account: GET /api/prefs, PUT /api/prefs/theme.
// Guests get { signedIn: false } and keep their choice in their own browser.
const PREF_GAMES = { solo: new Set(soloList().map((g) => g.id)), room: new Set(Object.keys(GAMES)) };
async function prefsApi(req, res, p) {
  const json = (status, data) => respond(res, status, TYPES['.json'], JSON.stringify(data), 'no-store');
  const user = auth.userFrom(req);
  if (p === '/api/prefs' && req.method === 'GET') return json(200, user ? { signedIn: true, theme: prefs.themes(user) } : { signedIn: false });
  if (p !== '/api/prefs/theme') return json(404, { error: 'Not found.' });
  if (req.method !== 'PUT') return json(405, { error: 'Method not allowed.' });
  if (!user) return json(401, { error: 'Sign in first.' });
  if (!sameOrigin(req) || !/^application\/json\b/.test(req.headers['content-type'] || '')) return json(403, { error: 'Not allowed.' });
  try {
    const body = await readJson(req, 1024);
    prefs.setTheme(user, body.key, body.mode, PREF_GAMES);
    return json(200, { ok: true });
  } catch (err) {
    if (err instanceof prefs.PrefsError || err instanceof communityMaps.MapError) return json(err.status, { error: err.message });
    throw err;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const versioned = url.pathname.match(VERSIONED);
  const p = versioned ? versioned[2] : url.pathname;
  if (p.startsWith('/api/prefs')) {
    return prefsApi(req, res, p).catch((err) => { console.error(err); respond(res, 500, 'text/plain', 'Server error'); });
  }
  if (p.startsWith('/api/transit/maps')) {
    return mapsApi(req, res, p).catch((err) => { console.error(err); respond(res, 500, 'text/plain', 'Server error'); });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return respond(res, 405, 'text/plain', 'Method not allowed');
  try {
    if (p === '/healthz') return respond(res, 200, 'text/plain', 'ok');
    if (p === '/api/games') {
      return respond(res, 200, TYPES['.json'], JSON.stringify({ games: gameList(), solo: soloList(), links: readLinks() }));
    }
    if (p === '/auth/login') return await auth.login(req, res, url);
    if (p === '/auth/callback') return await auth.callback(req, res, url);
    if (p === '/auth/logout') return auth.logout(req, res);
    if (p === '/api/me') {
      const user = auth.userFrom(req);
      return respond(res, 200, TYPES['.json'], JSON.stringify({ user: user && { name: user.name } }), 'no-store');
    }
    // Public invite page data: which game and who is hosting.
    const rm = p.match(/^\/api\/room\/([A-Za-z]{4})$/);
    if (rm) {
      const room = rooms.get(rm[1].toUpperCase());
      if (!room) return respond(res, 404, TYPES['.json'], JSON.stringify({ error: 'No such room' }), 'no-store');
      return respond(res, 200, TYPES['.json'], JSON.stringify(room.publicInfo()), 'no-store');
    }
    if (p === '/qr.svg') {
      const text = (url.searchParams.get('text') || '').slice(0, 200);
      if (!text) return respond(res, 400, 'text/plain', 'text required');
      const svg = await QRCode.toString(text, { type: 'svg', margin: 1 });
      return respond(res, 200, TYPES['.svg'], svg, 'public, max-age=86400');
    }
    // Solo games are for signed-in users, like starting a room. (Before the
    // room-code redirect: "/solo" is four letters.)
    if (p === '/solo' || p === '/solo/') {
      res.writeHead(302, { Location: '/#solo' });
      return res.end();
    }
    if (p.startsWith('/solo/') && !auth.userFrom(req)) {
      // Page addresses go to the sign-in page; script/style files just get a 401.
      const ext = path.extname(p);
      if (ext && ext !== '.html') return respond(res, 401, 'text/plain', 'Sign in first', 'no-store');
      res.writeHead(302, { Location: `/auth/login?next=${encodeURIComponent(p + url.search)}`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    const dl = p.match(/^\/solo\/transit\/download\/([a-z.-]+)$/);
    if (dl && DOWNLOADS[dl[1]]) return serveDownload(dl[1], req, res);
    // /ABCD -> join room ABCD
    const m = p.match(/^\/([A-Za-z]{4})\/?$/);
    if (m) {
      res.writeHead(302, { Location: `/play.html?code=${m[1].toUpperCase()}` });
      return res.end();
    }
    // The TV page: /tv waits for a player to link it, /tv/ABCD shows room ABCD. A Chromecast
    // opens /tv/cast (the receiver address registered with Google).
    if (CAST_APP_ID && p === '/tv/cast') return serveStatic('/tv-cast.html', res);
    if (/^\/tv(\/([A-Za-z]{4})?)?$/.test(p)) return serveStatic('/tv.html', res);
    serveStatic(p, res, versioned?.[1] === VERSION ? 'max-age=31536000, immutable' : undefined);
  } catch (err) {
    console.error(err);
    respond(res, 500, 'text/plain', 'Server error');
  }
});

function handle(ws, msg) {
  if (msg.t === 'tv') {
    if (ws.ctx) ws.ctx.room.detach(ws);
    return tv.connect(ws, msg.code, rooms);
  }
  if (msg.t === 'linkTv') {
    if (!ws.ctx) return;
    const error = tv.link(ws.ctx.room, msg.code);
    return send(ws, error ? { t: 'error', msg: error } : { t: 'tvLinked' });
  }
  if (msg.t === 'create' || msg.t === 'join') tv.leave(ws); // a player now, not a TV
  if (msg.t === 'create') {
    // Starting a room needs a sign-in; the creator becomes its admin.
    if (!ws.user) return send(ws, { t: 'error', fatal: true, reason: 'auth', msg: 'Sign in to start a game.' });
    const def = GAMES[msg.game];
    if (!def) return send(ws, { t: 'error', fatal: true, reason: 'nogame', msg: 'Unknown game.' });
    if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'error', fatal: true, msg: 'Too many rooms open right now. Try again later.' });
    if (ws.ctx) ws.ctx.room.detach(ws);
    const room = new Room(newCode(rooms), def, GAMES, ws.user);
    const result = room.join(ws, msg.name || ws.user.name);
    if (result.error) return send(ws, { t: 'joinError', msg: result.error });
    room.adminPid = result.player.pid;
    rooms.set(room.code, room);
    console.log(`room ${room.code} opened for ${def.id} by ${ws.user.sub}`);
    send(ws, { t: 'joined', code: room.code, token: result.player.token, name: result.player.name, castAppId: CAST_APP_ID });
    return;
  }
  if (msg.t === 'join') {
    const code = String(msg.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return send(ws, { t: 'joinError', gone: true, msg: `There's no room with code ${code || '…'}.` });
    if (ws.ctx) ws.ctx.room.detach(ws);
    const result = room.join(ws, msg.name, typeof msg.token === 'string' ? msg.token : null);
    if (result.error) return send(ws, { t: 'joinError', msg: result.error });
    send(ws, { t: 'joined', code, token: result.player.token, name: result.player.name, castAppId: CAST_APP_ID });
    return;
  }
  if (ws.ctx) ws.ctx.room.handle(ws, msg);
}

// Only accept WebSocket handshakes from our own pages (blocks cross-site WebSocket hijacking).
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients (tests, curl)
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 8 * 1024,
  verifyClient: ({ req }) => sameOrigin(req),
});

// Token bucket per connection: 20-message burst, refilled at 10/s.
const RATE_BURST = 20;
const RATE_PER_SEC = 10;
function allow(ws) {
  const now = Date.now();
  ws.tokens = Math.min(RATE_BURST, ws.tokens + ((now - ws.lastRefill) / 1000) * RATE_PER_SEC);
  ws.lastRefill = now;
  if (ws.tokens < 1) return false;
  ws.tokens -= 1;
  return true;
}

wss.on('connection', (ws, req) => {
  ws.user = auth.userFrom(req); // set only for signed-in users, who may start rooms
  ws.isAlive = true;
  ws.ctx = null;
  ws.tokens = RATE_BURST;
  ws.lastRefill = Date.now();
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => {
    if (!allow(ws)) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    // App-level heartbeat so the browser can detect a dead link (it can't see ping frames).
    if (msg.t === 'ping') return send(ws, { t: 'pong' });
    try {
      handle(ws, msg);
    } catch (err) {
      console.error(err);
      send(ws, { t: 'error', msg: 'Something went wrong on the server.' });
    }
  });
  ws.on('close', () => {
    tv.leave(ws);
    if (ws.ctx) ws.ctx.room.detach(ws);
  });
});

// Heartbeat for the WebSockets (also keeps the reverse proxy from timing them out)
// and cleanup of abandoned rooms. No game data is fetched on a timer.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
  const now = Date.now();
  for (const [code, room] of rooms) {
    const idle = now - room.lastActive;
    if ((room.isEmpty() && idle > EMPTY_ROOM_MS) || idle > IDLE_ROOM_MS) {
      room.close('This room closed after being idle.');
      rooms.delete(code);
      console.log(`room ${code} closed (idle)`);
    }
  }
}, 25 * 1000).unref();

server.listen(PORT, () => console.log(`game-night listening on :${PORT} with ${Object.keys(GAMES).join(', ')}`));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    for (const room of rooms.values()) room.close('The game server is restarting.');
    server.close();
    process.exit(0);
  });
}
