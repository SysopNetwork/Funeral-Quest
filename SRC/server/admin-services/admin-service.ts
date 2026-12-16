// 26.12.15.3 06:48PM
/**
 * Admin services: role-based permissions and every admin operation, each written to the audit
 * log. Replaces the original MFC server window (DOCS/ADMINISTRATION.MD). The HTTP layer
 * (routes/admin-routes.ts) only authenticates and calls in here; permissions are checked here,
 * on the server, for every operation - hiding a button in the panel is never the protection.
 */
import { SETTINGS, getSettingDef, validateSetting, validateSettingsSet, type SettingValue } from '../../shared/settings.js';
import type { Game } from '../engine/game.js';
import type { MaintReport } from '../engine/maintenance.js';
import type { Player } from '../engine/model.js';
import type { SessionStore, Store } from '../engine/store.js';
import { stripDangerous } from '../engine/accounts.js';
import { HttpError } from '../http-error.js';
import { hashPassword, passwordProblem, verifyPassword } from '../security/passwords.js';
import {
  decryptSecret, encryptSecret, hashRecoveryCode, looksLikeRecoveryCode, matchTotp, newRecoveryCodes, newTotpSecret, otpauthUri, qrSvg, base32Encode,
} from '../security/totp.js';
import type { AdminRole, AdminStore, AdminUser, DeletedPlayer, PlayerDetail } from './admin-store.js';
import { ADMIN_ROLES } from './admin-store.js';

export type Permission =
  | 'view' | 'audit.view'
  | 'players.moderate' | 'players.edit' | 'players.delete'
  | 'news.delete' | 'news.post' | 'chat.delete'
  | 'settings.game' | 'settings.server'
  | 'game.maintenance'
  | 'admins.manage';

const MODERATOR: Permission[] = ['view', 'audit.view', 'players.moderate', 'news.delete', 'chat.delete'];
const ADMIN: Permission[] = [...MODERATOR, 'players.edit', 'news.post', 'settings.game', 'game.maintenance'];
const OWNER: Permission[] = [...ADMIN, 'players.delete', 'settings.server', 'admins.manage'];

export const ROLE_PERMISSIONS: Record<AdminRole, ReadonlySet<Permission>> = {
  moderator: new Set(MODERATOR), admin: new Set(ADMIN), owner: new Set(OWNER),
};

export function can(role: AdminRole, perm: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(perm);
}

/** Who is acting, for permission checks and the audit trail. `sessionId` is the hash of the session making the request. */
export interface Actor { admin: AdminUser; ip: string | null; sessionId?: string }

export function requirePermission(actor: Actor, perm: Permission): void {
  if (actor.admin.disabled || !can(actor.admin.role, perm)) throw new HttpError(403, 'FORBIDDEN', 'Your admin role does not allow that.');
}

// ── player editing ───────────────────────────────────────────────────────────
type IntField = { kind: 'int'; min: number; max: number; get: (p: Player) => number; set: (p: Player, v: number) => void };
type BoolField = { kind: 'bool'; get: (p: Player) => boolean; set: (p: Player, v: boolean) => void };
type TextField = { kind: 'text'; min: number; max: number; pattern?: RegExp; strip?: boolean; get: (p: Player) => string; set: (p: Player, v: string) => void };
type Field = IntField | BoolField | TextField;

const BIG = 2_000_000_000;
const int = (min: number, max: number, get: IntField['get'], set: IntField['set']): IntField => ({ kind: 'int', min, max, get, set });
const bool = (get: BoolField['get'], set: BoolField['set']): BoolField => ({ kind: 'bool', get, set });

/**
 * Everything the original player editor could change, except the password (set a new one with
 * resetPassword; hashes are never shown) and status (close/reopen/ban, which also end sessions).
 */
