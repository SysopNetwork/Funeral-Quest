# Original Source Analysis

This is the reference analysis of Seth A. Robinson's original Funeral Quest server and client: how the system is built, how client and server talk, how data is stored, which assets exist and what problems the code has. Gameplay rules are in [`GAMEPLAY.MD`](GAMEPLAY.MD).

**Source examined (2026-11-25):**
- The upstream repository https://github.com/SethRobinson/FuneralQuest at commit `17dcdb4`. It has 5 commits and was cloned read-only to `REFERENCE/FuneralQuest/`.
- The original Flash authoring files and compiled movies (`OLD FLASH/`, kept outside the repository).

---

## 1. What the original contains

| Area | Contents | Size |
|---|---|---|
| `source/` | C++ / MFC Windows server (`fq.exe`), Visual Studio 2019 project | ≈ 21,500 lines across 67 game and UI source files, plus `shared/` libraries (script engine, CFL3 + zlib, SAPI speech) |
| `dist/script/` | Server-side game scripts in Seth's C-like scripting language (the same engine as *Teenage Lawnmower*) | 12 `.c` files, **UTF-16LE encoded** |
| `dist/*.txt` | Editable game text tables (events, risks, upsells, news, fortunes, ratings, karma, swear filter, bans) | 18 files |
| `dist/public/` | Web root served by the built-in HTTP server: the Flash client (`flash/welcome.swf` plus about 90 scene `.swf` files), HTML info pages, images | — |
| `dist/flash/` | Flash authoring sources (`.fla`, Flash 5/MX era, OLE compound binary) | 94 files |
| `dist/fqhelp/` | Server operator help, including `scripting.htm`, the script language reference | — |
| `docs/screenshots/` | 4 screenshots of the original | — |

### Local `OLD FLASH/` vs upstream

All 94 files in `OLD FLASH/` are **byte-identical** (MD5) to upstream `dist/flash/`. The one extra file is `stuff/battle_lose.swf`, a compiled movie that upstream already ships in `dist/public/flash/stuff/`. No unique material exists only locally.

---

## 2. Original architecture

```
 Browser (Flash 5/6 plugin)                    fq.exe (Windows, MFC, single process)
 ┌───────────────────────────┐   HTTP GET     ┌───────────────────────────────────────────┐
 │ welcome.swf  (UI shell)   │ ─────────────▶ │ httpa.c   home-built async HTTP server     │
 │  loadVariables(           │ request.xp?... │   ├─ static files from public/             │
 │   "request.xp?command&    │                │   └─ request_process()  (funeral.cpp)     │
 │    i_command=N&...")      │ ◀───────────── │        ├─ checklogon / logon / new         │
 │                           │  name=value&   │        └─ command → process_command()      │
 │ loads scene .swf by       │  name=value&   │             switch on i_command (≈45)      │
 │ st_url / st_url_bg        │                │ Game state: ALL in RAM                     │
 └───────────────────────────┘                │   p_play[]  player_struct array            │
                                              │   p_on[]    online sessions (per IP!)      │
                                              │   glo / sys config structs                 │
                                              │ Script engine (CScriptEngine) runs .c      │
                                              │ MFC dialogs = admin panel                  │
                                              │ Timer: maint at midnight, autosave, kicks  │
                                              └──────────────┬────────────────────────────┘
                                                             │ binary dumps
                                                  data/player.dat, config.dat, mail/<id>.dat,
                                                  data/news_day_N.txt, news_crime_day_N.txt
```

- **Single process, single thread.** The game loop runs on the MFC message loop through `WSAAsyncSelect`, so every handler runs to completion with no concurrency inside the process.
- **All state lives in memory.** It is saved as raw struct dumps on autosave (every 30 minutes by default), at maintenance and at shutdown. A crash loses up to 30 minutes of play.
- **The license / master server** (`server_connect.cpp`, `license_process.cpp`) is gutted. The DRM was removed and limits are hard-coded at 5,000 players and 500 online. An `advertise` option once registered the server with rtsoft.com's server directory: logon, description, game name, tournament state, day, port and IP. **That directory is the original form of an optional central server list, which this edition may add later.**
- **SAPI text-to-speech:** the server reads logons, yells and announcements aloud on the host PC. This is a Windows-only novelty and is not needed.

