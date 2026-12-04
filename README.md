# Game Night

Party games played on each person's own device. There is no TV or host screen.
Whoever starts a room signs in through Authelia and runs the game from their own
phone or computer. They share one invite link (`games.example.com/ABCD`), and
guests join from it without an account.

| Game | Players | What it is |
|---|---|---|
| 🗝️ Word Heist | 4–12 | Two crews and clue-givers. Team word-guessing rules (9/8/7 neutral + 1 alarm, clue = one word + number, N+1 guesses, 0/∞ = unlimited). Players type the 25 board words themselves, split evenly. |
| 🎤 Punchline | 3–10 | Everyone answers a prompt, then votes for the funniest. |
| 🕵️ Fakeout | 2–10 | Write fake meanings for real obscure words, then find the real one. |
| 🧠 Same Brain | 3–12 | Score by matching what everyone else answers. |

## Route

DNS → reverse-proxy (Nginx Proxy Manager) → `http://192.0.2.10:6200` → container `game-night` (:8080).

**reverse-proxy proxy host settings:**
- Domain: `games.example.com`. Scheme `http`, forward host `192.0.2.10`, port `6200`.
- **Websockets Support: ON.** Every game runs over a WebSocket.
- SSL: request a Let's Encrypt cert, with Force SSL and HTTP/2.
- Do not put an Authelia forward-auth on this host. Guests must reach the invite pages. The app does its own sign-in for whoever starts a room.

## Sign-in (Authelia OIDC)

- **Client:** `game-night`, confidential, PKCE S256, `one_factor`. Callback `https://games.example.com/auth/callback`. Any Authelia user may start rooms.
- **Registration:** a one-time sudo step, because `config/authelia` is root-owned:
  `sudo ~/game-night/deploy/register-authelia-client.sh`
  It backs up `configuration.yml`, adds the client, validates the config, and restarts Authelia.
- **Secrets:** `.env` (mode 600, not in git) holds `SESSION_SECRET` (signs the session cookie) and `OIDC_CLIENT_SECRET` (the plain value of the Authelia client secret).
- **Token exchange:** the container resolves `auth.example.com` to the proxy host's private IP (`extra_hosts`).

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
  - `stage()`: what everyone may see
  - `playerView(player)`: that player's private screen
  - optionally `finalFor(player)`
  
  Hidden information (the Word Heist key) only ever goes into `playerView` for the people allowed to see it.
- **`public/play.js`**: renders `stage` + `view` for any screen size.
- **Adding a game:** write the module, add it to `games/index.js`, and add view types to `play.js` if it needs new ones.
- **Linking a game hosted elsewhere:** add `{ "name", "url", "emoji", "description", "players" }` to `config/links.json`. It is read on each request, so no restart is needed.

## Run / update / test

```bash
cd ~/game-night
docker compose up -d --build                                  # deploy (excluded from WUD; built locally)
set -a; . ./.env; set +a; node test/smoke.js ws://localhost:6200   # bots play every game end to end
```

Rooms live in memory. A restart closes open rooms; players see "server restarting" and can rejoin new rooms.
