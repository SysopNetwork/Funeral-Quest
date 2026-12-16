# Database Design

> **Status:** Implemented as migration `0001_initial` (`SRC/database/migrations/`). Every table maps to state the original kept in `player.dat`, `config.dat`, `mail/*.dat`, `news_day_*.txt` or the text tables; see `ORIGINAL_ANALYSIS.MD` §4.

The database is MariaDB 10.11+ with InnoDB and `utf8mb4`. All timestamps are UTC `DATETIME(3)`. The "game day" is an integer counter (`game_age`), as in the original.

## 1. Players and sessions

**`players`.** Replaces `player_struct`. IDs auto-increment and are **never reused**; the original reused deleted slots.

| Column | Type | Original field / notes |
|---|---|---|
| `id` | INT UNSIGNED PK | `i_index` |
| `logon_name` | VARCHAR(20) UNIQUE (case-insensitive collation) | `st_logon` |
| `password_hash` | VARCHAR(255) | replaces plaintext `st_password` (Argon2id) |
| `display_name` | VARCHAR(20) UNIQUE (case-insensitive collation) | `st_name` |
| `parlor_name` | VARCHAR(20) | `st_funeral_name` |
| `email` | VARCHAR(254) | `st_email` (the original allowed 45) |
| `is_male` | BOOL | `b_male` (drives pronoun text) |
| `status` | ENUM('active','closed','banned') | `b_active`; closed = "left town" |
| `turns` | INT | `i_turns` |
| `bp_total` | INT | `i_exp`, used for ranking (indexed) |
| `bp_today` | INT | `i_sp` |
| `luck` | TINYINT | `i_luck` (1–100) |
| `tags_wood` / `tags_silver` / `tags_gold` | INT | `a_coffins[0..2]` |
| `plots` | INT | `i_plots` |
| `psych` / `strength` / `hp` / `hp_max` | INT | combat and psych stats |
| `vehicle_id` | TINYINT | `i_transportation_type` |
| `visits_today` | INT | `i_player_fights` |
| `yangs_sent_today` / `tags_received_today` | INT | daily limits |
| `police_protected` / `kicked_out_of_yangs` | BOOL | |
| `skip_ip_check` | BOOL | `b_always` |
| `last_game_day` | INT | `i_day_last_logged_on` |
| `money`, `karma`, `rating` | INT | vestigial in the original; kept so imports are lossless |
| `last_ip`, `prev_ip` | VARBINARY(16) | IPv4 and IPv6 (the original was IPv4 only) |
| `created_at`, `last_logon_at`, `last_action_at` | DATETIME(3) | |

**`player_custom`** `(player_id, slot, value)`, PK `(player_id, slot)`. This replaces the `a_custom[200]` script variables. The known slots are 0 fire alarm, 1 safe, 2 padlock, 3 lockpicks and 4 padlock strength. The table keeps the original's open-ended slot model for ported scripts and future content.

**`sessions`** `(id_hash PK, player_id, created_at, last_seen_at, expires_at, ip, user_agent)`. **`admin_sessions`** has the same shape and lives separately.

**`encounters`** `(player_id PK, kind, state JSON, offered_actions JSON, locked_target_id NULL, updated_at)`. It holds the active customer, the risk event, the break-in or battle, and the button tokens on offer. Writing it through to disk means a restart or disconnect can resolve the encounter exactly as the original does on a disconnect: a negotiation is auto-completed, and a battle is abandoned with no penalty (`GAMEPLAY.MD` §9.3, §14 D10). `locked_target_id` implements the original's "someone is poking around your parlor" lock and is indexed.

## 2. World state and settings

- **`game_state`** (one row): `game_age`, `last_maint_at`, `top_yesterday_player_id`, `top_yesterday_name`, `top_yesterday_parlor`, `top_yesterday_bp`, `tv_on`, `server_id` (UUID, for future federation).
- **`settings`** `(key PK, value JSON, updated_at, updated_by)`. It holds every original `glo` and `sys` option plus the prices from the ported scripts: turns per day, odds, bonuses, limits, tournament, the logon message, kick minutes, max players and online, inactivity days, IP check, swear filter, name change cost, arson and security prices, and the game timezone. Settings are typed and validated by a schema in `SRC/config`.

## 3. Communication

