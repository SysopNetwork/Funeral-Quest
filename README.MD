<div align="center">

<img src="SRC/client/public/ui/logo.webp" alt="Funeral Quest" width="560" />

**Run the most popular funeral parlor in town. By any means necessary.**

A modern, browser-native rebuild of Seth A. Robinson's 2001 multiplayer BBS-style classic.

By **[Sysop Network](https://github.com/SysopNetwork)** · https://github.com/SysopNetwork/Funeral-Quest

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-brightgreen?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MariaDB](https://img.shields.io/badge/MariaDB-10.11%2B-003545?logo=mariadb&logoColor=white)](https://mariadb.org/)
[![HTML5](https://img.shields.io/badge/client-HTML5%2C%20no%20Flash-E34F26?logo=html5&logoColor=white)]()
[![PM2](https://img.shields.io/badge/PM2-ready-2B037A?logo=pm2&logoColor=white)](https://pm2.keymetrics.io/)
[![License](https://img.shields.io/badge/license-MIT%20%2B%20Proton-blue?logo=opensourceinitiative&logoColor=white)](#-license)

📦 **[Download the latest release →](https://github.com/SysopNetwork/Funeral-Quest/releases/latest)** · 📋 **[What's new →](CHANGELOG.MD)** · 📖 **[Every rule, from the original source →](DOCS/GAMEPLAY.MD)**

</div>

---

## ⚰️ What is Funeral Quest?

Deathville has more corpses than it knows what to do with, and every funeral director in town wants their business. Each day you get a handful of turns to wait for grieving customers and talk them into the deluxe casket. You can also send cursed Chinese food to your rivals, sneak into their parlors, burn them down, or sip a mochachino at the Pale Horse Cafe while you plot. Whoever buries the most Bury Points is the town's top parlor.

The original ran as a Windows server with a Flash client. Flash is gone, so this edition rebuilds the technology and keeps the game: **the same rules, formulas, odds, text, humor and artwork**, ported from the original C++ and scripts, with every intentional change written down.

<div align="center">
<img src="SRC/client/public/ui/map.webp" alt="The town map of Deathville" width="640" />
</div>

---

## ✨ Features

### 🎮 The game

| | Feature | Description |
|---|---|---|
| 🧑‍💼 | **Customer negotiation** | The heart of the game: read the customer's psychology, then upsell, sympathize, push or back off before they walk out. Ported formula for formula |
| 🎲 | **Faithful odds** | Random numbers reproduce the original's semantics down to its 32-bit float arithmetic, so the odds match the 2001 game |
| 🥡 | **Yang's Chinese food** | Luck warfare: send rivals cursed fortune cookies, or something nice to a friend |
| 🔪 | **Player vs player** | Visit rival parlors, break in, brawl, and get written up in the crime pages |
| 🔥 | **Arson and dirty tricks** | Hostile script events from the original: padlocks, safes, smoke detectors and lockpicks |
| 🏬 | **Town economy** | Di-Mart store, the bank's tag exchange, Spirit University for your psych profile, and hearses to buy |
| ☕ | **Pale Horse Cafe** | Live chat with everyone in town: `/me` actions, `/yell` to the whole town, `/give` tags to a friend, and the TV reporting big sales |
| 📰 | **Daily newspaper** | Front page, crime news, the top parlor yesterday and today, all written by the game's own events |
| 🌙 | **Daily maintenance** | New game days at the operator's chosen time and time zone (DST-safe), inactive parlors closed, tournaments |
| 🏆 | **Rankings and tournaments** | Public rankings and optional fixed-length tournament rounds |

### 🛠️ For the operator

| | Feature | Description |
|---|---|---|
| 🌐 | **Plays in any browser** | HTML5 client for desktop and phone. No Flash, no plugins, no installs |
| 🖥️ | **Web admin panel** | Replaces the original Windows server window: dashboard, live online list, player editor, news, chat log and maintenance |
| ⚙️ | **81 settings, all live** | Every tunable is an admin setting that applies at once. Defaults reproduce the original exactly |
| 👥 | **Admin roles** | Owner, admin and moderator, enforced on the server for every action |
| 🔐 | **Two-factor login** | Optional authenticator-app codes for each admin, with one-use recovery codes |
| 📝 | **Audit log** | Every admin change recorded with who, what, before and after, IP and time |
| 🗑️ | **Account control** | Kick, close, ban, reopen or delete players; add, disable or delete admins |
| 🔒 | **Secure by default** | Argon2id passwords, hashed session tokens, CSRF on every write, strict CSP, per-name logon pauses |
| 🔄 | **Survives reboots** | Runs under PM2 with a boot entry; `TOOLS/deploy.sh` builds, tests and deploys in one step |
| 🧪 | **Tested** | 220 unit tests, from the RNG and negotiation math to admin security |

---

## 🚀 Installation

### Requirements

- **Node.js 22** or newer
- **MariaDB 10.11** or newer
- A reverse proxy for HTTPS in production (nginx, for example)

### Quick start

```bash
# 1. Clone the repo
git clone https://github.com/SysopNetwork/Funeral-Quest.git
cd Funeral-Quest

# 2. Install dependencies
npm install

# 3. Get the original game's text tables (used to seed the content)
git clone https://github.com/SethRobinson/FuneralQuest.git REFERENCE/FuneralQuest
git -C REFERENCE/FuneralQuest checkout 17dcdb4

# 4. Configure: copy the example, then fill in the database and a session secret
cp SRC/config/.env.example .env

# 5. Create the tables and load the original content
npm run migrate
npm run seed:content

# 6. Create your owner admin account (asks for a password, typing hidden)
npm run admin:create -- yourname

# 7. Run it
npm run dev
```

Then open http://localhost:3000 to play and http://localhost:3000/admin/ to administer.

### From a release package

Download `funeral-quest-v1.0.0.zip` from the **[releases page](https://github.com/SysopNetwork/Funeral-Quest/releases)**. It is already built and needs no build tools:

```bash
unzip funeral-quest-v1.0.0.zip && cd funeral-quest-v1.0.0
cp .env.example .env                            # then fill in the database and a session secret
npm ci --omit=dev
npm run db:migrate
npm run db:seed -- --source seed-data           # the original game's content tables are included
npm run db:admin-create -- yourname
pm2 start ecosystem.config.cjs && pm2 save
```

### Production from source (PM2)

```bash
npm run build                                   # server, client, admin panel and art → BUILD/out/
npm ci --omit=dev
npm run db:migrate
npm run db:seed -- --source REFERENCE/FuneralQuest/dist
pm2 start ecosystem.config.cjs && pm2 save      # one process, auto-restart
```

Put nginx (or another proxy) in front for HTTPS, and let the WebSocket upgrade through on `/ws`. To survive reboots without root, add a crontab `@reboot` entry that runs `pm2 resurrect`. `TOOLS/deploy.sh` does all of this over SSH, and **[DOCS/DEPLOYMENT.MD](DOCS/DEPLOYMENT.MD)** has the full guide.

---

## ⚙️ Configuration

Deployment settings live in `.env` (copy it from [`SRC/config/.env.example`](SRC/config/.env.example)). **Everything about the game itself is set in the admin panel**, not here.

<table>
<tr>
<th width="230">Variable</th>
<th>Description</th>
<th width="190">Default</th>
</tr>
<tr><td><code>NODE_ENV</code></td><td><code>production</code> turns on secure cookies, HSTS and quieter logs</td><td><code>development</code></td></tr>
<tr><td><code>FQ_HOST</code></td><td>Address to listen on. Keep it on loopback behind a proxy</td><td><code>127.0.0.1</code></td></tr>
<tr><td><code>FQ_PORT</code></td><td>Port to listen on</td><td><code>3000</code></td></tr>
<tr><td><code>FQ_PUBLIC_URL</code></td><td>The address players use. Also the only origin the chat WebSocket accepts</td><td><code>http://localhost:3000</code></td></tr>
<tr><td><code>FQ_TRUST_PROXY</code></td><td>Which proxies may report the client's address: <code>true</code> (nginx on this machine), <code>false</code>, or a list of addresses and CIDR ranges</td><td><code>true</code> in production</td></tr>
<tr><td><code>FQ_ADMIN_PATH</code></td><td>URL path of the admin panel</td><td><code>/admin</code></td></tr>
<tr><td><code>FQ_LOG_LEVEL</code></td><td><code>debug</code>, <code>info</code>, <code>warn</code> or <code>error</code></td><td><code>info</code> in production</td></tr>
<tr><td><code>FQ_SESSION_SECRET</code></td><td>32+ random characters. Signs CSRF tokens and encrypts admins' two-factor secrets</td><td><em>(required)</em></td></tr>
<tr><td><code>FQ_DB_HOST</code> · <code>FQ_DB_PORT</code></td><td>MariaDB server</td><td><code>127.0.0.1</code> · <code>3306</code></td></tr>
<tr><td><code>FQ_DB_NAME</code> · <code>FQ_DB_USER</code> · <code>FQ_DB_PASSWORD</code></td><td>Database and account</td><td><em>(required)</em></td></tr>
</table>

### 🎛️ In the admin panel

<table>
<tr><th width="230">Group</th><th>What you can tune</th></tr>
<tr><td>🖥️ Server</td><td>Server name, logon message, player limits, idle logout, one-player-per-IP, logon pause after failures, swear filter, public rankings</td></tr>
<tr><td>🌙 Maintenance</td><td>Time of day and time zone for the new day, closing inactive parlors, closing parlors with 0 BP</td></tr>
<tr><td>👤 Accounts and turns</td><td>Turns per day; starting luck, hitpoints, strength, tags and plots; name-change cost</td></tr>
<tr><td>🎲 Events</td><td>Odds of special, risk and scripted events; BP won or lost on risks</td></tr>
<tr><td>🧑‍💼 Negotiation · 🏅 Rewards</td><td>Casket prices, Bury Points per dollar, sale bonuses, walk-outs; top-parlor bonuses</td></tr>
<tr><td>🥡 Yang's · 🏬 Store · 🏦 Bank · 🎓 University</td><td>Deliveries and their costs; lockpick, padlock, smoke detector and safe prices; tag exchange values; class costs and gains</td></tr>
<tr><td>🔪 Parlors · 🔥 Arson</td><td>Visits per day, tags taken, padlock damage, fight results, mid-battle disconnects; arson cost and smoke detectors</td></tr>
<tr><td>☕ Chat · 🏆 Tournament</td><td>Tags receivable per day by <code>/give</code>, message length; tournament mode and length</td></tr>
</table>

Every setting shows its default and where it came from in the original. See **[DOCS/ADMINISTRATION.MD](DOCS/ADMINISTRATION.MD)**.

---

## 🔐 Admin Security

- **Separate login.** The admin panel has its own accounts, cookie (HttpOnly, Secure, SameSite=Strict, scoped to the admin path) and CSRF token. Player logins never reach it.
- **Roles checked on the server** for every request. Hiding a button is never the protection.
- **Two-factor login.** Each admin can turn it on: scan a QR code with any authenticator app, then save ten one-use recovery codes. Codes work once, and wrong codes count toward the logon pause. An owner can reset another admin's 2FA, and `npm run db:admin-2fa-reset -- <name>` does it from the server.
- **Guessing is slowed.** Admin logins are limited to 5 a minute per address, and any name pauses for 15 minutes after 10 failures, from any address.
- **Short sessions.** 30 idle minutes, 12 hours at most. Disabling, deleting or changing an admin applies at once.
- **No default password, ever.** The first owner is created from the command line.

---

## 📁 Architecture

The server owns every rule. The browser only draws the `Scene` it is sent, and its buttons carry single-use tokens, so a player can only do what the game offered them.

```
Funeral-Quest/
├── SRC/
│   ├── server/
│   │   ├── engine/            # The game: every rule and formula, no HTTP or database code
│   │   │   └── negotiation/   # Customer generation and the sale
│   │   ├── routes/            # Player API and admin API (Fastify)
│   │   ├── admin-services/    # Admin operations, roles and the audit log
│   │   ├── chat/              # Pale Horse Cafe and live push over WebSocket
│   │   ├── security/          # Argon2id passwords, session and CSRF tokens, logon pauses, TOTP
│   │   ├── persistence/       # MariaDB store
│   │   └── maint/             # DST-safe daily maintenance schedule
│   ├── client/                # HTML5 game client (TypeScript, Vite)
│   ├── admin/                 # Web admin panel (TypeScript, Vite)
│   ├── shared/                # Scene protocol, color-code text, the settings registry
│   ├── database/              # Migrations, original-content seeder, admin CLI tools
│   ├── assets/                # Art converted from the original Flash movies
│   └── config/                # Environment loading and .env.example
├── TESTS/unit/                # 220 unit tests (Vitest), no database needed
├── TOOLS/                     # Deploy script, asset conversion, playthrough and UI checks
├── DOCS/                      # Gameplay, architecture, API, database, admin and deployment guides
└── ecosystem.config.cjs       # PM2 process definition
```

| Document | Contents |
|---|---|
| [`DOCS/GAMEPLAY.MD`](DOCS/GAMEPLAY.MD) | Every game rule and formula, taken from the original source, plus the intentional changes |
| [`DOCS/ARCHITECTURE.MD`](DOCS/ARCHITECTURE.MD) | How the server, engine and clients fit together |
| [`DOCS/ORIGINAL_ANALYSIS.MD`](DOCS/ORIGINAL_ANALYSIS.MD) | How the original works: protocol, storage, assets, licensing |
| [`DOCS/API.MD`](DOCS/API.MD) · [`DOCS/DATABASE.MD`](DOCS/DATABASE.MD) | The HTTP API and the schema |
| [`DOCS/ADMINISTRATION.MD`](DOCS/ADMINISTRATION.MD) · [`DOCS/DEPLOYMENT.MD`](DOCS/DEPLOYMENT.MD) | For server operators |
| [`BUILDING.MD`](BUILDING.MD) · [`DOCS/TESTING.MD`](DOCS/TESTING.MD) | Build, test and conversion commands; test strategy |

---

## 🏆 Credits

**Funeral Quest** was created by **[Seth A. Robinson](https://www.rtsoft.com/pages/funeral_quest.php)** (programming and design), with art by **Akiko Robinson** and additional design by **Greg Smith**. Funeral Quest is © 2001 Robinson Technologies. Original source: https://github.com/SethRobinson/FuneralQuest. More about the game: https://www.rtsoft.com/pages/funeral_quest.php

**This product includes software written by Seth A. Robinson ( www.rtsoft.com )**

The modern edition is developed and maintained by [Mark Laudenbach](https://github.com/laudenbachm) at [Sysop Network](https://github.com/SysopNetwork).

Created with Love <3 by Mark Laudenbach in Iowa, USA!

---

## 💖 Tips / Donations

If you enjoy Funeral Quest, tips are appreciated:

- **Cash App:** [$laudenbachm](https://cash.app/$laudenbachm)
- **Ko-fi:** [ko-fi.com/laudenbachm](https://ko-fi.com/laudenbachm)

---

## 📄 License

New code in this repository is under the **[MIT License](LICENSE)**. Material derived from the original game (game logic, text content and Akiko Robinson's artwork) remains under the **Proton SDK License**. The **sounds and music from the original Flash files are licensed only for use in Funeral Quest.** See [`THIRD_PARTY_NOTICES.MD`](THIRD_PARTY_NOTICES.MD).
