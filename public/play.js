import { h, morph, tick, connect, setDeadline, toast, withoutTiming, TEAM_LABEL, IN_APP, shot, backdrop } from '/common.js';
import { renderBoard, scorePills, teamColumns } from '/board.js';
import { STAGE, progressChips, scoreboard, die, diceReveal, dotsBoard } from '/stage.js';
import { putAsset, startLive } from '/arcade/live.js';
import { arcadeViews } from '/arcade/controls.js';
import { board as wsBoard, keyboard as wsKeyboard, racerCard, bindKeys, typeKey } from '/wordsprint/ui.js';
import { grid as qtGrid, foundRow, mistakes as qtMistakes, racerCard as qtRacer, toggle as qtToggle, keepOrder, shuffled } from '/quartets/ui.js';

const app = document.getElementById('app');
const offline = document.getElementById('offline');
const params = new URLSearchParams(location.search);
const SESSION = 'gn.session';

let session = JSON.parse(localStorage.getItem(SESSION) || 'null');
const urlCode = (params.get('code') || '').toUpperCase();
const newGame = params.get('new');
if (session && (newGame || (urlCode && session.code !== urlCode))) session = null; // a different room
let pending = null; // join/create request in flight
let lastKey = '';
let lastMsg = null;
let selected = -1; // Word Heist: tile picked but not yet confirmed
let showQr = false;
let passArmed = false; // Word Heist: "End our turn" needs a second tap
let pendingWord = null; // Word Heist: word sent, waiting to see it accepted
let focusKey = '';
let draftTimer = null;
let bidPick = { key: '', qty: 1, face: 2 }; // Liar's Dice: the bid being put together
const ws = { key: '', typed: '', shake: 0, sent: -1 }; // Word Sprint: the guess being typed
const qt = { key: '', order: [], sel: new Set(), shake: 0, seen: 0, sent: false }; // Quartets: tile order and the pick
const drafts = {};
let tvPanel = false; // the "show on a TV" box is open
// A TV's QR code opened this page with ?tv=<code>: link the TV once this phone is in a room.
// Kept for this tab, so it survives signing in or picking a game to start.
const TV_KEY = 'gn.tv';
if (params.get('tv')) sessionStorage.setItem(TV_KEY, params.get('tv'));
const waitingTv = () => sessionStorage.getItem(TV_KEY);

const conn = connect({
  onOpen() {
    if (session) {
      pending = { auto: true };
      conn.send({ t: 'join', code: session.code, name: session.name, token: session.token });
    } else if (!pending) {
      showEntry();
    } else {
      conn.send(pending.msg); // reconnected while a request was in flight
    }
  },
  onStatus(up) { offline.hidden = up; },
  onMessage(m) {
    if (m.t === 'joined') {
      session = { code: m.code, token: m.token, name: m.name };
      localStorage.setItem(SESSION, JSON.stringify(session));
      localStorage.setItem('gn.name', m.name);
      history.replaceState(null, '', `/play.html?code=${m.code}`);
      pending = null;
      if (waitingTv()) {
        conn.send({ t: 'linkTv', code: waitingTv() });
        sessionStorage.removeItem(TV_KEY);
      }
      caster.setup(m.castAppId);
      caster.show(m.code);
    } else if (m.t === 'tvLinked') {
      tvPanel = false;
      toast('Your game is on the TV');
      rerender();
    } else if (m.t === 'joinError') {
      const auto = pending?.auto;
      pending = null;
      if (auto) { session = null; localStorage.removeItem(SESSION); showEntry(); } else showEntry(m.msg);
    } else if (m.t === 'asset') {
      putAsset(m);
    } else if (m.t === 'state') {
      setDeadline(m.deadlineIn, m.deadlineTotal);
      const key = withoutTiming(m);
      if (key !== lastKey) { lastKey = key; render(m); }
    } else if (m.t === 'error') {
      if (m.reason === 'auth') { location.href = `/auth/login?next=${encodeURIComponent(location.pathname + location.search)}`; return; }
      if (m.fatal) {
        session = null;
        localStorage.removeItem(SESSION);
        showEntry(m.msg);
      } else {
        toast(m.msg);
        if (lastMsg?.view?.type === 'sprint') { ws.sent = -1; ws.shake++; rerender(); } // a rejected guess wiggles
        if (lastMsg?.view?.type === 'quartets') { qt.sent = false; rerender(); }
      }
    }
  },
});

// In the app, other phones' invite link changes when this phone joins a hotspot or Wi-Fi.
if (IN_APP) conn.lan.onChange(rerender);

// The phone's Back button in the app (MainActivity asks this first).
if (IN_APP) {
  window.AppHooks = Object.freeze({
    back() {
      if (!session) return false; // not in a room: back to the list
      if (confirm('Close the room? Everyone else will be disconnected.')) leaveRoom();
      return true;
    },
    pause() {},
  });
}

function leaveRoom() {
  conn.send({ t: 'leave' });
  session = null;
  localStorage.removeItem(SESSION);
  location.href = '/#together';
}

function request(msg) {
  pending = { msg };
  conn.send(msg);
}

// ---------- before joining: start a game, invite landing page, or code entry ----------

function nameInput() {
  return h('input', { name: 'name', maxlength: 16, placeholder: 'Your name', required: true, autocomplete: 'nickname', value: localStorage.getItem('gn.name') || '' });
}

