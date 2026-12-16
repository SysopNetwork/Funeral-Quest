// 26.11.26.8 01:32AM
/**
 * Player-facing HTTP API (DOCS/API.MD): auth, sessions, scenes and actions.
 *
 * Sessions replace the original's IP-address identification: a random token in an HttpOnly
 * cookie, stored server-side only as its SHA-256. State-changing requests need the CSRF token
 * from GET /api/session in the X-CSRF-Token header. The session idles out after the admin's
 * "idle logout" minutes, like the original's inactivity kick.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ActionRequest, SessionInfo } from '../../shared/protocol.js';
import type { EnvConfig } from '../../config/env.js';
import { signupsClosedReason, type Accounts, type RegisterInput } from '../engine/accounts.js';
import { parseRichText } from '../../shared/richtext.js';
import { BUILD_INFO } from '../build-info.js';
import type { Game } from '../engine/game.js';
import type { SessionRecord, SessionStore, Store } from '../engine/store.js';
import type { ChatService } from '../chat/chat-service.js';
import type { Hub } from '../chat/hub.js';
import { HttpError } from '../http-error.js';
import { csrfTokenFor, csrfTokenValid, hashSessionToken, newSessionToken } from '../security/tokens.js';
import { LoginThrottle, loginPolicyFrom, pausedMessage } from '../security/login-throttle.js';

export const SESSION_COOKIE = 'fq_session';

export interface GameRouteDeps {
  env: EnvConfig;
  store: Store;
  sessions: SessionStore;
  game: Game;
  accounts: Accounts;
  /** Live push (cafe chat, broadcasts). Optional so the API can run without it. */
  hub?: Hub;
  chat?: ChatService;
  now?: () => Date;
}

declare module 'fastify' {
  interface FastifyRequest {
    fqSession?: SessionRecord;
  }
}

