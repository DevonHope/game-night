// What the Android app adds to the website's pages (run by ../build.sh, in Docker):
//  - www/host/engine.js: the room server for hosting on the phone (engine.js with the
//    website's lib/room.js and games/*), bundled for the page;
//  - www/api/games.json and www/api/me.json: what the home and room pages ask the server.
//
//   node build.mjs <repo> <www>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const [repo, www] = process.argv.slice(2).map((p) => path.resolve(p));
if (!repo || !www) throw new Error('usage: node build.mjs <repo> <www>');
const require = createRequire(import.meta.url);

// Files the game modules read when they load, embedded for the page (it has no disk).
const EMBED = ['public/solo/wordsprint/words.json', 'public/solo/quartets/bank.json'];
const files = Object.fromEntries(EMBED.map((f) => [`/${f}`, fs.readFileSync(path.join(repo, f), 'utf8')]));
const shims = {
  fs: `'use strict';
const FILES = ${JSON.stringify(files)};
module.exports = {
  readFileSync(p) { if (!(p in FILES)) throw new Error('Not bundled for the app: ' + p); return FILES[p]; },
  existsSync: (p) => p in FILES,
};`,
  path: fs.readFileSync(path.join(here, 'shims/path.js'), 'utf8'),
  crypto: fs.readFileSync(path.join(here, 'shims/crypto.js'), 'utf8'),
};

// games/index.js picks its modules with require(`./${id}`), which a bundle can't follow:
// spell the requires out for the same list.
const gameIds = Object.keys(require(path.join(repo, 'games')));
const DYNAMIC = 'require(`./${id}`)';

const nodeShims = {
  name: 'node-shims',
  setup(b) {
    b.onResolve({ filter: /^(node:)?(fs|path|crypto)$/ }, (a) => ({ path: a.path.replace(/^node:/, ''), namespace: 'shim' }));
    b.onLoad({ filter: /.*/, namespace: 'shim' }, (a) => ({ contents: shims[a.path], loader: 'js', resolveDir: here }));
    b.onLoad({ filter: /[\\/]games[\\/][^\\/]+\.js$/ }, async (a) => {
      let src = await fs.promises.readFile(a.path, 'utf8');
      if (path.basename(a.path) === 'index.js') {
        if (!src.includes(DYNAMIC)) throw new Error(`games/index.js no longer uses ${DYNAMIC}: update build.mjs`);
        const table = gameIds.map((id) => `${JSON.stringify(id)}: require(${JSON.stringify(`./${id}`)})`).join(', ');
        src = `const __games = {${table}};\n${src.replace(DYNAMIC, '__games[id]')}`;
      }
      // __dirname, as the repo-relative folder the fs shim knows the files by
      return { contents: src.replaceAll('__dirname', JSON.stringify(`/${path.relative(repo, path.dirname(a.path))}`)), loader: 'js' };
    });
  },
};

const result = await build({
  entryPoints: [path.join(here, 'engine.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome89',
  nodePaths: [path.join(here, 'node_modules')], // the website's own packages the games use (planck)
  outfile: path.join(www, 'host/engine.js'),
  plugins: [nodeShims],
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
});
const inputs = Object.keys(result.metafile.inputs).filter((f) => !f.startsWith('shim:'));
const games = require(path.join(repo, 'games'));
const missing = Object.keys(games).filter((id) => !inputs.some((f) => f.endsWith(`games/${id}.js`)));
if (missing.length) throw new Error(`games missing from the engine: ${missing.join(', ')}`);

// The lists the home page shows (as server.js's /api/games, without links to other sites).
const { soloList } = require(path.join(repo, 'games/solo.js'));
const list = Object.values(games).map((g) => ({
  id: g.id, name: g.name, emoji: g.emoji, accent: g.accent, tagline: g.tagline, minPlayers: g.minPlayers, maxPlayers: g.maxPlayers,
}));
fs.mkdirSync(path.join(www, 'api'), { recursive: true });
fs.writeFileSync(path.join(www, 'api/games.json'), JSON.stringify({ games: list, solo: soloList(), links: [] }));
// The phone's owner may start rooms; there are no accounts in the app.
fs.writeFileSync(path.join(www, 'api/me.json'), JSON.stringify({ user: { name: '' } }));
console.log(`engine: ${list.length} room games, ${Math.round(fs.statSync(path.join(www, 'host/engine.js')).size / 1024)} KB; ${soloList().length} solo games`);
