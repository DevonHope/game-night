# Game Night

Self-hosted party games played on each person's own device. There is no TV or host
screen. Whoever starts a room signs in (OpenID Connect, tested with Authelia) and
runs the game from their own phone or computer. They share one invite link
(`https://your-site/ABCD`), and guests join from it without an account.

| Game | Players | What it is |
|---|---|---|
| 🗝️ Word Heist | 4–12 | Two crews, each with a clue-giver who knows which of the 25 words are theirs (9/8/7 neutral + 1 alarm; a clue is one word + a number; N+1 guesses, 0/∞ = unlimited). The host picks the board: **Custom** (players type the 25 words, split evenly) or **Random** (dealt from the word bank, no typing). |
| 🎤 Punchline | 3–10 | Everyone answers a prompt, then votes for the funniest. |
| 🕵️ Fakeout | 2–10 | Write fake meanings for real obscure words, then find the real one. |
| 🧠 Same Brain | 3–12 | Score by matching what everyone else answers. |
| 🤥 Two Truths & a Lie | 3–10 | Write three statements about yourself; everyone votes for the lie. |
| 🔤 Letter Rush | 2–12 | One letter, five categories, 90 s. Unique answers score double. |
| 🏁 Word Sprint | 2–12 | A race to the same hidden five-letter word: 6 guesses, 3 rounds; points for finding it, guesses to spare and finishing first. Everyone sees the others' tile colours live, never their letters. The server holds the word and checks each guess. |
| 🔗 Quartets | 2–12 | Sixteen words, four hidden groups of four, the same board for everyone; 4 mistakes, 3 rounds. Points for finishing, mistakes to spare and finishing first (or per group found). Everyone sees the others' progress live, never their picks. |
| 🎲 Liar's Dice | 2–8 | Five hidden dice each, 1s wild; raise the bid or call "liar!". |
| 🔲 Dots & Boxes | 2–6 | Take turns drawing lines; close a box to claim it and go again. |
| 🦆 Duck Off | 2–10 | Physics. Everyone secretly aims a wind-up duck (pull back, like a slingshot), all launch at once, and the table shrinks after every launch. Points for knocking ducks off and for lasting longer; 3 rounds. |
| 🖍️ Ink Run | 2–8 | Drawing + physics. Draw lines with limited ink so your marble rolls through the stars into the cup; 2 private practice drops, then everyone's marbles roll together. 3 pages. |
| 🏗️ Wobble Tower | 2–8 | Physics. Take turns dropping odd-shaped pieces on one tower. Knock anything off and you lose one of your 2 lives; last one standing wins. |
| 👁️ Eyewitness | 3–10 | Drawing. Look at a made-up creature for 7 seconds, draw it from memory, then vote for the best likeness; 3 sightings. |

Team games colour each player's name with their team colour (`colorFor` in the game module).

The home page is two buttons: **Play together** (`/#together`: the room games, the room-code box and sign-in) and **Play solo** (`/#solo`). Games listed in `config/links.json` appear under both lists.

**Play solo** (sign-in required, like starting a room: `server.js` redirects signed-out visitors of `/solo/*` to sign-in; static pages in `public/solo/<id>/`, listed from `games/solo.js`; bests in localStorage):

| Game | What it is |
|---|---|
| 🏁 Word Sprint | Find the five-letter word in six guesses (original game in the word-guessing genre). Daily (same word for everyone, streaks), Endless, or Against the clock (3 minutes). The menu's Race friends button opens a Word Sprint room. |
| 🔗 Quartets | Sort 16 words into four groups of four (original game in the word-grouping genre). Daily (same board for everyone, streaks), Endless, or Against the clock (one board, each mistake adds 15 s). The menu's Race friends button opens a Quartets room. |
| 🚇 Transit Lines | Draw metro lines across a growing city and keep passengers moving (original game in the transit-builder genre). Maps: a random river, real metro cities (water from OpenStreetMap) or community maps made in the editor. |
| 💣 Mines | Clear the field from the number clues. |
| 🔢 Sudoku | Generated puzzles with unique solutions. |
| 🐍 Snake | Walls or wrap mode; keyboard, swipe or on-screen D-pad. |
| 🧩 Slide | 3×3–5×5 sliding tile puzzle. |

Every solo game opens on the shared start menu (`public/solo/common/menu.js` + `menu.css`): options, best score, how to play, Resume.

