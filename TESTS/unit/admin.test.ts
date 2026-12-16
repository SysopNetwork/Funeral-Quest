// 26.12.15.3 06:48PM
// The admin panel API end to end (in-memory stores): login, sessions, CSRF, roles, audit trail.
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../SRC/config/env.js';
import { AdminService, can } from '../../SRC/server/admin-services/admin-service.js';
import type { AdminRole } from '../../SRC/server/admin-services/admin-store.js';
import { buildApp } from '../../SRC/server/app.js';
import { Game } from '../../SRC/server/engine/game.js';
import { runMaintenance } from '../../SRC/server/engine/maintenance.js';
import { createSeededRng } from '../../SRC/server/engine/rng.js';
import { ADMIN_COOKIE, registerAdminRoutes } from '../../SRC/server/routes/admin-routes.js';
import { hashPassword } from '../../SRC/server/security/passwords.js';
import { MemoryAdminStore } from '../support/memory-admin-store.js';
import { MemoryStore } from '../support/memory-store.js';

const env = loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq' });
const PW = 'correct horse battery';

let store: MemoryStore;
let admins: MemoryAdminStore;
let app: FastifyInstance;

beforeEach(async () => {
  store = new MemoryStore();
  admins = new MemoryAdminStore(store);
  const game = new Game(store, createSeededRng(3));
  const rng = createSeededRng(5);
  const service = new AdminService({
    admins, store, sessions: store, game, secret: env.sessionSecret,
    runMaintenanceNow: () => store.transaction((s) => runMaintenance(s, rng, new Date())),
  });
  app = await buildApp({ env, checkDb: async () => true, routes: (a) => registerAdminRoutes(a, { env, admins, service }) });
});

const hashed = hashPassword(PW);
async function addAdmin(username: string, role: AdminRole): Promise<number> {
  return (await admins.createAdmin(username, await hashed, role)).id;
}

interface Session { cookie: string; csrf: string }
async function login(username: string, password = PW): Promise<Session> {
  const res = await app.inject({ method: 'POST', url: '/admin/api/login', payload: { username, password } });
  expect(res.statusCode).toBe(200);
  const c = res.cookies.find((x) => x.name === ADMIN_COOKIE)!;
  return { cookie: `${ADMIN_COOKIE}=${c.value}`, csrf: res.json().csrf };
}
const get = (s: Session, url: string) => app.inject({ method: 'GET', url, headers: { cookie: s.cookie } });
const send = (s: Session, method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { cookie: s.cookie, 'x-csrf-token': s.csrf }, payload: payload as object | undefined });

describe('admin login and sessions', () => {
  it('rejects a wrong password, audits it, and accepts the right one with a scoped cookie', async () => {
    await addAdmin('boss', 'owner');
    const bad = await app.inject({ method: 'POST', url: '/admin/api/login', payload: { username: 'boss', password: 'nope nope nope' } });
    expect(bad.statusCode).toBe(401);
    expect(admins.auditRows.at(-1)!.action).toBe('admin.login_failed');
    const ok = await app.inject({ method: 'POST', url: '/admin/api/login', payload: { username: 'boss', password: PW } });
    expect(ok.statusCode).toBe(200);
    const c = ok.cookies.find((x) => x.name === ADMIN_COOKIE)!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Strict');
    expect(c.path).toBe('/admin');
    expect(ok.json().admin.role).toBe('owner');
  });

  it('an unknown username fails the same way as a wrong password', async () => {
    const res = await app.inject({ method: 'POST', url: '/admin/api/login', payload: { username: 'ghost', password: PW } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.message).toBe('Unknown username or wrong password.');
  });

  it('every admin route needs a session, and writes need the CSRF token', async () => {
    await addAdmin('boss', 'owner');
    expect((await app.inject({ url: '/admin/api/status' })).statusCode).toBe(401);
    const s = await login('boss');
    expect((await get(s, '/admin/api/status')).statusCode).toBe(200);
    const noCsrf = await app.inject({ method: 'POST', url: '/admin/api/game/maintenance', headers: { cookie: s.cookie } });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().error.code).toBe('BAD_CSRF');
  });

  it('a player session cookie is not an admin session', async () => {
    const res = await app.inject({ url: '/admin/api/status', headers: { cookie: 'fq_session=whatever' } });
    expect(res.statusCode).toBe(401);
  });

  it('logout ends the session', async () => {
    await addAdmin('boss', 'owner');
    const s = await login('boss');
    expect((await send(s, 'POST', '/admin/api/logout')).statusCode).toBe(200);
    expect((await get(s, '/admin/api/status')).statusCode).toBe(401);
  });

  it('disabling an admin ends their sessions at once', async () => {
    await addAdmin('boss', 'owner');
    const modId = await addAdmin('mod', 'moderator');
    const owner = await login('boss');
    const mod = await login('mod');
    expect((await send(owner, 'PATCH', `/admin/api/admins/${modId}`, { disabled: true })).statusCode).toBe(200);
    expect((await get(mod, '/admin/api/status')).statusCode).toBe(401);
    const again = await app.inject({ method: 'POST', url: '/admin/api/login', payload: { username: 'mod', password: PW } });
    expect(again.statusCode).toBe(401);
  });
  it('changing the password of an admin ends their existing sessions', async () => {
    await addAdmin('boss', 'owner');
    const modId = await addAdmin('mod', 'moderator');
    const owner = await login('boss');
    const mod = await login('mod');
    expect((await send(owner, 'PATCH', `/admin/api/admins/${modId}`, { password: 'another long password' })).statusCode).toBe(200);
    expect((await get(mod, '/admin/api/status')).statusCode).toBe(401);
    await login('mod', 'another long password');
  });
});

