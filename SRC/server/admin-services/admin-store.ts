// 26.12.15.3 06:48PM
/**
 * Storage port for the admin panel. Kept apart from the game's GameStore: the admin component
 * is logically isolated (its own users, sessions and audit log) and reaches game state only
 * through this port and the Game API. Implementations: MariaDB (sql-admin-store.ts) and
 * in-memory (TESTS/support/memory-admin-store.ts).
 */
import type { Player } from '../engine/model.js';

export type AdminRole = 'owner' | 'admin' | 'moderator';
export const ADMIN_ROLES: readonly AdminRole[] = ['owner', 'admin', 'moderator'];

export interface AdminUser {
  id: number;
  username: string;
  role: AdminRole;
  disabled: boolean;
  /** Two-factor login is on (a confirmed authenticator app). */
  twoFactor: boolean;
  createdAt: Date;
}

/** An admin's two-factor state, for the login and set-up code only; never sent to a browser. */
export interface AdminTotp {
  /** Encrypted secret (security/totp.ts), or null when two-factor was never set up. */
  secretEnc: string | null;
  /** False with a secret present: set-up started but not yet confirmed with a code. */
  enabled: boolean;
  lastStep: number | null;
  /** SHA-256 hashes of the unused recovery codes. */
  recoveryHashes: string[];
}

/** What is kept of a deleted player for the audit log. */
export interface DeletedPlayer {
  id: number; logonName: string; displayName: string; parlorName: string; email: string; status: Player['status'];
  bpTotal: number; createdAt: Date | null;
}

export interface AdminSessionRecord {
  idHash: string;
  adminId: number;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
}

export interface AuditInput {
  adminId: number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | number | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

export interface AuditEntry {
  id: number;
  adminId: number | null;
  adminName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: Date;
}

export interface PlayerListRow {
  id: number;
  logonName: string;
  displayName: string;
  parlorName: string;
  email: string;
  status: Player['status'];
  bpTotal: number;
  bpToday: number;
  turns: number;
  online: boolean;
  createdAt: Date;
  lastLogonAt: Date | null;
}

export interface PlayerDetail {
  player: Omit<Player, 'passwordHash'>;
  online: boolean;
  createdAt: Date;
  lastLogonAt: Date | null;
  lastActionAt: Date | null;
  lastIp: string | null;
  prevIp: string | null;
  custom: Record<number, number>;
  /** The active encounter, read-only: where the player is stuck, if anywhere. */
  encounter: { screen: string; location: string | null; lockedTargetId: number | null } | null;
}

export interface NewsRow { id: number; gameDay: number; section: 'front' | 'crime'; body: string; authorName: string | null; createdAt: Date }
export interface ChatRow { id: number; playerName: string | null; kind: string; body: string; createdAt: Date }

export interface DashboardStats {
  players: { active: number; closed: number; banned: number };
  newPlayersToday: number;
  playedToday: number;
  sessions: number;
}

/** What updatePlayer's callback may return: the edited player, or a reason to refuse. */
export type PlayerMutation = (p: Player) => Player | { error: string };

export interface AdminStore {
  dbOk(): Promise<boolean>;

  countAdmins(): Promise<number>;
  createAdmin(username: string, passwordHash: string, role: AdminRole): Promise<AdminUser>;
  findAdminForLogin(username: string): Promise<(AdminUser & { passwordHash: string }) | null>;
  getAdmin(id: number): Promise<AdminUser | null>;
  listAdmins(): Promise<AdminUser[]>;
  updateAdmin(id: number, patch: { role?: AdminRole; disabled?: boolean; passwordHash?: string }): Promise<void>;
  /** Deletes the admin and their sessions. Audit rows keep their name. False if there was no such admin. */
  deleteAdmin(id: number): Promise<boolean>;

  getAdminTotp(id: number): Promise<AdminTotp | null>;
  /** Sets the given two-factor fields. `secretEnc: null` with `enabled: false` turns two-factor off. */
  setAdminTotp(id: number, patch: Partial<AdminTotp>): Promise<void>;
  /**
   * Records that a code for `step` was used, only if `step` is newer than the last one used.
   * False when it is not (a replay), atomically, so two requests can't both spend one code.
   */
  useTotpStep(id: number, step: number): Promise<boolean>;
  /** Removes one recovery code by hash, atomically. False if it wasn't there (unknown or used). */
  useRecoveryCode(id: number, hash: string): Promise<boolean>;

  createAdminSession(idHash: string, adminId: number, expiresAt: Date, ip: string | null, userAgent: string | null): Promise<void>;
  getAdminSession(idHash: string): Promise<AdminSessionRecord | null>;
  touchAdminSession(idHash: string, lastSeenAt: Date, expiresAt: Date): Promise<void>;
  deleteAdminSession(idHash: string): Promise<void>;
  /** Ends every session of the admin, except `exceptIdHash` when given (the one asking). */
  deleteAdminSessionsFor(adminId: number, exceptIdHash?: string): Promise<void>;

  audit(e: AuditInput): Promise<void>;
  auditLog(limit: number, beforeId?: number): Promise<AuditEntry[]>;

  listPlayers(q: { query?: string; status?: Player['status']; limit: number; offset: number }): Promise<{ rows: PlayerListRow[]; total: number }>;
  playerDetail(id: number): Promise<PlayerDetail | null>;
  /** Locks the player row, applies `mutate`, saves. Null if the player does not exist. */
  updatePlayer(id: number, mutate: PlayerMutation): Promise<{ before: Player; after: Player } | { error: string } | null>;
  /**
   * Deletes the player for good, with their sessions, encounter, messages, mail to them and
   * script variables. News, chat lines and deeds stay but lose the link to them. Refused while
   * another player is inside their parlor. Null if there was no such player.
   */
  deletePlayer(id: number): Promise<DeletedPlayer | { error: string } | null>;

  /** Upserts settings rows (values already validated). */
  writeSettings(values: Record<string, unknown>, adminId: number): Promise<void>;

  news(gameDay: number, section?: 'front' | 'crime'): Promise<NewsRow[]>;
  deleteNews(id: number): Promise<NewsRow | null>;
  chatLog(limit: number, beforeId?: number): Promise<ChatRow[]>;
  deleteChat(id: number): Promise<ChatRow | null>;

  dashboard(gameDay: number): Promise<DashboardStats>;
}
