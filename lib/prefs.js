'use strict';
// Per-player settings that follow a signed-in player across devices. For now: day or night,
// chosen per game ("solo.mines", "room.quartets") and for the home page ("home").
// Kept in one JSON file under DATA_DIR, keyed by the sign-in subject.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'prefs.json');
const MODES = new Set(['day', 'night']);
const MAX_USERS = 20000;

class PrefsError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

let users = null;

function load() {
  if (users) return users;
  try {
    users = JSON.parse(fs.readFileSync(FILE, 'utf8')).users || {};
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    users = {};
  }
  return users;
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, users }));
  fs.renameSync(tmp, FILE);
}

// keys: "home", or "solo.<id>" / "room.<id>" for a game that exists
function validKey(key, games) {
  if (key === 'home') return true;
  const m = /^(solo|room)\.([a-z]{1,24})$/.exec(String(key));
  return !!m && games[m[1]].has(m[2]);
}

function themes(user) {
  return { ...(load()[user.sub]?.theme || {}) };
}

function setTheme(user, key, mode, games) {
  if (!validKey(key, games)) throw new PrefsError(400, 'Unknown game.');
  if (!MODES.has(mode)) throw new PrefsError(400, 'Day or night, please.');
  const all = load();
  if (!all[user.sub] && Object.keys(all).length >= MAX_USERS) throw new PrefsError(507, 'Settings are full.');
  const mine = all[user.sub] || (all[user.sub] = { theme: {} });
  if (mine.theme[key] === mode) return;
  mine.theme[key] = mode;
  save();
}

module.exports = { PrefsError, themes, setTheme, validKey };
