// 26.12.15.3 06:48PM
/**
 * Admin HTTP API under <FQ_ADMIN_PATH>/api (default /admin/api) (DOCS/API.MD, DOCS/ADMINISTRATION.MD). Separate from the
 * player API: its own login, its own cookie (scoped to /admin, SameSite=Strict) and its own
 * CSRF token. This layer only authenticates; AdminService checks the role for every operation.
 *
 * Login with two-factor on is two requests: the password earns a short-lived signed ticket (no
 * session, no cookie), and the ticket plus a code earns the session. Wrong codes count toward
 * the same per-name pause as wrong passwords.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { EnvConfig } from '../../config/env.js';
import type { AdminSessionRecord, AdminStore, AdminRole, AdminUser } from '../admin-services/admin-store.js';
import { ADMIN_ROLES } from '../admin-services/admin-store.js';
import { ROLE_PERMISSIONS, type Actor, type AdminService } from '../admin-services/admin-service.js';
import { HttpError } from '../http-error.js';
import { hashPassword, needsRehash, verifyPassword } from '../security/passwords.js';
import { csrfTokenFor, csrfTokenValid, hashSessionToken, newSessionToken } from '../security/tokens.js';
import { LoginThrottle, pausedMessage, type LoginPolicy } from '../security/login-throttle.js';

export const ADMIN_COOKIE = 'fq_admin';
/** Admin sessions end after 30 idle minutes, and after 12 hours regardless. */
const IDLE_MS = 30 * 60_000;
const MAX_AGE_MS = 12 * 60 * 60_000;
/** Time allowed between the password and the code. */
const TICKET_MS = 5 * 60_000;

export interface AdminRouteDeps {
  env: EnvConfig;
  admins: AdminStore;
  service: AdminService;
  now?: () => Date;
  /** The failed-logon pause (server settings); defaults to 10 failures / 15 minutes. */
  loginPolicy?: () => Promise<LoginPolicy>;
}

declare module 'fastify' {
  interface FastifyRequest {
    fqActor?: Actor;
  }
}

const csrfFor = (idHash: string, secret: string): string => csrfTokenFor(`admin:${idHash}`, secret);

/** `<adminId>.<expiresMs>.<nonce>.<mac>`: proof the password was right, for TICKET_MS. */
export function makeLoginTicket(adminId: number, expiresMs: number, secret: string): string {
  const body = `${adminId}.${expiresMs}.${randomBytes(12).toString('base64url')}`;
  return `${body}.${createHmac('sha256', secret).update(`admin-2fa:${body}`).digest('base64url')}`;
}
/** The admin id in a valid, unexpired ticket, or null. */
export function readLoginTicket(ticket: string, nowMs: number, secret: string): number | null {
  const parts = ticket.split('.');
  if (parts.length !== 4) return null;
  const body = parts.slice(0, 3).join('.');
  const want = Buffer.from(createHmac('sha256', secret).update(`admin-2fa:${body}`).digest('base64url'));
  const got = Buffer.from(parts[3]!);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const id = Number(parts[0]);
  const exp = Number(parts[1]);
  if (!Number.isInteger(id) || id < 1 || !Number.isFinite(exp) || exp <= nowMs) return null;
  return id;
}