---

## 3. Client–server protocol

### 3.1 Transport

The client talks to the server with HTTP **GET** only; anything else gets a 501. The Flash client calls `loadVariables("request.xp?<verb>&k=v&...")`. Any path containing `request.xp?` is routed to the game, and everything else is served as a static file from `public/`, where `..` is rejected.

**Verbs:**
- `checklogon` returns the server banner, game info, "town full" text and news.
- `logon` takes `st_logon` and `st_password`.
- `new` takes `logon`, `name`, `f_name`, `password`, `password_v`, `b_male` and `email`.
- `command` takes `i_command` plus arguments.

Requests are limited to 10 parameters, each up to 2,000 characters.

There is **no session token**. The server finds the caller's session by **source IP address** (`online_global::find_online_guy`).

**Multiplayer is HTTP polling.** The client asks and the server answers; nothing is pushed. The chat screen polls `chat_update` every 2 s, and any other queued messages are drained the next time the main screen loads.

### 3.2 Response format

The response is a flat URL-encoded-style list, `name=value&name=value&`, with **no escaping of `&` or `=` inside values**. Text values contain "Seth-ANSI" color codes (§3.4), which `seth_ansi()` expands into Flash HTML font tags.

`i_sent` tells the client how to treat the response:

| `i_sent` | Meaning |
|---|---|
| `-1` | Error; show `g_st_error` and assume the connection died |
| `1` | Quit |
| `2` | Load movie: set the picture, text and buttons (most game scenes) |
| `3`, `4` | Stats / main |
| `5` | News screen |
| `9` | Rankings |
| `10` | Load object: switch the client to a different panel named by `st_object` (`m_main`, `i_map`, `i_bar`, `i_chat`, `i_generic`, `i_view`, `i_stats`…) |
| `14` | Add object overlay: popups such as `i_getname`, `i_get_text`, `i_message`, `i_namenext` |
| `16` | Callback: an acknowledgement with no screen change |
| `33` | Refresh the generic dialog in place |

### 3.3 Scene vocabulary (the variables a screen is built from)

The server effectively sends a **scene description** and the Flash client is a thin renderer. This is the key insight for the rebuild: the modern engine keeps the same scene model, as typed JSON (`ARCHITECTURE.MD` §2).

| Variable | Purpose |
|---|---|
| `st_main` | Main narrative text, with color codes |
| `st_url`, `st_url_bg` | Foreground picture and background `.swf` (for example `flash/people/m_adult_2.swf`, `flash/background/background_3.swf`) |
| `st_option_{a,0,1,2,3}` + `i_command_{…}` + `i_command_sub_{…}` | Up to **5 buttons**, each holding a label, a command id and an optional sub-command. In the server's `add_button` numbering, button 1 maps to slot `3`, 2 to `2`, 3 to `1`, 4 to `0` and 5 to `a` |
| `b_kill_buttons` | Fade out the main-menu buttons and show only the scene buttons |
| `st_generic_info`, `st_generic_status` | Location description panel and status line |
| `st_mood`, `st_class` | Customer mood label and income class during a sale |
| `b_show_stats`, `b_show_tags`, `b_show_battle` | Show the sale stats panel, the tag counters, and the battle HP meters (`i_hp_me`, `i_hp_him`, `i_hp_max_*`, `st_stats_me`, `st_stats_him`) |
| `i_turns`, `i_exp`, `i_sp`, `i_luck`, `i_money`, `i_coffin_wood`, `i_coffin_silver`, `i_coffin_gold` | Status bar values |
| `st_message`, `st_extra_text`, `i_return_command`, `i_return_command_sub` | Text-input and name-search popups and where their answer goes |
| `st_news`, `st_date`, `st_top_today`, `st_top_yesterday`, `i_yesterday` | Newspaper |
| `st_quote`, `i_his_id` | Mail reply context |

### 3.4 Seth-ANSI color codes

The backtick escape `` `x `` sets the color from a LORD-style table: `` `1 ``–`` `9 ``, `` `0 ``, `` `! ``, `` `@ ``, `` `# ``, `` `$ ``, `` `% ``, `` `^ ``, `` `& ``, `` `* ``, `` `w ``, `` `y `` and so on.

