// 26.11.26.1 12:04AM
// The logon-screen info endpoint and static serving of the client and game art.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../SRC/config/env.js';
import { buildApp } from '../../SRC/server/app.js';
import { Accounts } from '../../SRC/server/engine/accounts.js';
import { Game } from '../../SRC/server/engine/game.js';
import { createSeededRng } from '../../SRC/server/engine/rng.js';
import { registerGameRoutes } from '../../SRC/server/routes/game-routes.js';
import { MemoryStore } from '../support/memory-store.js';

const env = loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq' });

function fixtureDirs(): { client: string; assets: string; admin: string } {
  const root = mkdtempSync(join(tmpdir(), 'fq-static-'));
  const client = join(root, 'client');
  const assets = join(root, 'assets');
  const admin = join(root, 'admin');
  mkdirSync(join(admin, 'app'), { recursive: true });
  writeFileSync(join(admin, 'index.html'), '<!doctype html><title>Funeral Quest Admin</title>');
  mkdirSync(join(client, 'app'), { recursive: true });
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(client, 'index.html'), '<!doctype html><title>Funeral Quest</title>');
  writeFileSync(join(client, 'app', 'index-abc123.js'), 'console.log(1)');
  writeFileSync(join(assets, 'manifest.json'), '{"assets":{}}');
  return { client, assets, admin };
}

async function makeApp(store = new MemoryStore()) {
  return buildApp({
    env, checkDb: async () => true,
    routes: (a) => registerGameRoutes(a, { env, store, sessions: store, game: new Game(store, createSeededRng(1)), accounts: new Accounts(store) }),
    staticDirs: fixtureDirs(),
  });
}

describe('GET /api/server', () => {
  it('reports the server name, logon message and sign-up state', async () => {
    const store = new MemoryStore();
    Object.assign(store.data.settings, { 'server.name': 'Deathville East', 'server.logonMessage': '`$Welcome!' });
    const app = await makeApp(store);
    const body = (await app.inject({ url: '/api/server' })).json();
    expect(body.name).toBe('Deathville East');
    expect(body.logonMessage).toEqual([{ t: 'Welcome!', c: '$' }]);
    expect(body.version).toMatch(/^1\./);
    expect(typeof body.signupsOpen).toBe('boolean');
  });

  it('says why sign-ups are closed when the town is full', async () => {
    const store = new MemoryStore();
    Object.assign(store.data.settings, { 'server.maxPlayers': 0 });
    const body = (await (await makeApp(store)).inject({ url: '/api/server' })).json();
    expect(body.signupsOpen).toBe(false);
    expect(body.signupsClosedReason).toContain('The town is full');
  });
});

describe('static files', () => {
  it('serves the admin panel at /admin/, never cached or indexed', async () => {
    const app = await makeApp();
    const bare = await app.inject({ url: '/admin' });
    expect(bare.statusCode).toBe(301);
    expect(bare.headers.location).toBe('/admin/');
    const page = await app.inject({ url: '/admin/' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Funeral Quest Admin');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['x-robots-tag']).toContain('noindex');
  });

  it('serves the client page, its hashed bundle (immutable) and the game art', async () => {
    const app = await makeApp();
    const page = await app.inject({ url: '/' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Funeral Quest');
    expect(page.headers['cache-control']).toBe('no-cache');
    const js = await app.inject({ url: '/app/index-abc123.js' });
    expect(js.statusCode).toBe(200);
    expect(js.headers['cache-control']).toContain('immutable');
    expect(js.headers['content-security-policy']).toContain("script-src 'self'");
    // The client gives each showing of a play-once animation its own blob: URL so it restarts.
    expect(js.headers['content-security-policy']).toContain("img-src 'self' data: blob:");
    const art = await app.inject({ url: '/assets/manifest.json' });
    expect(art.statusCode).toBe(200);
  });

  it('keeps API 404s as JSON and never serves files outside the roots', async () => {
    const app = await makeApp();
    const api = await app.inject({ url: '/api/nope' });
    expect(api.statusCode).toBe(404);
    expect(api.json().error.code).toBe('NOT_FOUND');
    const escape = await app.inject({ url: '/assets/..%2f..%2fclient/index.html' });
    expect(escape.statusCode).toBeGreaterThanOrEqual(400);
  });
});
