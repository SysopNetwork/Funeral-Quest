// 26.12.15.3 06:48PM
// Admin two-factor login, and deleting players and admins, end to end through the admin API.
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../SRC/config/env.js';
import { AdminService } from '../../SRC/server/admin-services/admin-service.js';
import type { AdminRole } from '../../SRC/server/admin-services/admin-store.js';
import { buildApp } from '../../SRC/server/app.js';
import { Game } from '../../SRC/server/engine/game.js';
import type { Encounter } from '../../SRC/server/engine/model.js';
import { createSeededRng } from '../../SRC/server/engine/rng.js';
import { ADMIN_COOKIE, makeLoginTicket, registerAdminRoutes } from '../../SRC/server/routes/admin-routes.js';
import { hashPassword } from '../../SRC/server/security/passwords.js';
import { base32Decode, totpAt } from '../../SRC/server/security/totp.js';
import { MemoryAdminStore } from '../support/memory-admin-store.js';
import { MemoryStore } from '../support/memory-store.js';

const env = loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq' });
const PW = 'correct horse battery';
const hashed = hashPassword(PW);

let store: MemoryStore;
let admins: MemoryAdminStore;
let app: FastifyInstance;
let clock: number;
const tick = (seconds: number): void => { clock += seconds * 1000; };

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 15, 12, 0, 0);
  const now = (): Date => new Date(clock);
  store = new MemoryStore();
  admins = new MemoryAdminStore(store);
  const service = new AdminService({
    admins, store, sessions: store, game: new Game(store, createSeededRng(3)), secret: env.sessionSecret, now,
    runMaintenanceNow: async () => { throw new Error('unused'); },
  });
  app = await buildApp({ env, checkDb: async () => true, routes: (a) => registerAdminRoutes(a, { env, admins, service, now, loginPolicy: async () => ({ maxFailures: 3, pauseMs: 15 * 60_000 }) }) });
});

async function addAdmin(username: string, role: AdminRole): Promise<number> {
  return (await admins.createAdmin(username, await hashed, role)).id;
}
interface Session { cookie: string; csrf: string }
const passwordStep = (username: string, password = PW) => app.inject({ method: 'POST', url: '/admin/api/login', payload: { username, password } });
const codeStep = (ticket: string, code: string) => app.inject({ method: 'POST', url: '/admin/api/login/2fa', payload: { ticket, code } });
function sessionOf(res: Awaited<ReturnType<typeof passwordStep>>): Session {
  expect(res.statusCode).toBe(200);
  const c = res.cookies.find((x) => x.name === ADMIN_COOKIE)!;
  return { cookie: `${ADMIN_COOKIE}=${c.value}`, csrf: res.json().csrf };
}
const login = async (username: string): Promise<Session> => sessionOf(await passwordStep(username));
const get = (s: Session, url: string) => app.inject({ method: 'GET', url, headers: { cookie: s.cookie } });
const send = (s: Session, url: string, payload?: unknown) =>
  app.inject({ method: 'POST', url, headers: { cookie: s.cookie, 'x-csrf-token': s.csrf }, payload: payload as object | undefined });

/** Turns two-factor on for a logged-in admin; returns the secret and the recovery codes. */
async function enable2fa(s: Session): Promise<{ key: Buffer; codes: string[] }> {
  const setup = await send(s, '/admin/api/me/2fa/setup', { password: PW });
  expect(setup.statusCode).toBe(200);
  const key = base32Decode(setup.json().secret);
  const on = await send(s, '/admin/api/me/2fa/enable', { code: totpAt(key, clock) });
  expect(on.statusCode).toBe(200);
  tick(30); // the code just used can't be used again
  return { key, codes: on.json().recoveryCodes };
}
async function loginWith2fa(username: string, code: string) {
  const first = await passwordStep(username);
  expect(first.statusCode).toBe(200);
  expect(first.json().needs2fa).toBe(true);
  return codeStep(first.json().ticket, code);
}