export async function registerAdminRoutes(app: FastifyInstance, deps: AdminRouteDeps): Promise<void> {
  const { env, admins, service } = deps;
  const now = deps.now ?? (() => new Date());
  const throttle = new LoginThrottle(() => now().getTime());
  const loginPolicy = deps.loginPolicy ?? (async () => ({ maxFailures: 10, pauseMs: 15 * 60_000 }));
  const secure = env.nodeEnv === 'production';
  const base = env.adminPath;
  let dummyHash: Promise<string> | null = null;
  const dummy = (): Promise<string> => (dummyHash ??= hashPassword(newSessionToken()));

  const sessionFrom = async (req: FastifyRequest): Promise<{ rec: AdminSessionRecord; actor: Actor } | null> => {
    const token = req.cookies[ADMIN_COOKIE];
    if (!token) return null;
    const idHash = hashSessionToken(token);
    const rec = await admins.getAdminSession(idHash);
    const t = now();
    if (!rec || rec.expiresAt <= t) {
      if (rec) await admins.deleteAdminSession(idHash);
      return null;
    }
    const admin = await admins.getAdmin(rec.adminId);
    if (!admin || admin.disabled) { await admins.deleteAdminSession(idHash); return null; }
    // Slide the idle window, but never past MAX_AGE_MS after login.
    const expires = new Date(Math.min(t.getTime() + IDLE_MS, rec.createdAt.getTime() + MAX_AGE_MS));
    await admins.touchAdminSession(idHash, t, expires);
    return { rec, actor: { admin, ip: req.ip || null, sessionId: rec.idHash } };
  };

  /** Every admin route but login/session needs a live admin session; writes also need the CSRF token. */
  const guard = async (req: FastifyRequest): Promise<void> => {
    const s = await sessionFrom(req);
    if (!s) throw new HttpError(401, 'NOT_LOGGED_ON', 'Please log in to the admin panel.');
    if (req.method !== 'GET' && !csrfTokenValid(`admin:${s.rec.idHash}`, env.sessionSecret, req.headers['x-csrf-token'] as string | undefined)) {
      throw new HttpError(403, 'BAD_CSRF', 'Your admin session expired or the page is stale. Reload and try again.');
    }
    req.fqActor = s.actor;
  };
  const actor = (req: FastifyRequest): Actor => req.fqActor!;
  const me = (a: Actor, idHash: string) => ({
    admin: { id: a.admin.id, username: a.admin.username, role: a.admin.role, twoFactor: a.admin.twoFactor },
    permissions: [...ROLE_PERMISSIONS[a.admin.role]],
    csrf: csrfFor(idHash, env.sessionSecret),
  });
  const str = (max: number) => ({ type: 'string', maxLength: max });

  const startSession = async (found: AdminUser, req: FastifyRequest, reply: FastifyReply, extra?: Record<string, unknown>) => {
    const token = newSessionToken();
    const idHash = hashSessionToken(token);
    await admins.createAdminSession(idHash, found.id, new Date(now().getTime() + IDLE_MS), req.ip || null, req.headers['user-agent'] ?? null);
    void reply.setCookie(ADMIN_COOKIE, token, { httpOnly: true, secure, sameSite: 'strict', path: base });
    const a: Actor = { admin: found, ip: req.ip || null };
    await admins.audit({ adminId: found.id, action: 'admin.login', ip: a.ip, after: extra });
    return me(a, idHash);
  };
  const idParam = { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 } } };

  await app.register(async (r) => {
    // ── auth ──
    r.post<{ Body: { username: string; password: string } }>('/login', {
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: { body: { type: 'object', additionalProperties: false, required: ['username', 'password'], properties: { username: str(40), password: str(200) } } },
    }, async (req, reply: FastifyReply) => {
      const name = req.body.username.trim();
      const policy = await loginPolicy();
      const paused = throttle.pausedFor('admin', name, policy);
      if (paused) {
        await admins.audit({ adminId: null, action: 'admin.login_paused', targetType: 'admin', targetId: name.slice(0, 40), ip: req.ip || null });
        throw new HttpError(429, 'LOGIN_PAUSED', pausedMessage(paused));
      }
      const found = await admins.findAdminForLogin(name);
      const ok = await verifyPassword(found?.passwordHash ?? (await dummy()), req.body.password);
      if (!found || !ok || found.disabled) {
        throttle.failed('admin', name, policy);
        await admins.audit({ adminId: found?.id ?? null, action: 'admin.login_failed', targetType: 'admin', targetId: name.slice(0, 40), ip: req.ip || null });
        throw new HttpError(401, 'LOGIN_FAILED', 'Unknown username or wrong password.');
      }
      if (needsRehash(found.passwordHash)) await admins.updateAdmin(found.id, { passwordHash: await hashPassword(req.body.password) });
      if (found.twoFactor) {
        // The failure count is kept until the code is right too.
        await admins.audit({ adminId: found.id, action: 'admin.login_password_ok', ip: req.ip || null });
        return { admin: null, needs2fa: true, ticket: makeLoginTicket(found.id, now().getTime() + TICKET_MS, env.sessionSecret) };
      }
      throttle.succeeded('admin', name);
      return startSession(found, req, reply);
    });

    r.post<{ Body: { ticket: string; code: string } }>('/login/2fa', {
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      schema: { body: { type: 'object', additionalProperties: false, required: ['ticket', 'code'], properties: { ticket: str(200), code: str(40) } } },
    }, async (req, reply: FastifyReply) => {
      const expired = (): HttpError => new HttpError(401, 'LOGIN_EXPIRED', 'That took too long. Please log in again.');
      const id = readLoginTicket(req.body.ticket, now().getTime(), env.sessionSecret);
      if (id === null) throw expired();
      const found = await admins.getAdmin(id);
      if (!found || found.disabled || !found.twoFactor) throw expired();
      const policy = await loginPolicy();
      const paused = throttle.pausedFor('admin', found.username, policy);
      if (paused) {
        await admins.audit({ adminId: found.id, action: 'admin.login_paused', targetType: 'admin', targetId: found.username, ip: req.ip || null });
        throw new HttpError(429, 'LOGIN_PAUSED', pausedMessage(paused));
      }
      const factor = await service.verifySecondFactor(found.id, req.body.code);
      if (!factor) {
        throttle.failed('admin', found.username, policy);
        await admins.audit({ adminId: found.id, action: 'admin.login_2fa_failed', targetType: 'admin', targetId: found.username, ip: req.ip || null });
        throw new HttpError(401, 'WRONG_CODE', 'That code is not right. Use the newest code from your app, or a recovery code.');
      }
      throttle.succeeded('admin', found.username);
      return startSession(found, req, reply, { secondFactor: factor });
    });

    r.post('/logout', async (req, reply) => {
      const token = req.cookies[ADMIN_COOKIE];
      if (token) {
        const s = await sessionFrom(req);
        if (s && csrfTokenValid(`admin:${s.rec.idHash}`, env.sessionSecret, req.headers['x-csrf-token'] as string | undefined)) {
          await admins.deleteAdminSession(s.rec.idHash);
          await admins.audit({ adminId: s.actor.admin.id, action: 'admin.logout', ip: s.actor.ip });
        }
      }
      void reply.clearCookie(ADMIN_COOKIE, { path: base });
      return { ok: true };
    });

    r.get('/session', async (req) => {
      const s = await sessionFrom(req);
      return s ? me(s.actor, s.rec.idHash) : { admin: null };
    });

    // ── everything else needs a session ──
    await r.register(async (g) => {
      g.addHook('preHandler', guard);

      g.get('/status', async (req) => service.dashboard(actor(req)));

      // Any role, own account only. Rate-limited like login, since it checks a password.
      g.post<{ Body: { current: string; password: string } }>('/me/password', {
        config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
        schema: { body: { type: 'object', additionalProperties: false, required: ['current', 'password'], properties: { current: str(200), password: str(200) } } },
      }, async (req) => {
        await service.changeOwnPassword(actor(req), req.body.current, req.body.password);
        return { ok: true };
      });

      // Two-factor login for your own account. Rate-limited like login: each checks a password or a code.
      const limited = { rateLimit: { max: 5, timeWindow: '1 minute' } };
      const body = (props: Record<string, object>) => ({ body: { type: 'object', additionalProperties: false, required: Object.keys(props), properties: props } });
      g.get('/me/2fa', async (req) => service.twoFactorStatus(actor(req)));
      g.post<{ Body: { password: string } }>('/me/2fa/setup', { config: limited, schema: body({ password: str(200) }) },
        async (req) => service.startTwoFactor(actor(req), req.body.password));
      g.post<{ Body: { code: string } }>('/me/2fa/enable', { config: limited, schema: body({ code: str(40) }) },
        async (req) => service.confirmTwoFactor(actor(req), req.body.code));
      g.post<{ Body: { password: string; code: string } }>('/me/2fa/disable', { config: limited, schema: body({ password: str(200), code: str(40) }) }, async (req) => {
        await service.disableTwoFactor(actor(req), req.body.password, req.body.code);
        return { ok: true };
      });
      g.post<{ Body: { code: string } }>('/me/2fa/recovery-codes', { config: limited, schema: body({ code: str(40) }) },
        async (req) => service.regenerateRecoveryCodes(actor(req), req.body.code));

      g.get<{ Querystring: { q?: string; status?: 'active' | 'closed' | 'banned'; page?: number } }>('/players', {
        schema: { querystring: { type: 'object', properties: { q: str(60), status: { type: 'string', enum: ['active', 'closed', 'banned'] }, page: { type: 'integer', minimum: 1, maximum: 100000 } } } },
      }, async (req) => service.listPlayers(actor(req), { query: req.query.q, status: req.query.status, page: req.query.page }));

      g.get<{ Params: { id: number } }>('/players/:id', { schema: { params: idParam } }, async (req) => service.player(actor(req), req.params.id));

      g.patch<{ Params: { id: number }; Body: Record<string, unknown> }>('/players/:id', {
        schema: { params: idParam, body: { type: 'object', maxProperties: 40 } },
      }, async (req) => service.editPlayer(actor(req), req.params.id, req.body));

      g.post<{ Params: { id: number } }>('/players/:id/kick', { schema: { params: idParam } }, async (req) => {
        await service.kick(actor(req), req.params.id);
        return { ok: true };
      });
      for (const [path, status] of [['close', 'closed'], ['reopen', 'active'], ['ban', 'banned']] as const) {
        g.post<{ Params: { id: number } }>(`/players/:id/${path}`, { schema: { params: idParam } }, async (req) => service.setStatus(actor(req), req.params.id, status));
      }
      g.post<{ Params: { id: number }; Body: { password: string } }>('/players/:id/password', {
        schema: { params: idParam, body: { type: 'object', additionalProperties: false, required: ['password'], properties: { password: str(200) } } },
      }, async (req) => {
        await service.resetPassword(actor(req), req.params.id, req.body.password);
        return { ok: true };
      });

      g.post<{ Params: { id: number }; Body: { confirm: string } }>('/players/:id/delete', {
        schema: { params: idParam, body: { type: 'object', additionalProperties: false, required: ['confirm'], properties: { confirm: str(40) } } },
      }, async (req) => ({ deleted: await service.deletePlayer(actor(req), req.params.id, req.body.confirm) }));

      g.get('/settings', async (req) => service.settings(actor(req)));
      g.patch<{ Body: Record<string, unknown> }>('/settings', { schema: { body: { type: 'object', maxProperties: 200 } } },
        async (req) => service.updateSettings(actor(req), req.body));

      g.post('/game/maintenance', async (req) => ({ report: await service.runMaintenance(actor(req)) }));

      g.get<{ Querystring: { day?: number } }>('/news', {
        schema: { querystring: { type: 'object', properties: { day: { type: 'integer', minimum: 0 } } } },
      }, async (req) => service.news(actor(req), req.query.day));
      g.post<{ Body: { section: 'front' | 'crime'; body: string } }>('/news', {
        schema: { body: { type: 'object', additionalProperties: false, required: ['section', 'body'], properties: { section: { type: 'string', enum: ['front', 'crime'] }, body: str(2000) } } },
      }, async (req) => service.postNews(actor(req), req.body.section, req.body.body));
      g.delete<{ Params: { id: number } }>('/news/:id', { schema: { params: idParam } }, async (req) => {
        await service.deleteNews(actor(req), req.params.id);
        return { ok: true };
      });

      const beforeQs = { querystring: { type: 'object', properties: { before: { type: 'integer', minimum: 1 } } } };
      g.get<{ Querystring: { before?: number } }>('/chat', { schema: beforeQs }, async (req) => service.chatLog(actor(req), req.query.before));
      g.delete<{ Params: { id: number } }>('/chat/:id', { schema: { params: idParam } }, async (req) => {
        await service.deleteChat(actor(req), req.params.id);
        return { ok: true };
      });
      g.get<{ Querystring: { before?: number } }>('/audit', { schema: beforeQs }, async (req) => service.auditLog(actor(req), req.query.before));

      g.get('/admins', async (req) => service.listAdmins(actor(req)));
      g.post<{ Body: { username: string; password: string; role: AdminRole } }>('/admins', {
        schema: { body: { type: 'object', additionalProperties: false, required: ['username', 'password', 'role'], properties: { username: str(40), password: str(200), role: { type: 'string', enum: [...ADMIN_ROLES] } } } },
      }, async (req) => ({ admin: await service.createAdmin(actor(req), req.body.username, req.body.password, req.body.role) }));
      g.patch<{ Params: { id: number }; Body: { role?: AdminRole; disabled?: boolean; password?: string } }>('/admins/:id', {
        schema: { params: idParam, body: { type: 'object', additionalProperties: false, properties: { role: { type: 'string', enum: [...ADMIN_ROLES] }, disabled: { type: 'boolean' }, password: str(200) } } },
      }, async (req) => ({ admin: await service.updateAdmin(actor(req), req.params.id, req.body) }));
      g.post<{ Params: { id: number } }>('/admins/:id/reset-2fa', { schema: { params: idParam } },
        async (req) => ({ admin: await service.resetTwoFactor(actor(req), req.params.id) }));
      g.post<{ Params: { id: number }; Body: { confirm: string } }>('/admins/:id/delete', {
        schema: { params: idParam, body: { type: 'object', additionalProperties: false, required: ['confirm'], properties: { confirm: str(40) } } },
      }, async (req) => {
        await service.deleteAdmin(actor(req), req.params.id, req.body.confirm);
        return { ok: true };
      });
    });
  }, { prefix: `${base}/api` });
}