In practice the conventions are:
- `` `w `` (white) for names and emphasis.
- `` `$ `` / `` `y `` (yellow) for body text.
- `` `4 `` (red) for losses.
- `` `7 `` (headline) and `` `^ `` (story) in news.
- `` `5 ``, `` `6 `` and `` `8 `` in news sections.

Because these codes come from BBS door games, **they map directly to ANSI terminal colors**. That suits the planned BBS-door and terminal clients.

### 3.5 Scripted screens (coroutines)

Scripts build a packet with `AddCustom`/`AddButton` and call `SendPacketAndWait()`. The script then **suspends** until the player clicks, and resumes with `i_my_result` set to the button's value.

A session can have one active script, which is killed when the player returns home or to the map. Scripts started from the client (`c_request_script`) may only come from `script/public/`, and the README there warns that those scripts must do their own security checks.

---

## 4. Data storage

| File | Format | Contents |
|---|---|---|
| `data/player.dat` | Concatenated raw `player_struct` dumps with a version header in record 0 | All players. Deleted slots are reused by new players |
| `data/config.dat` | Raw `global_struct` | Game settings and state: game_age, top seller yesterday, 100 karma and 100 rating strings, server news |
| `config.dat` (system) | Raw `sys_struct` | Port, kick timers, IP check, max players, inactivity days, swear filter, license fields |
| `data/mail/<id>.dat` | Length-prefixed `struct_que` packets | Offline message queue per player (high importance only) |
| `data/news_day_N.txt`, `news_crime_day_N.txt` | Text with color codes | Newspaper per game day |
| `deeds.txt`, `log.txt`, `errorlog.txt`, `stats.txt` | Text | Winners list, logs, daily logon and hit counts |
| `public/pages/rankings.htm` | Generated HTML | Public rankings page, rebuilt every 15 minutes |

**Importing an existing `player.dat`** is possible but fragile, for these reasons:
- The struct layout depends on MSVC packing, a 32-bit pointer field (`p_on`), `bool` sizes, and `time_t`, which became 64-bit under VS2019 while 2001-era builds used 32-bit.
- Record 0 holds the version and size, which can tell layouts apart.
- Passwords are stored in plaintext, so an importer can hash them on the way in.

This is a possible future tool. It needs a real `player.dat` from a community server to test against.

---

## 5. Administrative functionality (the MFC GUI)

The original admin panel is a Windows GUI, mapped to the new web admin in [`ADMINISTRATION.MD`](ADMINISTRATION.MD):

- **Main window:** a live list of connected users (name, location, last activity), free memory, logons and hits today and total, the system log, *View / Clear Log*, *View / Clear Error Log*, *Stats*, and *Logon Channel 1/2* (which opens a local client).
- **Server setup:** port, autosave interval, kick timers (player and anonymous), debug logging, log to disk, logon sound, server speech, one player per IP per day, advertising to rtsoft, max players, max online, delete players with 0 BP at maintenance, days before an inactive player is deleted, and the swear filter.
- **Game settings:**
  - Economy and turns: turns per day, starting luck, HP and strength, game age, admin email, great trade bonus, and the top-player BP and luck bonuses.
  - Event odds: normal, risk and script events, plus the risk BP amount.
  - Daily limits: Yang's per day, visits per day, tags receivable per day, name change cost.
  - Tournament on/off and its length.
  - The logon message ("server news").
  - Buttons: **Force new day now** and **Completely reset the game**.
- **Player editor:** a list of players. Every field is editable: logon, password (visible in plaintext), name, parlor, email, turns, total and today's BP, tags, plots, luck, karma, day last logged on, Yang's sent, sex, active, IP-check bypass, HP, strength, psych, visits, police protection, tags received, and a custom-variable picker. Last and previous IP are shown. Online players can be kicked.
- **Text editors** for each `*.txt` table, karma and rating lists (with import/export), the ban list, the swear filter, today's news and crime news, plus **Reload text**.
- **Help:** the operator guide and the scripting reference.

---

## 6. Problems in the original that the rebuild must not inherit

Verified in source:

| Problem | Where | Impact |
|---|---|---|
| Sessions keyed by IP | `online_util.cpp` `find_online_guy` | Players behind one NAT take over each other's sessions; spoofing is trivial |
| Plaintext passwords, visible to the admin | `player_struct`, `check_name_and_password` | Credential exposure |
| Home-built HTTP server with fixed buffers (`strcpy`, `sprintf`, `char[2000]`) | `httpa.c`, `funeral_util.cpp` | The README itself warns it "could be hacked or exploited" |
| No escaping in the response format; raw HTML is built from player text | `command_announcement` (`[url]`), chat | XSS / injection |
| State only in RAM, autosave every 30 minutes | `maint.cpp` | Data loss on crash |
| Fixed-length C strings (30–50 characters) | `player_struct` | Silent truncation |
| Client-trusted flow, where a server-side "callback location" check is the only guard | `location_data.cpp` | Partial; the modern engine validates every action against server state |
| Script bugs (arson payment), out-of-bounds arrays (Yang's), display off-by-ones | See GAMEPLAY §14 | Small gameplay bugs |
| Case-inconsistent asset paths (`flash/ring/` vs `Ring/`) | `risks.txt` | Broken image on Linux |

---

## 7. Reusable assets

### 7.1 Inventory

- About **90 scene `.swf` files**: customer portraits (people), places and backgrounds, hearses, the mother (risk event), animals, stuff/props and music stings.
- **`welcome.swf`** (385 KB): the whole UI shell, including logon, new user, main desk, town map, newspaper, rankings, cafe, mail, popups and battle meters.
- **HTML pages** (`dist/public/pages/`): intro, rules, gameplay tips, credits, title images.

All 63 distinct `.swf` paths referenced by the server, scripts and data exist. The only problem is the one case mismatch (`flash/ring/ring.swf` → `flash/Ring/ring.swf`).

### 7.2 Licensing (from upstream `README.md` and `license.txt`)

| Asset class | License | What we must do |
|---|---|---|
| Seth's source code | **Proton SDK License** (XFree86 1.1-based, BSD-style) | 1. Retain the copyright notice, conditions and disclaimer in source redistributions. 2. End-user docs, or the software itself, must say "*This product includes software written by Seth A. Robinson ( www.rtsoft.com )*". 3. Don't use Seth's name to promote the project without his permission |
| Akiko Robinson's artwork (including the Flash vector art) | Proton SDK License | Credit Akiko Robinson |
| **Sounds and music inside the Flash files** | **Licensed only for Funeral Quest**, not covered by the Proton license | Usable here because this *is* Funeral Quest. They must not be repackaged or reused elsewhere. Keep them clearly marked |
| CFL3 (Jari Komppa), zlib | zlib | Not needed; the rebuild doesn't use them |
| Mersenne Twister and PRNG code (Lecky-Thompson) | Their own notices | Not reused |

The upstream credits are: **Seth A. Robinson** (programming, design), **Akiko Robinson** (art), **Greg Smith** (additional design). The game is © 2001 Robinson Technologies.

### 7.3 Prior art

**auzziejay/funeral-quest-web** (https://github.com/auzziejay/funeral-quest-web) is a PHP/cPanel reimplementation of the server. It keeps the original Flash client running through the Ruffle emulator. It is useful for cross-checking behavior. **Check its license before reusing anything from it.** This project replaces the Flash client entirely, so its approach is different.

---

## 8. What can be reused vs rewritten

| Reuse directly | Port faithfully (rewrite, same behavior) | Replace |
|---|---|---|
| All text tables (`*.txt`), imported as editable DB content | Game engine logic (≈ 9,300 non-blank, non-comment lines of C++ across the 40 game-logic files) | Home-built HTTP server, replaced by a standard framework |
| Artwork, after conversion from SWF/FLA (`ARCHITECTURE.MD` §3.4) | The 12 game scripts, ported to TypeScript scenes (`ARCHITECTURE.MD` §3.3) | IP-based sessions, replaced by token sessions |
| HTML info pages (rules, tips, credits), restyled | The message-queue semantics | Binary `.dat` files, replaced by MariaDB |
| Audio stings from the SWFs, within the FQ-only license | Daily maintenance and tournament rules | MFC GUI, replaced by the web admin panel |
| | The scene/button protocol concept, as JSON | SAPI speech and the license server, dropped |
