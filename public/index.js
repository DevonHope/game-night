import { h, IN_APP, shot } from '/common.js';

// ---------- views: "/" = two buttons, "#together" / "#solo" = game lists ----------
const views = { pick: document.getElementById('pick'), together: document.getElementById('together'), solo: document.getElementById('solo') };
function show() {
  const want = location.hash.slice(1);
  const name = want in views && want !== 'pick' ? want : 'pick';
  for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
  document.title = name === 'together' ? 'Play together · Game Night' : name === 'solo' ? 'Play solo · Game Night' : 'Game Night';
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', show);
show();

// ---------- join by code ----------
const form = document.getElementById('join');
form.code.addEventListener('input', () => { form.code.value = form.code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
form.addEventListener('submit', (e) => {
  e.preventDefault();
  location.href = `/${encodeURIComponent(form.code.value)}`;
});
const session = JSON.parse(localStorage.getItem('gn.session') || 'null');
if (session && !IN_APP) form.after(h('p', { class: 'small' }, h('a', { href: `/play.html?code=${session.code}` }, `Rejoin room ${session.code} ▸`)));

// ---------- game lists ----------
const [{ games, solo, links }, { user }] = await Promise.all([
  fetch('/api/games').then((r) => r.json()),
  fetch('/api/me').then((r) => r.json()),
]);

const loginUrl = (next) => `/auth/login?next=${encodeURIComponent(next)}`;
for (const [view, back] of IN_APP ? [] : [[views.together, '/#together'], [views.solo, '/#solo']]) {
  view.querySelector('.account').append(user
    ? h('span', null, `Signed in as ${user.name} · `, h('a', { href: '/auth/logout' }, 'Sign out'))
    : h('a', { class: 'btn small', href: loginUrl(back) }, 'Sign in to play'));
}

// picture: the game's screenshot, or an emoji for games we have none of
const card = (href, accent, picture, name, text, meta, button, primary = true) => h('a', { class: 'game-card', href, style: { '--accent': accent } },
  picture,
  h('h3', null, name),
  text && h('p', null, text),
  meta && h('div', { class: 'game-meta' }, meta),
  h('span', { class: primary ? 'btn primary' : 'btn' }, button));

document.getElementById('games').append(...games.map((g) => {
  const start = `/play.html?new=${g.id}`;
  return card(user ? start : loginUrl(start), g.accent, shot(`room-${g.id}`), g.name, g.tagline,
    `${g.minPlayers}–${g.maxPlayers} players`, user ? 'Start a room' : 'Sign in to start');
}));

document.getElementById('solo-games').append(...solo.map((g) => card(user ? g.url : loginUrl(g.url), g.accent, shot(`solo-${g.id}`), g.name, g.tagline,
  '1 player', user ? 'Play' : 'Sign in to play')));

// Games hosted elsewhere on this server (config/links.json) appear under both lists.
if (links.length) {
  for (const view of [views.together, views.solo]) {
    const frag = document.getElementById('links-tpl').content.cloneNode(true);
    frag.querySelector('.links').append(...links.map((l) => card(l.url, l.accent || '#c4aef0', h('div', { class: 'game-emoji' }, l.emoji || '🎮'), l.name, l.description, l.players, 'Open', false)));
    view.append(frag);
  }
}

// On the site: offer the Android app to signed-in players once a build is published
// (android/transit/build.sh --publish).
if (user && !IN_APP) {
  const app = await fetch('/solo/transit/download/info.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (app?.versionName) {
    views.pick.append(h('a', { class: 'get-app', href: '/solo/transit/download/transit-lines.apk', download: '' },
      h('b', null, 'Get the Android app'),
      h('span', null, `Every game, no internet needed \u00b7 v${app.versionName} \u00b7 ${(app.size / 1048576).toFixed(1)} MB`)));
  }
}

// The Android app: rooms start on this phone, and friends join from their own phone's browser.
if (IN_APP) {
  document.querySelector('.join-card').replaceChildren(
    h('h2', null, 'Joining a friend\u2019s game?'),
    h('p', { class: 'muted' }, 'Join their hotspot or Wi-Fi, then scan their QR code with your camera, or open their invite link in your browser.'));
  views.together.querySelector('.home-foot').textContent = 'Start a room on this phone. Friends on your hotspot or Wi-Fi join from their phone\u2019s browser. No internet needed.';
  views.solo.querySelector('.home-foot').textContent = 'Everything here plays offline. Your best scores stay on this phone.';
}

// day or night for the home page (theme.js)
document.body.append(GNTheme.button('corner'));
