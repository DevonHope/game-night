'use strict';
const { newCode, send } = require('./room');

// TVs: a screen that shows a room to everyone (/tv). A TV either watches a room, getting what
// everyone may see and nothing private, or waits with a code that a player in a room scans or
// types on their phone to put that room on it. TVs can't play and don't count as players.
const PAIR_LENGTH = 6;
const waiting = new Map(); // code -> the TV's WebSocket

function stopWaiting(ws) {
  if (ws.tvCode) waiting.delete(ws.tvCode);
  ws.tvCode = null;
}

/** The connection is no longer a TV (it went away, or joined as a player). */
function leave(ws) {
  stopWaiting(ws);
  ws.watching?.unwatch(ws);
}

function show(ws, room) {
  leave(ws);
  const error = room.watch(ws);
  if (error) wait(ws, error);
  return error;
}

function wait(ws, msg) {
  leave(ws);
  ws.tvCode = newCode(waiting, PAIR_LENGTH);
  waiting.set(ws.tvCode, ws);
  send(ws, { t: 'tvWait', code: ws.tvCode, msg });
}

/** A page says it is a TV: show the room it asks for, or give it a code to wait with. */
function connect(ws, rawCode, rooms) {
  const code = String(rawCode || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (room) show(ws, room);
  else wait(ws, code ? `There's no room with code ${code.slice(0, 8)}.` : undefined);
}

/** A player puts their room on the TV that shows this code. Returns an error string or null. */
function link(room, rawCode) {
  const tv = waiting.get(String(rawCode || '').trim().toUpperCase());
  if (!tv) return 'No TV is showing that code. Check the code on the TV and try again.';
  return show(tv, room) || null;
}

module.exports = { connect, leave, link };
