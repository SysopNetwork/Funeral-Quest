// 26.12.15.3 06:48PM
/** Server entry point. */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import { ConfigError, loadEnv } from '../config/env.js';
import { createDb } from '../database/db.js';
import { buildApp } from './app.js';
import { BUILD_INFO } from './build-info.js';
import { Accounts } from './engine/accounts.js';
import { ChatService } from './chat/chat-service.js';
import { Hub } from './chat/hub.js';
import { Game } from './engine/game.js';
import { maintainIfDue, runMaintenance, type MaintReport } from './engine/maintenance.js';
import { AdminService } from './admin-services/admin-service.js';
import { SqlAdminStore } from './admin-services/sql-admin-store.js';
import { registerAdminRoutes } from './routes/admin-routes.js';
import { loginPolicyFrom } from './security/login-throttle.js';
import { createDefaultRng } from './engine/rng.js';
import { SqlStore } from './persistence/sql-store.js';
import { registerGameRoutes, sweepIdleSessions } from './routes/game-routes.js';

const SWEEP_MS = 30_000;

async function main(): Promise<void> {
  let env;
  try {
    env = loadEnv();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const db = createDb(env.db);
  const store = new SqlStore(db);
  // The hub stamps broadcasts with the game time zone (read per message from settings).
  let timeZone = 'UTC';
  const hub = new Hub(() => new Date(), () => timeZone);
  const game = new Game(store, createDefaultRng(), hub);
  const chat = new ChatService(store, hub);
  const accounts = new Accounts(store);
  const rng = createDefaultRng();

  // The admin panel: its own store and service; it reaches the game through the Game API.
  let announce: (report: MaintReport) => void = () => undefined;
  const admins = new SqlAdminStore(db);
  const adminService = new AdminService({
    admins, store, sessions: store, game, push: hub, secret: env.sessionSecret,
    runMaintenanceNow: async () => {
      const report = await store.transaction((s) => runMaintenance(s, rng, new Date()));
      announce(report);
      return report;
    },
  });

  const app = await buildApp({
    env,
    checkDb: async () => {
      await sql`SELECT 1`.execute(db);
      return true;
    },
    routes: async (a) => {
      await registerGameRoutes(a, { env, store, sessions: store, game, accounts, hub, chat });
      await registerAdminRoutes(a, { env, admins, service: adminService, loginPolicy: async () => loginPolicyFrom(await store.transaction((s) => s.settings())) });
    },
    staticDirs: staticDirs(),
  });

  app.log.info(`Funeral Quest ${BUILD_INFO.version} (build ${BUILD_INFO.build}) starting`);

  // Daily maintenance at the admin's time and time zone. A brand-new game (day 0) runs it at
  // once, as the original's server_init did. Checked at boot and then every 30 seconds.
  announce = (report) => {
    for (const name of report.closed) hub.broadcast(`${name} closes shop and leaves town.`);
    hub.reconnectAll();
    app.log.info({ maintenance: report }, `Maintenance ran: day ${report.newGameAge} begins${report.reset ? ' (tournament reset)' : ''}`);
  };
  const checkMaintenance = async (): Promise<void> => {
    timeZone = (await store.transaction((s) => s.settings()))['maint.timeZone'] as string;
    const report = await maintainIfDue(store, rng, new Date());
    if (report) announce(report);
  };
  await checkMaintenance();

  // Idle sessions end like the original's inactivity kick (a sale in progress completes).
  let sweeping = false;
  const sweeper = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    checkMaintenance()
      .then(() => sweepIdleSessions(store, game, new Date(), hub, async (id) => (await store.transaction((s) => s.getPlayer(id)))?.displayName ?? null))
      .then((n) => { if (n > 0) app.log.info(`Ended ${n} idle session(s)`); })
      .catch((err) => app.log.error({ err }, 'maintenance or session sweep failed'))
      .finally(() => { sweeping = false; });
  }, SWEEP_MS);

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`${signal} received, shutting down`);
    clearInterval(sweeper);
    await app.close();
    await db.destroy();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: env.host, port: env.port });
}

void main();

/**
 * Built output sits beside the server (BUILD/out/{server,client,assets}). Running from source
 * (npm run dev) serves the art from SRC/assets and the client only if it has been built;
 * normally the Vite dev server (npm run dev:client) serves the client instead.
 */
function staticDirs(): { client?: string; assets?: string; admin?: string } {
  const here = dirname(fileURLToPath(import.meta.url));
  const compiled = import.meta.url.endsWith('.js');
  const client = compiled ? join(here, '..', 'client') : resolve('BUILD/out/client');
  const assets = compiled ? join(here, '..', 'assets') : resolve('SRC/assets');
  const admin = compiled ? join(here, '..', 'admin') : resolve('BUILD/out/admin');
  return {
    admin: existsSync(join(admin, 'index.html')) ? admin : undefined,
    client: existsSync(join(client, 'index.html')) ? client : undefined,
    assets: existsSync(assets) ? assets : undefined,
  };
}
