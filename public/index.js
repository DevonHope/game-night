import { h } from '/common.js';

const form = document.getElementById('join');
form.code.addEventListener('input', () => { form.code.value = form.code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
form.addEventListener('submit', (e) => {
  e.preventDefault();
  location.href = `/${encodeURIComponent(form.code.value)}`;
});

const [{ games, solo, links }, { user }] = await Promise.all([
  fetch('/api/games').then((r) => r.json()),
  fetch('/api/me').then((r) => r.json()),
]);

const loginUrl = (next) => `/auth/login?next=${encodeURIComponent(next)}`;
document.getElementById('account').append(user
  ? h('span', null, `Signed in as ${user.name} · `, h('a', { href: '/auth/logout' }, 'Sign out'))
  : h('a', { class: 'btn small', href: loginUrl('/') }, 'Sign in to start games'));

const session = JSON.parse(localStorage.getItem('gn.session') || 'null');
if (session) {
  form.after(h('p', { class: 'small' }, h('a', { href: `/play.html?code=${session.code}` }, `Back to room ${session.code} ▸`)));
}

document.getElementById('games').append(...games.map((g) => {
  const start = `/play.html?new=${g.id}`;
  return h('a', { class: 'game-card', href: user ? start : loginUrl(start), style: { '--accent': g.accent } },
    h('div', { class: 'game-emoji' }, g.emoji),
    h('h3', null, g.name),
    h('p', null, g.tagline),
    h('div', { class: 'game-meta' }, `${g.minPlayers}–${g.maxPlayers} players`),
    h('span', { class: 'btn primary' }, user ? 'Start a room' : 'Sign in to start'));
}));

if (solo.length) {
  document.getElementById('solo-section').hidden = false;
  document.getElementById('solo').append(...solo.map((g) => h('a', { class: 'game-card', href: g.url, style: { '--accent': g.accent } },
    h('div', { class: 'game-emoji' }, g.emoji),
    h('h3', null, g.name),
    h('p', null, g.tagline),
    h('div', { class: 'game-meta' }, '1 player'),
    h('span', { class: 'btn primary' }, 'Play'))));
}

if (links.length) {
  document.getElementById('links-section').hidden = false;
  document.getElementById('links').append(...links.map((l) => h('a', {
    class: 'game-card', href: l.url, style: { '--accent': l.accent || '#b388ff' },
  },
    h('div', { class: 'game-emoji' }, l.emoji || '🎮'),
    h('h3', null, l.name),
    l.description && h('p', null, l.description),
    l.players && h('div', { class: 'game-meta' }, l.players),
    h('span', { class: 'btn' }, 'Open'))));
}
