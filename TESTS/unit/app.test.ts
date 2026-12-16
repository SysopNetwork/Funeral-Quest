// 26.12.15.5 07:17PM
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { loadEnv, trustedProxies } from '../../SRC/config/env.js';
import { buildApp } from '../../SRC/server/app.js';
import { BUILD_INFO } from '../../SRC/server/build-info.js';
import { STATEMENT_COUNT, TABLE_COUNT } from '../../SRC/database/migrations/0001_initial.js';

const env = loadEnv({
  NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq',
});

describe('app skeleton', () => {
  it('health reports build and db state', async () => {
    const app = await buildApp({ env, checkDb: async () => true });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, db: 'up', version: BUILD_INFO.version, build: BUILD_INFO.build });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });
  it('a database failure shows as down, not as a crash', async () => {
    const app = await buildApp({ env, checkDb: async () => { throw new Error('ECONNREFUSED secret-host:3306'); } });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json()).toMatchObject({ ok: false, db: 'down' });
    expect(res.body).not.toContain('secret-host');
  });
  it('unhandled errors never leak internals to the client', async () => {
    const app = await buildApp({ env, checkDb: async () => true });
    app.get('/api/boom', async () => { throw new Error('SELECT * FROM players -- internal detail'); });
    const res = await app.inject({ method: 'GET', url: '/api/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on the server. Please try again.' } });
  });
  it('every response names the running build, so open pages can offer a reload', async () => {
    const app = await buildApp({ env, checkDb: async () => true });
    for (const url of ['/api/health', '/no/such/route']) {
      expect((await app.inject({ url })).headers['x-fq-build']).toBe(BUILD_INFO.build);
    }
  });

  it('behind nginx, the client address is the one nginx added, never one the client wrote', async () => {
    const ipApp = async (vars: Record<string, string>) => buildApp({
      env: loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq', ...vars }),
      checkDb: async () => true, routes: async (a) => { a.get('/ip', async (req) => ({ ip: req.ip })); },
    });
    const ip = async (app: FastifyInstance, remoteAddress: string, xff: string) =>
      (await app.inject({ url: '/ip', remoteAddress, headers: { 'x-forwarded-for': xff } })).json().ip;
    const proxied = await ipApp({ FQ_TRUST_PROXY: 'true' });
    // nginx appends the real peer; whatever the client sent comes first.
    expect(await ip(proxied, '127.0.0.1', '6.6.6.6, 203.0.113.9')).toBe('203.0.113.9');
    // Someone reaching the app directly (not through nginx) cannot claim another address.
    expect(await ip(proxied, '198.51.100.4', '6.6.6.6')).toBe('198.51.100.4');
    const direct = await ipApp({ FQ_TRUST_PROXY: 'false' });
    expect(await ip(direct, '127.0.0.1', '6.6.6.6')).toBe('127.0.0.1');
  });

  it('FQ_TRUST_PROXY accepts true, false or a list of proxies, and refuses anything else', () => {
    const problems: string[] = [];
    expect(trustedProxies('true', problems)).toEqual(['loopback']);
    expect(trustedProxies('false', problems)).toEqual([]);
    expect(trustedProxies('127.0.0.1, 173.245.48.0/20, ::1', problems)).toEqual(['127.0.0.1', '173.245.48.0/20', '::1']);
    expect(problems).toEqual([]);
    expect(trustedProxies('1', problems)).toEqual([]);
    expect(trustedProxies('10.0.0.0/99', problems)).toEqual([]);
    expect(problems).toHaveLength(2);
  });

  it('unknown routes return a JSON 404', async () => {
    const app = await buildApp({ env, checkDb: async () => true });
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});

describe('env config', () => {
  it('rejects a short session secret and missing database name', () => {
    expect(() => loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 'short', FQ_DB_USER: 'x' }))
      .toThrow(/FQ_SESSION_SECRET must be at least 32[\s\S]*FQ_DB_NAME is required/);
  });
});

describe('migration 0001', () => {
  it('drops exactly the tables it creates', () => {
    expect(TABLE_COUNT).toBe(STATEMENT_COUNT);
  });
});
