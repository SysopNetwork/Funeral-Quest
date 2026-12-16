// 26.11.25.1 09:41PM
/**
 * Initial schema - see DOCS/DATABASE.MD. Written as explicit MariaDB DDL for exact control of
 * types, collations and constraints. All timestamps are UTC DATETIME(3).
 */
import { type Kysely, sql } from 'kysely';

const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

const STATEMENTS: string[] = [
  // ── Players and sessions ───────────────────────────────────────────────────
  `CREATE TABLE players (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    logon_name VARCHAR(20) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    display_name VARCHAR(20) NOT NULL,
    parlor_name VARCHAR(20) NOT NULL,
    email VARCHAR(254) NOT NULL,
    is_male BOOLEAN NOT NULL,
    status ENUM('active','closed','banned') NOT NULL DEFAULT 'active',
    turns INT NOT NULL DEFAULT 0,
    bp_total INT NOT NULL DEFAULT 0,
    bp_today INT NOT NULL DEFAULT 0,
    luck TINYINT UNSIGNED NOT NULL DEFAULT 50,
    tags_wood INT NOT NULL DEFAULT 0,
    tags_silver INT NOT NULL DEFAULT 0,
    tags_gold INT NOT NULL DEFAULT 0,
    plots INT NOT NULL DEFAULT 0,
    psych INT NOT NULL DEFAULT 0,
    strength INT NOT NULL DEFAULT 3,
    hp INT NOT NULL DEFAULT 10,
    hp_max INT NOT NULL DEFAULT 10,
    vehicle_id TINYINT UNSIGNED NOT NULL DEFAULT 0,
    visits_today INT NOT NULL DEFAULT 0,
    yangs_sent_today INT NOT NULL DEFAULT 0,
    tags_received_today INT NOT NULL DEFAULT 0,
    police_protected BOOLEAN NOT NULL DEFAULT FALSE,
    kicked_out_of_yangs BOOLEAN NOT NULL DEFAULT FALSE,
    skip_ip_check BOOLEAN NOT NULL DEFAULT FALSE,
    last_game_day INT NOT NULL DEFAULT 0,
    money INT NOT NULL DEFAULT 500,
    karma INT NOT NULL DEFAULT 50,
    rating INT NOT NULL DEFAULT 40,
    last_ip VARBINARY(16) NULL,
    prev_ip VARBINARY(16) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    last_logon_at DATETIME(3) NULL,
    last_action_at DATETIME(3) NULL,
    UNIQUE KEY uq_players_logon (logon_name),
    UNIQUE KEY uq_players_display (display_name),
    KEY ix_players_rank (status, bp_total),
    CONSTRAINT ck_players_luck CHECK (luck BETWEEN 1 AND 100),
    CONSTRAINT ck_players_nonneg CHECK (turns >= 0 AND bp_total >= 0 AND bp_today >= 0
      AND tags_wood >= 0 AND tags_silver >= 0 AND tags_gold >= 0 AND plots >= 0)
  ) ${T}`,

  `CREATE TABLE player_custom (
    player_id INT UNSIGNED NOT NULL,
    slot SMALLINT UNSIGNED NOT NULL,
    value INT NOT NULL,
    PRIMARY KEY (player_id, slot),
    CONSTRAINT fk_custom_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE sessions (
    id_hash CHAR(64) NOT NULL PRIMARY KEY,
    player_id INT UNSIGNED NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    expires_at DATETIME(3) NOT NULL,
    ip VARBINARY(16) NULL,
    user_agent VARCHAR(255) NULL,
    KEY ix_sessions_player (player_id),
    KEY ix_sessions_expires (expires_at),
    CONSTRAINT fk_sessions_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE encounters (
    player_id INT UNSIGNED NOT NULL PRIMARY KEY,
    kind VARCHAR(32) NOT NULL,
    state JSON NOT NULL,
    offered_actions JSON NOT NULL,
    locked_target_id INT UNSIGNED NULL,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    KEY ix_encounters_target (locked_target_id),
    CONSTRAINT fk_encounters_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
  ) ${T}`,

  // ── World state and settings ───────────────────────────────────────────────
  `CREATE TABLE game_state (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY DEFAULT 1,
    game_age INT NOT NULL DEFAULT 0,
    last_maint_at DATETIME(3) NULL,
    top_yesterday_player_id INT UNSIGNED NULL,
    top_yesterday_name VARCHAR(20) NULL,
    top_yesterday_parlor VARCHAR(20) NULL,
    top_yesterday_bp INT NULL,
    tv_on BOOLEAN NOT NULL DEFAULT TRUE,
    server_id CHAR(36) NOT NULL,
    CONSTRAINT ck_game_state_single CHECK (id = 1)
  ) ${T}`,

  `CREATE TABLE settings (
    \`key\` VARCHAR(64) NOT NULL PRIMARY KEY,
    value JSON NOT NULL,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    updated_by INT UNSIGNED NULL
  ) ${T}`,

  // ── Communication ──────────────────────────────────────────────────────────
  `CREATE TABLE message_queue (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    player_id INT UNSIGNED NOT NULL,
    type VARCHAR(16) NOT NULL,
    importance ENUM('normal','high') NOT NULL,
    payload JSON NOT NULL,
    expires_game_day INT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    delivered_at DATETIME(3) NULL,
    KEY ix_queue_pending (player_id, delivered_at, id),
    CONSTRAINT fk_queue_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE mail (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    from_player_id INT UNSIGNED NULL,
    to_player_id INT UNSIGNED NOT NULL,
    body TEXT NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    read_at DATETIME(3) NULL,
    KEY ix_mail_to (to_player_id, created_at),
    CONSTRAINT fk_mail_from FOREIGN KEY (from_player_id) REFERENCES players(id) ON DELETE SET NULL,
    CONSTRAINT fk_mail_to FOREIGN KEY (to_player_id) REFERENCES players(id) ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE news_items (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    game_day INT NOT NULL,
    section ENUM('front','crime') NOT NULL,
    body TEXT NOT NULL,
    author_player_id INT UNSIGNED NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_news_day (game_day, section, id)
  ) ${T}`,

  `CREATE TABLE chat_log (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    player_id INT UNSIGNED NULL,
    kind ENUM('say','me','yell','system','tv') NOT NULL,
    body TEXT NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_chat_created (created_at)
  ) ${T}`,

  `CREATE TABLE deeds (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    game_day INT NOT NULL,
    player_id INT UNSIGNED NULL,
    text VARCHAR(500) NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ${T}`,

  // ── Content (seeded verbatim from the original *.txt tables) ───────────────
  `CREATE TABLE content_events (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    bp_min INT NOT NULL, bp_max INT NOT NULL,
    message TEXT NOT NULL, picture VARCHAR(128) NULL,
    bp_lo INT NOT NULL DEFAULT 0, bp_hi INT NOT NULL DEFAULT 0,
    luck_lo INT NOT NULL DEFAULT 0, luck_hi INT NOT NULL DEFAULT 0,
    turns_lo INT NOT NULL DEFAULT 0, turns_hi INT NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT TRUE
  ) ${T}`,

  `CREATE TABLE content_risks (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    start_message TEXT NOT NULL, start_picture VARCHAR(128) NULL, start_background VARCHAR(128) NULL,
    accept_label VARCHAR(40) NOT NULL, risk_label VARCHAR(40) NOT NULL,
    accept_message TEXT NOT NULL, accept_picture VARCHAR(128) NULL, accept_background VARCHAR(128) NULL,
    success_message TEXT NOT NULL, success_picture VARCHAR(128) NULL, success_background VARCHAR(128) NULL,
    fail_message TEXT NOT NULL, fail_picture VARCHAR(128) NULL, fail_background VARCHAR(128) NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE
  ) ${T}`,

  `CREATE TABLE content_soft_sell (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    article VARCHAR(16) NOT NULL, name VARCHAR(80) NOT NULL, price INT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE
  ) ${T}`,

  `CREATE TABLE content_hard_sell (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    sort_order INT NOT NULL,
    article VARCHAR(16) NOT NULL, name VARCHAR(80) NOT NULL, price INT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    KEY ix_hard_sell_order (sort_order)
  ) ${T}`,

  `CREATE TABLE content_news_blurbs (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    day_min INT NOT NULL, day_max INT NOT NULL,
    title VARCHAR(200) NOT NULL, message TEXT NOT NULL,
    give_random TEXT NULL, add_log TEXT NULL, picture VARCHAR(128) NULL,
    bp_lo INT NOT NULL DEFAULT 0, bp_hi INT NOT NULL DEFAULT 0,
    luck_lo INT NOT NULL DEFAULT 0, luck_hi INT NOT NULL DEFAULT 0,
    turns_lo INT NOT NULL DEFAULT 0, turns_hi INT NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT TRUE
  ) ${T}`,

  `CREATE TABLE content_fortunes (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    kind ENUM('cursed','nice') NOT NULL,
    bp_min INT NOT NULL, bp_max INT NOT NULL,
    message VARCHAR(500) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE
  ) ${T}`,

  `CREATE TABLE content_no_customer (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    bp_min INT NOT NULL, bp_max INT NOT NULL,
    message VARCHAR(500) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE
  ) ${T}`,

  `CREATE TABLE content_ratings (rank_pct TINYINT UNSIGNED NOT NULL PRIMARY KEY, text VARCHAR(200) NOT NULL) ${T}`,
  `CREATE TABLE content_karma (level TINYINT UNSIGNED NOT NULL PRIMARY KEY, text VARCHAR(200) NOT NULL) ${T}`,

  `CREATE TABLE content_vehicles (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    name VARCHAR(60) NOT NULL, price_gold INT NOT NULL, bonus_turns INT NOT NULL,
    description TEXT NOT NULL, asset_id VARCHAR(128) NULL
  ) ${T}`,

  `CREATE TABLE content_swear_words (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    bad VARCHAR(80) NOT NULL, good VARCHAR(80) NOT NULL
  ) ${T}`,

  // ── Moderation and administration ──────────────────────────────────────────
  `CREATE TABLE bans (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    kind ENUM('ip','cidr','account') NOT NULL,
    value VARCHAR(64) NOT NULL,
    comment VARCHAR(255) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    expires_at DATETIME(3) NULL
  ) ${T}`,

  `CREATE TABLE admin_users (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(40) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('owner','admin','moderator') NOT NULL,
    totp_secret VARCHAR(64) NULL,
    disabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uq_admin_username (username)
  ) ${T}`,

  `CREATE TABLE admin_sessions (
    id_hash CHAR(64) NOT NULL PRIMARY KEY,
    admin_id INT UNSIGNED NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    expires_at DATETIME(3) NOT NULL,
    ip VARBINARY(16) NULL,
    user_agent VARCHAR(255) NULL,
    KEY ix_admin_sessions_admin (admin_id),
    CONSTRAINT fk_admin_sessions_admin FOREIGN KEY (admin_id) REFERENCES admin_users(id) ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE admin_audit_log (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    admin_id INT UNSIGNED NULL,
    action VARCHAR(64) NOT NULL,
    target_type VARCHAR(32) NULL,
    target_id VARCHAR(64) NULL,
    before_value JSON NULL,
    after_value JSON NULL,
    ip VARBINARY(16) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_audit_created (created_at)
  ) ${T}`,

  `CREATE TABLE server_log (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    level ENUM('debug','info','warn','error') NOT NULL,
    event VARCHAR(64) NOT NULL,
    details JSON NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_server_log_created (created_at)
  ) ${T}`,

  `CREATE TABLE daily_stats (
    game_day INT NOT NULL PRIMARY KEY,
    logons INT NOT NULL DEFAULT 0,
    unique_players INT NOT NULL DEFAULT 0,
    actions INT NOT NULL DEFAULT 0,
    new_players INT NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ${T}`,
];

/** Drop order is the reverse of creation (foreign keys). */
const TABLES = [
  'daily_stats', 'server_log', 'admin_audit_log', 'admin_sessions', 'admin_users', 'bans',
  'content_swear_words', 'content_vehicles', 'content_karma', 'content_ratings', 'content_no_customer',
  'content_fortunes', 'content_news_blurbs', 'content_hard_sell', 'content_soft_sell', 'content_risks',
  'content_events', 'deeds', 'chat_log', 'news_items', 'mail', 'message_queue', 'settings', 'game_state',
  'encounters', 'sessions', 'player_custom', 'players',
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function up(db: Kysely<any>): Promise<void> {
  for (const stmt of STATEMENTS) await sql.raw(stmt).execute(db);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function down(db: Kysely<any>): Promise<void> {
  for (const t of TABLES) await sql.raw(`DROP TABLE IF EXISTS ${t}`).execute(db);
}

export const TABLE_COUNT = TABLES.length;
export const STATEMENT_COUNT = STATEMENTS.length;
