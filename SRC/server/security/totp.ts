// 26.12.15.3 06:48PM
/**
 * Admin two-factor login: time-based one-time passwords (RFC 6238, the codes authenticator apps
 * show), one-use recovery codes, and the QR code that sets an app up.
 *
 * - HMAC-SHA1, 6 digits, 30-second steps: what every common authenticator app expects.
 * - A code is accepted one step either side of now (clock drift), and each step works once:
 *   the caller records the step it matched and refuses anything not newer (see AdminStore.useTotpStep).
 * - The shared secret is stored encrypted (AES-256-GCM) under a key derived from the server's
 *   FQ_SESSION_SECRET, so a copy of the database alone cannot mint codes. Changing that secret
 *   makes stored secrets unreadable; recovery codes (hashes, not encrypted) still work, and
 *   `npm run db:admin-2fa-reset` clears two-factor from the command line.
 * - Recovery codes carry 80 random bits and are stored as SHA-256 hashes.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import qrcode from 'qrcode-generator';

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

// ── base32 (RFC 4648, no padding): how authenticator apps take the secret ─────
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error('Not base32');
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

// ── HOTP / TOTP ──────────────────────────────────────────────────────────────
/** RFC 4226 HOTP. `digits` above 6 only for the RFC test vectors. */
export function hotp(key: Uint8Array, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(msg).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

export function totpAt(key: Uint8Array, nowMs: number, digits = TOTP_DIGITS): string {
  return hotp(key, totpStep(nowMs), digits);
}

/** The time step `code` matches, within one step of now, or null. Spaces in the code are ignored. */
export function matchTotp(key: Uint8Array, code: string, nowMs: number): number | null {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const now = totpStep(nowMs);
  for (const step of [now, now - 1, now + 1]) {
    const expect = Buffer.from(hotp(key, step));
    if (timingSafeEqual(expect, Buffer.from(c))) return step;
  }
  return null;
}

export function newTotpSecret(): Buffer {
  return randomBytes(20); // 160 bits, the RFC 4226 recommendation for SHA-1
}

export function otpauthUri(issuer: string, account: string, secret: Uint8Array): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const q = new URLSearchParams({ secret: base32Encode(secret), issuer, algorithm: 'SHA1', digits: String(TOTP_DIGITS), period: String(TOTP_STEP_SECONDS) });
  return `otpauth://totp/${label}?${q.toString()}`;
}

// ── secret at rest ───────────────────────────────────────────────────────────
function keyFrom(serverSecret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', serverSecret, 'funeral-quest', 'admin-totp-secret v1', 32));
}

/** `v1.<iv>.<tag>.<ciphertext>`, base64url parts. */
export function encryptSecret(secret: Uint8Array, serverSecret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyFrom(serverSecret), iv);
  const ct = Buffer.concat([c.update(secret), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/** Null when the value was not made with this server secret or was altered. */
export function decryptSecret(stored: string, serverSecret: string): Buffer | null {
  const [v, iv, tag, ct] = stored.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', keyFrom(serverSecret), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]);
  } catch {
    return null;
  }
}

// ── recovery codes ───────────────────────────────────────────────────────────
export const RECOVERY_CODE_COUNT = 10;

/** `abcd-efgh-jkmn-pqrs`: 16 base32 characters, 80 random bits. */
export function newRecoveryCodes(n = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: n }, () => base32Encode(randomBytes(10)).toLowerCase().match(/.{4}/g)!.join('-'));
}

/** Case, spaces and dashes don't matter when a code is typed back. */
export function normalizeRecoveryCode(code: string): string {
  return code.toLowerCase().replace(/[\s-]/g, '');
}

export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(`fq-recovery:${normalizeRecoveryCode(code)}`).digest('hex');
}

export function looksLikeRecoveryCode(code: string): boolean {
  return /^[a-z2-7]{16}$/.test(normalizeRecoveryCode(code));
}

// ── QR code ──────────────────────────────────────────────────────────────────
/**
 * The QR code as a standalone SVG, drawn here from the module grid (one path, black on white),
 * so the page only ever receives markup this function wrote.
 */
export function qrSvg(text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  const size = n + quiet * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
