// 26.12.15.6 07:26PM
import { isIP } from 'node:net';
/**
 * Deployment configuration from environment variables (.env). Only things that differ per
 * installation and must not be editable from the web live here: network, database, secrets.
 * Gameplay and server behavior are admin settings (SRC/shared/settings.ts).
 */

export interface EnvConfig {
  nodeEnv: 'development' | 'production' | 'test';
  host: string;
  port: number;
  publicUrl: string;
  /**
   * The reverse proxies whose X-Forwarded-For the app believes, as addresses, CIDR ranges or the
   * presets loopback/linklocal/uniquelocal; empty = none. A header is only believed when the
   * connection really comes from one of these, so a value a client writes itself never counts.
   */
  trustedProxies: string[];
  adminPath: string;
  logLevel: string;
  sessionSecret: string;
  db: { host: string; port: number; name: string; user: string; password: string };
}

export class ConfigError extends Error {}

export function loadEnv(env: NodeJS.ProcessEnv = process.env): EnvConfig {
  const problems: string[] = [];
  const str = (k: string, fallback?: string): string => {
    const v = env[k] ?? fallback;
    if (v === undefined || v === '') { problems.push(`${k} is required`); return ''; }
    return v;
  };
  const num = (k: string, fallback: number): number => {
    const raw = env[k];
    if (raw === undefined || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65535) { problems.push(`${k} must be a port number`); return fallback; }
    return n;
  };

  const nodeEnv = (env.NODE_ENV ?? 'development') as EnvConfig['nodeEnv'];
  if (!['development', 'production', 'test'].includes(nodeEnv)) problems.push('NODE_ENV must be development, production or test');

  const sessionSecret = str('FQ_SESSION_SECRET');
  if (sessionSecret && sessionSecret.length < 32) problems.push('FQ_SESSION_SECRET must be at least 32 characters');

  const adminPath = env.FQ_ADMIN_PATH ?? '/admin';
  if (!/^\/[a-z0-9-]{1,40}$/i.test(adminPath)) problems.push('FQ_ADMIN_PATH must look like /admin');

  const cfg: EnvConfig = {
    nodeEnv,
    host: env.FQ_HOST ?? '127.0.0.1',
    port: num('FQ_PORT', 3000),
    publicUrl: str('FQ_PUBLIC_URL', nodeEnv === 'production' ? undefined : 'http://localhost:3000'),
    trustedProxies: trustedProxies(env.FQ_TRUST_PROXY ?? (nodeEnv === 'production' ? 'true' : 'false'), problems),
    adminPath,
    logLevel: env.FQ_LOG_LEVEL ?? (nodeEnv === 'production' ? 'info' : 'debug'),
    sessionSecret,
    db: {
      host: env.FQ_DB_HOST ?? '127.0.0.1',
      port: num('FQ_DB_PORT', 3306),
      name: str('FQ_DB_NAME'),
      user: str('FQ_DB_USER'),
      password: env.FQ_DB_PASSWORD ?? '',
    },
  };
  if (problems.length > 0) throw new ConfigError(`Configuration problems:\n - ${problems.join('\n - ')}`);
  return cfg;
}

/**
 * FQ_TRUST_PROXY: which reverse proxies to believe. "true" = loopback (a reverse proxy such as
 * nginx on the same server, the usual deployment); "false" = none; or a comma list of addresses, CIDR ranges and the
 * presets loopback/linklocal/uniquelocal (e.g. a CDN's published ranges). Never "trust everything":
 * that believes the leftmost X-Forwarded-For entry, which the client writes itself.
 */
export function trustedProxies(raw: string, problems: string[]): string[] {
  const v = raw.trim();
  if (v === '' || v.toLowerCase() === 'false') return [];
  if (v.toLowerCase() === 'true') return ['loopback'];
  const list = v.split(',').map((x) => x.trim()).filter(Boolean);
  const bad = list.filter((x) => !['loopback', 'linklocal', 'uniquelocal'].includes(x) && !validCidr(x));
  if (bad.length) problems.push(`FQ_TRUST_PROXY: not an address, range or preset: ${bad.join(', ')}`);
  return bad.length ? [] : list;
}

function validCidr(x: string): boolean {
  const [addr = '', bits, extra] = x.split('/');
  const kind = isIP(addr);
  if (!kind || extra !== undefined) return false;
  if (bits === undefined) return true;
  const n = Number(bits);
  return /^\d{1,3}$/.test(bits) && n >= 0 && n <= (kind === 4 ? 32 : 128);
}