describe('two-factor login', () => {
  it('set-up needs the password and a working code; then the password alone gives no session', async () => {
    await addAdmin('boss', 'owner');
    const s = await login('boss');
    expect((await send(s, '/admin/api/me/2fa/setup', { password: 'wrong wrong wrong' })).statusCode).toBe(400);
    const setup = await send(s, '/admin/api/me/2fa/setup', { password: PW });
    expect(setup.json().uri).toMatch(/^otpauth:\/\/totp\//);
    expect(setup.json().qrSvg).toMatch(/^<svg /);
    // Not on until a code proves the app has it.
    expect((await get(s, '/admin/api/me/2fa')).json()).toEqual({ enabled: false, pending: true, recoveryCodesLeft: 0 });
    expect((await send(s, '/admin/api/me/2fa/enable', { code: '000000' })).statusCode).toBe(400);
    const key = base32Decode(setup.json().secret);
    const on = await send(s, '/admin/api/me/2fa/enable', { code: totpAt(key, clock) });
    expect(on.json().recoveryCodes).toHaveLength(10);
    expect((await get(s, '/admin/api/me/2fa')).json()).toEqual({ enabled: true, pending: false, recoveryCodesLeft: 10 });

    tick(30);
    const first = await passwordStep('boss');
    expect(first.json()).toMatchObject({ admin: null, needs2fa: true });
    expect(first.cookies.find((c) => c.name === ADMIN_COOKIE)).toBeUndefined();
    const res = await codeStep(first.json().ticket, totpAt(key, clock));
    const s2 = sessionOf(res);
    expect(res.json().admin.twoFactor).toBe(true);
    expect((await get(s2, '/admin/api/status')).statusCode).toBe(200);
    expect(admins.auditRows.at(-1)).toMatchObject({ action: 'admin.login', after: { secondFactor: 'totp' } });
  });

  it('each code works once; the next 30-second code works', async () => {
    await addAdmin('boss', 'owner');
    const { key } = await enable2fa(await login('boss'));
    const code = totpAt(key, clock);
    sessionOf(await loginWith2fa('boss', code));
    const replay = await loginWith2fa('boss', code);
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('WRONG_CODE');
    tick(30);
    sessionOf(await loginWith2fa('boss', totpAt(key, clock)));
  });

  it('wrong codes count toward the per-name pause, which then refuses even a right code', async () => {
    await addAdmin('boss', 'owner');
    const { key } = await enable2fa(await login('boss'));
    const ticket: string = (await passwordStep('boss')).json().ticket;
    for (let i = 0; i < 3; i++) expect((await codeStep(ticket, '000000')).statusCode).toBe(401);
    expect((await codeStep(ticket, totpAt(key, clock))).statusCode).toBe(429);
    expect((await passwordStep('boss')).statusCode).toBe(429);
    expect(admins.auditRows.filter((r) => r.action === 'admin.login_2fa_failed')).toHaveLength(3);
  });

  it('the ticket expires, cannot be forged, and only works for an admin with two-factor on', async () => {
    await addAdmin('boss', 'owner');
    const otherId = await addAdmin('other', 'owner');
    const plainId = await addAdmin('plain', 'owner');
    const { key } = await enable2fa(await login('boss'));
    const other = await enable2fa(await login('other'));
    const first = await passwordStep('boss');
    const ticket: string = first.json().ticket;
    tick(5 * 60 + 1);
    expect((await codeStep(ticket, totpAt(key, clock))).json().error.code).toBe('LOGIN_EXPIRED');
    // Boss's ticket relabelled for "other", with other's own valid code: the signature refuses it,
    // so knowing a code without that admin's password gets nowhere.
    const fresh: string = (await passwordStep('boss')).json().ticket;
    const forged = [String(otherId), ...fresh.split('.').slice(1)].join('.');
    const res = await codeStep(forged, totpAt(other.key, clock));
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('LOGIN_EXPIRED');
    // Correctly signed for an admin without two-factor: still no way in through this door.
    expect((await codeStep(makeLoginTicket(plainId, clock + 60_000, env.sessionSecret), '123456')).json().error.code).toBe('LOGIN_EXPIRED');
  });

  it('a recovery code works once', async () => {
    await addAdmin('boss', 'owner');
    const { codes } = await enable2fa(await login('boss'));
    const s = sessionOf(await loginWith2fa('boss', codes[0]!.toUpperCase()));
    expect((await get(s, '/admin/api/me/2fa')).json().recoveryCodesLeft).toBe(9);
    expect((await loginWith2fa('boss', codes[0]!)).statusCode).toBe(401);
  });

  it('turning it off needs the password and a code', async () => {
    await addAdmin('boss', 'owner');
    const { key } = await enable2fa(await login('boss'));
    const s = sessionOf(await loginWith2fa('boss', totpAt(key, clock)));
    tick(30);
    expect((await send(s, '/admin/api/me/2fa/disable', { password: PW, code: '000000' })).statusCode).toBe(400);
    expect((await send(s, '/admin/api/me/2fa/disable', { password: 'nope nope nope', code: totpAt(key, clock) })).statusCode).toBe(400);
    expect((await send(s, '/admin/api/me/2fa/disable', { password: PW, code: totpAt(key, clock) })).statusCode).toBe(200);
    expect((await passwordStep('boss')).json().admin.username).toBe('boss');
  });

  it('turning it on logs out your other sessions and keeps this one', async () => {
    await addAdmin('boss', 'owner');
    const here = await login('boss');
    const elsewhere = await login('boss');
    await enable2fa(here);
    expect((await get(here, '/admin/api/status')).statusCode).toBe(200);
    expect((await get(elsewhere, '/admin/api/status')).statusCode).toBe(401);
  });

  it("only an owner can reset another admin's two-factor, which ends their sessions", async () => {
    await addAdmin('boss', 'owner');
    const modId = await addAdmin('mod', 'moderator');
    const { key } = await enable2fa(await login('mod'));
    const mod = sessionOf(await loginWith2fa('mod', totpAt(key, clock)));
    expect((await send(mod, `/admin/api/admins/${modId}/reset-2fa`)).statusCode).toBe(403);
    const boss = await login('boss');
    expect((await send(boss, `/admin/api/admins/${(await admins.findAdminForLogin('boss'))!.id}/reset-2fa`)).statusCode).toBe(400);
    const res = await send(boss, `/admin/api/admins/${modId}/reset-2fa`);
    expect(res.json().admin.twoFactor).toBe(false);
    expect((await get(mod, '/admin/api/status')).statusCode).toBe(401);
    expect((await passwordStep('mod')).json().admin.username).toBe('mod');
  });

  it('secrets never leave the server after set-up', async () => {
    await addAdmin('boss', 'owner');
    const s = await login('boss');
    await enable2fa(s);
    const listed = JSON.stringify((await get(s, '/admin/api/admins')).json());
    expect(listed).toContain('"twoFactor":true');
    expect(listed).not.toMatch(/secret|recovery|v1\./i);
    expect(JSON.stringify(admins.auditRows)).not.toMatch(/v1\.|[a-z2-7]{4}-[a-z2-7]{4}/);
  });
});

describe('deleting a player', () => {
  it('is owner-only, needs the logon name typed exactly, and removes them for good', async () => {
    const p = store.addPlayer({ logonName: 'mort', displayName: 'Mortimer' });
    await store.createSession('h1', p.id, new Date(clock + 60_000));
    store.data.chat.push({ id: 1, pid: p.id, kind: 'say', body: 'hello', at: new Date() });
    await addAdmin('adm', 'admin');
    await addAdmin('boss', 'owner');
    const adm = await login('adm');
    expect((await send(adm, `/admin/api/players/${p.id}/delete`, { confirm: 'mort' })).statusCode).toBe(403);
    const boss = await login('boss');
    expect((await send(boss, `/admin/api/players/${p.id}/delete`, { confirm: 'Mortimer' })).statusCode).toBe(400);
    expect(store.data.players.has(p.id)).toBe(true);
    const res = await send(boss, `/admin/api/players/${p.id}/delete`, { confirm: 'mort' });
    expect(res.statusCode).toBe(200);
    expect(store.data.players.has(p.id)).toBe(false);
    expect(await store.getSession('h1')).toBeNull();
    expect(store.data.chat[0]).toMatchObject({ pid: null, body: 'hello' });
    expect((await get(boss, `/admin/api/players/${p.id}`)).statusCode).toBe(404);
    expect(admins.auditRows.at(-1)).toMatchObject({ action: 'player.delete', targetId: String(p.id), before: { logonName: 'mort', displayName: 'Mortimer' } });
  });

  it('is refused while another player is inside their parlor', async () => {
    const target = store.addPlayer({ logonName: 'mort' });
    const visitor = store.addPlayer();
    store.data.encounters.set(visitor.id, { screen: 'parlor', data: {}, offers: [], scene: null, lockedTargetId: target.id } as unknown as Encounter);
    await addAdmin('boss', 'owner');
    const res = await send(await login('boss'), `/admin/api/players/${target.id}/delete`, { confirm: 'mort' });
    expect(res.statusCode).toBe(409);
    expect(store.data.players.has(target.id)).toBe(true);
  });
});

describe('deleting an admin', () => {
  it('owner-only, never yourself, name typed exactly; their sessions end and the log keeps their name', async () => {
    const bossId = await addAdmin('boss', 'owner');
    await addAdmin('boss2', 'owner'); // so only the "not yourself" rule can refuse boss deleting boss
    const modId = await addAdmin('mod', 'moderator');
    const mod = await login('mod');
    expect((await send(mod, `/admin/api/admins/${bossId}/delete`, { confirm: 'boss' })).statusCode).toBe(403);
    const boss = await login('boss');
    const self = await send(boss, `/admin/api/admins/${bossId}/delete`, { confirm: 'boss' });
    expect(self.statusCode).toBe(400);
    expect(self.json().error.message).toContain('your own');
    expect((await send(boss, `/admin/api/admins/${modId}/delete`, { confirm: 'MOD' })).statusCode).toBe(400);
    expect((await send(boss, `/admin/api/admins/${modId}/delete`, { confirm: 'mod' })).statusCode).toBe(200);
    expect((await get(mod, '/admin/api/status')).statusCode).toBe(401);
    expect((await passwordStep('mod')).statusCode).toBe(401);
    expect((await get(boss, '/admin/api/admins')).json().admins.map((a: { username: string }) => a.username)).toEqual(['boss', 'boss2']);
    const log = (await get(boss, '/admin/api/audit')).json().items as Array<{ action: string; adminName: string | null }>;
    expect(log.find((r) => r.action === 'admin.login' && r.adminName === 'mod')).toBeTruthy();
    expect(log.find((r) => r.action === 'admin.delete')).toMatchObject({ adminName: 'boss' });
  });
});