export const PLAYER_FIELDS: Record<string, Field> = {
  logonName: { kind: 'text', min: 3, max: 20, pattern: /^[A-Za-z0-9_.-]+$/, get: (p) => p.logonName, set: (p, v) => { p.logonName = v; } },
  displayName: { kind: 'text', min: 3, max: 20, strip: true, get: (p) => p.displayName, set: (p, v) => { p.displayName = v; } },
  parlorName: { kind: 'text', min: 3, max: 20, strip: true, get: (p) => p.parlorName, set: (p, v) => { p.parlorName = v; } },
  email: { kind: 'text', min: 0, max: 254, get: (p) => p.email, set: (p, v) => { p.email = v; } },
  isMale: bool((p) => p.isMale, (p, v) => { p.isMale = v; }),
  turns: int(0, BIG, (p) => p.turns, (p, v) => { p.turns = v; }),
  bpTotal: int(0, BIG, (p) => p.bpTotal, (p, v) => { p.bpTotal = v; }),
  bpToday: int(0, BIG, (p) => p.bpToday, (p, v) => { p.bpToday = v; }),
  luck: int(1, 100, (p) => p.luck, (p, v) => { p.luck = v; }),
  tagsWood: int(0, BIG, (p) => p.tags.wood, (p, v) => { p.tags.wood = v; }),
  tagsSilver: int(0, BIG, (p) => p.tags.silver, (p, v) => { p.tags.silver = v; }),
  tagsGold: int(0, BIG, (p) => p.tags.gold, (p, v) => { p.tags.gold = v; }),
  plots: int(0, BIG, (p) => p.plots, (p, v) => { p.plots = v; }),
  psych: int(0, 1000, (p) => p.psych, (p, v) => { p.psych = v; }),
  strength: int(0, BIG, (p) => p.strength, (p, v) => { p.strength = v; }),
  hp: int(0, BIG, (p) => p.hp, (p, v) => { p.hp = v; }),
  hpMax: int(1, BIG, (p) => p.hpMax, (p, v) => { p.hpMax = v; }),
  vehicleId: int(0, 255, (p) => p.vehicleId, (p, v) => { p.vehicleId = v; }),
  visitsToday: int(0, BIG, (p) => p.visitsToday, (p, v) => { p.visitsToday = v; }),
  yangsSentToday: int(0, BIG, (p) => p.yangsSentToday, (p, v) => { p.yangsSentToday = v; }),
  tagsReceivedToday: int(0, BIG, (p) => p.tagsReceivedToday, (p, v) => { p.tagsReceivedToday = v; }),
  policeProtected: bool((p) => p.policeProtected, (p, v) => { p.policeProtected = v; }),
  kickedOutOfYangs: bool((p) => p.kickedOutOfYangs, (p, v) => { p.kickedOutOfYangs = v; }),
  skipIpCheck: bool((p) => p.skipIpCheck, (p, v) => { p.skipIpCheck = v; }),
};

/** Validates a patch against PLAYER_FIELDS. Returns the cleaned values or a list of problems. */
export function checkPlayerPatch(patch: Record<string, unknown>): { values: Record<string, number | boolean | string> } | { errors: string[] } {
  const errors: string[] = [];
  const values: Record<string, number | boolean | string> = {};
  for (const [key, raw] of Object.entries(patch)) {
    const f = PLAYER_FIELDS[key];
    if (!f) { errors.push(`${key} cannot be edited.`); continue; }
    if (f.kind === 'int') {
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < f.min || raw > f.max) errors.push(`${key} must be a whole number from ${f.min} to ${f.max}.`);
      else values[key] = raw;
    } else if (f.kind === 'bool') {
      if (typeof raw !== 'boolean') errors.push(`${key} must be true or false.`);
      else values[key] = raw;
    } else {
      if (typeof raw !== 'string') { errors.push(`${key} must be text.`); continue; }
      const v = f.strip ? stripDangerous(raw.trim()) : raw.trim();
      if (v.length < f.min || v.length > f.max) errors.push(`${key} must be ${f.min} to ${f.max} characters.`);
      else if (f.pattern && !f.pattern.test(v)) errors.push(`${key} may only use letters, numbers, dots, dashes and underscores.`);
      else values[key] = v;
    }
  }
  return errors.length ? { errors } : { values };
}

