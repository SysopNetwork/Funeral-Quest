// 26.11.25.1 09:41PM
import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from '../../SRC/server/security/passwords.js';
import { csrfTokenFor, csrfTokenValid, hashSessionToken, newSessionToken } from '../../SRC/server/security/tokens.js';

describe('passwords (Argon2id)', () => {
  it('hashes and verifies; never stores the plaintext', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(h).not.toContain('correct horse battery');
    expect(await verifyPassword(h, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(h, 'Correct horse battery')).toBe(false);
  });
  it('salts every hash', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });
  it('a malformed stored hash fails closed instead of throwing', async () => {
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
  });
  it('fresh hashes do not need rehash; weak or foreign ones do', async () => {
    expect(needsRehash(await hashPassword('pw-long-enough'))).toBe(false);
    expect(needsRehash('$argon2id$v=19$m=4096,t=1,p=1$c2FsdA$aGFzaA')).toBe(true);
  });
  it('length rules', () => {
    expect(passwordProblem('short')).not.toBeNull();
    expect(passwordProblem('long enough')).toBeNull();
  });
});

describe('session and CSRF tokens', () => {
  it('session tokens are 256-bit random and stored only as a hash', () => {
    const t = newSessionToken();
    expect(Buffer.from(t, 'base64url')).toHaveLength(32);
    expect(newSessionToken()).not.toBe(t);
    expect(hashSessionToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(t)).not.toContain(t);
  });
  it('CSRF token is bound to the session and the server secret', () => {
    const secret = 'x'.repeat(40);
    const s1 = hashSessionToken(newSessionToken());
    const s2 = hashSessionToken(newSessionToken());
    const tok = csrfTokenFor(s1, secret);
    expect(csrfTokenValid(s1, secret, tok)).toBe(true);
    expect(csrfTokenValid(s2, secret, tok)).toBe(false);
    expect(csrfTokenValid(s1, 'y'.repeat(40), tok)).toBe(false);
    expect(csrfTokenValid(s1, secret, undefined)).toBe(false);
    expect(csrfTokenValid(s1, secret, tok.slice(1))).toBe(false);
  });
});
