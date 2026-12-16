# API

> **Status:** The player endpoints below are implemented (`SRC/server/routes/game-routes.ts`) except `/api/server` and the polling fallback `/api/events`. `/ws` is live: the server sends `{type: 'chat' | 'broadcast' | 'notice', text: RichText}` or `{type: 'reconnect'}`, and the client sends `{type: 'say', text}` for cafe chat. The admin endpoints are design only. Types live in `SRC/shared/protocol.ts`. The final schemas will live in `SRC/shared/protocol.ts` and be validated by Fastify.

All endpoints return JSON. State-changing requests require the session cookie **and** the `X-CSRF-Token` header. Player text is always plain text, and color codes are delivered as `RichText` tokens.

## Public (no session)

| Method | Path | Purpose | Original equivalent |
|---|---|---|---|
| GET | `/api/server` | Server banner, game info (day, tournament status, players online / total), logon message, whether sign-ups are open | `checklogon` |
| GET | `/api/rankings` | Public rankings | `rankings.htm` |
| POST | `/api/auth/register` | `{logonName, displayName, parlorName, password, email, sex}`, validated as in `GAMEPLAY.MD` §2 | `new` |
| POST | `/api/auth/login` | `{logonName, password}` | `logon` |

The game server also serves the browser client at `/` (its bundle under `/app/`) and the converted art under `/assets/` (`/assets/manifest.json` maps original Flash paths to files).

## Player (session)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/logout` | End the session; broadcasts "X logged off" (`c_request_quit`) |
| GET | `/api/scene` | The current scene, which lets the client resume after a reload |
| POST | `/api/action` | `{token, text?, playerId?}` → next `Scene`. This one endpoint covers every game action (see `DOCS/ARCHITECTURE.MD` §3.2) |
| POST | `/api/home` | The in-game logo: back to the desk, only when the current scene has `home: true` (it offers a button to the desk or town map, no popup is open, not inside a rival's parlor); otherwise the same scene comes back unchanged |
| GET | `/api/players/search?q=&after=` | Partial-name search for mail, Yang's, visits and arson (`getname` / `getnext`) |
| GET | `/api/events?since=` | Polling fallback for push events |
| WS | `/ws` | Push channel: `chat`, `tv`, `broadcast`, `notice`, `reconnect` events. Client → server sends `chat.say` |

### `Scene` (summary)

```jsonc
{
  "kind": "scene",                       // scene | news | rankings | chat | stats | map | popup
  "text": [{"c":"w","t":"Woman: "},{"c":"$","t":"\"Please, I need a funeral…\""}],
  "picture": "people/f_adult_2", "background": "background/background_3",
  "buttons": [{"label":"Soft Sell","token":"b7…"}, {"label":"Done","token":"c1…"}],
  "status": {"turns":14,"bpToday":12,"bpTotal":340,"luck":52,"tags":{"wood":3,"silver":1,"gold":0}},
  "panels": {"mood":"Dazed","class":"rich"},
  "input": null
}
```

## Admin (separate session, `<FQ_ADMIN_PATH>/api/*`, default `/admin/api/*`)

The admin API has its own login and cookie (`fq_admin`, HttpOnly, `SameSite=Strict`, scoped to the admin path). Every write needs the `X-CSRF-Token` header returned by login or `GET /session`. Roles are checked on the server for every call (see `ADMINISTRATION.MD`), and every change is recorded in `admin_audit_log` with the admin, the IP and the before and after values. Passwords and password hashes are never returned or logged.

| Method | Path | Purpose | Minimum role |
|---|---|---|---|
| POST | `/login` | `{username, password}` → session, permissions, CSRF token. With two-factor on it returns `{admin: null, needs2fa: true, ticket}` instead (no session yet). 5 attempts a minute; failures are audited | — |
| POST | `/login/2fa` | `{ticket, code}`: the ticket from `/login` (valid 5 minutes) plus a 6-digit authenticator code or a recovery code → session. Wrong codes are audited and count toward the same per-name pause as wrong passwords. 5 a minute | — |
| POST | `/logout` | End the session | any |
| GET | `/session` | Who is logged in (or `{admin: null}`) | — |
| POST | `/me/password` | Change your own password: `{current, password}`. Needs the current one (a wrong one is audited); ends your other admin sessions and keeps this one. Rate-limited to 5 a minute | any |
| GET | `/me/2fa` | Your two-factor state: `{enabled, pending, recoveryCodesLeft}` | any |
| POST | `/me/2fa/setup` | `{password}` → `{secret, uri, qrSvg}`: a new authenticator secret (not on until confirmed) | any |
| POST | `/me/2fa/enable` | `{code}`: confirm with a code from the app → `{recoveryCodes}` (10, shown once). Ends your other sessions | any |
| POST | `/me/2fa/disable` | `{password, code}`: turn two-factor off (an authenticator or recovery code) | any |
| POST | `/me/2fa/recovery-codes` | `{code}` → a new set of `{recoveryCodes}`; the old ones stop working | any |
| GET | `/status` | Dashboard: game day, last maintenance, online players, counts, DB health | moderator |
| GET | `/players?q=&status=&page=` | Search by name, logon, parlor or email; 50 a page | moderator |
| GET | `/players/:id` | Every stat, IPs, script variables and the active encounter (read-only) | moderator |
| PATCH | `/players/:id` | Edit any of the original editor's fields (validated; names stay unique) | admin |
| POST | `/players/:id/kick` | End sessions; an unfinished sale completes, as on disconnect | moderator |
| POST | `/players/:id/close`, `/ban`, `/reopen` | Change account status (closing or banning also kicks) | moderator |
| POST | `/players/:id/password` | `{password}`: set a new password and end their sessions | admin |
| POST | `/players/:id/delete` | `{confirm}` (their logon name, exactly): delete the player for good. Refused (409) while another player is inside their parlor | owner |
| GET / PATCH | `/settings` | Every operator setting with its definition; PATCH validates each value and the cross-field rules | view: moderator; game settings: admin; `server.*`: owner |
| POST | `/game/maintenance` | Run daily maintenance now (the original's "force new day") | admin |
| GET | `/news?day=` | A day's news items (default today) | moderator |
| POST | `/news` | `{section, body}`: post to today's paper | admin |
| DELETE | `/news/:id` | Remove an item | moderator |
| GET | `/chat?before=` | Cafe chat log, newest first, 100 at a time | moderator |
| DELETE | `/chat/:id` | Remove a chat line | moderator |
| GET | `/audit?before=` | Audit log, newest first, 100 at a time | moderator |
| GET / POST | `/admins` | List or create admin accounts | owner |
| PATCH | `/admins/:id` | Change role, disable or enable, set password (ends their sessions). The last active owner cannot be demoted or disabled | owner |
| POST | `/admins/:id/reset-2fa` | Turn off another admin's two-factor login (lost phone); ends their sessions | owner |
| POST | `/admins/:id/delete` | `{confirm}` (their username, exactly): delete another admin account. Not yourself, never the last active owner; the audit log keeps their name | owner |

Still to come: content tables, bans, server and error logs, daily stats, game reset.

## Errors

Errors use the shape `{ "error": { "code": "TURNS_EXHAUSTED" | "INVALID_ACTION" | "RATE_LIMITED" | …, "message": "player-safe text" } }`, with the matching HTTP status. The response never includes stack traces, SQL or internal IDs beyond what the player already sees.