export async function registerGameRoutes(app: FastifyInstance, deps: GameRouteDeps): Promise<void> {
  const { env, store, sessions, game, accounts, hub, chat } = deps;
  const now = deps.now ?? (() => new Date());
  const throttle = new LoginThrottle(() => now().getTime());

  const idleMs = async (): Promise<number> => {
    const settings = await store.transaction((s) => s.settings());
    return (settings['server.idleKickMinutes'] as number) * 60_000;
  };

  const setCookie = (reply: FastifyReply, token: string): void => {
    void reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, secure: env.nodeEnv === 'production', sameSite: 'lax', path: '/' });
  };
  const clearCookie = (reply: FastifyReply): void => {
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
  };

  /** Resolve the request's session; refreshes its idle timer. */
  const loadSession = async (req: FastifyRequest): Promise<SessionRecord | null> => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return null;
    const rec = await sessions.getSession(hashSessionToken(token));
    if (!rec || rec.expiresAt <= now()) return null; // the sweeper resolves expired sessions
    const t = now();
    const expires = new Date(t.getTime() + (await idleMs()));
    await sessions.touchSession(rec.idHash, t, expires);
    return { ...rec, lastSeenAt: t, expiresAt: expires };
  };

  const requireSession = async (req: FastifyRequest, csrf: boolean): Promise<SessionRecord> => {
    const rec = await loadSession(req);
    if (!rec) throw new HttpError(401, 'NOT_LOGGED_ON', 'You are not logged on (or you were idle too long). Please log on again.');
    if (csrf && !csrfTokenValid(rec.idHash, env.sessionSecret, req.headers['x-csrf-token'] as string | undefined)) {
      throw new HttpError(403, 'BAD_CSRF', 'This page is out of date. Please reload it.');
    }
    return rec;
  };

  /** One live session per account: end any others first (their sale in progress completes). */
  const openSession = async (req: FastifyRequest, reply: FastifyReply, playerId: number): Promise<SessionInfo> => {
    hub?.disconnect(playerId);
    await game.abandon(playerId);
    await sessions.deleteSessionsForPlayer(playerId);
    const token = newSessionToken();
    const idHash = hashSessionToken(token);
    await sessions.createSession(idHash, playerId, new Date(now().getTime() + (await idleMs())), req.ip, req.headers['user-agent'] ?? null);
    setCookie(reply, token);
    return sessionInfo(playerId, idHash);
  };

  const sessionInfo = async (playerId: number, idHash: string): Promise<SessionInfo> => {
    const p = await store.transaction((s) => s.getPlayer(playerId));
    return {
      player: p ? { id: p.id, displayName: p.displayName, parlorName: p.parlorName } : null,
      csrf: csrfTokenFor(idHash, env.sessionSecret),
    };
  };

  const authLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };
  const str = (max: number) => ({ type: 'string', maxLength: max });

  app.post<{ Body: RegisterInput }>('/api/auth/register', {
    config: authLimit,
    schema: {
      body: {
        type: 'object', additionalProperties: false,
        required: ['logonName', 'displayName', 'parlorName', 'password', 'email', 'sex'],
        properties: { logonName: str(40), displayName: str(40), parlorName: str(40), password: str(200), email: str(254), sex: { type: 'string', enum: ['m', 'f'] } },
      },
    },
  }, async (req, reply) => {
    const res = await accounts.register(req.body, req.ip);
    if (!res.ok) throw new HttpError(400, 'REGISTER_FAILED', res.message);
    const session = await openSession(req, reply, res.player.id);
    hub?.broadcast(`${res.player.displayName} has just moved into town!`);
    return { session, scene: await game.start(res.player.id) };
  });

  app.post<{ Body: { logonName: string; password: string } }>('/api/auth/login', {
    config: authLimit,
    schema: { body: { type: 'object', additionalProperties: false, required: ['logonName', 'password'], properties: { logonName: str(40), password: str(200) } } },
  }, async (req, reply) => {
    const name = req.body.logonName;
    const policy = loginPolicyFrom(await store.transaction((s) => s.settings()));
    const paused = throttle.pausedFor('player', name, policy);
    if (paused) {
      req.log.warn({ ip: req.ip, logon: name.slice(0, 40) }, 'player logon refused: name paused after failures');
      throw new HttpError(429, 'LOGIN_PAUSED', pausedMessage(paused));
    }
    const res = await accounts.login(name, req.body.password, req.ip);
    if (!res.ok) {
      if (res.badCredentials) {
        throttle.failed('player', name, policy);
        req.log.warn({ ip: req.ip, logon: name.slice(0, 40) }, 'player logon failed');
      }
      throw new HttpError(401, 'LOGIN_FAILED', res.message);
    }
    throttle.succeeded('player', name);
    const session = await openSession(req, reply, res.player.id);
    hub?.broadcast(`${res.player.displayName} logged on.`);
    return { session, scene: await game.start(res.player.id) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const rec = await requireSession(req, true);
    const p = await store.transaction((s) => s.getPlayer(rec.playerId));
    await game.abandon(rec.playerId);
    await sessions.deleteSessionsForPlayer(rec.playerId);
    hub?.disconnect(rec.playerId);
    if (p) hub?.broadcast(`${p.displayName} logged off.`);
    clearCookie(reply);
    return { ok: true };
  });

  app.get('/api/session', async (req): Promise<SessionInfo> => {
    const rec = await loadSession(req);
    return rec ? sessionInfo(rec.playerId, rec.idHash) : { player: null, csrf: null };
  });

  app.get('/api/scene', async (req) => {
    const rec = await requireSession(req, false);
    return { scene: await game.current(rec.playerId) };
  });

  app.post<{ Body: ActionRequest }>('/api/action', {
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    schema: {
      body: {
        type: 'object', additionalProperties: false, required: ['token'],
        properties: { token: str(64), text: str(2000), playerId: { type: ['integer', 'null'], minimum: 1 } },
      },
    },
  }, async (req) => {
    const rec = await requireSession(req, true);
    return { scene: await game.act(rec.playerId, req.body) };
  });

  /** The in-game logo: home to the desk when the screen allows it (Game.home), else the same screen. */
  app.post('/api/home', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const rec = await requireSession(req, true);
    return { scene: await game.home(rec.playerId) };
  });

  /** Logon-screen information (the original's server status line and glo.st_news). */
  app.get('/api/server', async () => {
    return store.transaction(async (s) => {
      const settings = await s.settings();
      const state = await s.gameState();
      const closed = await signupsClosedReason(s, settings);
      return {
        name: settings['server.name'] as string,
        logonMessage: parseRichText(settings['server.logonMessage'] as string),
        gameDay: state.gameAge,
        playersOnline: await s.onlineCount(),
        players: await s.countActivePlayers(),
        signupsOpen: closed === null,
        signupsClosedReason: closed,
        tournament: { enabled: settings['tournament.enabled'] === true, days: settings['tournament.days'] as number },
        publicRankings: settings['server.publicRankings'] === true,
        version: BUILD_INFO.version,
        build: BUILD_INFO.build,
      };
    });
  });

  /** Public rankings (the original's rankings.htm), when the admin allows it. */
  app.get('/api/rankings', async () => {
    const settings = await store.transaction((s) => s.settings());
    if (settings['server.publicRankings'] !== true) throw new HttpError(404, 'NOT_FOUND', 'Not found.');
    const rows = await store.transaction((s) => s.rankings(true));
    return { rankings: rows.map(({ rank, name, sex, parlor, bp }) => ({ rank, name, sex, parlor, bp })) };
  });

  /**
   * Push channel. Authenticated by the session cookie; browsers from other sites are refused
   * (Origin check). Client → server: {"type":"say","text":"..."} for cafe chat.
   */
  if (hub && chat) {
    const allowedOrigin = new URL(env.publicUrl).origin;
    app.get('/ws', { websocket: true }, async (socket, req) => {
      const origin = req.headers.origin;
      if (origin && origin !== allowedOrigin) { socket.close(1008, 'origin not allowed'); return; }
      const rec = await loadSession(req);
      if (!rec) { socket.close(4001, 'not logged on'); return; }
      const playerId = rec.playerId;
      hub.add(playerId, socket);
      socket.on('close', () => hub.remove(playerId, socket));
      socket.on('message', (raw: Buffer) => {
        if (raw.length > 4096) return;
        let msg: { type?: unknown; text?: unknown };
        try { msg = JSON.parse(raw.toString('utf8')) as typeof msg; } catch { return; }
        if (msg.type === 'say' && typeof msg.text === 'string') {
          void chat.say(playerId, msg.text).catch((err) => req.log.error({ err }, 'chat failed'));
        }
      });
    });
  }

  app.get<{ Querystring: { q?: string } }>('/api/players/search', {
    schema: { querystring: { type: 'object', properties: { q: str(40) } } },
  }, async (req) => {
    await requireSession(req, false);
    const q = (req.query.q ?? '').trim();
    if (q.length === 0) return { players: [] };
    return { players: await store.transaction((s) => s.searchPlayers(q, 10)) };
  });
}

/**
 * Ends sessions that idled out, resolving each player's encounter the way the original's
 * inactivity kick did (a sale in progress completes). Returns how many were ended.
 */
export async function sweepIdleSessions(sessions: SessionStore, game: Game, now: Date, hub?: Hub, nameOf?: (id: number) => Promise<string | null>): Promise<number> {
  const expired = await sessions.expiredSessions(now);
  for (const s of expired) {
    await sessions.deleteSession(s.idHash);
    await game.abandon(s.playerId);
    if (hub) {
      hub.disconnect(s.playerId);
      const name = nameOf ? await nameOf(s.playerId) : null;
      if (name) hub.broadcast(`${name} got kicked for inactivity`);
    }
  }
  return expired.length;
}
