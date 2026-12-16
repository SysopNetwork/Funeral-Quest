// 26.11.25.4 10:42PM
// The player HTTP API end to end (in-memory store): sessions, CSRF, auth and a full sale.
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../SRC/config/env.js';
import { buildApp } from '../../SRC/server/app.js';
import { Accounts } from '../../SRC/server/engine/accounts.js';
import { Game } from '../../SRC/server/engine/game.js';
import { createSeededRng } from '../../SRC/server/engine/rng.js';
import { registerGameRoutes, SESSION_COOKIE, sweepIdleSessions } from '../../SRC/server/routes/game-routes.js';
import type { Scene } from '../../SRC/shared/protocol.js';
import { MemoryStore } from '../support/memory-store.js';

const env = loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq' });
const signup = { logonName: 'seth', displayName: 'Seth', parlorName: 'Restful Acres', password: 'correct horse', email: 'seth@example.com', sex: 'm' };

let store: MemoryStore;
let game: Game;
let app: FastifyInstance;
let clock: Date;

beforeEach(async () => {
  store = new MemoryStore();
  Object.assign(store.data.settings, { 'events.normalOdds': 0, 'events.riskOdds': 0, 'events.scriptOdds': 0 });
  game = new Game(store, createSeededRng(9));
  clock = new Date('2026-11-26T12:00:00Z');
  app = await buildApp({
    env, checkDb: async () => true,
    routes: (a) => registerGameRoutes(a, { env, store, sessions: store, game, accounts: new Accounts(store), now: () => clock }),
  });
});

const cookieOf = (res: { cookies: Array<{ name: string; value: string }> }): string =>
  `${SESSION_COOKIE}=${res.cookies.find((c) => c.name === SESSION_COOKIE)!.value}`;
const button = (s: Scene, label: string): string => s.buttons.find((b) => b.label === label)!.token;

async function register(): Promise<{ cookie: string; csrf: string; scene: Scene }> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: signup });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  return { cookie: cookieOf(res), csrf: body.session.csrf, scene: body.scene };
}

describe('player API', () => {
  it('register → newspaper → morning → customer → sale, all through HTTP', async () => {
    const { cookie, csrf, scene } = await register();
    expect(scene.kind).toBe('news');
    const act = async (s: Scene, label: string): Promise<Scene> => {
      const res = await app.inject({ method: 'POST', url: '/api/action', headers: { cookie, 'x-csrf-token': csrf }, payload: { token: button(s, label) } });
      expect(res.statusCode).toBe(200);
      return res.json().scene;
    };
    const morning = await act(scene, 'Continue');
    expect(morning.picture).toBe('flash/morning_coffee.swf');
    const desk = await act(morning, 'Continue');
    const customer = await act(desk, 'Wait for customer');
    expect(customer.buttons).toHaveLength(5);
    const sold = await act(customer, 'Done');
    expect(sold.status.bpTotal).toBeGreaterThan(0);
    expect(sold.status.turns).toBe(14);
  });

  it('the session cookie is HttpOnly and SameSite=Lax; the database holds only its hash', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: signup });
    const c = res.cookies.find((x) => x.name === SESSION_COOKIE)!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Lax');
    expect([...store.data.sessions.keys()]).not.toContain(c.value);
  });

  it('actions need the CSRF token', async () => {
    const { cookie, scene } = await register();
    const res = await app.inject({ method: 'POST', url: '/api/action', headers: { cookie }, payload: { token: button(scene, 'Continue') } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('BAD_CSRF');
  });

  it('no cookie, no game - and the IP address alone never identifies a player (D1)', async () => {
    await register();
    const res = await app.inject({ method: 'GET', url: '/api/scene' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('NOT_LOGGED_ON');
  });

  it('wrong password: same message as unknown name; right password logs on', async () => {
    await register();
    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { logonName: 'seth', password: 'nope nope nope' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.message).toBe('Unknown logon name or wrong password.');
    const ok = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { logonName: 'seth', password: 'correct horse' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().scene.kind).toBe('news');
  });

  it('logging on again ends the old session', async () => {
    const first = await register();
    await app.inject({ method: 'POST', url: '/api/auth/login', payload: { logonName: 'seth', password: 'correct horse' } });
    const res = await app.inject({ method: 'GET', url: '/api/scene', headers: { cookie: first.cookie } });
    expect(res.statusCode).toBe(401);
  });

  it('idle sessions expire after the admin setting; the sweeper completes an abandoned sale', async () => {
    store.data.settings['server.idleKickMinutes'] = 4;
    const { cookie, csrf, scene } = await register();
    const act = async (s: Scene, label: string): Promise<Scene> =>
      (await app.inject({ method: 'POST', url: '/api/action', headers: { cookie, 'x-csrf-token': csrf }, payload: { token: button(s, label) } })).json().scene;
    const desk = await act(await act(scene, 'Continue'), 'Continue');
    await act(desk, 'Wait for customer');
    clock = new Date(clock.getTime() + 5 * 60_000);
    expect((await app.inject({ method: 'GET', url: '/api/scene', headers: { cookie } })).statusCode).toBe(401);
    expect(await sweepIdleSessions(store, game, clock)).toBe(1);
    expect(store.player(1).plots).toBe(1); // the sale was completed for them
  });

  it('player search finds partial names', async () => {
    const { cookie } = await register();
    store.addPlayer({ displayName: 'Akiko' });
    const res = await app.inject({ method: 'GET', url: '/api/players/search?q=kik', headers: { cookie } });
    expect(res.json().players).toEqual([{ id: 2, displayName: 'Akiko', parlorName: 'Parlor2' }]);
  });

  it('rejects malformed input without leaking details', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { ...signup, sex: 'x', extra: 1 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toEqual({ code: 'BAD_REQUEST', message: 'Some of the information sent was not valid.' });
  });
});