describe('changing your own password', () => {
  const NEW = 'a brand new password';
  it('any role can, with the current password; other sessions end, this one stays', async () => {
    await addAdmin('boss', 'owner');
    await addAdmin('mod', 'moderator');
    const here = await login('mod');
    const elsewhere = await login('mod');
    const bystander = await login('boss');
    const res = await send(here, 'POST', '/admin/api/me/password', { current: PW, password: NEW });
    expect(res.statusCode).toBe(200);
    expect((await get(here, '/admin/api/status')).statusCode).toBe(200);
    expect((await get(elsewhere, '/admin/api/status')).statusCode).toBe(401);
    expect((await get(bystander, '/admin/api/status')).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/admin/api/login', payload: { username: 'mod', password: PW } })).statusCode).toBe(401);
    await login('mod', NEW);
  });

  it('refuses a wrong current password, audits the try, and keeps the old password', async () => {
    await addAdmin('mod', 'moderator');
    const s = await login('mod');
    const res = await send(s, 'POST', '/admin/api/me/password', { current: 'not my password', password: NEW });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('WRONG_PASSWORD');
    expect(admins.auditRows.at(-1)!.action).toBe('admin.password_change_failed');
    await login('mod');
  });

  it('refuses a weak or unchanged password, and needs the CSRF token', async () => {
    await addAdmin('mod', 'moderator');
    const s = await login('mod');
    expect((await send(s, 'POST', '/admin/api/me/password', { current: PW, password: 'short' })).statusCode).toBe(400);
    expect((await send(s, 'POST', '/admin/api/me/password', { current: PW, password: PW })).statusCode).toBe(400);
    const noCsrf = await app.inject({ method: 'POST', url: '/admin/api/me/password', headers: { cookie: s.cookie }, payload: { current: PW, password: NEW } });
    expect(noCsrf.statusCode).toBe(403);
    await login('mod');
  });

  it('the audit row never holds either password', async () => {
    await addAdmin('mod', 'moderator');
    const s = await login('mod');
    await send(s, 'POST', '/admin/api/me/password', { current: PW, password: NEW });
    const row = admins.auditRows.at(-1)!;
    expect(row.action).toBe('admin.password_change');
    expect(JSON.stringify(row)).not.toContain(PW);
    expect(JSON.stringify(row)).not.toContain(NEW);
  });
});

describe('roles are enforced on the server', () => {
  it('the permission table: moderators moderate, admins also edit, owners also run the server', () => {
    expect(can('moderator', 'players.moderate')).toBe(true);
    expect(can('moderator', 'players.edit')).toBe(false);
    expect(can('admin', 'players.edit')).toBe(true);
    expect(can('admin', 'settings.server')).toBe(false);
    expect(can('admin', 'admins.manage')).toBe(false);
    expect(can('owner', 'admins.manage')).toBe(true);
  });

  it('a moderator can kick but not edit a player, change settings or run maintenance', async () => {
    const p = store.addPlayer();
    await addAdmin('mod', 'moderator');
    const s = await login('mod');
    expect((await send(s, 'POST', `/admin/api/players/${p.id}/kick`)).statusCode).toBe(200);
    expect((await send(s, 'PATCH', `/admin/api/players/${p.id}`, { turns: 99 })).statusCode).toBe(403);
    expect((await send(s, 'PATCH', '/admin/api/settings', { 'turns.perDay': 20 })).statusCode).toBe(403);
    expect((await send(s, 'POST', '/admin/api/game/maintenance')).statusCode).toBe(403);
    expect(store.player(p.id).turns).toBe(15);
  });

  it('an admin can change game settings but not server settings or admin accounts', async () => {
    await addAdmin('adm', 'admin');
    const s = await login('adm');
    expect((await send(s, 'PATCH', '/admin/api/settings', { 'turns.perDay': 20 })).statusCode).toBe(200);
    expect((await send(s, 'PATCH', '/admin/api/settings', { 'server.name': 'Mine now' })).statusCode).toBe(403);
    expect((await get(s, '/admin/api/admins')).statusCode).toBe(403);
    expect((await send(s, 'POST', '/admin/api/admins', { username: 'evil', password: PW, role: 'owner' })).statusCode).toBe(403);
    expect(store.data.settings['server.name']).toBe('Funeral Quest');
  });

  it('there is always at least one active owner', async () => {
    const ownerId = await addAdmin('boss', 'owner');
    const s = await login('boss');
    const demote = await send(s, 'PATCH', `/admin/api/admins/${ownerId}`, { role: 'admin' });
    expect(demote.statusCode).toBe(400);
    expect((await send(s, 'PATCH', `/admin/api/admins/${ownerId}`, { disabled: true })).statusCode).toBe(400);
    await addAdmin('boss2', 'owner');
    expect((await send(s, 'PATCH', `/admin/api/admins/${ownerId}`, { role: 'admin' })).statusCode).toBe(200);
  });
});

describe('player management', () => {
  it('edits stats with validation and audits only what changed', async () => {
    const p = store.addPlayer({ bpTotal: 10 });
    await addAdmin('adm', 'admin');
    const s = await login('adm');
    const bad = await send(s, 'PATCH', `/admin/api/players/${p.id}`, { luck: 500, passwordHash: 'x' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toContain('passwordHash cannot be edited');
    const ok = await send(s, 'PATCH', `/admin/api/players/${p.id}`, { luck: 77, tagsGold: 5, bpTotal: 10 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().player.luck).toBe(77);
    expect(ok.json().player).not.toHaveProperty('passwordHash');
    expect(store.player(p.id).tags.gold).toBe(5);
    const entry = admins.auditRows.find((r) => r.action === 'player.edit')!;
    expect(entry.before).toEqual({ luck: 50, tagsGold: 0 });
    expect(entry.after).toEqual({ luck: 77, tagsGold: 5 });
  });

  it('refuses a display name another player already has', async () => {
    store.addPlayer({ displayName: 'Taken' });
    const p = store.addPlayer();
    await addAdmin('adm', 'admin');
    const s = await login('adm');
    const res = await send(s, 'PATCH', `/admin/api/players/${p.id}`, { displayName: 'Taken' });
    expect(res.statusCode).toBe(400);
  });

  it('a password reset ends their sessions and never records the password or hash', async () => {
    const p = store.addPlayer();
    await store.createSession('h1', p.id, new Date(Date.now() + 60_000));
    await addAdmin('adm', 'admin');
    const s = await login('adm');
    expect((await send(s, 'POST', `/admin/api/players/${p.id}/password`, { password: 'short' })).statusCode).toBe(400);
    expect((await send(s, 'POST', `/admin/api/players/${p.id}/password`, { password: 'a brand new password' })).statusCode).toBe(200);
    expect(store.player(p.id).passwordHash).toMatch(/^\$argon2id\$/);
    expect(await store.getSession('h1')).toBeNull();
    const audit = JSON.stringify(admins.auditRows);
    expect(audit).not.toContain('a brand new password');
    expect(audit).not.toContain('argon2');
  });

  it('closing an account ends the session; reopening restores it', async () => {
    const p = store.addPlayer();
    await store.createSession('h1', p.id, new Date(Date.now() + 60_000));
    await addAdmin('mod', 'moderator');
    const s = await login('mod');
    expect((await send(s, 'POST', `/admin/api/players/${p.id}/close`)).json().player.status).toBe('closed');
    expect(await store.getSession('h1')).toBeNull();
    expect((await send(s, 'POST', `/admin/api/players/${p.id}/reopen`)).json().player.status).toBe('active');
    expect(admins.auditRows.map((r) => r.action)).toEqual(expect.arrayContaining(['player.close', 'player.reopen']));
  });

  it('searches players by name, logon, parlor or email', async () => {
    store.addPlayer({ displayName: 'Mortimer', parlorName: 'Rest Easy' });
    store.addPlayer({ displayName: 'Bob' });
    await addAdmin('mod', 'moderator');
    const s = await login('mod');
    const res = (await get(s, '/admin/api/players?q=easy')).json();
    expect(res.total).toBe(1);
    expect(res.rows[0].displayName).toBe('Mortimer');
  });
});

describe('settings, game control, news and chat', () => {
  it('rejects an invalid value and a broken combination, and applies a good change to the game', async () => {
    await addAdmin('adm', 'admin');
    const s = await login('adm');
    expect((await send(s, 'PATCH', '/admin/api/settings', { 'turns.perDay': -5 })).statusCode).toBe(400);
    expect((await send(s, 'PATCH', '/admin/api/settings', { 'negotiation.priceWood': 999999 })).statusCode).toBe(400);
    expect((await send(s, 'PATCH', '/admin/api/settings', { 'nope.nope': 1 })).statusCode).toBe(400);
    const ok = await send(s, 'PATCH', '/admin/api/settings', { 'turns.perDay': 25 });
    expect(ok.statusCode).toBe(200);
    expect((await store.transaction((t) => t.settings()))['turns.perDay']).toBe(25);
    const entry = admins.auditRows.find((r) => r.action === 'settings.update')!;
    expect(entry.after).toEqual({ 'turns.perDay': 25 });
  });

  it('runs maintenance now and the game day advances', async () => {
    await addAdmin('adm', 'admin');
    const s = await login('adm');
    const before = store.data.state.gameAge;
    const res = await send(s, 'POST', '/admin/api/game/maintenance');
    expect(res.statusCode).toBe(200);
    expect(store.data.state.gameAge).toBe(before + 1);
    expect(admins.auditRows.at(-1)!.action).toBe('game.maintenance');
  });

  it('posts and deletes news; moderators delete chat lines', async () => {
    const p = store.addPlayer({ displayName: 'Chatty' });
    await store.transaction((t) => t.addChatLog(p.id, 'say', 'something rude'));
    await addAdmin('adm', 'admin');
    await addAdmin('mod', 'moderator');
    const a = await login('adm');
    const posted = (await send(a, 'POST', '/admin/api/news', { section: 'front', body: '`$City Hall: the cemetery is full.' })).json();
    expect(posted.items).toHaveLength(1);
    const m = await login('mod');
    expect((await send(m, 'POST', '/admin/api/news', { section: 'front', body: 'nope' })).statusCode).toBe(403);
    expect((await send(m, 'DELETE', `/admin/api/news/${posted.items[0].id}`)).statusCode).toBe(200);
    const chat = (await get(m, '/admin/api/chat')).json();
    expect(chat.items[0].playerName).toBe('Chatty');
    expect((await send(m, 'DELETE', `/admin/api/chat/${chat.items[0].id}`)).statusCode).toBe(200);
    expect(store.data.chat).toHaveLength(0);
  });
});

describe('the admin path is chosen by the operator', () => {
  it('FQ_ADMIN_PATH moves the API and scopes the cookie to it', async () => {
    const env2 = loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq', FQ_ADMIN_PATH: '/backstage' });
    const s2 = new MemoryStore();
    const a2 = new MemoryAdminStore(s2);
    const service = new AdminService({ admins: a2, store: s2, sessions: s2, secret: env2.sessionSecret, game: new Game(s2, createSeededRng(1)), runMaintenanceNow: () => s2.transaction((t) => runMaintenance(t, createSeededRng(2), new Date())) });
    const app2 = await buildApp({ env: env2, checkDb: async () => true, routes: (a) => registerAdminRoutes(a, { env: env2, admins: a2, service }) });
    await a2.createAdmin('boss', await hashed, 'owner');
    expect((await app2.inject({ method: 'POST', url: '/admin/api/login', payload: { username: 'boss', password: PW } })).statusCode).toBe(404);
    const ok = await app2.inject({ method: 'POST', url: '/backstage/api/login', payload: { username: 'boss', password: PW } });
    expect(ok.statusCode).toBe(200);
    expect(ok.cookies.find((c) => c.name === ADMIN_COOKIE)!.path).toBe('/backstage');
  });
});
