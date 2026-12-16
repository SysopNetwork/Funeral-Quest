// 26.11.26.1 12:04AM
/**
 * Creates an admin account from the command line. This is how the first owner is made: there is
 * never a default admin password.
 *
 *   npm run admin:create -- <username> [owner|admin|moderator]       (from source)
 *   npm run db:admin-create -- <username> [owner|admin|moderator]    (on a server, compiled build)
 *
 * The password is asked for twice with typing hidden, or read from the first line of standard
 * input when piped. The first admin must be an owner.
 */
import { createInterface } from 'node:readline';
import { loadEnv } from '../config/env.js';
import { ADMIN_ROLES, type AdminRole } from '../server/admin-services/admin-store.js';
import { SqlAdminStore } from '../server/admin-services/sql-admin-store.js';
import { hashPassword, passwordProblem } from '../server/security/passwords.js';
import { createDb } from './db.js';

function ask(question: string, hidden: boolean): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // Print the prompt, then swallow the echo of everything typed.
      (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
        if (s.includes(question)) process.stdout.write(question);
        else if (s === '\r\n' || s === '\n') process.stdout.write('\n');
      };
    }
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
  });
}

async function readPipedLine(): Promise<string> {
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) { rl.close(); return line; }
  return '';
}

async function main(): Promise<void> {
  const [username, roleArg = 'owner'] = process.argv.slice(2);
  if (!username || !/^[A-Za-z0-9_.-]{3,40}$/.test(username)) {
    console.error('Usage: admin:create <username> [owner|admin|moderator]   (username: 3-40 letters, numbers, . - _)');
    process.exitCode = 2;
    return;
  }
  const role = roleArg as AdminRole;
  if (!ADMIN_ROLES.includes(role)) {
    console.error(`Unknown role "${roleArg}". Use owner, admin or moderator.`);
    process.exitCode = 2;
    return;
  }

  const env = loadEnv();
  const db = createDb(env.db);
  try {
    const admins = new SqlAdminStore(db);
    if ((await admins.countAdmins()) === 0 && role !== 'owner') {
      console.error('The first admin account must be an owner.');
      process.exitCode = 2;
      return;
    }
    if (await admins.findAdminForLogin(username)) {
      console.error(`An admin named ${username} already exists.`);
      process.exitCode = 2;
      return;
    }
    let password: string;
    if (process.stdin.isTTY) {
      password = await ask('Password: ', true);
      if ((await ask('Password again: ', true)) !== password) {
        console.error('The passwords do not match.');
        process.exitCode = 2;
        return;
      }
    } else {
      password = await readPipedLine();
    }
    const problem = passwordProblem(password);
    if (problem) {
      console.error(problem);
      process.exitCode = 2;
      return;
    }
    const created = await admins.createAdmin(username, await hashPassword(password), role);
    await admins.audit({ adminId: null, action: 'admin.create', targetType: 'admin', targetId: created.id, after: { username, role, via: 'command line' } });
    console.log(`Created ${role} account "${username}". Log in at /admin.`);
  } finally {
    await db.destroy();
  }
}

void main();
