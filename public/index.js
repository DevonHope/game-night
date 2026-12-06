import { h } from '/common.js';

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
if (session) form.after(h('p', { class: 'small' }, h('a', { href: `/play.html?code=${session.code}` }, `Back to room ${session.code} ▸`)));

// ---------- game lists ----------
const [{ games, solo, links }, { user }] = await Promise.all([
  fetch('/api/games').then((r) => r.json()),
  fetch('/api/me').then((r) => r.json()),
]);

const loginUrl = (next) => `/auth/login?next=${encodeURIComponent(next)}`;
for (const [view, back] of [[views.together, '/#together'], [views.solo, '/#solo']]) {
  view.querySelector('.account').append(user
    ? h('span', null, `Signed in as ${user.name} · `, h('a', { href: '/auth/logout' }, 'Sign out'))
    : h('a', { class: 'btn small', href: loginUrl(back) }, 'Sign in to play'));
}

const card = (href, accent, emoji, name, text, meta, button, primary = true) => h('a', { class: 'game-card', href, style: { '--accent': accent } },
  h('div', { class: 'game-emoji' }, emoji),
  h('h3', null, name),
  text && h('p', null, text),
  meta && h('div', { class: 'game-meta' }, meta),
  h('span', { class: primary ? 'btn primary' : 'btn' }, button));

document.getElementById('games').append(...games.map((g) => {
  const start = `/play.html?new=${g.id}`;
  return card(user ? start : loginUrl(start), g.accent, g.emoji, g.name, g.tagline,
    `${g.minPlayers}–${g.maxPlayers} players`, user ? 'Start a room' : 'Sign in to start');
}));

document.getElementById('solo-games').append(...solo.map((g) => card(user ? g.url : loginUrl(g.url), g.accent, g.emoji, g.name, g.tagline,
  '1 player', user ? 'Play' : 'Sign in to play')));

// Games hosted elsewhere on this server (config/links.json) appear under both lists.
if (links.length) {
  for (const view of [views.together, views.solo]) {
    const frag = document.getElementById('links-tpl').content.cloneNode(true);
    frag.querySelector('.links').append(...links.map((l) => card(l.url, l.accent || '#c4aef0', l.emoji || '🎮', l.name, l.description, l.players, 'Open', false)));
    view.append(frag);
  }
}

// day or night for the home page (theme.js)
document.body.append(GNTheme.button('corner'));
