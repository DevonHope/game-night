'use strict';
// Community maps for Transit Lines: water grids players draw in the editor and share with
// every signed-in player. Kept in one JSON file under DATA_DIR (a volume in Docker).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cleanText } = require('./util');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'transit-maps.json');
const GRID = 128;
const BYTES = (GRID * GRID) / 8;
const START_F = 0.52;   // keep in step with public/solo/transit/water.js
const MIN_LAND = 0.4;
const NAME_MAX = 40;
const PER_USER = 30;
const TOTAL = 2000;
const WRITE_GAP_MS = 2000; // per player, between creates, edits and deletes

let maps = null;
const lastWrite = new Map();

function load() {
  if (maps) return maps;
  try {
    maps = JSON.parse(fs.readFileSync(FILE, 'utf8')).maps || [];
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    maps = [];
  }
  return maps;
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, maps }));
  fs.renameSync(tmp, FILE);
}

class MapError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const hashSub = (sub) => crypto.createHash('sha256').update(String(sub)).digest('base64url').slice(0, 16);
const newId = () => crypto.randomBytes(6).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8).padEnd(8, '0');

// 64x64 preview for the picker cards: a 2x2 block is water if at least 2 of its 4 cells are.
// Same rule as tools/citymaps/build.py preview(). Worked out once per map version, kept in memory.
const PREVIEW = GRID / 2;
const previews = new Map(); // id -> { water, p }
function previewOf(m) {
  const hit = previews.get(m.id);
  if (hit && hit.water === m.water) return hit.p;
  const src = Buffer.from(m.water, 'base64'), out = Buffer.alloc((PREVIEW * PREVIEW) / 8);
  const bit = (x, y) => { const i = y * GRID + x; return (src[i >> 3] >> (7 - (i & 7))) & 1; };
  for (let y = 0; y < PREVIEW; y++) {
    for (let x = 0; x < PREVIEW; x++) {
      if (bit(2 * x, 2 * y) + bit(2 * x + 1, 2 * y) + bit(2 * x, 2 * y + 1) + bit(2 * x + 1, 2 * y + 1) < 2) continue;
      const i = y * PREVIEW + x;
      out[i >> 3] |= 0x80 >> (i & 7);
    }
  }
  const p = out.toString('base64');
  previews.set(m.id, { water: m.water, p });
  return p;
}

function summary(m, user) {
  return {
    id: m.id, name: m.name, author: m.author, created: m.created, updated: m.updated,
    players: m.players.length, mine: !!user && m.owner === user.sub, preview: previewOf(m),
  };
}

// Validate a { name, water } body from the editor. Returns clean values or throws.
function check(body) {
  const name = cleanText(body && body.name, NAME_MAX);
  if (!name) throw new MapError(400, 'Give your map a name.');
  const water = body && body.water;
  if (typeof water !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(water)) throw new MapError(400, 'The map data is damaged.');
  const bytes = Buffer.from(water, 'base64');
  if (bytes.length !== BYTES || bytes.toString('base64') !== water) throw new MapError(400, 'The map data is damaged.');
  const a = Math.round(GRID * (1 - START_F) / 2), b = GRID - a;
  let land = 0;
  for (let y = a; y < b; y++) {
    for (let x = a; x < b; x++) {
      const i = y * GRID + x;
      if (!((bytes[i >> 3] >> (7 - (i & 7))) & 1)) land++;
    }
  }
  if (land / ((b - a) * (b - a)) < MIN_LAND) throw new MapError(400, 'The middle of the map needs more land to build on.');
  return { name, water };
}

function throttle(user) {
  const now = Date.now(), last = lastWrite.get(user.sub) || 0;
  if (now - last < WRITE_GAP_MS) throw new MapError(429, 'Slow down a moment, then try again.');
  lastWrite.set(user.sub, now);
}

function find(id) {
  const m = load().find((x) => x.id === id);
  if (!m) throw new MapError(404, 'No such map.');
  return m;
}
function own(id, user) {
  const m = find(id);
  if (m.owner !== user.sub) throw new MapError(403, 'Only the person who made this map can change it.');
  return m;
}

module.exports = {
  MapError,
  list(user) { return load().map((m) => summary(m, user)); },
  get(id, user) { const m = find(id); return { ...summary(m, user), water: m.water }; },
  create(user, body) {
    const clean = check(body);
    const all = load();
    if (all.filter((m) => m.owner === user.sub).length >= PER_USER) throw new MapError(409, `You can share up to ${PER_USER} maps. Delete one first.`);
    if (all.length >= TOTAL) throw new MapError(409, 'The community map shelf is full.');
    throttle(user);
    let id = newId();
    while (all.some((m) => m.id === id)) id = newId();
    const now = Date.now();
    const m = { id, ...clean, owner: user.sub, author: cleanText(user.name, 40) || 'A player', created: now, updated: now, players: [] };
    all.push(m);
    save();
    return { ...summary(m, user), water: m.water };
  },
  update(id, user, body) {
    const m = own(id, user);
    const clean = check(body);
    throttle(user);
    Object.assign(m, clean, { updated: Date.now() });
    save();
    return { ...summary(m, user), water: m.water };
  },
  remove(id, user) {
    own(id, user);
    throttle(user);
    maps = load().filter((m) => m.id !== id);
    previews.delete(id);
    save();
  },
  // Count each player once per map.
  played(id, user) {
    const m = find(id), h = hashSub(user.sub);
    if (!m.players.includes(h)) { m.players.push(h); save(); }
    return m.players.length;
  },
};