**Quartets boards** come from the hand-written category bank `public/solo/quartets/bank.json`. Each category has an id, a label, a difficulty `d` (1 plain, 2 specific, 3 lateral, 4 wordplay), its words, and optional `no`: categories that overlap in real life and must never share a board. `public/quartets/core.js` picks one category per difficulty and four words from each, favouring words that also belong to other categories. It only accepts a board where each group's category matches exactly its own four words and every other category matches at most three, so every board has exactly one answer. Three-word near-misses are the red herrings. Daily boards are seeded by the date, so **editing the bank changes future daily boards**. When adding a category, list every word that plainly fits it, or a board could hide a second answer.

**Transit Lines maps**
- `public/solo/transit/water.js` is the one water model: a 128×128 grid (or the random river) becomes a smooth field; outlines come from marching squares and each stretch of water a line crosses takes a tunnel.
- City maps are files in `public/solo/transit/maps/cities/` (`<id>.json` + `index.json`), built from OpenStreetMap by `tools/citymaps/` (see its README; © OpenStreetMap contributors).
- Community maps: the editor at `/solo/transit/editor/` publishes to `/api/transit/maps` (signed-in players; JSON same-origin writes only; only the maker can edit or delete). They are stored in `data/transit-maps.json` on the `./data` volume. To take a map down by hand, stop the container and remove it from that file.

## Deploy

Needs Docker with Compose, a reverse proxy with HTTPS that passes WebSockets, and an
OpenID Connect provider for sign-in.

1. `cp .env.example .env && chmod 600 .env`, then fill it in:
   - `PUBLIC_URL`: the site's address, e.g. `https://games.example.com`.
   - `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`: the sign-in client.
   - `SESSION_SECRET`: 32+ random characters (`openssl rand -hex 32`); it signs the session cookie.
   - `HOST_PORT`: the port Docker publishes (default 8080).