async function showEntry(error) {
  lastKey = '';
  document.body.style.removeProperty('--accent');
  backdrop('wall');
  // day or night is remembered per game: switch to this room's game as soon as it's known
  GNTheme.use(newGame ? `room.${newGame}` : 'home');
  if (newGame) return showCreate(error);
  if (IN_APP) return showClosed(); // rooms in the app live only as long as their page
  if (urlCode) {
    const res = await fetch(`/api/room/${urlCode}`).catch(() => null); // the host may be gone
    if (res?.ok) return showInvite(await res.json(), error);
    return showCodeForm(error || `Room ${urlCode} doesn't exist any more. Ask for a new invite link.`);
  }
  return showCodeForm(error);
}

function shell(...kids) {
  app.replaceChildren(h('div', { class: 'screen entry' },
    h('div', { class: 'entry-top' }, h('a', { class: 'entry-brand', href: '/' }, 'Game Night'), GNTheme.button()), ...kids));
}

async function showCreate(error) {
  const me = await (await fetch('/api/me')).json();
  if (!me.user) { location.href = `/auth/login?next=${encodeURIComponent(location.pathname + location.search)}`; return; }
  const games = (await (await fetch('/api/games')).json()).games;
  const g = games.find((x) => x.id === newGame);
  if (!g) return showCodeForm('Unknown game.');
  document.body.style.setProperty('--accent', g.accent);
  backdrop(`room-${g.id}`);
  const name = nameInput();
  if (!name.value) name.value = me.user.name.split(' ')[0].slice(0, 16);
  shell(
    h('div', { class: 'invite-card' },
      shot(`room-${g.id}`),
      h('h1', null, `Start ${g.name}`),
      h('p', { class: 'muted' }, g.tagline),
      h('p', { class: 'muted small' }, IN_APP
        ? `${g.minPlayers}–${g.maxPlayers} players. Friends on your hotspot or Wi-Fi join from their phone's browser. No internet needed.`
        : `${g.minPlayers}–${g.maxPlayers} players. You'll get an invite link to share.`)),
    error && h('p', { class: 'error' }, error),
    h('form', { class: 'entry-form', onsubmit: (e) => { e.preventDefault(); localStorage.setItem('gn.name', name.value.trim()); request({ t: 'create', game: g.id, name: name.value }); } },
      h('label', null, 'Your name in the game', name),
      h('button', { class: 'btn primary big', type: 'submit' }, 'Create room')),
  );
  name.focus();
}

function showInvite(room, error) {
  document.body.style.setProperty('--accent', room.game.accent);
  backdrop(`room-${room.game.id}`);
  GNTheme.use(`room.${room.game.id}`);
  const name = nameInput();
  const full = room.players >= room.maxPlayers;
  shell(
    h('div', { class: 'invite-card' },
      shot(`room-${room.game.id}`),
      h('p', { class: 'muted' }, `${room.host} invited you to play`),
      h('h1', null, room.game.name),
      h('p', { class: 'muted' }, room.game.tagline),
      h('p', { class: 'small' }, `Room ${room.code} · ${room.players}/${room.maxPlayers} players${room.state !== 'lobby' ? ' · game in progress' : ''}`)),
    error && h('p', { class: 'error' }, error),
    h('form', { class: 'entry-form', onsubmit: (e) => { e.preventDefault(); localStorage.setItem('gn.name', name.value.trim()); request({ t: 'join', code: room.code, name: name.value }); } },
      h('label', null, 'Your name', name),
      h('button', { class: 'btn primary big', type: 'submit', disabled: full }, full ? 'Room is full' : 'Join game')),
  );
  name.focus();
}

function showClosed() {
  shell(
    h('h1', null, 'This room has closed'),
    h('p', { class: 'muted' }, 'A room on this phone closes when you leave it. Start a new one any time.'),
    h('p', { class: 'center' }, h('a', { class: 'btn primary big', href: '/#together' }, 'All games')),
  );
}

function showCodeForm(error) {
  const code = h('input', { name: 'code', maxlength: 4, placeholder: 'ABCD', autocapitalize: 'characters', spellcheck: 'false', required: true });
  code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  const name = nameInput();
  shell(
    h('h1', null, 'Join a game'),
    waitingTv() && h('p', { class: 'muted center' }, '📺 Join or start a room, and it will show on the TV.'),
    error && h('p', { class: 'error' }, error),
    h('form', { class: 'entry-form', onsubmit: (e) => { e.preventDefault(); localStorage.setItem('gn.name', name.value.trim()); request({ t: 'join', code: code.value, name: name.value }); } },
      h('label', null, 'Room code', code),
      h('label', null, 'Your name', name),
      h('button', { class: 'btn primary big', type: 'submit' }, 'Join')),
    h('p', { class: 'muted center' }, h('a', { href: '/#together' }, 'All games')),
  );
  code.focus();
}

// ---------- in the room ----------

