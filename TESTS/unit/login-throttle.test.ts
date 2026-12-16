// 26.12.15.3 06:48PM
// Failed-logon pause per logon name / admin username, across all client addresses.
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../SRC/config/env.js';
import { AdminService } from '../../SRC/server/admin-services/admin-service.js';
import { buildApp } from '../../SRC/server/app.js';
import { Accounts } from '../../SRC/server/engine/accounts.js';
import { Game } from '../../SRC/server/engine/game.js';
import { createSeededRng } from '../../SRC/server/engine/rng.js';
import { registerAdminRoutes } from '../../SRC/server/routes/admin-routes.js';
import { registerGameRoutes } from '../../SRC/server/routes/game-routes.js';
import { LoginThrottle } from '../../SRC/server/security/login-throttle.js';
import { hashPassword } from '../../SRC/server/security/passwords.js';
import { MemoryAdminStore } from '../support/memory-admin-store.js';
import { MemoryStore } from '../support/memory-store.js';

const env = loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq', FQ_TRUST_PROXY: 'false' });
const PW = 'the right password';
const policy = { maxFailures: 3, pauseMs: 15 * 60_000 };

describe('LoginThrottle', () => {
  it('pauses a name after the limit, for the pause length, and success clears it', () => {
    let t = 0;
    const th = new LoginThrottle(() => t);
    for (let i = 0; i < 3; i++) { expect(th.pausedFor('p', 'Bob', policy)).toBe(0); th.failed('p', 'Bob', policy); }
    expect(th.pausedFor('p', 'bob ', policy)).toBe(15); // case and spaces don't dodge it
    expect(th.pausedFor('p', 'Ann', policy)).toBe(0); // other names unaffected
    expect(th.pausedFor('admin', 'Bob', policy)).toBe(0); // separate scopes
    t += 14 * 60_000 + 1;
    expect(th.pausedFor('p', 'Bob', policy)).toBe(1);
    t += 60_000;
    expect(th.pausedFor('p', 'Bob', policy)).toBe(0);
    th.failed('p', 'Bob', policy); th.failed('p', 'Bob', policy);
    th.succeeded('p', 'Bob');
    th.failed('p', 'Bob', policy); th.failed('p', 'Bob', policy);
    expect(th.pausedFor('p', 'Bob', policy)).toBe(0);
  });

  it('a limit of 0 turns it off', () => {
    const th = new LoginThrottle(() => 0);
    const off = { ...policy, maxFailures: 0 };
    for (let i = 0; i < 50; i++) th.failed('p', 'Bob', off);
    expect(th.pausedFor('p', 'Bob', off)).toBe(0);
  });
});

describe('player logon', () => {
  let store: MemoryStore;
  let app: FastifyInstance;
  let t: number;
  beforeEach(async () => {
    store = new MemoryStore();
    Object.assign(store.data.settings, { 'server.loginMaxFailures': 3, 'server.loginPauseMinutes': 15 });
    const game = new Game(store, createSeededRng(3));
    t = Date.parse('2026-11-26T07:00:00Z');
    const now = () => new Date(t);
    app = await buildApp({ env, checkDb: async () => true, routes: (a) => registerGameRoutes(a, { env, store, sessions: store, game, accounts: new Accounts(store), now }) });
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { logonName: 'bob', displayName: 'Bob', parlorName: 'Bob Rest', password: PW, email: 'b@x.io', sex: 'm' } });
    expect(res.statusCode).toBe(200);
  });
  // Each try from a different address: the pause is per name, not per address.
  let n = 0;
  const login = (logonName: string, password: string) =>
    app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: `198.51.100.${++n % 250}`, payload: { logonName, password } });

  it('after 3 wrong passwords from any addresses, even the right one waits; then it works', async () => {
    for (let i = 0; i < 3; i++) expect((await login('bob', 'wrong guess ' + i)).statusCode).toBe(401);
    const paused = await login('bob', PW);
    expect(paused.statusCode).toBe(429);
    expect(paused.json().error.message).toBe('Too many failed logons for that name. Please wait 15 minutes and try again.');
    t += 15 * 60_000;
    expect((await login('bob', PW)).statusCode).toBe(200);
  });

  it('a successful logon forgives earlier typos', async () => {
    for (let i = 0; i < 2; i++) expect((await login('bob', 'typo ' + i)).statusCode).toBe(401);
    expect((await login('bob', PW)).statusCode).toBe(200);
    for (let i = 0; i < 2; i++) expect((await login('bob', 'typo again ' + i)).statusCode).toBe(401);
    expect((await login('bob', PW)).statusCode).toBe(200);
  });

  it('unknown names are paused exactly the same way, so the pause reveals nothing', async () => {
    for (let i = 0; i < 3; i++) expect((await login('nobody', 'x' + i)).statusCode).toBe(401);
    expect((await login('nobody', 'x')).json().error.code).toBe('LOGIN_PAUSED');
  });

  it('other refusals (server full) are not counted as guesses', async () => {
    store.data.settings['server.maxOnline'] = 1;
    store.online.clear(); // Bob is not online, and someone else fills the only place
    store.online.add(999);
    for (let i = 0; i < 5; i++) expect((await login('bob', PW)).json().error.code).toBe('LOGIN_FAILED');
    store.data.settings['server.maxOnline'] = 0;
    expect((await login('bob', PW)).statusCode).toBe(200);
  });
});

describe('admin login', () => {
  it('pauses an admin username after repeated failures and audits the refusal', async () => {
    const store = new MemoryStore();
    const admins = new MemoryAdminStore(store);
    const game = new Game(store, createSeededRng(3));
    const service = new AdminService({ admins, store, sessions: store, game, secret: env.sessionSecret, runMaintenanceNow: async () => { throw new Error('unused'); } });
    const app = await buildApp({ env, checkDb: async () => true, routes: (a) => registerAdminRoutes(a, { env, admins, service, loginPolicy: async () => policy }) });
    await admins.createAdmin('boss', await hashPassword(PW), 'owner');
    let ip = 0;
    const login = (password: string) => app.inject({ method: 'POST', url: '/admin/api/login', remoteAddress: `203.0.113.${++ip}`, payload: { username: 'boss', password } });
    for (let i = 0; i < 3; i++) expect((await login('wrong ' + i)).statusCode).toBe(401);
    expect((await login(PW)).statusCode).toBe(429);
    expect(admins.auditRows.at(-1)!.action).toBe('admin.login_paused');
  });
});
