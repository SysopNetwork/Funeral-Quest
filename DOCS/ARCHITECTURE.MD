# Architecture

> **Status:** Implemented in v1.0.0.

## 1. Goals that shape the design

1. **Faithful gameplay.** The original engine is a set of small, deterministic, turn-based handlers acting on one in-memory world. It needs no high-performance infrastructure. It needs exact rules ([`GAMEPLAY.MD`](GAMEPLAY.MD)) and tests that pin them.
2. **One ordinary Linux server.** That means one Node.js process, one MariaDB database and a reverse proxy such as nginx in front. No Redis, no queue broker, no containers are required.
3. **Engine separated from presentation**, so a BBS door, a terminal client or another web client can be added later.
4. **Room for federation later** (independent servers and an optional central directory and leaderboards) without building it now.

## 2. Key insight from the original

The original Flash client is a **thin scene renderer**. For every action the server answers with:
- narrative text (with color codes),
- a foreground picture and a background,
- up to five buttons, each carrying a command id,
- status-bar values,
- an optional popup (text input or player-name search).

We keep this model, expressed as typed JSON. It gives three benefits at once:
- The web client stays small and framework-free.
- Every gameplay rule stays on the server, which closes the original's trust-the-client holes.
- A future BBS or terminal client only needs to render the same `Scene` object as ANSI text. The original's color codes are already LORD-style BBS colors.

## 3. System overview

```
             Internet (HTTPS only, reverse proxy, TLS termination)
                 │                          │
      /  (game client, static)        /admin  (admin SPA, static)
      /api/*   (JSON, POST actions)   /admin/api/*  (JSON, separate auth)
      /ws      (WebSocket: chat + push)
                 │
┌────────────────▼──────────────────────────────────────────────────────────┐
│ Node.js process (TypeScript)                                              │
│                                                                           │
│  transport/  Fastify HTTP + @fastify/websocket                            │
│     ├─ auth & sessions (cookie, CSRF, rate limits)                        │
│     ├─ game routes  ── call ──▶  engine.dispatch(playerId, Action)        │
│     ├─ admin routes ── call ──▶  admin services (RBAC + audit log)        │
│     └─ ws hub      ◀── events ── engine event bus (chat, TV, notices)     │
│                                                                           │
│  engine/   PURE game logic, no HTTP/DB imports                            │
│     ├─ scenes/      one module per location (desk, customer, bank, …)     │
│     ├─ rules/       formulas from GAMEPLAY.MD (random, BP, prices…)       │
│     ├─ scripts/     ported .c scripts as async scene coroutines           │
│     ├─ maint/       daily maintenance + tournament                         │
│     └─ ports        interfaces: Repo, Clock, Rng, Content, EventBus        │
│                                                                           │
│  persistence/  Kysely repositories implementing engine ports              │
│  scheduler/    midnight maintenance (game timezone) + boot catch-up       │
│  federation/   (future) CentralServiceClient — disabled stub               │
└────────────────┬──────────────────────────────────────────────────────────┘
                 │
           MariaDB (single schema, migrations)
```

### 3.1 Process model

The server runs as **one process with a per-player action queue**.
- Node's single event loop already matches the original's single-threaded model.
- Each player's actions are serialized, so double-clicks and replays can't race.
- Actions that touch two players (theft, battle, `/give`, Yang's delivery, a customer walking out) run in **one DB transaction**, with row locks on both players in ascending-id order to avoid deadlocks.
- The engine keeps a **write-through cache** of hot state (online sessions, active encounters). MariaDB is always the source of truth, so a crash loses nothing that was committed. That fixes the original's 30-minute autosave.
- Running several engine processes is *not* supported, deliberately. One process easily handles the scale this game has, and the original's 500-online limit is far beyond realistic load.

### 3.2 Engine contract

```ts
// SRC/shared/protocol.ts (shared by server, web client, future clients)
interface Scene {
  kind: 'scene' | 'news' | 'rankings' | 'chat' | 'stats' | 'map' | 'popup';
  text: RichText;               // tokenized color runs, never raw HTML
  picture?: AssetId; background?: AssetId;
  buttons: Button[];            // ≤ 5, label + opaque token
  status: StatusBar;            // turns, BP today/total, luck, tags…
  panels?: { mood?: string; class?: string; battle?: BattleMeters; tags?: boolean };
  input?: { type: 'text' | 'playerSearch'; prompt: RichText; token: string; initial?: string };
}
interface Action { token: string; text?: string; playerId?: number }
```

- **Buttons carry server-issued, single-use tokens.** The server remembers which actions it offered, so a client can only choose from what it was given. That turns the original's partial "callback location" check into a complete one. It also blocks replays and stale screens.
- Messages queued for a player (mail, rewards, attack reports) are drained into a **scene sequence**, which the client steps through with *Continue*, the same as the original's queue.
- `engine.dispatch()` is deterministic for a given `Rng` and `Clock`. Tests inject a seeded RNG to pin every formula in `GAMEPLAY.MD`.

### 3.3 Scripts

The 12 original scripts (stats screen, store supplies and security, arson, bonus tag, church, scheduled hooks) become TypeScript modules written as **async coroutines**. For example, `const choice = await ui.prompt(scene)` mirrors `SendPacketAndWait`. An active coroutine is held per session. When the player leaves for home or the map, or after a restart, the coroutine is discarded, just as the original's `KillActiveScript` did.

### 3.4 Assets

The 87 Flash movies are converted **offline** by `npm run assets:convert` (`TOOLS/assets/convert.ts`) into `SRC/assets/`. The generated files are committed, so running the game never needs the tools. **No Flash runtime ships to players.**

| Original movie | Becomes | Why |
|---|---|---|
| Static (66: most portraits, all backgrounds, hearses, props) | **SVG** | Vector, sharp at any size, about 50 KB each (gzips well) |
| Animated (20: some portraits, the desk, morning coffee, money bags, lottery, ring…) | **Animated WebP**, 2× scale, lossy q80, original frame rate | Faithful frame-by-frame playback with transparency. q80 is visually identical to lossless at display size and about 4.5× smaller; repeated frames are merged |
| Embedded sounds | MP3/WAV files | Marked `fq-only` in the manifest (licensed only for Funeral Quest) |
| `welcome.swf` (the UI shell) | Not converted; **rebuilt in HTML/CSS** | It is an interface, not artwork |

How the conversion works:
- **Transparent layers.** Each movie's stage color is stripped before export. The original client loaded customers and props *into* its main movie, where a loaded movie never paints its own stage color. Each picture is therefore a transparent layer over the background picture, and the client draws the original black stage underneath.
- **Animation length and looping** are read from the movie itself: the main timeline, or the longest nested clip. A `stop()` on the final frame means play once and hold (morning coffee, the wagging-finger mother, the "wait" clock); `gotoAndPlay()` means loop.
- **Paths are case- and slash-insensitive.** `SRC/shared/assets.ts` normalizes the original's inconsistent Flash paths (`flash\Ring\ring.swf`, `flash/ring/ring.swf`) for lookup in `SRC/assets/manifest.json`.
- **Build-time tools:** JPEXS FFDec renders the frames and `sharp` encodes the WebP. Neither ships with the game.

### 3.5 Real-time

- **Actions** go over HTTPS POST. That makes them simple to authenticate, rate-limit and log, and they work behind any proxy.
- **Push** goes over one authenticated WebSocket per player:
  - cafe chat and the TV feed,
  - "logged on" and "yells" broadcasts,
  - "you have mail" and "someone is in your parlor" notices,
  - the forced reconnect after maintenance.
- If the socket drops, the client falls back to polling `GET /api/events?since=` every few seconds. Losing the socket never loses game state, because messages that matter are queued in the database.

### 3.6 Time and the game day

The game day advances at **midnight in a configured game timezone**, not the host's timezone (the original used the host's local time). The scheduler runs maintenance at that moment. At boot it **catches up** whatever the last run missed, the same way the original's date-change check did. The "new day" for each player still happens lazily on their first visit, as in the original.