const input = (value) => conn.send({ t: 'input', value });
const inviteUrl = (code) => `${location.origin}/${code}`;
const bare = (url) => url.replace(/^https?:\/\//, '');

// In the app: the link works for phones on this phone's hotspot or the same Wi-Fi.
function appInviteBox(code) {
  const { native, ready, urls, error } = conn.lan;
  const note = (...kids) => h('div', { class: 'invite-box' }, ...kids);
  if (!native) return note(h('p', { class: 'muted small' }, 'This phone\u2019s Android System WebView is too old to host other players. Update it from the Play Store.'));
  if (error) return note(h('p', { class: 'error' }, error));
  if (!ready) return note(h('p', { class: 'muted small' }, 'Getting ready for other players\u2026'));
  if (!urls.length) {
    return note(
      h('p', null, h('b', null, 'Turn on your hotspot, or join the same Wi-Fi as your friends.')),
      h('p', { class: 'muted small' }, 'The invite link and QR code appear here as soon as this phone is on a network. No internet needed.'));
  }
  const url = `${urls[0]}/${code}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast(url); }
  };
  return note(
    h('p', { class: 'muted small' }, 'Friends on your hotspot or Wi-Fi scan this with their camera'),
    h('img', { class: 'qr', src: `/qr.svg?text=${encodeURIComponent(url)}`, alt: 'QR code for the invite link' }),
    h('p', { class: 'invite-url' }, bare(url)),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: copy }, 'Copy link')),
    h('p', { class: 'muted small' }, `Or open ${bare(urls[0])} in their browser and enter code `, h('b', { class: 'code' }, code)),
    urls.length > 1 && h('p', { class: 'muted small' }, `On another network? Try ${urls.slice(1).map(bare).join(' or ')}`),
  );
}

function inviteBox(code) {
  if (IN_APP) return appInviteBox(code);
  const url = inviteUrl(code);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast(url); }
  };
  const share = () => navigator.share({ title: 'Game Night', text: 'Join my game!', url }).catch(() => {});
  return h('div', { class: 'invite-box' },
    h('p', { class: 'muted small' }, 'Invite friends with this link'),
    h('p', { class: 'invite-url' }, url.replace(/^https?:\/\//, '')),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: copy }, 'Copy link'),
      navigator.share && h('button', { class: 'btn', onclick: share }, 'Share…'),
      h('button', { class: 'btn ghost', onclick: () => { showQr = !showQr; rerender(); } }, showQr ? 'Hide QR' : 'QR code')),
    showQr && h('img', { class: 'qr', src: `/qr.svg?text=${encodeURIComponent(url)}`, alt: 'QR code for the invite link' }),
    h('p', { class: 'muted small' }, `Or go to ${location.host} and enter code `, h('b', { class: 'code' }, code)),
  );
}

function textForm(v) {
  const key = v.title;
  const draft = drafts[key] || '';
  return h('form', {
    class: 'text-form',
    onsubmit: (e) => {
      e.preventDefault();
      const field = e.currentTarget.elements.answer;
      if (field.value.trim()) input(field.value);
    },
  },
    h('textarea', {
      name: 'answer', 'data-key': key, 'data-autofocus': true, maxlength: v.max, rows: v.max > 40 ? 3 : 1,
      placeholder: v.placeholder || '', enterkeyhint: 'send', value: draft,
      oninput: (e) => {
        const field = e.currentTarget;
        drafts[key] = field.value;
        field.form.querySelector('.counter').textContent = `${field.value.length}/${v.max}`;
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form.requestSubmit(); }
      },
    }),
    h('span', { class: 'counter' }, `${draft.length}/${v.max}`),
    h('button', { class: 'btn primary big', type: 'submit' }, v.submit || 'Send'));
}

const VIEWS = {
  ...arcadeViews({ input, rerender }),

  lobby(v, m) {
    const s = m.stage;
    const ctl = m.me.controls;
    return [
      h('h1', { class: 'game-title' }, `${m.game.emoji} ${m.game.name}`),
      inviteBox(m.code),
      h('h3', null, `Players (${m.players.length}/${s.maxPlayers})`),
      h('div', { class: 'chips left' }, m.players.map((p) => h('span', {
        class: `chip${p.connected ? '' : ' away'}`, style: { '--c': p.color },
      }, p.name, ctl && p.pid !== m.me.pid && h('button', {
        class: 'chip-x', 'aria-label': `Remove ${p.name}`,
        onclick: () => { if (confirm(`Remove ${p.name}?`)) conn.send({ t: 'kick', pid: p.pid }); },
      }, '×')))),
      ctl
        ? h('div', { class: 'stack' },
          h('button', { class: 'btn primary big', disabled: !s.canStart, onclick: () => conn.send({ t: 'start' }) },
            s.canStart ? 'Everybody’s in — start!' : `Waiting for ${s.needed} more player${s.needed === 1 ? '' : 's'}`),
          h('label', { class: 'inline' }, 'Game: ',
            h('select', { onchange: (e) => conn.send({ t: 'switch', game: e.target.value }) },
              s.games.map((g) => h('option', { value: g.id, selected: g.id === m.game.id }, `${g.emoji} ${g.name} (${g.min}–${g.max})`)))))
        : h('p', { class: 'waiting' }, `Waiting for ${m.admin} to start…`),
      h('details', { class: 'howto', open: true }, h('summary', null, 'How to play'), h('ol', null, s.howTo.map((x) => h('li', null, x)))),
      IN_APP
        ? h('button', { class: 'btn ghost small', onclick: () => { if (confirm('Close the room? Everyone else will be disconnected.')) leaveRoom(); } }, 'Close room')
        : h('button', { class: 'btn ghost small', onclick: leaveRoom }, 'Leave room'),
    ];
  },

  text: (v, m) => [
    v.kicker && h('p', { class: 'kicker' }, v.kicker),
    h('h2', { class: 'prompt' }, v.title),
    v.sub && h('p', { class: 'muted' }, v.sub),
    textForm(v),
    progressChips(m.stage.progress),
  ],

  choice: (v, m) => [
    v.kicker && h('p', { class: 'kicker' }, v.kicker),
    h('h2', { class: 'prompt' }, v.title),
    v.sub && h('p', { class: 'muted' }, v.sub),
    h('div', { class: 'choices' }, v.choices.map((c) => h('button', {
      class: 'btn choice', disabled: c.disabled,
      onclick: (e) => {
        for (const b of e.currentTarget.parentNode.children) b.disabled = true;
        input(c.id);
      },
    }, c.label, c.note && h('span', { class: 'note' }, ` (${c.note})`)))),
    progressChips(m.stage.progress),
  ],

  wait: (v, m) => [
    h('div', { class: 'wait-card' },
      h('h2', { class: 'wait-title' }, v.title),
      v.body && h('p', null, v.body),
      v.quote && h('blockquote', null, v.quote)),
    STAGE[m.stage.type]?.(m.stage),
  ],

  final(view, m) {
    const v = { ...m.stage, ...view };
    const ctl = m.me.controls;
    return [
      h('p', { class: 'kicker' }, 'Game over'),
      v.banner
        ? h('h1', { class: `wait-title${v.team ? ` t-${v.team}-text` : ''}` }, v.won ? 'Your crew won! 🎉' : v.banner)
        : h('h1', { class: 'wait-title' }, v.rank === 1 ? 'You won! 🎉' : `You came #${v.rank} of ${v.count}`),
      v.reason && h('p', null, v.reason),
      v.cards ? renderBoard(v.cards) : v.dots ? [dotsBoard(v.dots), scoreboard(m.scores)] : scoreboard(m.scores),
      ctl
        ? h('div', { class: 'row' },
          h('button', { class: 'back-btn', 'aria-label': 'Back to the lobby', title: 'Back to the lobby', onclick: () => conn.send({ t: 'lobby' }) }, h('span', { class: 'i-back' })),
          h('button', { class: 'btn primary big', onclick: () => conn.send({ t: 'start' }) }, 'Play again'))
        : h('p', { class: 'waiting' }, `Waiting for ${m.admin} to pick what's next…`),
    ];
  },

  form(v, m) {
    const key = (name) => `${v.key}.${name}`;
    return [
      v.kicker && h('p', { class: 'kicker' }, v.kicker),
      h('h2', { class: 'prompt' }, v.title),
      v.sub && h('p', { class: 'muted' }, v.sub),
      h('form', {
        class: 'multi-form', 'data-key': v.key,
        oninput: (e) => saveDraft(e.currentTarget, v),
        onchange: (e) => saveDraft(e.currentTarget, v),
        onkeydown: (e) => {
          // Enter moves to the next box; on the last one it submits.
          if (e.key !== 'Enter' || e.shiftKey || !/^(INPUT|TEXTAREA)$/.test(e.target.tagName) || e.target.type === 'radio') return;
          e.preventDefault();
          const boxes = [...e.currentTarget.querySelectorAll('input:not([type=radio]), textarea')];
          const next = boxes[boxes.indexOf(e.target) + 1];
          if (next) next.focus(); else e.currentTarget.requestSubmit();
        },
        onsubmit: (e) => {
          e.preventDefault();
          clearTimeout(draftTimer);
          input({ values: Object.fromEntries(new FormData(e.currentTarget)) });
        },
      },
        v.fields.map((f, i) => h('label', { class: 'field' }, f.label,
          h(f.short ? 'input' : 'textarea', {
            name: f.name, maxlength: f.max, rows: f.short ? null : 2, placeholder: f.placeholder || '', autocomplete: 'off',
            enterkeyhint: i === v.fields.length - 1 && !v.pick ? 'done' : 'next', value: drafts[key(f.name)] || '',
            'data-autofocus': i === 0,
          }))),
        v.pick && h('fieldset', { class: 'pick' }, h('legend', null, v.pick.label),
          h('div', { class: 'pick-row' }, v.pick.options.map((o) => h('label', { class: 'pick-opt' },
            h('input', { type: 'radio', name: v.pick.name, value: o.value, checked: drafts[key(v.pick.name)] === o.value }),
            h('span', null, o.label))))),
        h('button', { class: 'btn primary big', type: 'submit' }, v.submit || 'Send')),
      progressChips(m.stage.progress),
    ];
  },

  dice(v, m) {
    const s = m.stage;
    const pickKey = `${v.round}|${s.bid ? `${s.bid.qty}x${s.bid.face}` : '-'}`;
    if (bidPick.key !== pickKey) bidPick = { key: pickKey, qty: v.minBid.qty, face: v.minBid.face };
    const valid = (q, f) => q >= 1 && q <= v.maxQty && (!s.bid || q > s.bid.qty || (q === s.bid.qty && f > s.bid.face));
    const setPick = (q, f) => { bidPick.qty = q; bidPick.face = f; rerender(); };
    return [
      h('div', { class: 'seats' }, s.players.map((p) => h('div', {
        class: `seat${p.turn ? ' turn' : ''}${p.out ? ' out' : ''}`, style: { '--c': p.color },
      }, h('b', null, p.name), h('span', null, p.out ? 'out' : `${p.dice} ${p.dice === 1 ? 'die' : 'dice'}`)))),
      s.reveal
        ? diceReveal(s.reveal)
        : h('div', { class: 'bid-box' },
          s.bid
            ? [h('p', { class: 'muted small' }, `${s.bid.name} says there are at least`),
              h('p', { class: 'bid' }, h('span', null, `${s.bid.qty} ×`), die(s.bid.face))]
            : h('p', { class: 'bid-open' }, `${s.turnName} opens the bidding`),
          h('p', { class: 'muted small' }, `${s.total} dice in play · 1s are wild`)),
      v.out
        ? h('p', { class: 'waiting' }, "You're out — enjoy the bluffing!")
        : h('div', { class: 'my-dice' }, h('p', { class: 'muted small' }, 'Your dice (only you see these)'),
          h('div', { class: 'dice-row' }, v.myDice.map((d) => die(d, s.bid && (d === s.bid.face || d === 1))))),
      v.myTurn
        ? h('div', { class: 'bid-controls' },
          h('p', { class: 'turn-status mine' }, 'Your turn'),
          h('div', { class: 'stepper' },
            h('button', { class: 'btn', 'aria-label': 'Fewer', onclick: () => setPick(Math.max(1, bidPick.qty - 1), bidPick.face) }, '−'),
            h('span', { class: 'qty' }, `${bidPick.qty} ×`),
            h('button', { class: 'btn', 'aria-label': 'More', onclick: () => setPick(Math.min(v.maxQty, bidPick.qty + 1), bidPick.face) }, '+')),
          h('div', { class: 'faces' }, [2, 3, 4, 5, 6].map((f) => h('button', {
            class: `face-btn${bidPick.face === f ? ' on' : ''}`, 'aria-label': `Face ${f}`, onclick: () => setPick(bidPick.qty, f),
          }, die(f)))),
          h('div', { class: 'row' },
            h('button', {
              class: 'btn primary big', disabled: !valid(bidPick.qty, bidPick.face),
              onclick: () => input({ action: 'bid', qty: bidPick.qty, face: bidPick.face }),
            }, `Bid ${bidPick.qty} × ${bidPick.face}`),
            v.canCall && h('button', { class: 'btn big liar', onclick: () => input({ action: 'call' }) }, 'Liar!')))
        : !s.reveal && h('p', { class: 'waiting' }, `${s.turnName} is deciding…`),
      s.history.length
        ? h('details', { class: 'history' }, h('summary', null, `Bids this round (${s.history.length})`),
          h('ol', null, s.history.map((b) => h('li', null, `${b.name}: ${b.qty} × ${b.face}`))))
        : null,
    ];
  },

  sprint(v, m) {
    // a new round, or our last guess was accepted: start a fresh row
    const key = `${v.key}|${v.rows.length}`;
    if (ws.key !== key) { ws.key = key; ws.typed = ''; ws.sent = -1; }
    const playing = v.phase === 'play' && !v.solved && !v.out;
    const onKey = (k) => {
      if (!playing || ws.sent === v.rows.length) return; // a guess is on its way
      const next = typeKey(ws.typed, k);
      if (next === 'submit') { ws.sent = v.rows.length; input({ guess: ws.typed }); return; }
      if (next !== ws.typed) { ws.typed = next; rerender(); }
    };
    bindKeys(playing ? onKey : null);
    const others = m.stage.racers.filter((r) => r.pid !== m.me.pid);
    const status = v.phase === 'reveal'
      ? h('p', { class: 'ws-answer' }, 'The word was ', h('b', null, v.answer.toUpperCase()))
      : v.solved
        ? h('p', { class: 'ws-status good' }, `Found it in ${v.rows.length}! +${v.points}${v.place <= 3 ? ` (${['first', 'second', 'third'][v.place - 1]})` : ''}`)
        : v.out ? h('p', { class: 'ws-status' }, 'Out of guesses. Watch the others finish…')
          : h('p', { class: 'ws-status muted' }, `${v.tries - v.rows.length} guesses left`);
    return [
      h('p', { class: 'kicker' }, v.kicker),
      status,
      v.phase === 'reveal'
        ? h('div', { class: 'ws-racers big' }, m.stage.racers.map((r) => racerCard(r, { me: r.pid === m.me.pid, tries: v.tries })))
        : [
          // the others first: watching them is the race
          others.length ? h('div', { class: 'ws-racers strip' }, others.map((r) => racerCard(r, { tries: v.tries }))) : null,
          wsBoard({ rows: v.rows, typed: ws.typed, tries: v.tries, active: playing, shake: ws.shake }),
          playing && wsKeyboard(v.keys, onKey),
        ],
    ];
  },

  quartets(v, m) {
    if (qt.key !== v.key) Object.assign(qt, { key: v.key, order: [], sel: new Set(), shake: 0, seen: 0, sent: false });
    qt.order = keepOrder(qt.order, v.tiles);
    qt.sel = new Set([...qt.sel].filter((w) => v.tiles.includes(w)));
    if (v.last && v.last.n !== qt.seen) { // the answer to our last guess
      qt.seen = v.last.n; qt.sent = false;
      if (v.last.kind === 'hit') qt.sel = new Set();
      else { qt.shake++; toast(v.last.kind === 'away' ? 'One away…' : 'Not a group'); }
    }
    const playing = v.phase === 'play' && !v.solved && !v.out;
    const tap = (w) => { if (!playing || qt.sent) return; qt.sel = qtToggle(qt.sel, w); qt.shake = 0; rerender(); };
    const submit = () => { if (qt.sel.size !== 4 || qt.sent) return; qt.sent = true; input({ pick: [...qt.sel] }); rerender(); };
    const others = m.stage.racers.filter((r) => r.pid !== m.me.pid);
    if (v.phase === 'reveal') {
      const mine = new Set(v.found.map((g) => g.label));
      return [
        h('p', { class: 'kicker' }, v.kicker),
        h('p', { class: `qt-status${v.solved ? ' good' : ''}` }, v.solved ? `You found all four. +${v.points}` : `You found ${v.found.length} of 4${v.points ? `. +${v.points}` : ''}`),
        h('div', { class: 'qt-board' }, v.groups.map((g) => foundRow(g, { missed: !mine.has(g.label) }))),
        h('div', { class: 'qt-racers big' }, m.stage.racers.map((r) => qtRacer(r, { me: r.pid === m.me.pid, max: v.max }))),
      ];
    }
    const status = v.solved
      ? h('p', { class: 'qt-status good' }, `All four! +${v.points}${v.place <= 3 ? ` (${['first', 'second', 'third'][v.place - 1]})` : ''}`)
      : v.out ? h('p', { class: 'qt-status' }, 'Out of mistakes. Watch the others finish…')
        : qtMistakes(v.mistakes, v.max);
    return [
      h('p', { class: 'kicker' }, v.kicker),
      others.length ? h('div', { class: 'qt-racers strip' }, others.map((r) => qtRacer(r, { max: v.max }))) : null,
      h('div', { class: 'qt-board' },
        v.found.map((g) => foundRow(g)),
        v.tiles.length ? qtGrid({ tiles: qt.order, selected: qt.sel, onTap: tap, disabled: !playing, shake: qt.shake }) : null),
      status,
      playing && h('div', { class: 'qt-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { qt.order = shuffled(qt.order); rerender(); } }, 'Shuffle'),
        h('button', { class: 'btn', type: 'button', disabled: !qt.sel.size, onclick: () => { qt.sel = new Set(); rerender(); } }, 'Deselect'),
        h('button', { class: 'btn primary', type: 'button', disabled: qt.sel.size !== 4 || qt.sent, onclick: submit }, 'Submit')),
    ];
  },

  dots(v, m) {
    const s = m.stage;
    return [
      h('div', { class: 'chips' }, s.tally.map((t) => h('span', { class: `chip${t.turn ? ' done' : ''}`, style: { '--c': t.color } }, `${t.name} · ${t.boxes}`))),
      h('p', { class: `turn-status${v.myTurn ? ' mine' : ''}` }, v.myTurn ? 'Your turn: tap a gap between two dots' : `${s.turnName}'s turn`),
      dotsBoard(s, v.myTurn && ((edge) => input({ edge }))),
    ];
  },

  teams(v, m) {
    const other = v.myTeam === 'coral' ? 'teal' : 'coral';
    return [
      h('h2', null, 'Pick your crews'),
      teamColumns(v.teams, { myTeam: v.myTeam }),
      h('div', { class: 'row' },
        h('button', { class: `btn t-${other}-btn`, onclick: () => input({ action: 'team', team: other }) }, `Switch to ${TEAM_LABEL[other]}`),
        !v.amCaptain && h('button', { class: 'btn', onclick: () => input({ action: 'captain' }) }, "I'll give the clues")),
      v.amCaptain && h('p', { class: 'muted center' }, "You're your crew's clue-giver: you'll see the secret key."),
      v.problem && h('p', { class: 'warn center' }, v.problem),
      m.me.controls
        ? [
          h('fieldset', { class: 'board-mode' },
            h('legend', null, 'Board words'),
            h('div', { class: 'seg' }, [
              ['custom', 'Custom', 'Everyone types some in'],
              ['random', 'Random', 'Dealt from the word bank'],
            ].map(([mode, label, note]) => h('button', {
              type: 'button', 'aria-pressed': String(v.boardMode === mode),
              onclick: () => input({ action: 'board', mode }),
            }, h('b', null, label), h('span', null, note))))),
          h('div', { class: 'row' },
            h('button', { class: 'btn', onclick: () => input({ action: 'shuffle' }) }, 'Shuffle crews'),
            h('button', { class: 'btn primary big', disabled: !!v.problem, onclick: () => input({ action: 'go' }) },
              v.boardMode === 'random' ? 'Crews are set — deal the board' : 'Crews are set — add words')),
        ]
        : [
          h('p', { class: 'muted center' }, v.boardMode === 'random'
            ? 'Board: random words from the word bank.'
            : 'Board: custom. Everyone types in some of the words.'),
          h('p', { class: 'waiting' }, `Waiting for ${m.admin} to lock the crews…`),
        ],
    ];
  },

  words(v, m) {
    const left = v.quota - v.mine.length;
    return [
      h('p', { class: 'kicker' }, `Board: ${v.total} of ${v.size} words`),
      h('div', { class: 'meter' }, h('div', { class: 'meter-fill', style: { width: `${(v.total / v.size) * 100}%` } })),
      h('h2', null, left > 0 ? `Add ${left} more word${left === 1 ? '' : 's'}` : 'Your words are in!'),
      h('p', { class: 'muted' }, 'Nouns work best. Nobody knows yet which crew each word will belong to.'),
      left > 0 && h('form', {
        class: 'word-form',
        onsubmit: (e) => {
          e.preventDefault();
          const field = e.currentTarget.elements.word;
          if (!field.value.trim()) return;
          pendingWord = field.value.toUpperCase().replace(/\s+/g, ' ').trim();
          input({ action: 'word', word: field.value });
          field.focus(); // keep the keyboard up for the next word
        },
      },
        h('input', {
          name: 'word', 'data-key': 'word', 'data-autofocus': true, maxlength: v.max, placeholder: 'A word for the board',
          autocapitalize: 'characters', autocomplete: 'off', enterkeyhint: 'done', value: drafts.word || '',
          oninput: (e) => { drafts.word = e.currentTarget.value; },
        }),
        h('button', { class: 'btn primary', type: 'submit' }, 'Add')),
      h('ul', { class: 'my-words' }, v.mine.map((w, i) => h('li', null, w,
        h('button', { class: 'x', 'aria-label': `Remove ${w}`, onclick: () => input({ action: 'remove', index: i }) }, '×')))),
      left > 0 && h('button', { class: 'btn ghost', onclick: () => input({ action: 'random' }) }, 'Fill the rest with random words'),
      progressChips(m.stage.progress),
      h('p', { class: 'muted small' }, 'Anything not filled in when time runs out is picked at random.'),
    ];
  },

  board(v) {
    const t = v.turn;
    const mine = v.myTeam === t.team;
    if (!v.canGuess || (selected >= 0 && v.cards[selected]?.revealed)) selected = -1;
    if (!v.canPass) passArmed = false;
    if (!v.canClue) { drafts.clue = ''; drafts.count = ''; }
    let status;
    if (v.canClue) status = 'Your turn: give your crew a clue';
    else if (t.phase === 'clue') status = mine ? `Waiting for ${t.captain}'s clue…` : `${t.teamName} is thinking of a clue…`;
    else if (v.canGuess) status = `Your crew is guessing · ${t.guessesLeft} left`;
    else status = mine ? 'Your crew is guessing' : `${t.teamName} is guessing`;

    const side = [
      h('div', { class: `my-role t-${v.myTeam}` }, `${TEAM_LABEL[v.myTeam]} · ${v.amCaptain ? 'clue-giver' : 'guesser'}`),
      scorePills(v.remaining, t.team),
      h('p', { class: `turn-status${mine ? ' mine' : ''}` }, status),
      t.phase === 'guess' && h('p', { class: 'center' }, h('span', { class: 'clue' }, `${t.clue.word} · ${t.clue.count}`)),
      v.canClue && clueForm(v),
      // Same place and size whether or not a word is picked, so nothing jumps under a finger.
      v.canGuess && h('div', { class: `guess-box${selected >= 0 ? ' picked' : ''}` },
        selected >= 0
          ? [h('span', { class: 'guess-q' }, 'Guess ', h('b', null, v.cards[selected].word), '?'),
            h('button', { class: 'btn primary', onclick: confirmGuess }, 'Yes, guess it'),
            h('button', { class: 'btn ghost', onclick: () => { selected = -1; rerender(); } }, 'Cancel')]
          : [h('span', { class: 'guess-q' }, `Tap a word to guess it · ${t.guessesLeft} guess${t.guessesLeft === 1 ? '' : 'es'} left`)]),
      v.amCaptain && h('p', { class: 'muted small center' }, 'Tinted words are the secret key. Only clue-givers see it.'),
      v.captainOffline && h('button', { class: 'btn', onclick: () => input({ action: 'captain' }) }, 'Clue-giver is offline — take over'),
      h('details', { class: 'clue-log' }, h('summary', null, `Clues so far (${v.log.length})`),
        v.log.length ? h('ul', null, v.log.slice().reverse().map((c) => h('li', { class: `t-${c.team}` },
          h('b', null, `${c.word} · ${c.count}`),
          h('span', null, c.guesses.map((g) => `${g.word}${g.kind === c.team ? ' ✓' : g.kind === 'alarm' ? ' 🚨' : ' ✗'}`).join(', ') || 'no guesses yet'),
        ))) : h('p', { class: 'muted' }, 'No clues yet.'),
        teamColumns(v.teams, { myTeam: v.myTeam })),
      v.canPass && h('button', {
        class: `btn small end-turn${passArmed ? ' armed' : ''}`,
        onclick: () => {
          if (passArmed) { passArmed = false; input({ action: 'pass' }); return; }
          passArmed = true;
          rerender();
          setTimeout(() => { if (passArmed) { passArmed = false; rerender(); } }, 3000);
        },
      }, passArmed ? 'Tap again to end your turn' : 'End our turn'),
    ];
    return h('div', { class: 'heist' },
      h('div', { class: 'heist-board' }, renderBoard(v.cards, {
        interactive: v.canGuess, selected,
        onTap: (i) => { selected = selected === i ? -1 : i; rerender(); },
      })),
      h('div', { class: 'heist-side' }, side));
  },
};

