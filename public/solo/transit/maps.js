// Transit Lines: where maps come from. A map is named by a ref string:
//   'random'          a new random river every game
//   'city:<id>'       a real city (water from OpenStreetMap), files in /solo/transit/maps/cities/
//   'community:<id>'  a map a player made in the editor, stored by the server
//   'draft'           the editor's unsaved map in this browser (for a test run)
import { decodeGrid, decodeOuter } from './water.js';

export const DRAFT_KEY = 'gn.solo.transit.draft';
const CITY_DIR = '/solo/transit/maps/cities/';

export const RANDOM = { ref: 'random', name: 'Random river', sub: 'A new river every game', cells: null };

let cityIndexP = null;
export function cityIndex() {
  if (!cityIndexP) {
    cityIndexP = fetch(CITY_DIR + 'index.json').then((r) => {
      if (!r.ok) throw new Error(`cities: ${r.status}`);
      return r.json();
    });
    cityIndexP.catch(() => { cityIndexP = null; }); // try again next time
  }
  return cityIndexP;
}

export async function communityList() {
  const r = await fetch('/api/transit/maps', { cache: 'no-store' });
  if (!r.ok) throw new Error(r.status === 401 ? 'Sign in to see community maps.' : `Could not load community maps (${r.status}).`);
  return (await r.json()).maps;
}

export function readDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    return d && typeof d.water === 'string' ? d : null;
  } catch { return null; }
}

// Load any map ref: { ref, name, sub, cells (Uint8Array or null for the random river), ... }.
export async function loadMap(ref) {
  if (!ref || ref === 'random') return RANDOM;
  if (ref === 'draft') {
    const d = readDraft();
    if (!d) throw new Error('There is no draft map in this browser.');
    return { ref, name: d.name || 'Untitled map', sub: 'Your draft (not published)', cells: decodeGrid(d.water), draft: true, editId: d.id || null };
  }
  const m = ref.match(/^(city|community):([a-z0-9-]{1,64})$/);
  if (!m) throw new Error('Unknown map.');
  if (m[1] === 'city') {
    const r = await fetch(`${CITY_DIR}${m[2]}.json`);
    if (!r.ok) throw new Error('That city map is missing.');
    const c = await r.json();
    return { ref, name: c.name, sub: c.country, cells: decodeGrid(c.water), outer: c.outer ? decodeOuter(c.outer) : null, credit: c.attribution };
  }
  const r = await fetch(`/api/transit/maps/${m[2]}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(r.status === 404 ? 'That community map was deleted.' : `Could not load the map (${r.status}).`);
  const c = (await r.json()).map;
  return { ref, name: c.name, sub: `by ${c.author}`, cells: decodeGrid(c.water), community: c };
}

// Count a play of a community map (each player once). Fire and forget.
export function notePlay(ref) {
  const m = /^community:(.+)$/.exec(ref || '');
  if (m) fetch(`/api/transit/maps/${m[1]}/play`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
}

// The random river keeps the original best-score key so nobody loses their record.
export function bestKey(ref) {
  return !ref || ref === 'random' ? 'gn.solo.transit.best' : `gn.solo.transit.best.${ref}`;
}
