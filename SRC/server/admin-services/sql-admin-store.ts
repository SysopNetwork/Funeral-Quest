// 26.12.15.3 06:48PM
/** MariaDB implementation of the AdminStore (tables from migrations 0001 and 0002). */
import { type Kysely, sql } from 'kysely';
import type { Database } from '../../database/db.js';
import type { Player } from '../engine/model.js';
import { fromPlayer, toPlayer } from '../persistence/sql-store.js';
import type {
  AdminRole, AdminSessionRecord, AdminStore, AdminTotp, AdminUser, AuditEntry, AuditInput, ChatRow, DashboardStats, DeletedPlayer,
  NewsRow, PlayerDetail, PlayerListRow, PlayerMutation,
} from './admin-store.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const json = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v ?? null);
const toAdmin = (r: Row): AdminUser => ({ id: Number(r.id), username: r.username, role: r.role, disabled: Boolean(r.disabled), twoFactor: Boolean(r.totp_enabled), createdAt: r.created_at });
const ONLINE = sql<number>`EXISTS (SELECT 1 FROM sessions s WHERE s.player_id = p.id AND s.expires_at > UTC_TIMESTAMP(3))`;
const isDuplicate = (err: unknown): boolean => (err as { errno?: number }).errno === 1062;
/** Escape LIKE wildcards so a search for "50%" means the text, not a pattern. */
const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export class SqlAdminStore implements AdminStore {
  constructor(private readonly db: Kysely<Database>) {}

  async dbOk(): Promise<boolean> {
    try { await sql`SELECT 1`.execute(this.db); return true; } catch { return false; }
  }

  async countAdmins(): Promise<number> {
    const r = await this.db.selectFrom('admin_users').select(sql<number>`COUNT(*)`.as('n')).executeTakeFirstOrThrow();
    return Number(r.n);
  }
  async createAdmin(username: string, passwordHash: string, role: AdminRole): Promise<AdminUser> {
    const res = await this.db.insertInto('admin_users').values({ username, password_hash: passwordHash, role }).executeTakeFirstOrThrow();
    return (await this.getAdmin(Number(res.insertId)))!;
  }
  async findAdminForLogin(username: string): Promise<(AdminUser & { passwordHash: string }) | null> {
    const r = await this.db.selectFrom('admin_users').selectAll().where('username', '=', username).executeTakeFirst();
    return r ? { ...toAdmin(r), passwordHash: r.password_hash } : null;
  }
  async getAdmin(id: number): Promise<AdminUser | null> {
    const r = await this.db.selectFrom('admin_users').selectAll().where('id', '=', id).executeTakeFirst();
    return r ? toAdmin(r) : null;
  }
  async listAdmins(): Promise<AdminUser[]> {
    return (await this.db.selectFrom('admin_users').selectAll().orderBy('id').execute()).map(toAdmin);
  }
  async updateAdmin(id: number, patch: { role?: AdminRole; disabled?: boolean; passwordHash?: string }): Promise<void> {
    const set: Row = {};
    if (patch.role !== undefined) set.role = patch.role;
    if (patch.disabled !== undefined) set.disabled = patch.disabled;
    if (patch.passwordHash !== undefined) set.password_hash = patch.passwordHash;
    if (Object.keys(set).length) await this.db.updateTable('admin_users').set(set).where('id', '=', id).execute();
  }
  async deleteAdmin(id: number): Promise<boolean> {
    const r = await this.db.deleteFrom('admin_users').where('id', '=', id).executeTakeFirst(); // sessions go by ON DELETE CASCADE
    return Number(r.numDeletedRows) > 0;
  }

  async getAdminTotp(id: number): Promise<AdminTotp | null> {
    const r = await this.db.selectFrom('admin_users').select(['totp_secret', 'totp_enabled', 'totp_last_step', 'recovery_codes']).where('id', '=', id).executeTakeFirst();
    if (!r) return null;
    return {
      secretEnc: r.totp_secret ?? null, enabled: Boolean(r.totp_enabled),
      lastStep: r.totp_last_step === null ? null : Number(r.totp_last_step),
      recoveryHashes: (json(r.recovery_codes) as string[] | null) ?? [],
    };
  }
  async setAdminTotp(id: number, patch: Partial<AdminTotp>): Promise<void> {
    const set: Row = {};
    if (patch.secretEnc !== undefined) set.totp_secret = patch.secretEnc;
    if (patch.enabled !== undefined) set.totp_enabled = patch.enabled;
    if (patch.lastStep !== undefined) set.totp_last_step = patch.lastStep;
    if (patch.recoveryHashes !== undefined) set.recovery_codes = patch.recoveryHashes.length ? JSON.stringify(patch.recoveryHashes) : null;
    if (Object.keys(set).length) await this.db.updateTable('admin_users').set(set).where('id', '=', id).execute();
  }
  async useTotpStep(id: number, step: number): Promise<boolean> {
    const r = await this.db.updateTable('admin_users').set({ totp_last_step: step })
      .where('id', '=', id).where((eb) => eb.or([eb('totp_last_step', 'is', null), eb('totp_last_step', '<', step)])).executeTakeFirst();
    return Number(r.numUpdatedRows) > 0;
  }
  async useRecoveryCode(id: number, hash: string): Promise<boolean> {
    return this.db.transaction().execute(async (trx) => {
      const r = await trx.selectFrom('admin_users').select('recovery_codes').where('id', '=', id).forUpdate().executeTakeFirst();
      const codes = (json(r?.recovery_codes) as string[] | null) ?? [];
      if (!codes.includes(hash)) return false;
      const left = codes.filter((c) => c !== hash);
      await trx.updateTable('admin_users').set({ recovery_codes: left.length ? JSON.stringify(left) : null }).where('id', '=', id).execute();
      return true;
    });
  }

  async createAdminSession(idHash: string, adminId: number, expiresAt: Date, ip: string | null, userAgent: string | null): Promise<void> {
    await this.db.insertInto('admin_sessions').values({
      id_hash: idHash, admin_id: adminId, expires_at: expiresAt,
      ip: ip ? sql`INET6_ATON(${ip})` : null, user_agent: userAgent ? userAgent.slice(0, 255) : null,
    }).execute();
  }
  async getAdminSession(idHash: string): Promise<AdminSessionRecord | null> {
    const r = await this.db.selectFrom('admin_sessions').select(['id_hash', 'admin_id', 'created_at', 'last_seen_at', 'expires_at']).where('id_hash', '=', idHash).executeTakeFirst();
    return r ? { idHash: r.id_hash, adminId: Number(r.admin_id), createdAt: r.created_at, lastSeenAt: r.last_seen_at, expiresAt: r.expires_at } : null;
  }
  async touchAdminSession(idHash: string, lastSeenAt: Date, expiresAt: Date): Promise<void> {
    await this.db.updateTable('admin_sessions').set({ last_seen_at: lastSeenAt, expires_at: expiresAt }).where('id_hash', '=', idHash).execute();
  }
  async deleteAdminSession(idHash: string): Promise<void> {
    await this.db.deleteFrom('admin_sessions').where('id_hash', '=', idHash).execute();
  }
  async deleteAdminSessionsFor(adminId: number, exceptIdHash?: string): Promise<void> {
    let q = this.db.deleteFrom('admin_sessions').where('admin_id', '=', adminId);
    if (exceptIdHash !== undefined) q = q.where('id_hash', '!=', exceptIdHash);
    await q.execute();
  }

  async audit(e: AuditInput): Promise<void> {
    await this.db.insertInto('admin_audit_log').values({
      admin_id: e.adminId, action: e.action, target_type: e.targetType ?? null,
      admin_name: e.adminId === null ? null : sql`(SELECT username FROM admin_users WHERE id = ${e.adminId})`,
      target_id: e.targetId === undefined || e.targetId === null ? null : String(e.targetId),
      before_value: e.before === undefined ? null : JSON.stringify(e.before),
      after_value: e.after === undefined ? null : JSON.stringify(e.after),
      ip: e.ip ? sql`INET6_ATON(${e.ip})` : null,
    }).execute();
  }
  async auditLog(limit: number, beforeId?: number): Promise<AuditEntry[]> {
    let q = this.db.selectFrom('admin_audit_log as l').leftJoin('admin_users as a', 'a.id', 'l.admin_id')
      .select(['l.id', 'l.admin_id', sql<string | null>`COALESCE(a.username, l.admin_name)`.as('username'), 'l.action', 'l.target_type', 'l.target_id', 'l.before_value', 'l.after_value',
        sql<string | null>`INET6_NTOA(l.ip)`.as('ip_text'), 'l.created_at']);
    if (beforeId) q = q.where('l.id', '<', beforeId);
    const rows = await q.orderBy('l.id', 'desc').limit(limit).execute();
    return rows.map((r) => ({
      id: Number(r.id), adminId: r.admin_id === null ? null : Number(r.admin_id), adminName: r.username ?? null, action: r.action,
      targetType: r.target_type, targetId: r.target_id, before: json(r.before_value), after: json(r.after_value), ip: r.ip_text, createdAt: r.created_at,
    }));
  }

  async listPlayers(q: { query?: string; status?: Player['status']; limit: number; offset: number }): Promise<{ rows: PlayerListRow[]; total: number }> {
    let base = this.db.selectFrom('players as p');
    if (q.status) base = base.where('p.status', '=', q.status);
    if (q.query) {
      const like = `%${likeEscape(q.query)}%`;
      base = base.where((eb) => eb.or([eb('p.display_name', 'like', like), eb('p.logon_name', 'like', like), eb('p.parlor_name', 'like', like), eb('p.email', 'like', like)]));
    }
    const total = Number((await base.select(sql<number>`COUNT(*)`.as('n')).executeTakeFirstOrThrow()).n);
    const rows = await base.select(['p.id', 'p.logon_name', 'p.display_name', 'p.parlor_name', 'p.email', 'p.status', 'p.bp_total', 'p.bp_today', 'p.turns',
      'p.created_at', 'p.last_logon_at', ONLINE.as('online')]).orderBy('p.bp_total', 'desc').orderBy('p.id').limit(q.limit).offset(q.offset).execute();
    return {
      total,
      rows: rows.map((r) => ({
        id: Number(r.id), logonName: r.logon_name, displayName: r.display_name, parlorName: r.parlor_name, email: r.email, status: r.status,
        bpTotal: r.bp_total, bpToday: r.bp_today, turns: r.turns, online: Boolean(Number(r.online)), createdAt: r.created_at, lastLogonAt: r.last_logon_at,
      })),
    };
  }
  async playerDetail(id: number): Promise<PlayerDetail | null> {
    const r = await this.db.selectFrom('players as p').selectAll('p')
      .select([sql<string | null>`INET6_NTOA(p.last_ip)`.as('last_ip_text'), sql<string | null>`INET6_NTOA(p.prev_ip)`.as('prev_ip_text'), ONLINE.as('online')])
      .where('p.id', '=', id).executeTakeFirst();
    if (!r) return null;
    const { passwordHash: _hidden, ...player } = toPlayer(r);
    const custom: Record<number, number> = {};
    for (const c of await this.db.selectFrom('player_custom').select(['slot', 'value']).where('player_id', '=', id).orderBy('slot').execute()) custom[Number(c.slot)] = c.value;
    const e = await this.db.selectFrom('encounters').select(['kind', 'state', 'locked_target_id']).where('player_id', '=', id).executeTakeFirst();
    let encounter: PlayerDetail['encounter'] = null;
    if (e) {
      const state = json(e.state) as { scene?: { location?: string } } | null;
      encounter = { screen: e.kind, location: state?.scene?.location ?? null, lockedTargetId: e.locked_target_id === null ? null : Number(e.locked_target_id) };
    }
    return {
      player, online: Boolean(Number(r.online)), createdAt: r.created_at, lastLogonAt: r.last_logon_at, lastActionAt: r.last_action_at,
      lastIp: r.last_ip_text, prevIp: r.prev_ip_text, custom, encounter,
    };
  }
  async updatePlayer(id: number, mutate: PlayerMutation): Promise<{ before: Player; after: Player } | { error: string } | null> {
    try {
      return await this.db.transaction().execute(async (trx) => {
        // The row lock makes the edit wait for (and never interleave with) the player's own action.
        const r = await trx.selectFrom('players').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
        if (!r) return null;
        const before = toPlayer(r);
        const after = mutate(structuredClone(before));
        if ('error' in after) return after;
        await trx.updateTable('players').set(fromPlayer(after)).where('id', '=', id).execute();
        return { before, after };
      });
    } catch (err) {
      if (isDuplicate(err)) return { error: 'Another player already uses that logon name or display name.' };
      throw err;
    }
  }

  async deletePlayer(id: number): Promise<DeletedPlayer | { error: string } | null> {
    return this.db.transaction().execute(async (trx) => {
      const r = await trx.selectFrom('players').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
      if (!r) return null;
      const visitor = await trx.selectFrom('encounters').select('player_id').where('locked_target_id', '=', id).forUpdate().executeTakeFirst();
      if (visitor) return { error: 'Another player is inside their parlor right now. Try again in a minute.' };
      // Rows without a foreign key keep their text but lose the link.
      await trx.updateTable('news_items').set({ author_player_id: null }).where('author_player_id', '=', id).execute();
      await trx.updateTable('chat_log').set({ player_id: null }).where('player_id', '=', id).execute();
      await trx.updateTable('deeds').set({ player_id: null }).where('player_id', '=', id).execute();
      await trx.updateTable('game_state').set({ top_yesterday_player_id: null }).where('top_yesterday_player_id', '=', id).execute();
      // Sessions, encounter, script variables, queued messages and mail to them go by ON DELETE CASCADE;
      // mail they sent keeps an empty sender (ON DELETE SET NULL).
      await trx.deleteFrom('players').where('id', '=', id).execute();
      return {
        id, logonName: r.logon_name, displayName: r.display_name, parlorName: r.parlor_name, email: r.email, status: r.status,
        bpTotal: r.bp_total, createdAt: r.created_at ?? null,
      };
    });
  }

  async writeSettings(values: Record<string, unknown>, adminId: number): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      for (const [key, value] of Object.entries(values)) {
        const v = JSON.stringify(value);
        await trx.insertInto('settings').values({ key, value: v, updated_by: adminId }).onDuplicateKeyUpdate({ value: v, updated_by: adminId }).execute();
      }
    });
  }

  private newsQuery() {
    return this.db.selectFrom('news_items as n').leftJoin('players as p', 'p.id', 'n.author_player_id')
      .select(['n.id', 'n.game_day', 'n.section', 'n.body', 'p.display_name', 'n.created_at']);
  }
  private static toNews(r: Row): NewsRow {
    return { id: Number(r.id), gameDay: r.game_day, section: r.section, body: r.body, authorName: r.display_name ?? null, createdAt: r.created_at };
  }
  async news(gameDay: number, section?: 'front' | 'crime'): Promise<NewsRow[]> {
    let q = this.newsQuery().where('n.game_day', '=', gameDay);
    if (section) q = q.where('n.section', '=', section);
    return (await q.orderBy('n.id').execute()).map(SqlAdminStore.toNews);
  }
  async deleteNews(id: number): Promise<NewsRow | null> {
    const r = await this.newsQuery().where('n.id', '=', id).executeTakeFirst();
    if (!r) return null;
    await this.db.deleteFrom('news_items').where('id', '=', id).execute();
    return SqlAdminStore.toNews(r);
  }

  private chatQuery() {
    return this.db.selectFrom('chat_log as c').leftJoin('players as p', 'p.id', 'c.player_id').select(['c.id', 'p.display_name', 'c.kind', 'c.body', 'c.created_at']);
  }
  private static toChat(r: Row): ChatRow {
    return { id: Number(r.id), playerName: r.display_name ?? null, kind: r.kind, body: r.body, createdAt: r.created_at };
  }
  async chatLog(limit: number, beforeId?: number): Promise<ChatRow[]> {
    let q = this.chatQuery();
    if (beforeId) q = q.where('c.id', '<', beforeId);
    return (await q.orderBy('c.id', 'desc').limit(limit).execute()).map(SqlAdminStore.toChat);
  }
  async deleteChat(id: number): Promise<ChatRow | null> {
    const r = await this.chatQuery().where('c.id', '=', id).executeTakeFirst();
    if (!r) return null;
    await this.db.deleteFrom('chat_log').where('id', '=', id).execute();
    return SqlAdminStore.toChat(r);
  }

  async dashboard(gameDay: number): Promise<DashboardStats> {
    const counts = await this.db.selectFrom('players').select(['status', sql<number>`COUNT(*)`.as('n')]).groupBy('status').execute();
    const by = (s: string): number => Number(counts.find((c) => c.status === s)?.n ?? 0);
    const played = await this.db.selectFrom('players').select(sql<number>`COUNT(*)`.as('n')).where('last_game_day', '=', gameDay).where('status', '=', 'active').executeTakeFirstOrThrow();
    const fresh = await this.db.selectFrom('players').select(sql<number>`COUNT(*)`.as('n')).where('created_at', '>', sql<Date>`UTC_TIMESTAMP(3) - INTERVAL 1 DAY`).executeTakeFirstOrThrow();
    const sess = await this.db.selectFrom('sessions').select(sql<number>`COUNT(DISTINCT player_id)`.as('n')).where('expires_at', '>', sql<Date>`UTC_TIMESTAMP(3)`).executeTakeFirstOrThrow();
    return { players: { active: by('active'), closed: by('closed'), banned: by('banned') }, newPlayersToday: Number(fresh.n), playedToday: Number(played.n), sessions: Number(sess.n) };
  }
}