function saveDraft(form, v) {
  const values = Object.fromEntries(new FormData(form));
  for (const [name, value] of Object.entries(values)) drafts[`${v.key}.${name}`] = value;
  if (!v.draft) return;
  // Send what's typed so far, so it still counts if time runs out before "done".
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => input({ draft: true, values }), 600);
}

function confirmGuess() {
  if (selected < 0) return;
  input({ action: 'guess', index: selected });
  selected = -1;
}

function clueForm(v) {
  // Keyed per clue, so a fresh turn starts empty; within a turn, updates never touch it.
  const key = `clue-${v.log.length}`;
  return h('form', {
    class: 'clue-form', 'data-key': key,
    onsubmit: (e) => {
      e.preventDefault();
      const { word, count } = e.currentTarget.elements;
      if (word.value.trim()) input({ action: 'clue', word: word.value, count: count.value });
    },
  },
    h('input', {
      name: 'word', 'data-autofocus': true, maxlength: 24, placeholder: 'One-word clue', autocapitalize: 'characters',
      autocomplete: 'off', value: drafts.clue || '', oninput: (e) => { drafts.clue = e.currentTarget.value; },
    }),
    h('select', { name: 'count', 'aria-label': 'How many words', value: drafts.count || '1', onchange: (e) => { drafts.count = e.currentTarget.value; } },
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => h('option', { value: String(n) }, n)),
      h('option', { value: '0' }, '0 (unlimited)'),
      h('option', { value: 'inf' }, '∞ (unlimited)')),
    h('button', { class: 'btn primary', type: 'submit' }, 'Give clue'));
}