2. `mkdir -p data`: community maps are stored here (owned by uid 1000, the container's `node` user).
3. `docker compose up -d --build`.
4. Point the reverse proxy at `http://<docker-host>:<HOST_PORT>` with **WebSocket support on**.
   Every game runs over a WebSocket. Do not put a forward-auth gate in front of the site:
   guests must reach the invite pages, and the app does its own sign-in.

Server-specific settings (`extra_hosts` so the container can reach the provider,
labels, networks) go in `docker-compose.override.yml`, which Compose merges in and
git ignores.

## Sign-in (OpenID Connect)

- **Client:** confidential, authorization code with PKCE S256. Callback
  `<PUBLIC_URL>/auth/callback`; scopes `openid profile email`. Any user the provider
  lets in may start rooms and play solo games.
- **Authelia:** `deploy/register-authelia-client.sh` adds the client for you. It backs up
  `configuration.yml`, inserts the client, validates the config and restarts Authelia:
  `sudo AUTHELIA_CONFIG=/path/to/authelia/configuration.yml ./deploy/register-authelia-client.sh`
- Sessions are stateless HMAC-signed cookies (`HttpOnly`, `SameSite=Lax`, `Secure` on https).

## How it works

- **`server.js`**: static files, `/api/*`, `/auth/*`, and the WebSocket at `/ws`. The server holds all game state. After every change it pushes a full snapshot to each device. Nothing polls.
- **Realtime hygiene:**
  - Origin check on the WebSocket handshake.
  - Per-connection rate limit (token bucket).
  - Messages capped at 8 KB.
  - Sequence numbers on state snapshots.
  - Server pings plus an app-level ping/pong.
  - Clients reconnect with exponential backoff and jitter.
  - Players rejoin with a per-room token kept in localStorage.
- **`lib/room.js`**: room codes, players, the admin (the creator; if they drop off, the next connected player gets the controls), timers, scores, and broadcast.
- **`games/<id>.js`**: one module per game. It exports `{ id, name, emoji, accent, tagline, howTo, minPlayers, maxPlayers, create(room) }`. The game object implements:
  - `start()`, `input(player, value)` (returns an error string or null), `advance()` (the admin's skip/next button), `onChange()`
  - `stage()`: what everyone may see, including anyone looking at the TV
  - `playerView(player)`: that player's private screen
  - optionally `finalFor(player)`
  
  Hidden information (the Word Heist key) only ever goes into `playerView` for the people allowed to see it.
- **Releases and caches:** scripts and styles are served at `/v/<version>/…`, and the version changes with any file in `public/`, so a proxy that caches assets (Nginx Proxy Manager's "Cache Assets") can't mix old files into a new release. The version is worked out when the server starts: restart it after editing a file in `public/`.
- **`public/play.js`**: renders `stage` + `view` for any screen size.
- **Drawing and physics games** (`games/{duckoff,inkrun,wobble,eyewitness}.js`): the server works out the
  whole motion at once (`lib/physics.js`, with [planck](https://github.com/piqnt/planck.js)) and sends it as a
  recording, so every phone and TV plays back the same thing.
  - Recordings and drawings go to each screen once, with `room.asset()`, instead of in every state.
  - `public/arcade/`: the canvas (`live.js`), the pictures phones and TVs share (`scenes.js`, `creature.js`) and the players' controls (`controls.js`).
  - Ink Run's levels are in `games/content/inkrun-levels.js`. Each has one solution, which the smoke test rolls to prove the level can be done.
- **On a TV:** `/tv` is a big shared screen for a room (`public/tv.js`, `lib/tv.js`).
  - It gets `stage()` and the scores, never a `playerView`. A TV can't act, takes no seat and doesn't keep an empty room open.
  - Open `/tv` in the TV's browser. It shows a QR code (`/play.html?tv=<code>`): a player in a room scans it, or types the code under 📺 in the room, and the game moves to the TV. `/tv/ABCD` goes straight to a room.
  - TV browsers are often years old, so `tv.js` and everything it imports use 2018 syntax (the smoke test checks), and `tv.css` has fallbacks for newer CSS. When a screen has too much on it, `tv.js` shrinks it to fit.
  - **Chromecast:** the TV loads the page itself, so the phone that casts keeps its own private screen. Works from Chrome on Android and computers; Google offers no casting from iPhone browsers. To turn it on:
    1. Get a developer account at <https://cast.google.com/publish> (one-time $5).
    2. Add a **Custom Receiver** with the address `<PUBLIC_URL>/tv/cast`.
    3. Put its application ID in `.env` as `CAST_APP_ID` and recreate the container.
    4. Until the receiver is published it only works on Chromecasts whose serial number you register there.
- **Look:** an old games console: warm plastic, stripes, pixel headings, and games as black cartridges over a faded picture of the game.
  - The pictures are real screenshots, 640 by 480, in `public/shots/`: `room-<id>.webp`, `solo-<id>.webp`, and `wall.webp` behind the home page. A new game needs one, named after its id.
- **Day and night:** every page is warm cream by day or near-black by night, with a 🌙/☀️ switch on the home page, each game's top bar, the solo start menu and the room screen.
  - The colours are variables in `public/style.css`: `:root` holds day, `html.night` holds night. Pages use the variables, never fixed colours. `--accent` is each game's pastel, and `--accent-ink` is the same hue dark or light enough for text.
  - `public/theme.js` (a plain script at the top of every page's `<head>`, so there's no flash) remembers the choice **per game**. `<html data-theme-key>` names the game: `home`, `solo.<id>` or `room.<id>`; the room page switches key once it knows the game.
  - Every browser keeps the choice in localStorage (`gn.<key>.theme`). For signed-in players it is also saved to their account through `GET /api/prefs` and `PUT /api/prefs/theme` (same-origin JSON, real game ids only), so it follows them to other devices. The server keeps it in `data/prefs.json`, keyed by the sign-in subject. Guests in a room have no account, so their choice stays in their browser.
  - A page that draws on a canvas (Transit Lines, Snake) keeps a day and a night palette and repaints on `GNTheme.onChange`.
- **Going back:** every way back is the same large arrow and never a word: `<a class="back-btn" aria-label="Back to …"><span class="i-back"></span></a>` (styles in `public/style.css`; the label is for screen readers).
- **Adding a game:** write the module, add it to `games/index.js`, and add view types to `play.js` if it needs new ones, and stage types to `tv.js`.
- **Adding a solo game:** put a self-contained page in `public/solo/<id>/index.html` (no inline scripts or styles; the CSP forbids them) and add its card to `games/solo.js`. A card only shows once the page exists. Give the page `<html data-theme-key="solo.<id>">` and `<script src="/theme.js"></script>` before its stylesheets, and colour it with the site's variables.
- **Linking a game hosted elsewhere:** add `{ "name", "url", "emoji", "description", "players" }` to `config/links.json`. It is read on each request, so no restart is needed.

## Run / update / test

```bash
docker compose up -d --build                                   # deploy or update
set -a; . ./.env; set +a; node test/smoke.js ws://localhost:${HOST_PORT:-8080}   # bots play every game end to end
```

For local development without Docker: `npm ci`, then
`set -a; . ./.env; set +a; PORT=18080 node server.js` and `node test/smoke.js` (the
smoke test defaults to `ws://localhost:18080`).

Rooms live in memory. A restart closes open rooms; players see "server restarting" and can rejoin new rooms.

## Game Night Android app

`android/transit/` builds Game Night as an Android app (Android 8+) that plays every game with
no internet. It started as the Transit Lines app and keeps its package name, so it installs as
an update over it. The site's pages are copied into the APK and served from WebView's private
asset domain, and the pages never reach the internet: the app refuses any request outside its
own files. The app has no accounts, community maps or map editor, because those need the
server. Day/night, best scores, chosen maps and your player name stay on the phone.

**Room games, hosted on a phone.** The phone that starts a room runs it: the room page loads
`host/engine.js`, which is the website's own `lib/room.js` and `games/*`, bundled for the page
by `android/transit/host/build.mjs`. Other players don't need the app. They join the host's
hotspot or the same Wi-Fi, then scan the QR code in the lobby or open the invite link
(`http://<host phone>:8080/ABCD`) in their browser. The app's small web server
(`android/transit/lan/`) serves them the room page and its WebSocket, and relays their messages
to the host's page over WebView's message channel (`HostRelay`). Only the host phone can start
rooms. A notification keeps the room alive while the host steps out (to turn on the hotspot,
say), and the screen stays on while hosting. Leaving the room page closes the room, and the
others are told. The phone's Back button asks before it does.

Permissions: `INTERNET` (Android needs it for the socket other phones connect to; nothing goes
to the internet), plus a foreground service and its notification for hosting.

```bash
android/transit/build.sh                          # tests, lint, signed dist/GameNight-<version>.apk
android/transit/build.sh --publish data/downloads # also offer it on the site
```

The build runs in Docker, so no JDK, Android SDK or Node is needed. It runs the `:lan` tests (the
guest server with real sockets), the app's unit tests and lint. To test hosting end to end on a
computer, run the guest server with `gradle :lan:harness --args="<guest port> <bridge port>
<www>"` and then `node android/transit/host/test/e2e.js <www> <guest port> <bridge port>`: the
website's smoke-test bots play every room game through the app's server against the bundled
engine.

Once a build is published, signed-in players see "Get the Android app" on the home page. The
site serves it from `DATA_DIR/downloads/` (`transit-lines.apk` + `info.json`), behind sign-in,
and nothing about it goes in the image or in git.

- **Signing key:** the first build makes one in `~/.config/game-night/transit-keystore`
  (set `TRANSIT_KEY_DIR` to keep it elsewhere). Back it up. Android only installs an update
  signed with the same key, so if the key is lost, players must uninstall the app (and lose
  their scores) before they can install a new one.
- **New release:** raise `versionCode` (and `versionName`) in `android/transit/app/build.gradle.kts`,
  then build and publish. The app ships the pages as they were at build time, so rebuild it
  after changing a game.

## Security

See [SECURITY.md](SECURITY.md) to report a vulnerability privately.

## License

Code: [MIT](LICENSE).

The pixel font is [Press Start 2P](public/fonts/OFL.txt), under the SIL Open Font License.

Map data: the city maps in `public/solo/transit/maps/cities/` are derived from
[OpenStreetMap](https://www.openstreetmap.org/copyright) data, © OpenStreetMap
contributors, available under the
[Open Database License](https://opendatacommons.org/licenses/odbl/). The list of
cities comes from Wikipedia's "List of metro systems" (CC BY-SA).

Word lists: `public/solo/wordsprint/words.json` is built by `tools/words/` from
SCOWL / ESDB, Copyright 2000-2026 by Kevin Atkinson, used under its permissive
licence; the notice is in [tools/words/COPYRIGHT-SCOWL](tools/words/COPYRIGHT-SCOWL).
