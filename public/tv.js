// The TV page: a big shared screen for a room. It shows only what everyone may see (the
// server never sends it anything private) and can't play.
//   /tv        waits with a QR code; a player in a room scans it to put their game here
//   /tv/ABCD   shows room ABCD
//   /tv/cast   the same page on a Chromecast, told which room to show by a player's phone
//
// TVs keep the browser they were sold with, often years old. This file and everything it
// imports stick to syntax from 2018 (no ?. ?? or ||=), and tv.css has plain fallbacks for
// newer CSS. test/smoke.js checks the syntax.
import { h, morph, tick, connect, setDeadline, withoutTiming, TEAM_LABEL, backdrop } from '/common.js';
import { renderBoard, scorePills, teamColumns } from '/board.js';
import { STAGE, progressChips, scoreboard, die, diceReveal, dotsBoard } from '/stage.js';
import { putAsset, startLive } from '/arcade/live.js';
import { TV_SCENES } from '/arcade/scenes.js';
import { racerCard as wsRacer } from '/wordsprint/ui.js';
import { racerCard as qtRacer, foundRow } from '/quartets/ui.js';

const CAST_NAMESPACE = 'urn:x-cast:gamenight'; // same in play.js
const app = document.getElementById('app');
const offline = document.getElementById('offline');
const root = document.documentElement;
const inPath = /^\/tv\/([A-Za-z]{4})$/.exec(location.pathname);
const onCast = location.pathname === '/tv/cast';
let code = inPath && !onCast ? inPath[1].toUpperCase() : null;
let lastKey = '';
let castTheme = null; // day or night, as on the phone that casts
let note = ''; // why there is no game on screen, e.g. the room closed

const conn = connect({
  onOpen() { conn.send({ t: 'tv', code }); },
  onStatus(up) { offline.hidden = up; },
  onMessage(m) {
    if (m.t === 'state') {
      setRoom(m.code);
      note = '';
      setDeadline(m.deadlineIn, m.deadlineTotal);
      const key = withoutTiming(m);
      if (key !== lastKey) { lastKey = key; showRoom(m); }
    } else if (m.t === 'asset') {
      putAsset(m);
    } else if (m.t === 'tvGone') {
      note = m.msg;
      setRoom(null);
      conn.send({ t: 'tv' });
    } else if (m.t === 'tvWait') {
      setRoom(null);
      showWaiting(m.code, m.msg || note);
    }
  },
});

// Kept in the address, so a TV that reloads or loses its connection comes back to the room.
function setRoom(next) {
  if (next === code) return;
  code = next;
  if (!onCast) history.replaceState(null, '', code ? `/tv/${code}` : '/tv');
}

function watchRoom(next) {
  note = '';
  lastKey = '';
  conn.send({ t: 'tv', code: next });
}

