// 26.12.15.3 06:48PM
/**
 * Turns off two-factor login for one admin from the command line: the way back in for an owner
 * who lost both their authenticator app and their recovery codes (or after FQ_SESSION_SECRET
 * changed, which makes stored two-factor secrets unreadable). Ends that admin's sessions and
 * writes an audit row. Anyone who can run this already controls the server.
 *
 *   npm run admin:2fa-reset -- <username>       (from source)
 *   npm run db:admin-2fa-reset -- <username>    (on a server, compiled build)
 */
import { loadEnv } from '../config/env.js';
import { SqlAdminStore } from '../server/admin-services/sql-admin-store.js';
import { createDb } from './db.js';

async function main(): Promise<void> {
  const [username] = process.argv.slice(2);
  if (!username) {
    console.error('Usage: admin:2fa-reset <username>');
    process.exitCode = 2;
    return;
  }
  const env = loadEnv();
  const db = createDb(env.db);
  try {
    const admins = new SqlAdminStore(db);
    const found = await admins.findAdminForLogin(username);
    if (!found) {
      console.error(`No admin named ${username}.`);
      process.exitCode = 2;
      return;
    }
    await admins.setAdminTotp(found.id, { secretEnc: null, enabled: false, lastStep: null, recoveryHashes: [] });
    await admins.deleteAdminSessionsFor(found.id);
    await admins.audit({ adminId: null, action: 'admin.2fa_reset_cli', targetType: 'admin', targetId: found.id, before: { twoFactor: found.twoFactor }, after: { twoFactor: false } });
    console.log(`Two-factor login is off for "${found.username}". They log in with their password and can set it up again under My account.`);
  } finally {
    await db.destroy();
  }
}

await main();