- **`message_queue`** `(id, player_id, seq, type, importance, payload JSON, expires_game_day NULL, created_at, delivered_at NULL)`. This is the original `class_que`, with types text, var_mod, picture, button, mail and log. High-importance rows persist until delivered. Normal rows (chat) are not stored for offline players, which matches the original.
- **`mail`** `(id, from_player_id, to_player_id, body, created_at, read_at)`. This is the letter archive behind the mail queue entries and lets admins handle abuse.
- **`news_items`** `(id, game_day, section ENUM('front','crime'), body, author_player_id NULL, created_at)`, indexed `(game_day, section)`. It replaces `news_day_N.txt`. Old papers are a query on this table.
- **`chat_log`** `(id, player_id, kind ENUM('say','me','yell','system','tv'), body, created_at)`. It is optional, kept a short while for moderation, and is new.
- **`deeds`** `(id, game_day, player_id, text, created_at)`. This is the Book of Deeds (tournament winners).

## 4. Content tables (seeded from the original `*.txt`, editable in the admin)

| Table | Seed source |
|---|---|
| `content_events` `(id, bp_min, bp_max, message, picture, bp_lo, bp_hi, luck_lo, luck_hi, turns_lo, turns_hi, enabled)` | `events.txt` |
| `content_risks` (start, accept, risk, success and fail text, with URLs and backgrounds) | `risks.txt` |
| `content_soft_sell` `(id, article, name, price)` | `soft_sell.txt` |
| `content_hard_sell` `(id, sort_order, article, name, price)`, where **the order matters** | `hard_sell.txt` |
| `content_news_blurbs` `(id, day_min, day_max, title, message, give_random, bp/luck/turns ranges, add_log)` | `news_blurbs.txt` |
| `content_fortunes` `(id, kind ENUM('cursed','nice'), bp_min, bp_max, message)` | `yangs.txt`, `yangs_nice.txt` |
| `content_no_customer` | `no_customers.txt` (unused by default; kept for fidelity) |
| `content_ratings` `(rank_pct PK, text)` and `content_karma` `(level PK, text)` | `ratings.txt`, `karma.txt` |
| `content_vehicles` `(id, name, price_gold, bonus_turns, description, asset_id)` | `transportation.cpp` (hard-coded in the original) |
| `content_swear_words` `(bad, good)` | `swear_words.txt` |

The seed files keep the original wording verbatim, including the original's adult humor. Changing content is the operator's job in the admin panel, not the import's.

## 5. Moderation and administration

- **`bans`** `(id, kind ENUM('ip','cidr','account'), value, comment, created_by, created_at, expires_at NULL)`. This replaces `ban.txt`.
- **`admin_users`** `(id, username UNIQUE, password_hash, role ENUM('owner','admin','moderator'), totp_secret NULL, totp_enabled, totp_last_step NULL, recovery_codes JSON NULL, created_at, disabled)`. `totp_secret` is the authenticator secret encrypted with AES-256-GCM under a key derived from `FQ_SESSION_SECRET` (a secret with `totp_enabled = FALSE` is an unconfirmed set-up). `totp_last_step` is the last 30-second step a code was accepted for, so each code works once. `recovery_codes` holds SHA-256 hashes of the unused recovery codes.
- **`admin_audit_log`** `(id, admin_id, admin_name, action, target_type, target_id, before JSON, after JSON, ip, created_at)`. **Every** admin write is recorded here. `admin_name` is the admin's username when the row was written, so the log still names them after their account is deleted.
- **`server_log`** `(id, level, event, details JSON, created_at)`. It covers gameplay-significant events, the modern form of `log.txt`: logons, big sales, maintenance results. Request logs go to pino files instead.
- **`daily_stats`** `(game_day PK, logons, unique_players, actions, new_players, created_at)`. This replaces `stats.txt`.

## 6. Future federation (create the tables when the feature is built)

- **`outbox`** `(id, topic, payload JSON, created_at, sent_at NULL, attempts)`.
- **`peers`** `(server_id PK, name, base_url, public_key, trusted, last_seen_at)`.

## 7. Integrity and transactions

- Any action that changes two players locks both `players` rows (`SELECT … FOR UPDATE`) in ascending-id order inside one transaction: theft, battle, `/give`, Yang's delivery, a walk-out bonus, arson.
- Daily maintenance runs as one transaction per phase, and `game_state.last_maint_at` makes it idempotent and resumable.
- The `CHECK` constraints mirror the clamps in the original: luck 1–100; BP, turns and tags ≥ 0. The exception is arson's negative-gold bug, which is fixed (`GAMEPLAY.MD` §14 D4).

## 8. Backups

Run a nightly `mariadb-dump --single-transaction` from a cron job (or your host's backup tool), and keep 14 days. Run a dump before every migration and every release. See `DEPLOYMENT.MD`.
