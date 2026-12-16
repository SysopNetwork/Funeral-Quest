// 26.12.15.3 06:48PM
/**
 * In-memory AdminStore for admin tests. Admin users, sessions and the audit log live here; players,
 * news, chat and settings are read from (and written to) the MemoryStore the game uses, so a test
 * sees admin changes through the game and vice versa.
 */
import type {
  AdminRole, AdminSessionRecord, AdminStore, AdminTotp, AdminUser, AuditEntry, AuditInput, ChatRow, DashboardStats, DeletedPlayer,
  NewsRow, PlayerDetail, PlayerListRow, PlayerMutation,
} from '../../SRC/server/admin-services/admin-store.js';
import type { Player, Settings } from '../../SRC/server/engine/model.js';
import type { MemoryStore } from './memory-store.js';

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryAdminStore implements AdminStore {
  users = new Map<number, AdminUser & { passwordHash: string; totp: AdminTotp }>();
  sessions = new Map<string, AdminSessionRecord>();
  auditRows: AuditEntry[] = [];
  private nextId = 1;
  private nextAudit = 1;

  constructor(private readonly game: MemoryStore) {}

  async dbOk(): Promise<boolean> { return true; }

  async countAdmins(): Promise<number> { return this.users.size; }
  async createAdmin(username: string, passwordHash: string, role: AdminRole): Promise<AdminUser> {
    const u = { id: this.nextId++, username, role, disabled: false, twoFactor: false, createdAt: new Date(), passwordHash, totp: { secretEnc: null, enabled: false, lastStep: null, recoveryHashes: [] } };
    this.users.set(u.id, u);
    return (await this.getAdmin(u.id))!;
  }
  async findAdminForLogin(username: string): Promise<(AdminUser & { passwordHash: string }) | null> {
    const u = [...this.users.values()].find((x) => x.username === username);
    if (!u) return null;
    return { ...(await this.getAdmin(u.id))!, passwordHash: u.passwordHash };
  }
  async getAdmin(id: number): Promise<AdminUser | null> {
    const u = this.users.get(id);
    if (!u) return null;
    const { passwordHash: _h, totp, ...pub } = u;
    return clone({ ...pub, twoFactor: totp.enabled });
  }
  async listAdmins(): Promise<AdminUser[]> {
    return Promise.all([...this.users.keys()].map(async (id) => (await this.getAdmin(id))!));
  }
  async updateAdmin(id: number, patch: { role?: AdminRole; disabled?: boolean; passwordHash?: string }): Promise<void> {
    const u = this.users.get(id);
    if (!u) return;
    if (patch.role !== undefined) u.role = patch.role;
    if (patch.disabled !== undefined) u.disabled = patch.disabled;
    if (patch.passwordHash !== undefined) u.passwordHash = patch.passwordHash;
  }
  async deleteAdmin(id: number): Promise<boolean> {
    if (!this.users.delete(id)) return false;
    await this.deleteAdminSessionsFor(id);
    return true;
  }

  async getAdminTotp(id: number): Promise<AdminTotp | null> { return clone(this.users.get(id)?.totp ?? null); }
  async setAdminTotp(id: number, patch: Partial<AdminTotp>): Promise<void> {
    const u = this.users.get(id);
    if (u) Object.assign(u.totp, clone(patch));
  }
  async useTotpStep(id: number, step: number): Promise<boolean> {
    const u = this.users.get(id);
    if (!u || (u.totp.lastStep !== null && u.totp.lastStep >= step)) return false;
    u.totp.lastStep = step;
    return true;
  }
  async useRecoveryCode(id: number, hash: string): Promise<boolean> {
    const u = this.users.get(id);
    if (!u || !u.totp.recoveryHashes.includes(hash)) return false;
    u.totp.recoveryHashes = u.totp.recoveryHashes.filter((h) => h !== hash);
    return true;
  }

  async createAdminSession(idHash: string, adminId: number, expiresAt: Date): Promise<void> {
    const t = new Date();
    this.sessions.set(idHash, { idHash, adminId, createdAt: t, lastSeenAt: t, expiresAt });
  }
  async getAdminSession(idHash: string): Promise<AdminSessionRecord | null> { return clone(this.sessions.get(idHash) ?? null); }
  async touchAdminSession(idHash: string, lastSeenAt: Date, expiresAt: Date): Promise<void> {
    const s = this.sessions.get(idHash);
    if (s) { s.lastSeenAt = lastSeenAt; s.expiresAt = expiresAt; }
  }
  async deleteAdminSession(idHash: string): Promise<void> { this.sessions.delete(idHash); }
  async deleteAdminSessionsFor(adminId: number, exceptIdHash?: string): Promise<void> {
    for (const [k, s] of this.sessions) if (s.adminId === adminId && k !== exceptIdHash) this.sessions.delete(k);
  }

  /** Names as recorded when each row was written (like admin_audit_log.admin_name). */
  async audit(e: AuditInput): Promise<void> {
    this.auditRows.push({
      id: this.nextAudit++, adminId: e.adminId, adminName: e.adminId ? this.users.get(e.adminId)?.username ?? null : null, action: e.action,
      targetType: e.targetType ?? null, targetId: e.targetId === undefined || e.targetId === null ? null : String(e.targetId),
      before: clone(e.before ?? null), after: clone(e.after ?? null), ip: e.ip ?? null, createdAt: new Date(),
    });
  }
  async auditLog(limit: number, beforeId?: number): Promise<AuditEntry[]> {
    return clone([...this.auditRows].reverse().filter((r) => !beforeId || r.id < beforeId).slice(0, limit));
  }

  private row(p: Player): PlayerListRow {
    return {
      id: p.id, logonName: p.logonName, displayName: p.displayName, parlorName: p.parlorName, email: p.email, status: p.status,
      bpTotal: p.bpTotal, bpToday: p.bpToday, turns: p.turns, online: this.game.online.has(p.id), createdAt: new Date(0), lastLogonAt: null,
    };
  }
  async listPlayers(q: { query?: string; status?: Player['status']; limit: number; offset: number }): Promise<{ rows: PlayerListRow[]; total: number }> {
    const needle = q.query?.toLowerCase();
    const all = [...this.game.data.players.values()]
      .filter((p) => !q.status || p.status === q.status)
      .filter((p) => !needle || [p.displayName, p.logonName, p.parlorName, p.email].some((v) => v.toLowerCase().includes(needle)))
      .sort((a, b) => b.bpTotal - a.bpTotal || a.id - b.id);
    return { total: all.length, rows: all.slice(q.offset, q.offset + q.limit).map((p) => this.row(p)) };
  }
  async playerDetail(id: number): Promise<PlayerDetail | null> {
    const p = this.game.data.players.get(id);
    if (!p) return null;
    const { passwordHash: _h, ...player } = clone(p);
    const e = this.game.data.encounters.get(id);
    return {
      player, online: this.game.online.has(id), createdAt: new Date(0), lastLogonAt: null, lastActionAt: null, lastIp: null, prevIp: null, custom: {},
      encounter: e ? { screen: e.screen, location: e.scene?.location ?? null, lockedTargetId: e.lockedTargetId ?? null } : null,
    };
  }
  async updatePlayer(id: number, mutate: PlayerMutation): Promise<{ before: Player; after: Player } | { error: string } | null> {
    const cur = this.game.data.players.get(id);
    if (!cur) return null;
    const before = clone(cur);
    const after = mutate(clone(cur));
    if ('error' in after) return after;
    // Mirror the database's unique keys.
    for (const o of this.game.data.players.values()) {
      if (o.id !== id && (o.logonName === after.logonName || o.displayName === after.displayName)) {
        return { error: 'Another player already uses that logon name or display name.' };
      }
    }
    this.game.data.players.set(id, clone(after));
    return { before, after: clone(after) };
  }

  async deletePlayer(id: number): Promise<DeletedPlayer | { error: string } | null> {
    const g = this.game.data;
    const p = g.players.get(id);
    if (!p) return null;
    if ([...g.encounters.values()].some((e) => e.lockedTargetId === id)) return { error: 'Another player is inside their parlor right now. Try again in a minute.' };
    g.players.delete(id);
    g.encounters.delete(id);
    g.ips.delete(id);
    for (const k of [...g.custom.keys()]) if (k.startsWith(`${id}:`)) g.custom.delete(k);
    g.queue = g.queue.filter((q) => q.playerId !== id);
    g.mail = g.mail.filter((m) => m.to !== id);
    for (const c of g.chat) if (c.pid === id) c.pid = null;
    for (const [k, s] of g.sessions) if (s.playerId === id) g.sessions.delete(k);
    this.game.online.delete(id);
    return { id, logonName: p.logonName, displayName: p.displayName, parlorName: p.parlorName, email: p.email, status: p.status, bpTotal: p.bpTotal, createdAt: null };
  }

  async writeSettings(values: Record<string, unknown>): Promise<void> {
    Object.assign(this.game.data.settings, clone(values) as Settings);
  }

  async news(gameDay: number, section?: 'front' | 'crime'): Promise<NewsRow[]> {
    return this.game.data.news.filter((n) => n.day === gameDay && (!section || n.section === section))
      .map((n) => ({ id: n.id, gameDay: n.day, section: n.section as 'front' | 'crime', body: n.body, authorName: null, createdAt: new Date(0) }));
  }
  async deleteNews(id: number): Promise<NewsRow | null> {
    const i = this.game.data.news.findIndex((n) => n.id === id);
    if (i < 0) return null;
    const [n] = this.game.data.news.splice(i, 1);
    return { id: n!.id, gameDay: n!.day, section: n!.section as 'front' | 'crime', body: n!.body, authorName: null, createdAt: new Date(0) };
  }
  private chatRow(c: MemoryStore['data']['chat'][number]): ChatRow {
    return { id: c.id, playerName: c.pid ? this.game.data.players.get(c.pid)?.displayName ?? null : null, kind: c.kind, body: c.body, createdAt: c.at };
  }
  async chatLog(limit: number, beforeId?: number): Promise<ChatRow[]> {
    return [...this.game.data.chat].reverse().filter((c) => !beforeId || c.id < beforeId).slice(0, limit).map((c) => this.chatRow(c));
  }
  async deleteChat(id: number): Promise<ChatRow | null> {
    const i = this.game.data.chat.findIndex((c) => c.id === id);
    if (i < 0) return null;
    const row = this.chatRow(this.game.data.chat[i]!);
    this.game.data.chat.splice(i, 1);
    return row;
  }

  async dashboard(gameDay: number): Promise<DashboardStats> {
    const ps = [...this.game.data.players.values()];
    const n = (s: Player['status']): number => ps.filter((p) => p.status === s).length;
    return {
      players: { active: n('active'), closed: n('closed'), banned: n('banned') },
      newPlayersToday: 0, playedToday: ps.filter((p) => p.status === 'active' && p.lastGameDay === gameDay).length, sessions: this.game.online.size,
    };
  }
}