export interface AdminServiceDeps {
  admins: AdminStore;
  store: Store;
  sessions: SessionStore;
  game: Game;
  /** Runs maintenance right now (the original "force new day") and announces it. */
  runMaintenanceNow: () => Promise<MaintReport>;
  /** Live push to players; optional so tests can leave it out. */
  push?: { disconnect(playerId: number): void; broadcast(text: string): void };
  /** FQ_SESSION_SECRET: the key for two-factor secrets at rest. */
  secret: string;
  now?: () => Date;
}

/** Which second factor completed a login. */
export type SecondFactor = 'totp' | 'recovery';

export class AdminService {
  private readonly now: () => Date;
  constructor(private readonly d: AdminServiceDeps) {
    this.now = d.now ?? (() => new Date());
  }

  private audit(actor: Actor, action: string, targetType: string | null, targetId: string | number | null, before?: unknown, after?: unknown): Promise<void> {
    return this.d.admins.audit({ adminId: actor.admin.id, action, targetType, targetId, before, after, ip: actor.ip });
  }

  // ── dashboard ──
  async dashboard(actor: Actor) {
    requirePermission(actor, 'view');
    const { state, settings, online } = await this.d.store.transaction(async (s) => ({
      state: await s.gameState(), settings: await s.settings(), online: await s.onlinePlayers(),
    }));
    return {
      gameDay: state.gameAge,
      lastMaintAt: state.lastMaintAt,
      maintenance: { timeOfDay: settings['maint.timeOfDay'], timeZone: settings['maint.timeZone'] },
      tournament: { enabled: settings['tournament.enabled'], days: settings['tournament.days'] },
      online: online.map((o) => ({ id: o.id, name: o.name, location: o.location, lastSeen: o.lastSeen })),
      stats: await this.d.admins.dashboard(state.gameAge),
      db: await this.d.admins.dbOk(),
    };
  }

  // ── players ──
  async listPlayers(actor: Actor, q: { query?: string; status?: Player['status']; page?: number }) {
    requirePermission(actor, 'view');
    const limit = 50;
    const page = Math.max(1, q.page ?? 1);
    const { rows, total } = await this.d.admins.listPlayers({ query: q.query?.trim() || undefined, status: q.status, limit, offset: (page - 1) * limit });
    return { rows, total, page, pageSize: limit };
  }

  async player(actor: Actor, id: number): Promise<PlayerDetail> {
    requirePermission(actor, 'view');
    const p = await this.d.admins.playerDetail(id);
    if (!p) throw new HttpError(404, 'NOT_FOUND', 'No such player.');
    return p;
  }