const SKIP_LABEL = { prompt: 'Skip ▸', options: 'Skip ▸', reveal: 'Next ▸', words: 'Build board now ▸', sprint: 'End round ▸', quartets: 'End round ▸', duck: 'Skip ▸', ink: 'Skip ▸', tower: 'Skip ▸', eye: 'Skip ▸' };

function adminBar(m) {
  if (!m.me.controls || m.state !== 'playing') return null;
  const skip = SKIP_LABEL[m.stage.type];
  return h('div', { class: 'admin-bar' },
    h('span', { class: 'muted small' }, 'You run this game'),
    skip && h('button', { class: 'btn small', onclick: () => conn.send({ t: 'next' }) }, skip),
    h('button', { class: 'btn small ghost', onclick: () => { if (confirm('End this game and go back to the lobby?')) conn.send({ t: 'lobby' }); } }, 'End game'));
}

// ---------- on a TV ----------

// Casting to a Chromecast from Chrome. The TV opens its own page (/tv/cast) and all this phone
// tells it is the room code, so nothing on this screen shows up there.
const CAST_NAMESPACE = 'urn:x-cast:gamenight'; // same in tv.js
const caster = {
  ready: false,
  room: null,
  setup(appId) {
    if (!appId || this.started) return;
    this.started = true;
    window.__onGCastApiAvailable = (available) => {
      if (!available) return; // no Cast in this browser (every browser on an iPhone)
      const context = cast.framework.CastContext.getInstance();
      context.setOptions({ receiverApplicationId: appId, autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
      const { SESSION_STARTED, SESSION_RESUMED } = cast.framework.SessionState;
      context.addEventListener(cast.framework.CastContextEventType.SESSION_STATE_CHANGED, (e) => {
        if (e.sessionState === SESSION_STARTED || e.sessionState === SESSION_RESUMED) this.show(this.room);
        rerender();
      });
      this.ready = true;
      rerender();
    };
    document.head.append(h('script', { src: 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1' }));
  },
  session() { return this.ready ? cast.framework.CastContext.getInstance().getCurrentSession() : null; },
  show(code) {
    this.room = code;
    this.session()?.sendMessage(CAST_NAMESPACE, { code, theme: GNTheme.mode() }).catch(() => toast('The TV didn’t answer. Try casting again.'));
  },
  start() {
    cast.framework.CastContext.getInstance().requestSession().then(() => { tvPanel = false; rerender(); }, () => { /* closed the list of TVs */ });
  },
  stop() { cast.framework.CastContext.getInstance().endCurrentSession(true); },
};

GNTheme.onChange(() => { if (caster.room) caster.show(caster.room); });

function tvBox(m) {
  if (!tvPanel) return null;
  const casting = caster.session();
  return h('section', { class: 'tv-box', 'aria-label': 'Show on a TV' },
    h('h3', null, m.tvs ? `On ${m.tvs === 1 ? 'a TV' : `${m.tvs} TVs`} now` : 'Show this game on a TV'),
    h('p', { class: 'muted small' }, 'The TV shows only what everyone may see. Your own screen stays private.'),
    caster.ready && h('div', { class: 'row' }, casting
      ? h('button', { class: 'btn', onclick: () => caster.stop() }, 'Stop casting')
      : h('button', { class: 'btn primary', onclick: () => caster.start() }, 'Cast to a TV')),
    h('p', null, `${caster.ready ? 'Or open' : 'Open'} `, h('b', null, `${location.host}/tv`), ' in the TV’s web browser. Then scan its QR code with your camera, or type the code it shows:'),
    h('form', {
      class: 'word-form',
      onsubmit: (e) => {
        e.preventDefault();
        const field = e.currentTarget.elements.tv;
        if (field.value.trim()) conn.send({ t: 'linkTv', code: field.value });
      },
    },
      h('input', { name: 'tv', 'data-key': 'tv', maxlength: 6, placeholder: 'Code on the TV', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go' }),
      h('button', { class: 'btn primary', type: 'submit' }, 'Show')),
    m.tvs && m.me.controls ? h('button', { class: 'btn small ghost', onclick: () => conn.send({ t: 'tvOff' }) }, 'Take it off the TV') : null);
}

function rerender() { if (lastMsg) render(lastMsg); }

function render(m) {
  lastMsg = m;
  if (m.view.type !== 'sprint') bindKeys(null);
  document.body.style.setProperty('--accent', m.game.accent);
  backdrop(m.state === 'playing' ? null : `room-${m.game.id}`); // nothing behind a game being played
  GNTheme.use(`room.${m.game.id}`);
  const v = m.view;
  const showScores = m.state === 'playing' && m.scores.some((s) => s.score > 0);
  const next = h('div', { class: `screen v-${v.type}` },
    h('header', { class: 'topbar' },
      h('span', { class: 'brand' }, `${m.game.emoji} `, h('span', { class: 'brand-name' }, m.game.name)),
      h('span', { class: 'room' }, m.code),
      h('div', { class: 'timer', hidden: true }),
      h('span', { class: 'me', style: { '--c': m.me.color } }, m.me.name, m.me.score ? h('b', null, ` ${m.me.score}`) : null),
      !IN_APP && h('button', {
        class: `tv-btn${m.tvs ? ' on' : ''}`, type: 'button', 'aria-label': 'Show on a TV', title: 'Show on a TV', 'aria-expanded': String(tvPanel),
        onclick: () => { tvPanel = !tvPanel; rerender(); },
      }, '📺'),
      GNTheme.button(),
    ),
    tvBox(m),
    h('main', { class: 'content' }, (VIEWS[v.type] || (() => h('p', null, 'Hang tight…')))(v, m)),
    showScores && h('details', { class: 'scores' }, h('summary', null, 'Scores'), scoreboard(m.scores)),
    adminBar(m),
  );
  const current = app.firstElementChild;
  if (current?.classList.contains('screen') && !current.classList.contains('entry')) morph(current, next);
  else app.replaceChildren(next);
  tick();
  startLive(app);
  afterRender(v);
}

function afterRender(v) {
  // Clear the word box only once the server has accepted the word (a rejected one stays to edit).
  if (pendingWord && v.type === 'words' && v.mine.includes(pendingWord)) {
    const field = app.querySelector('input[name=word]');
    if (field) field.value = '';
    drafts.word = '';
    pendingWord = null;
  }
  // Focus the input when a new question appears, never while someone is mid-typing.
  const key = `${v.type}|${v.title || ''}|${v.canClue ? 'clue' : ''}`;
  if (key !== focusKey) {
    focusKey = key;
    const target = app.querySelector('[data-autofocus]');
    const active = document.activeElement;
    if (target && (!active || active === document.body || !app.contains(active))) target.focus();
  }
}
