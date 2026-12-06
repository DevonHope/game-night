// Day or night (both pastel), remembered per game: <html data-theme-key="solo.mines">.
// A plain script in <head>, not deferred, so the page paints in the right mode.
// The choice is kept in this browser (localStorage gn.<key>.theme) and, for signed-in
// players, on their account (/api/prefs), so it follows them to other devices.
(function () {
  'use strict';
  const root = document.documentElement;
  const listeners = [];
  let key = root.dataset.themeKey || 'home';
  let account = null; // the account's choices once known; null for guests
  let touched = false; // changed on this page: a late answer from the server must not undo it
  // Inside the Android app (pages served from the app's own assets) there is no server:
  // the choice stays on the phone, and the app hears about it to colour its system bars.
  const inApp = location.hostname === 'appassets.androidplatform.net';

  const storeKey = (k) => `gn.${k}.theme`;
  const local = (k) => { try { return localStorage.getItem(storeKey(k)); } catch { return null; } };
  const remember = (k, m) => { try { localStorage.setItem(storeKey(k), m); } catch { /* storage blocked */ } };
  const mode = () => (root.classList.contains('night') ? 'night' : 'day');
  const wanted = (k) => (account && account[k]) || local(k) || 'day';

  function paint(b) {
    const night = mode() === 'night';
    b.setAttribute('aria-pressed', String(night));
    b.title = night ? 'Day mode' : 'Night mode';
    b.firstElementChild.className = night ? 'i-sun' : 'i-moon';
  }

  function apply(m) {
    const night = m === 'night';
    const changed = night !== root.classList.contains('night');
    root.classList.toggle('night', night);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = night ? '#1c1f2c' : '#f6f1e7';
    document.querySelectorAll('.theme-btn').forEach(paint);
    if (inApp && window.GameNightApp) window.GameNightApp.postMessage(JSON.stringify({ theme: mode() }));
    if (changed) listeners.forEach((fn) => fn(mode()));
  }

  function set(m) {
    touched = true;
    remember(key, m);
    apply(m);
    if (!account) return;
    account[key] = m;
    fetch('/api/prefs/theme', {
      method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, mode: m }),
    }).catch(() => { /* offline: this browser still remembers */ });
  }

  // Switch to another game's setting (the room page, once it knows which game it is).
  function use(k) {
    if (!k || k === key) return;
    key = k;
    touched = false;
    apply(wanted(k));
  }

  function button(cls = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `theme-btn ${cls}`.trim();
    b.setAttribute('aria-label', 'Night mode');
    b.append(document.createElement('span'));
    b.addEventListener('click', () => set(mode() === 'night' ? 'day' : 'night'));
    paint(b);
    return b;
  }

  apply(wanted(key));

  // One request per page load (not a poll): the account's choices win over this browser's.
  if (!inApp) fetch('/api/prefs', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d || !d.signedIn) return;
      account = d.theme || {};
      for (const [k, m] of Object.entries(account)) remember(k, m);
      if (!touched) apply(wanted(key));
    })
    .catch(() => { /* offline */ });

  window.GNTheme = Object.freeze({ mode, set, use, button, onChange: (fn) => listeners.push(fn) });
})();