## 4. Security model

| Concern | Approach |
|---|---|
| Passwords | Argon2id (`@node-rs/argon2`: prebuilt binaries, no compiler needed on the server) |
| Sessions | Opaque random token in an `HttpOnly; Secure; SameSite=Lax` cookie; the server stores a hash of it. Player and admin sessions are separate |
| CSRF | Double-submit token on every state-changing POST; the WebSocket checks `Origin` |
| Input validation | JSON schemas on every route (Fastify); the engine re-validates game rules |
| Output | Player text is stored raw and **always escaped** at render time; color codes are parsed into tokens, never HTML |
| Rate limiting | Per IP and per account on logon, registration, chat and actions (`@fastify/rate-limit`) |
| Admin | Separate login and role-based permissions (owner, admin, moderator), enforced server-side; every write goes to the audit log; optional IP allow-list; `/admin` can be hidden behind a configurable path |
| Errors | Players get generic messages and the logs get details; stack traces are never sent to clients |
| Secrets | `.env` (gitignored) plus `.env.example`; no secrets in code or the database |
| Original IP features | Ban list (by IP prefix and CIDR) and the optional "one player per IP per day" rule are kept as admin settings |

## 5. Repository layout

```
SRC/
  server/      transport/, engine/, persistence/, scheduler/, admin-services/, federation/
  client/      game web client (vanilla TypeScript, Vite build)
  admin/       admin web client (vanilla TypeScript, Vite build)
  shared/      protocol types, RichText parser, validation schemas, constants
  database/    migrations/, seeds/ (original text tables → content rows)
  config/      config schema + .env.example
  assets/      converted art/audio + manifest (generated by TOOLS/assets)
TESTS/         unit (engine rules, seeded RNG), integration (API + DB), e2e (browser)
TOOLS/         assets/ (SWF conversion), import/ (original player.dat importer, optional)
BUILD/         build scripts → DIST/
REFERENCE/     upstream clone, read-only, not committed
```

## 6. Future-facing boundaries (designed now, not built)

- **Independent servers.** Every install generates a `server_id` (a UUID) and a signing keypair at first run. Nothing about the engine assumes a single global world.
- **Central services.** A `federation/` module exposes a `CentralServiceClient` interface (register server, report status, publish scores), which is a no-op by default. An `outbox` table holds events to publish, so the game never waits on an external service. This is the modern form of the original's rtsoft.com server directory ("advertise my game").
- **Alternative clients.** The JSON `Scene` protocol is the integration point. A BBS door would use the same `/api` with a token, or a server-side ANSI renderer of `Scene`.

## 7. Technology summary

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js, current **LTS** | One process fits the original model |
| Language | TypeScript (strict) | Requested; typed scene protocol shared by every part |
| HTTP | Fastify 5 | Built-in schema validation and logging (pino), WebSocket and rate-limit plugins; light |
| DB | MariaDB 10.11+ / 11.x LTS | Widely available on Linux hosts |
| DB access | Kysely (typed SQL builder) + Kysely migrator | No heavy ORM; plain SQL migrations; type-checked queries |
| Tests | Vitest (+ Playwright for browser e2e later) | Fast, TypeScript-native |
| Frontend | Vanilla TypeScript + Vite, no UI framework | The client is a scene renderer; a framework adds weight without benefit. Revisit for the admin if its forms get heavy (Preact is the fallback) |
| Process | PM2 (or systemd) behind a reverse proxy | Simple, survives crashes and reboots |