const bare = (url) => url.replace(/^https?:\/\//, '');
const qr = (url, alt) => h('img', { class: 'tv-qr', src: `/qr.svg?text=${encodeURIComponent(url)}`, alt });

// ---------- waiting for a room ----------

function showWaiting(pair, why) {
  lastKey = '';
  setDeadline(0);
  document.body.style.removeProperty('--accent');
  backdrop('wall');
  GNTheme.use('home');
  const field = h('input', { name: 'code', maxlength: 4, placeholder: 'ABCD', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Room code' });
  draw(h('div', { class: 'tv-screen tv-wait' },
    h('div', { class: 'tv-pair' },
      qr(`${location.origin}/play.html?tv=${pair}`, 'QR code that puts your game on this TV'),
      h('div', { class: 'tv-pair-text' },
        h('h1', null, 'Game Night'),
        why ? h('p', { class: 'tv-note' }, why) : null,
        h('p', { class: 'tv-lead' }, 'Scan this with a phone that’s in a room, and the game shows up here.'),
        h('p', { class: 'muted' }, 'Or tap 📺 in the room and type this code:'),
        h('p', { class: 'tv-code' }, pair),
        onCast ? null : h('form', {
          class: 'tv-form',
          onsubmit: (e) => { e.preventDefault(); if (field.value.trim()) watchRoom(field.value); },
        }, h('span', { class: 'muted' }, 'Know the room code?'), field, h('button', { class: 'btn', type: 'submit' }, 'Show')))),
  ));
}

// ---------- a room ----------

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function lobby(m) {
  const s = m.stage;
  const url = `${location.origin}/${m.code}`;
  return h('div', { class: 'tv-lobby' },
    h('div', { class: 'tv-join' },
      qr(url, 'QR code to join this room'),
      h('p', { class: 'tv-url' }, bare(url))),
    h('div', { class: 'tv-lobby-side' },
      h('h1', null, `${m.game.emoji} ${m.game.name}`),
      h('p', { class: 'tv-lead' }, 'Scan to join on your phone'),
      h('h3', null, `Players (${m.players.length}/${s.maxPlayers})`),
      h('div', { class: 'chips' }, m.players.map((p) => h('span', { class: `chip${p.connected ? '' : ' away'}`, style: { '--c': p.color } }, p.name))),
      h('p', { class: 'muted' }, s.canStart ? `Waiting for ${m.admin} to start…` : `Waiting for ${plural(s.needed, 'more player', 'more players')}…`),
      h('ol', { class: 'tv-howto' }, s.howTo.map((x) => h('li', null, x)))));
}

function final(m) {
  const s = m.stage;
  const winners = m.scores.filter((x) => x.rank === 1).map((x) => x.name);
  const picture = s.cards ? renderBoard(s.cards) : s.dots ? dotsBoard(s.dots) : null;
  return [
    h('p', { class: 'kicker' }, 'Game over'),
    h('h1', { class: `tv-winner${s.team ? ` t-${s.team}-text` : ''}` },
      s.banner || (winners.length > 3 ? 'It’s a tie!' : winners.length > 1 ? `Tie: ${winners.join(' & ')}` : `${winners[0]} wins!`), ' 🎉'),
    s.reason ? h('p', { class: 'tv-lead' }, s.reason) : null,
    h('div', { class: picture ? 'tv-split' : m.scores.length > 6 ? 'tv-many' : '' }, picture, s.cards ? teamColumns(s.teams) : scoreboard(m.scores)),
  ];
}

const race = (racers, card) => h('div', { class: `tv-race n${Math.min(racers.length, 12)}` }, racers.map(card));

const VIEWS = {
  sprint: (s) => [
    h('p', { class: 'kicker' }, s.kicker),
    h('h2', { class: 'prompt' }, 'Find the secret word'),
    h('div', { class: 'ws-racers big' }, race(s.racers, (r) => wsRacer(r))),
  ],
  quartets: (s) => [
    h('p', { class: 'kicker' }, s.kicker),
    h('h2', { class: 'prompt' }, 'Find the four groups of four'),
    h('div', { class: 'qt-racers big' }, race(s.racers, (r) => qtRacer(r, { max: s.max }))),
  ],
  dots: (s) => h('div', { class: 'tv-split' },
    dotsBoard(s),
    h('div', { class: 'tv-side' },
      h('p', { class: 'tv-turn', style: { '--c': s.turnColor } }, `${s.turnName}'s turn`),
      h('ol', { class: 'scoreboard' }, s.tally.map((t) => h('li', { class: t.turn ? 'turn' : '', style: { '--c': t.color } },
        h('span', { class: 'who' }, t.name), h('span', { class: 'pts' }, t.boxes)))))),
  dice: (s) => [
    h('div', { class: 'seats' }, s.players.map((p) => h('div', { class: `seat${p.turn ? ' turn' : ''}${p.out ? ' out' : ''}`, style: { '--c': p.color } },
      h('b', null, p.name), h('span', null, p.out ? 'out' : plural(p.dice, 'die', 'dice'))))),
    s.reveal ? diceReveal(s.reveal) : h('div', { class: 'bid-box' },
      s.bid
        ? [h('p', { class: 'tv-lead' }, `${s.bid.name} says there are at least`),
          h('p', { class: 'bid' }, h('span', null, `${s.bid.qty} ×`), die(s.bid.face)),
          h('p', { class: 'tv-lead' }, `${s.turnName}: raise it, or call “Liar!”`)]
        : h('p', { class: 'tv-lead' }, `${s.turnName} opens the bidding`),
      h('p', { class: 'muted' }, `${plural(s.total, 'die', 'dice')} in play · 1s are wild`)),
    !s.reveal && s.history.length > 1
      ? h('p', { class: 'tv-history muted' }, s.history.map((b) => `${b.name} ${b.qty} × ${b.face}`).join('  →  ')) : null,
  ],
  teams: (s) => [
    h('h2', { class: 'prompt' }, 'Pick your crews'),
    teamColumns(s.teams),
    s.problem ? h('p', { class: 'warn center' }, s.problem) : null,
  ],
  words: (s) => [
    h('p', { class: 'kicker' }, `Board: ${s.total} of ${s.size} words`),
    h('h2', { class: 'prompt' }, 'Add your words to the board'),
    h('div', { class: 'meter' }, h('div', { class: 'meter-fill', style: { width: `${(s.total / s.size) * 100}%` } })),
    progressChips(s.progress),
  ],
  board(s) {
    const t = s.turn;
    return h('div', { class: 'tv-split tv-heist' },
      renderBoard(s.cards),
      h('div', { class: 'tv-side' },
        scorePills(s.remaining, t.team),
        h('p', { class: `tv-turn t-${t.team}` }, t.phase === 'clue' ? `${t.captain} is thinking of a clue…` : `${t.teamName} is guessing`),
        t.phase === 'guess' ? h('p', { class: 'tv-clue' }, `${t.clue.word} · ${t.clue.count}`) : null,
        t.phase === 'guess' ? h('p', { class: 'muted center' }, `${t.guessesLeft} left`) : null,
        h('div', { class: 'clue-log' }, h('ul', null, s.log.slice(-5).reverse().map((c) => h('li', { class: `t-${c.team}` },
          h('b', null, `${c.word} · ${c.count}`),
          h('span', null, c.guesses.map((g) => `${g.word}${g.kind === c.team ? ' ✓' : g.kind === 'alarm' ? ' 🚨' : ' ✗'}`).join(', ') || `${TEAM_LABEL[c.team]}: no guesses yet`)))))));
  },
  // the two races end a round their own way; every other game uses the shared reveal
  reveal(s) {
    if (s.answer) {
      return [
        h('p', { class: 'kicker' }, s.kicker),
        h('h2', { class: 'prompt' }, 'The word was ', h('b', { class: 'tv-answer' }, s.answer.toUpperCase())),
        h('div', { class: 'ws-racers big' }, race(s.racers, (r) => wsRacer(r))),
      ];
    }
    if (s.groups) {
      return [
        h('p', { class: 'kicker' }, s.kicker),
        h('div', { class: 'tv-groups' }, s.groups.map((g) => foundRow(g))),
        h('div', { class: 'qt-racers big' }, race(s.racers, (r) => qtRacer(r, { max: s.max }))),
      ];
    }
    return STAGE.reveal(s);
  },
};

function showRoom(m) {
  document.body.style.setProperty('--accent', m.game.accent);
  backdrop(m.state === 'playing' ? null : `room-${m.game.id}`);
  GNTheme.use(`room.${m.game.id}`);
  if (castTheme) GNTheme.set(castTheme);
  const s = m.stage;
  const view = m.state === 'lobby' ? lobby(m) : m.state === 'final' ? final(m) : (VIEWS[s.type] || TV_SCENES[s.type] || STAGE[s.type])(s);
  // dots shows its own tally, and Word Heist and Liar's Dice have no points until the end
  const points = m.state === 'playing' && s.type !== 'dots' && m.scores.some((x) => x.score > 0);
  draw(h('div', { class: `tv-screen is-${m.state}` },
    h('header', { class: 'tv-bar' },
      h('span', { class: 'tv-brand' }, `${m.game.emoji} ${m.game.name}`),
      h('span', { class: 'tv-room' }, `${location.host} · `, h('b', null, m.code)),
      h('div', { class: 'timer', hidden: true }),
      onCast ? null : GNTheme.button()),
    h('main', { class: `tv-main s-${s.type}`, 'data-key': `${m.game.id}|${m.state}|${s.type}|${TV_SCENES[s.type] ? s.key : s.kicker || ''}` }, view),
    points ? h('footer', { class: 'tv-scores' }, m.scores.map((x) => h('span', { class: 'chip', style: { '--c': x.color } }, `${x.name} `, h('b', null, x.score)))) : null));
}

function draw(next) {
  const current = app.firstElementChild;
  if (current && current.classList.contains('tv-screen') && current.className === next.className) morph(current, next);
  else {
    while (app.firstChild) app.removeChild(app.firstChild);
    app.appendChild(next);
  }
  tick();
  fit();
  startLive(app);
}

// Nobody can scroll a TV: when there's more than fits, everything gets smaller until it does.
function fit() {
  const screen = app.firstElementChild;
  if (!screen) return;
  const main = screen.querySelector('.tv-main') || screen;
  for (let scale = 1; scale >= 0.4; scale -= 0.06) {
    root.style.setProperty('--fit', scale.toFixed(2));
    if (main.scrollHeight <= main.clientHeight + 1 && main.scrollWidth <= main.clientWidth + 1) break;
  }
}
// The headings change size when their font arrives.
if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', fit);
addEventListener('resize', fit);

// ---------- staying on ----------

// Ask the browser not to dim or start a screensaver (newer browsers only; it lets go
// whenever the page is hidden, so ask again when it's back).
function stayAwake() {
  if (navigator.wakeLock && !document.hidden) navigator.wakeLock.request('screen').catch(() => { /* not allowed here */ });
}
document.addEventListener('visibilitychange', stayAwake);
stayAwake();

// ---------- Chromecast ----------

if (onCast && window.cast && cast.framework) {
  const receiver = cast.framework.CastReceiverContext.getInstance();
  receiver.addCustomMessageListener(CAST_NAMESPACE, (e) => {
    const m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
    if (m.theme === 'day' || m.theme === 'night') GNTheme.set(castTheme = m.theme);
    if (/^[A-Z]{4}$/.test(m.code) && m.code !== code) {
      code = m.code; // also what to ask for if the connection isn't up yet
      watchRoom(m.code);
    }
  });
  const options = new cast.framework.CastReceiverOptions();
  options.disableIdleTimeout = true; // no video is playing, which it would take for idle
  options.skipPlayersLoad = true;
  options.statusText = 'Game Night';
  options.customNamespaces = { [CAST_NAMESPACE]: cast.framework.system.MessageType.JSON };
  receiver.start(options);
}
