// 26.11.25.2 09:56PM
/**
 * Session and CSRF tokens (replaces the original's IP-address sessions - GAMEPLAY.MD §14 D1).
 *
 * - The browser holds a random 256-bit session token in an HttpOnly cookie.
 * - The database stores only SHA-256(token), so a leaked database cannot be replayed as cookies.
 * - The CSRF token is an HMAC of the session hash under the server secret: stateless to check,
 *   bound to one session, and useless to anyone who cannot read the page.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function csrfTokenFor(sessionHash: string, secret: string): string {
  return createHmac('sha256', secret).update(`csrf:${sessionHash}`).digest('base64url');
}

export function csrfTokenValid(sessionHash: string, secret: string, presented: string | undefined): boolean {
  if (!presented) return false;
  const expected = Buffer.from(csrfTokenFor(sessionHash, secret));
  const given = Buffer.from(presented);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Single-use button tokens for scenes (see `DOCS/ARCHITECTURE.MD` §3.2). Short and URL-safe. */
export function newActionToken(): string {
  return randomBytes(12).toString('base64url');
}
