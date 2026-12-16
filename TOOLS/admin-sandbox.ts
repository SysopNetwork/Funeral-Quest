// 26.12.15.3 06:48PM
/**
 * A throwaway local server for working on the admin panel without a database: the real app and
 * routes over the in-memory test stores, seeded with sample players, news and chat. Nothing is
 * saved. Build first (npm run build), then:
 *
 *   npx tsx TOOLS/admin-sandbox.ts            → http://127.0.0.1:3999/admin/
 *
 * The sandbox owner's generated password is written to BUILD/tmp/admin-sandbox.txt (gitignored)
 * and never printed.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv } from '../SRC/config/env.js';
import { AdminService } from '../SRC/server/admin-services/admin-service.js';
import { buildApp } from '../SRC/server/app.js';
import { Accounts } from '../SRC/server/engine/accounts.js';
import { Game } from '../SRC/server/engine/game.js';
import { runMaintenance } from '../SRC/server/engine/maintenance.js';
import { createDefaultRng } from '../SRC/server/engine/rng.js';
import { registerAdminRoutes } from '../SRC/server/routes/admin-routes.js';
import { loginPolicyFrom } from '../SRC/server/security/login-throttle.js';
import { registerGameRoutes } from '../SRC/server/routes/game-routes.js';
import { hashPassword } from '../SRC/server/security/passwords.js';
import { MemoryAdminStore } from '../TESTS/support/memory-admin-store.js';
import { MemoryStore } from '../TESTS/support/memory-store.js';

const PORT = 3999;
const env = loadEnv({
  NODE_ENV: 'development', FQ_SESSION_SECRET: randomBytes(32).toString('hex'), FQ_DB_NAME: 'sandbox', FQ_DB_USER: 'sandbox',
  FQ_PUBLIC_URL: `http://127.0.0.1:${PORT}`, FQ_LOG_LEVEL: 'warn',
});

const store = new MemoryStore({}, 4);
const admins = new MemoryAdminStore(store);
const game = new Game(store, createDefaultRng());
const rng = createDefaultRng();
const service = new AdminService({ admins, store, sessions: store, game, secret: env.sessionSecret, runMaintenanceNow: () => store.transaction((s) => runMaintenance(s, rng, new Date())) });

// Sample town.
const names = [['Mortimer', 'Rest Easy'], ['Ann', 'Final Curtain'], ['Bob', 'Six Feet Under'], ['Gravesy', 'Dust to Dust'], ['Lucy', 'Eternal Rest']];
names.forEach(([n, parlor], i) => store.addPlayer({ displayName: n!, parlorName: parlor!, logonName: n!.toLowerCase(), bpTotal: 900 - i * 170, bpToday: 40 - i * 6, isMale: i % 2 === 0, tags: { wood: i, silver: 2, gold: 1 }, email: `${n!.toLowerCase()}@example.com` }));
store.addPlayer({ displayName: 'Closedguy', parlorName: 'Gone Now', status: 'closed' });
await store.createSession('sandbox-online', 1, new Date(Date.now() + 3_600_000));
await store.transaction(async (s) => {
  await s.addNews(4, 'front', 'A new parlor (Eternal Rest) run by Lucy has been opened!');
  await s.addNews(4, 'crime', '`4Bob was beaten up by Ann!');
  await s.addChatLog(2, 'say', 'Anyone want to buy a slightly used hearse?');
  await s.addChatLog(3, 'me', 'Bob sips his mochachino.');
});

const password = randomBytes(9).toString('base64url');
await admins.createAdmin('sandbox', await hashPassword(password), 'owner');
await admins.createAdmin('modsandbox', await hashPassword(password), 'moderator');
mkdirSync(resolve('BUILD/tmp'), { recursive: true });
writeFileSync(resolve('BUILD/tmp/admin-sandbox.txt'), `sandbox (owner) / modsandbox (moderator)\n${password}\n`);

const out = (p: string): string | undefined => (existsSync(resolve(`BUILD/out/${p}/index.html`)) ? resolve(`BUILD/out/${p}`) : undefined);
const app = await buildApp({
  env, checkDb: async () => true,
  routes: async (a) => {
    await registerGameRoutes(a, { env, store, sessions: store, game, accounts: new Accounts(store) });
    await registerAdminRoutes(a, { env, admins, service, loginPolicy: async () => loginPolicyFrom(await store.transaction((s) => s.settings())) });
  },
  staticDirs: { client: out('client'), admin: out('admin'), assets: resolve('SRC/assets') },
});
await app.listen({ host: '127.0.0.1', port: PORT });
console.log(`Admin sandbox on http://127.0.0.1:${PORT}/admin/ (credentials in BUILD/tmp/admin-sandbox.txt)`);