  async editPlayer(actor: Actor, id: number, patch: Record<string, unknown>): Promise<PlayerDetail> {
    requirePermission(actor, 'players.edit');
    const checked = checkPlayerPatch(patch);
    if ('errors' in checked) throw new HttpError(400, 'INVALID', checked.errors.join(' '));
    const res = await this.d.admins.updatePlayer(id, (p) => {
      for (const [k, v] of Object.entries(checked.values)) (PLAYER_FIELDS[k]!.set as (p: Player, v: unknown) => void)(p, v);
      if (p.hp > p.hpMax) return { error: 'Hitpoints cannot be above maximum hitpoints.' };
      return p;
    });
    if (!res) throw new HttpError(404, 'NOT_FOUND', 'No such player.');
    if ('error' in res) throw new HttpError(400, 'INVALID', res.error);
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const [k, f] of Object.entries(PLAYER_FIELDS)) {
      const a = f.get(res.before); const b = f.get(res.after);
      if (a !== b) { before[k] = a; after[k] = b; }
    }
    if (Object.keys(after).length) await this.audit(actor, 'player.edit', 'player', id, before, after);
    return this.player(actor, id);
  }

  /** Ends the player's sessions and resolves their encounter like a disconnect (a sale completes). */
  private async endSessions(id: number): Promise<void> {
    await this.d.sessions.deleteSessionsForPlayer(id);
    await this.d.game.abandon(id);
    this.d.push?.disconnect(id);
  }

  async kick(actor: Actor, id: number): Promise<void> {
    requirePermission(actor, 'players.moderate');
    const p = await this.player(actor, id);
    await this.endSessions(id);
    await this.audit(actor, 'player.kick', 'player', id, { online: p.online });
  }

  async setStatus(actor: Actor, id: number, status: Player['status']): Promise<PlayerDetail> {
    requirePermission(actor, 'players.moderate');
    const res = await this.d.admins.updatePlayer(id, (p) => ({ ...p, status }));
    if (!res) throw new HttpError(404, 'NOT_FOUND', 'No such player.');
    if ('error' in res) throw new HttpError(400, 'INVALID', res.error);
    if (status !== 'active') await this.endSessions(id);
    if (res.before.status !== status) {
      await this.audit(actor, status === 'active' ? 'player.reopen' : status === 'banned' ? 'player.ban' : 'player.close', 'player', id, { status: res.before.status }, { status });
    }
    return this.player(actor, id);
  }

  async resetPassword(actor: Actor, id: number, password: string): Promise<void> {
    requirePermission(actor, 'players.edit');
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, 'INVALID', problem);
    const hash = await hashPassword(password);
    const res = await this.d.admins.updatePlayer(id, (p) => ({ ...p, passwordHash: hash }));
    if (!res) throw new HttpError(404, 'NOT_FOUND', 'No such player.');
    await this.endSessions(id);
    await this.audit(actor, 'player.password', 'player', id); // never the password or its hash
  }

  /**
   * Deletes a player for good (owner only). `confirm` must be their logon name, typed by the
   * admin: the panel's confirmation is checked here too, so no stray request can delete anyone.
   * Their sessions end first; the audit row keeps who they were.
   */
  async deletePlayer(actor: Actor, id: number, confirm: string): Promise<DeletedPlayer> {
    requirePermission(actor, 'players.delete');
    const p = await this.player(actor, id);
    if (confirm.trim() !== p.player.logonName) throw new HttpError(400, 'INVALID', 'Type the player\'s logon name exactly to confirm.');
    await this.endSessions(id);
    const gone = await this.d.admins.deletePlayer(id);
    if (!gone) throw new HttpError(404, 'NOT_FOUND', 'No such player.');
    if ('error' in gone) throw new HttpError(409, 'BUSY', gone.error);
    this.d.push?.disconnect(id);
    await this.audit(actor, 'player.delete', 'player', id, gone);
    return gone;
  }

  // ── settings ──
  async settings(actor: Actor) {
    requirePermission(actor, 'view');
    const values = await this.d.store.transaction((s) => s.settings());
    return {
      settings: SETTINGS.map((def) => ({ ...def, value: values[def.key] ?? def.default, editable: can(actor.admin.role, def.category === 'server' ? 'settings.server' : 'settings.game') })),
    };
  }

  async updateSettings(actor: Actor, patch: Record<string, unknown>) {
    const errors: string[] = [];
    const clean: Record<string, SettingValue> = {};
    for (const [key, raw] of Object.entries(patch)) {
      const def = getSettingDef(key);
      if (!def) { errors.push(`Unknown setting ${key}.`); continue; }
      requirePermission(actor, def.category === 'server' ? 'settings.server' : 'settings.game');
      const v = validateSetting(key, raw);
      if (!v.ok) errors.push(`${def.label}: ${v.error}`);
      else clean[key] = v.value;
    }
    if (errors.length) throw new HttpError(400, 'INVALID', errors.join(' '));
    const current = (await this.d.store.transaction((s) => s.settings())) as Record<string, SettingValue>;
    const merged = { ...current, ...clean };
    const crossField = validateSettingsSet(merged);
    if (crossField.length) throw new HttpError(400, 'INVALID', crossField.join(' '));
    const before: Record<string, unknown> = {};
    const changed: Record<string, SettingValue> = {};
    for (const [k, v] of Object.entries(clean)) if (current[k] !== v) { before[k] = current[k]; changed[k] = v; }
    if (Object.keys(changed).length) {
      await this.d.admins.writeSettings(changed, actor.admin.id);
      await this.audit(actor, 'settings.update', 'settings', null, before, changed);
    }
    return this.settings(actor);
  }

  // ── game control ──
  async runMaintenance(actor: Actor): Promise<MaintReport> {
    requirePermission(actor, 'game.maintenance');
    const report = await this.d.runMaintenanceNow();
    await this.audit(actor, 'game.maintenance', 'game', null, undefined, report);
    return report;
  }

  // ── news and chat ──
  async news(actor: Actor, day?: number) {
    requirePermission(actor, 'view');
    const gameDay = day ?? (await this.d.store.transaction((s) => s.gameState())).gameAge;
    return { gameDay, items: await this.d.admins.news(gameDay) };
  }

  async postNews(actor: Actor, section: 'front' | 'crime', body: string) {
    requirePermission(actor, 'news.post');
    const text = body.trim();
    if (!text || text.length > 2000) throw new HttpError(400, 'INVALID', 'News items must be 1 to 2000 characters.');
    const gameDay = await this.d.store.transaction(async (s) => {
      const day = (await s.gameState()).gameAge;
      await s.addNews(day, section, text, null);
      return day;
    });
    await this.audit(actor, 'news.post', 'news', null, undefined, { gameDay, section, body: text });
    return this.news(actor, gameDay);
  }

  async deleteNews(actor: Actor, id: number): Promise<void> {
    requirePermission(actor, 'news.delete');
    const gone = await this.d.admins.deleteNews(id);
    if (!gone) throw new HttpError(404, 'NOT_FOUND', 'No such news item.');
    await this.audit(actor, 'news.delete', 'news', id, gone);
  }

  async chatLog(actor: Actor, beforeId?: number) {
    requirePermission(actor, 'view');
    return { items: await this.d.admins.chatLog(100, beforeId) };
  }

  async deleteChat(actor: Actor, id: number): Promise<void> {
    requirePermission(actor, 'chat.delete');
    const gone = await this.d.admins.deleteChat(id);
    if (!gone) throw new HttpError(404, 'NOT_FOUND', 'No such chat line.');
    await this.audit(actor, 'chat.delete', 'chat', id, gone);
  }

  async auditLog(actor: Actor, beforeId?: number) {
    requirePermission(actor, 'audit.view');
    return { items: await this.d.admins.auditLog(100, beforeId) };
  }

  // ── your own account (every role) ──
  /**
   * Changes the signed-in admin's own password. Needs the current one, so a session left open
   * on someone else's screen can't be used to take the account over. Ends the admin's other
   * sessions and keeps this one. The audit row never holds either password.
   */
  async changeOwnPassword(actor: Actor, current: string, next: string): Promise<void> {
    if (actor.admin.disabled) throw new HttpError(403, 'FORBIDDEN', 'Your admin account is disabled.');
    const found = await this.d.admins.findAdminForLogin(actor.admin.username);
    if (!found || found.id !== actor.admin.id || !(await verifyPassword(found.passwordHash, current))) {
      await this.audit(actor, 'admin.password_change_failed', 'admin', actor.admin.id);
      throw new HttpError(400, 'WRONG_PASSWORD', 'Your current password is not right.');
    }
    const problem = passwordProblem(next);
    if (problem) throw new HttpError(400, 'INVALID', problem);
    if (next === current) throw new HttpError(400, 'INVALID', 'The new password must be different from the current one.');
    await this.d.admins.updateAdmin(actor.admin.id, { passwordHash: await hashPassword(next) });
    await this.d.admins.deleteAdminSessionsFor(actor.admin.id, actor.sessionId);
    await this.audit(actor, 'admin.password_change', 'admin', actor.admin.id, undefined, { password: 'changed' });
  }

  // ── admin accounts (owner only) ──
  async listAdmins(actor: Actor) {
    requirePermission(actor, 'admins.manage');
    return { admins: await this.d.admins.listAdmins() };
  }

  async createAdmin(actor: Actor, username: string, password: string, role: AdminRole): Promise<AdminUser> {
    requirePermission(actor, 'admins.manage');
    const name = username.trim();
    if (!/^[A-Za-z0-9_.-]{3,40}$/.test(name)) throw new HttpError(400, 'INVALID', 'Admin usernames are 3 to 40 letters, numbers, dots, dashes or underscores.');
    if (!ADMIN_ROLES.includes(role)) throw new HttpError(400, 'INVALID', 'Unknown role.');
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, 'INVALID', problem);
    if (await this.d.admins.findAdminForLogin(name)) throw new HttpError(400, 'INVALID', 'That admin username is taken.');
    const created = await this.d.admins.createAdmin(name, await hashPassword(password), role);
    await this.audit(actor, 'admin.create', 'admin', created.id, undefined, { username: created.username, role });
    return created;
  }

  async updateAdmin(actor: Actor, id: number, patch: { role?: AdminRole; disabled?: boolean; password?: string }): Promise<AdminUser> {
    requirePermission(actor, 'admins.manage');
    const target = await this.d.admins.getAdmin(id);
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'No such admin.');
    if (patch.role !== undefined && !ADMIN_ROLES.includes(patch.role)) throw new HttpError(400, 'INVALID', 'Unknown role.');
    // Never leave the server without an active owner.
    const losesOwner = target.role === 'owner' && !target.disabled && ((patch.role !== undefined && patch.role !== 'owner') || patch.disabled === true);
    if (losesOwner) {
      const owners = (await this.d.admins.listAdmins()).filter((a) => a.role === 'owner' && !a.disabled);
      if (owners.length <= 1) throw new HttpError(400, 'INVALID', 'There must always be at least one active owner.');
    }
    let passwordHash: string | undefined;
    if (patch.password !== undefined) {
      const problem = passwordProblem(patch.password);
      if (problem) throw new HttpError(400, 'INVALID', problem);
      passwordHash = await hashPassword(patch.password);
    }
    await this.d.admins.updateAdmin(id, { role: patch.role, disabled: patch.disabled, passwordHash });
    if (patch.disabled === true || passwordHash) await this.d.admins.deleteAdminSessionsFor(id);
    const after = (await this.d.admins.getAdmin(id))!;
    await this.audit(actor, 'admin.update', 'admin', id,
      { role: target.role, disabled: target.disabled },
      { role: after.role, disabled: after.disabled, ...(passwordHash ? { password: 'changed' } : {}) });
    return after;
  }

  /** Deletes another admin account (owner only). `confirm` must be their username. */
  async deleteAdmin(actor: Actor, id: number, confirm: string): Promise<void> {
    requirePermission(actor, 'admins.manage');
    if (id === actor.admin.id) throw new HttpError(400, 'INVALID', 'You cannot delete your own admin account.');
    const target = await this.d.admins.getAdmin(id);
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'No such admin.');
    if (confirm.trim() !== target.username) throw new HttpError(400, 'INVALID', 'Type the admin\'s username exactly to confirm.');
    if (target.role === 'owner' && !target.disabled) {
      const owners = (await this.d.admins.listAdmins()).filter((a) => a.role === 'owner' && !a.disabled);
      if (owners.length <= 1) throw new HttpError(400, 'INVALID', 'There must always be at least one active owner.');
    }
    if (!(await this.d.admins.deleteAdmin(id))) throw new HttpError(404, 'NOT_FOUND', 'No such admin.');
    await this.audit(actor, 'admin.delete', 'admin', id, { username: target.username, role: target.role, disabled: target.disabled, twoFactor: target.twoFactor });
  }

  // ── two-factor login (every role, own account; owners can reset another's) ──
  private async checkOwnPassword(actor: Actor, password: string, failAction: string): Promise<void> {
    if (actor.admin.disabled) throw new HttpError(403, 'FORBIDDEN', 'Your admin account is disabled.');
    const found = await this.d.admins.findAdminForLogin(actor.admin.username);
    if (!found || found.id !== actor.admin.id || !(await verifyPassword(found.passwordHash, password))) {
      await this.audit(actor, failAction, 'admin', actor.admin.id);
      throw new HttpError(400, 'WRONG_PASSWORD', 'Your password is not right.');
    }
  }

  /**
   * Checks a second-factor code for an admin with two-factor on: an authenticator code (each
   * 30-second step works once) or an unused recovery code (used up by this call). Null if neither.
   */
  async verifySecondFactor(adminId: number, code: string): Promise<SecondFactor | null> {
    const t = await this.d.admins.getAdminTotp(adminId);
    if (!t || !t.enabled) return null;
    if (looksLikeRecoveryCode(code)) return (await this.d.admins.useRecoveryCode(adminId, hashRecoveryCode(code))) ? 'recovery' : null;
    const key = t.secretEnc ? decryptSecret(t.secretEnc, this.d.secret) : null;
    if (!key) return null;
    const step = matchTotp(key, code, this.now().getTime());
    if (step === null) return null;
    return (await this.d.admins.useTotpStep(adminId, step)) ? 'totp' : null;
  }

  async twoFactorStatus(actor: Actor) {
    const t = await this.d.admins.getAdminTotp(actor.admin.id);
    return { enabled: Boolean(t?.enabled), pending: Boolean(t && !t.enabled && t.secretEnc), recoveryCodesLeft: t?.enabled ? t.recoveryHashes.length : 0 };
  }

  /** Step 1: a new secret, shown once as a QR code and as text. Needs the password again. */
  async startTwoFactor(actor: Actor, password: string): Promise<{ secret: string; uri: string; qrSvg: string }> {
    await this.checkOwnPassword(actor, password, 'admin.2fa_setup_failed');
    const t = await this.d.admins.getAdminTotp(actor.admin.id);
    if (t?.enabled) throw new HttpError(400, 'INVALID', 'Two-factor login is already on. Turn it off first to move it to another app.');
    const secret = newTotpSecret();
    await this.d.admins.setAdminTotp(actor.admin.id, { secretEnc: encryptSecret(secret, this.d.secret), enabled: false, lastStep: null, recoveryHashes: [] });
    const issuer = String((await this.d.store.transaction((s) => s.settings()))['server.name'] || 'Funeral Quest');
    const uri = otpauthUri(issuer, actor.admin.username, secret);
    return { secret: base32Encode(secret), uri, qrSvg: qrSvg(uri) };
  }

  /** Step 2: a code from the app proves it is set up; two-factor goes on and recovery codes are shown once. */
  async confirmTwoFactor(actor: Actor, code: string): Promise<{ recoveryCodes: string[] }> {
    if (actor.admin.disabled) throw new HttpError(403, 'FORBIDDEN', 'Your admin account is disabled.');
    const t = await this.d.admins.getAdminTotp(actor.admin.id);
    if (!t || t.enabled || !t.secretEnc) throw new HttpError(400, 'INVALID', 'Start the set-up first.');
    const key = decryptSecret(t.secretEnc, this.d.secret);
    const step = key ? matchTotp(key, code, this.now().getTime()) : null;
    if (step === null) {
      await this.audit(actor, 'admin.2fa_enable_failed', 'admin', actor.admin.id);
      throw new HttpError(400, 'WRONG_CODE', 'That code is not right. Check the time on your phone and try the newest code.');
    }
    const codes = newRecoveryCodes();
    await this.d.admins.setAdminTotp(actor.admin.id, { enabled: true, lastStep: step, recoveryHashes: codes.map(hashRecoveryCode) });
    await this.d.admins.deleteAdminSessionsFor(actor.admin.id, actor.sessionId);
    await this.audit(actor, 'admin.2fa_enable', 'admin', actor.admin.id, undefined, { twoFactor: true });
    return { recoveryCodes: codes };
  }

  /** Turning it off needs the password and a current code (or a recovery code). */
  async disableTwoFactor(actor: Actor, password: string, code: string): Promise<void> {
    await this.checkOwnPassword(actor, password, 'admin.2fa_disable_failed');
    const t = await this.d.admins.getAdminTotp(actor.admin.id);
    if (!t?.enabled) {
      // A set-up that was never confirmed: just throw it away.
      await this.d.admins.setAdminTotp(actor.admin.id, { secretEnc: null, enabled: false, lastStep: null, recoveryHashes: [] });
      return;
    }
    if (!(await this.verifySecondFactor(actor.admin.id, code))) {
      await this.audit(actor, 'admin.2fa_disable_failed', 'admin', actor.admin.id);
      throw new HttpError(400, 'WRONG_CODE', 'That code is not right.');
    }
    await this.d.admins.setAdminTotp(actor.admin.id, { secretEnc: null, enabled: false, lastStep: null, recoveryHashes: [] });
    await this.audit(actor, 'admin.2fa_disable', 'admin', actor.admin.id, { twoFactor: true }, { twoFactor: false });
  }

  /** A fresh set of recovery codes (the old ones stop working). Needs a current code. */
  async regenerateRecoveryCodes(actor: Actor, code: string): Promise<{ recoveryCodes: string[] }> {
    if (actor.admin.disabled) throw new HttpError(403, 'FORBIDDEN', 'Your admin account is disabled.');
    const t = await this.d.admins.getAdminTotp(actor.admin.id);
    if (!t?.enabled) throw new HttpError(400, 'INVALID', 'Two-factor login is not on.');
    if (!(await this.verifySecondFactor(actor.admin.id, code))) {
      await this.audit(actor, 'admin.2fa_codes_failed', 'admin', actor.admin.id);
      throw new HttpError(400, 'WRONG_CODE', 'That code is not right.');
    }
    const codes = newRecoveryCodes();
    await this.d.admins.setAdminTotp(actor.admin.id, { recoveryHashes: codes.map(hashRecoveryCode) });
    await this.audit(actor, 'admin.2fa_new_codes', 'admin', actor.admin.id);
    return { recoveryCodes: codes };
  }

  /** An owner turns off another admin's two-factor (lost phone). Their sessions end. */
  async resetTwoFactor(actor: Actor, id: number): Promise<AdminUser> {
    requirePermission(actor, 'admins.manage');
    if (id === actor.admin.id) throw new HttpError(400, 'INVALID', 'Use My account to change your own two-factor login.');
    const target = await this.d.admins.getAdmin(id);
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'No such admin.');
    await this.d.admins.setAdminTotp(id, { secretEnc: null, enabled: false, lastStep: null, recoveryHashes: [] });
    await this.d.admins.deleteAdminSessionsFor(id);
    await this.audit(actor, 'admin.2fa_reset', 'admin', id, { twoFactor: target.twoFactor }, { twoFactor: false });
    return (await this.d.admins.getAdmin(id))!;
  }
}
