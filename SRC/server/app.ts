// 26.12.15.6 07:26PM
/**
 * Fastify application factory: security headers, safe error handling, the health endpoint,
 * and the game, chat and admin routes.
 */
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import type { EnvConfig } from '../config/env.js';
import { BUILD_INFO } from './build-info.js';
import { HttpError } from './http-error.js';

export interface AppDeps {
  env: EnvConfig;
  /** Returns true when the database answers. Injected so tests need no MariaDB. */
  checkDb: () => Promise<boolean>;
  /** Registers the feature routes (game, admin). Optional so the skeleton can be tested alone. */
  routes?: (app: FastifyInstance) => Promise<void>;
  /** Built browser client (index.html + hashed files) and converted game art, when served. */
  staticDirs?: { client?: string; assets?: string; admin?: string };
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { env } = deps;
  const app = Fastify({
    // Believe X-Forwarded-For only from the listed proxies (nginx on loopback by default). Never
    // `true`: that believes the leftmost entry, which the client writes itself, and let anyone dodge
    // the login rate limits by changing one header.
    trustProxy: env.trustedProxies.length ? env.trustedProxies.join(',') : false,
    bodyLimit: 64 * 1024,
    logger: env.nodeEnv === 'test' ? false : {
      level: env.logLevel,
      redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-csrf-token"]'],
    },
  });

  await app.register(cookie, { secret: env.sessionSecret });
  // Keyed by client IP; a request without one (e.g. an injected test socket) shares one bucket.
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute', keyGenerator: (req) => req.ip || 'unknown' });
  await app.register(websocket, { options: { maxPayload: 8192 } });

  app.addHook('onSend', async (_req, reply, payload) => {
    // Open pages compare this with the build they were loaded from and offer a reload.
    reply.header('X-FQ-Build', BUILD_INFO.build);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (env.nodeEnv === 'production') reply.header('Strict-Transport-Security', 'max-age=31536000');
    return payload;
  });

  // Never leak stack traces, SQL or internals to clients.
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof HttpError) {
      void reply.status(error.statusCode).send({ error: { code: error.code, message: error.message } });
      return;
    }
    const err = error as FastifyError;
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) req.log.error({ err }, 'unhandled error');
    const code = status === 429 ? 'RATE_LIMITED' : err.validation ? 'BAD_REQUEST' : status >= 500 ? 'SERVER_ERROR' : 'REQUEST_ERROR';
    const message = status === 429 ? 'Slow down a little and try again in a moment.'
      : err.validation ? 'Some of the information sent was not valid.'
      : status >= 500 ? 'Something went wrong on the server. Please try again.' : err.message;
    void reply.status(status).send({ error: { code, message } });
  });

  app.setNotFoundHandler((_req, reply) => {
    void reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });

  if (deps.routes) await deps.routes(app);

  // Game art: file names are stable per conversion, so cache for a day.
  if (deps.staticDirs?.assets) {
    await app.register(fastifyStatic, { root: deps.staticDirs.assets, prefix: '/assets/', decorateReply: false, maxAge: '1d' });
  }
  // The admin panel at FQ_ADMIN_PATH (default /admin/; its API is <path>/api, registered with the routes above).
  if (deps.staticDirs?.admin) {
    const admin = deps.staticDirs.admin;
    const base = env.adminPath;
    app.get(base, async (_req, reply) => reply.redirect(`${base}/`, 301));
    await app.register(fastifyStatic, {
      root: admin, prefix: `${base}/`, index: ['index.html'], decorateReply: false, wildcard: true,
      setHeaders: (res, path) => {
        res.header('Cache-Control', /[\\/]admin[\\/]app[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-store');
        res.header('X-Robots-Tag', 'noindex, nofollow');
      },
    });
  }
  // The client: Vite's /app/* names carry a content hash, so they never change.
  if (deps.staticDirs?.client) {
    await app.register(fastifyStatic, {
      root: deps.staticDirs.client, prefix: '/', index: ['index.html'], decorateReply: false, wildcard: true,
      setHeaders: (res, path) => {
        res.header('Cache-Control', /[\\/]client[\\/]app[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  app.get('/api/health', async () => {
    const dbOk = await deps.checkDb().catch(() => false);
    return { ok: dbOk, version: BUILD_INFO.version, build: BUILD_INFO.build, db: dbOk ? 'up' : 'down' };
  });

  return app;
}
