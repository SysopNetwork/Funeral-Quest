# Administration

> **Status:** The first part is built: login, roles, the audit log, the dashboard (with "run maintenance now"), the player editor (stats, password, kick, close, ban, reopen), every game and server setting, news, the chat log, admin accounts, optional two-factor login for admins, and deleting players and admins. Still to come: content editors, bans by IP, server and error logs, daily stats, game reset with backup, and an optional IP allow-list. This page maps every feature of the original MFC server GUI (`ORIGINAL_ANALYSIS.MD` §5) to the web admin panel.

## Getting started

1. Create the first owner account on the server. There is no default admin password:
   - From the compiled build: `npm run db:admin-create -- <username>` (role defaults to `owner`; add `admin` or `moderator` for others).
   - From source: `npm run admin:create -- <username>`.
   The password is asked for twice with typing hidden (or read from the first line of standard input when piped). It must be 8 to 128 characters.
2. Open `https://<your server>/admin/` (or your `FQ_ADMIN_PATH`) and log in.
3. Add more admins under **Admins** (owners only).

Admin sessions end after 30 idle minutes and always after 12 hours. Changing an admin's password or disabling them ends their sessions at once.

### What each role can do (enforced by the server)

| Permission | Moderator | Admin | Owner |
|---|:-:|:-:|:-:|
| Dashboard, players, settings, news and chat (view) | ✓ | ✓ | ✓ |
| Audit log | ✓ | ✓ | ✓ |
| Kick, close, ban and reopen players | ✓ | ✓ | ✓ |
| Delete news items and chat lines | ✓ | ✓ | ✓ |
| Edit player stats and set player passwords | | ✓ | ✓ |
| Delete players | | | ✓ |
| Post news | | ✓ | ✓ |
| Change game settings | | ✓ | ✓ |
| Run maintenance now | | ✓ | ✓ |
| Change server settings (name, logon message, limits, rules) | | | ✓ |
| Manage admin accounts (create, change, delete, reset two-factor) | | | ✓ |
| Two-factor login for their own account | ✓ | ✓ | ✓ |

There must always be at least one active owner; the panel refuses to demote, disable or delete the last one.

### Two-factor login

Any admin can turn it on under **My account → Two-factor login**. It works with any authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy and similar):

1. Enter your password, then scan the QR code (or type the key shown under it).
2. Type the 6-digit code the app shows. Two-factor is now on, and your other admin sessions are logged out.
3. **Save the 10 recovery codes** shown once. Each logs you in once if you lose your phone. You can make a new set later (the old ones stop working).

From then on, logging in asks for the password and then a code. Each code works once, and wrong codes count toward the same pause as wrong passwords. Turning it off needs your password and a code.

**Lost phone and recovery codes:** another owner can press **Reset 2FA** on the Admins page. If you are the only owner, run this on the server: `npm run db:admin-2fa-reset -- <username>`.

**Note:** two-factor secrets are encrypted with `FQ_SESSION_SECRET`. Changing that value makes every admin's authenticator codes stop working (recovery codes still work), so reset and set up two-factor again afterwards.

### Deleting players and admins

- **Players** (owners only): open the player and use **Delete this player** at the bottom, typing their logon name to confirm. This removes their account, parlor, stats, script variables, queued messages and the mail sent to them. News stories and chat lines stay, without the link to the player, and the audit log keeps who they were. It is refused while another player is inside their parlor. To stop someone playing but keep the record, close or ban the account instead. In the original server, "deleted" meant an inactive slot that a new player could reuse; that is **Close** here.
- **Admins** (owners only): **Delete…** on the Admins page, typing their username to confirm. You can't delete yourself or the last active owner. Their sessions end at once, and the audit log keeps their name on everything they did. To lock someone out but keep the account, disable it instead.

## Access and security

- The admin panel is served at `/admin`; the path is configurable. It has its own login and its own session cookie, separate from player accounts.
- Roles are enforced **server-side** on every endpoint:

| Role | Can |
|---|---|
| **Owner** | Everything, including managing admin accounts, resetting the game and editing server settings |
| **Admin** | Game settings, player editing, content, force new day, moderation |
| **Moderator** | View players and logs; kick, ban, close accounts; delete news and chat |

- Optional TOTP second factor per admin (see "Two-factor login" above). An optional IP allow-list is still to come.
- **The audit log** records actor, action, target, before/after values, IP and time for every change.
- The first owner account is created from the command line (`npm run admin:create`). It is never seeded with a default password.

## Feature mapping

| Original (MFC GUI) | Web admin | Notes |
|---|---|---|
| Live connected-user list (name, location, last ping) | **Dashboard → Online now** | Live over the admin WebSocket |
| Logons and hits, today and total; free memory | **Dashboard → Stats** | Plus DB health, uptime, last maintenance, version |
| System log, View/Clear Log, Error log | **Logs** (server log, error log, audit log) | Logs are kept with rotation, not cleared by hand; old entries can be purged |
| Stats (`stats.txt`) | **Stats → Daily** chart | |
| Logon Channel 1/2 (open a local client) | — | The admin just opens the game URL |
| **Server setup:** port, autosave, kick timers, debug log, log to disk, logon sound, server speech, one player per IP per day, advertise on rtsoft, max players, max online, delete 0-BP players at maint, inactivity days, swear filter | **Settings → Server** | Port and logging come from `.env` (deployment config). The sound, speech and rtsoft options are **dropped** (they were Windows and DRM features). Advertising returns with federation (§7 of the requirements). Everything else is kept |
| **Game settings:** turns per day, starting luck/HP/strength, game age, admin email, trade bonus, top-player BP/luck bonus, risk/normal/script event odds, risk BP, Yang's per day, visits per day, tags receivable per day, name change cost, tournament on/days, logon message | **Settings → Game** | Kept one for one. New in this group: the prices from the scripts (arson, padlock, smoke detector, safe, lockpick), hearse prices and bonuses (hard-coded in the original), and the game timezone |
| Force new day now | **Game → Run maintenance now** | Confirmation dialog; audited |
| Completely reset the game | **Game → Reset** | Owner only; type-to-confirm; automatic backup first |
| **Player editor**: every stat, logon/password/name/parlor/email, active, IP bypass, police, custom vars; last/old IP | **Players → Edit** | Passwords are **never shown**; an admin sets a new one instead. The custom vars become named fields (padlock, safe and so on) with a raw-slot view |
| Kick player | **Players → Kick** | Ends the session and resolves the active encounter the way a disconnect does (a sale auto-completes; a battle is abandoned) |
| Text editors for each `*.txt`, karma/rating import/export, Reload text | **Content** (one editor per table, with import/export in the original text format) | Changes apply immediately; no reload step |
| Ban list (IP prefix) | **Moderation → Bans** | Adds CIDR, account bans and expiry |
| Swear filter list | **Moderation → Word filter** | |
| Today's news / crime news editor | **News** | Delete or edit items; post official announcements |
| Help / scripting docs | **Help** | Links to the operator docs |

## New in the modern admin (not in the original)

- Account recovery and forced password reset; email is optional and depends on the server configuring SMTP.
- A chat log viewer for moderation.
- A backup status display and a "download a backup now" button for the owner.
- A read-only view of the active encounter, so admins can see when someone is stuck mid-sale.
