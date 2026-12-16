// 26.12.15.3 06:48PM
// Two-factor building blocks: RFC 6238 vectors, base32, the encrypted secret, recovery codes, QR SVG.
import { describe, expect, it } from 'vitest';
import {
  base32Decode, base32Encode, decryptSecret, encryptSecret, hashRecoveryCode, hotp, looksLikeRecoveryCode, matchTotp, newRecoveryCodes,
  otpauthUri, qrSvg, totpAt, totpStep,
} from '../../SRC/server/security/totp.js';

const RFC_KEY = Buffer.from('12345678901234567890'); // RFC 6238 appendix B, SHA-1

describe('TOTP (RFC 6238)', () => {
  it.each([
    [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
    [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
  ])('matches the RFC test vector at T=%i', (t, code) => {
    expect(totpAt(RFC_KEY, t * 1000, 8)).toBe(code);
    expect(totpAt(RFC_KEY, t * 1000)).toBe(code.slice(2)); // the 6-digit codes apps show
  });

  it('accepts one step either side of now and nothing further', () => {
    const now = 1_700_000_000_000;
    const s = totpStep(now);
    for (const d of [-1, 0, 1]) expect(matchTotp(RFC_KEY, hotp(RFC_KEY, s + d), now)).toBe(s + d);
    for (const d of [-2, 2]) expect(matchTotp(RFC_KEY, hotp(RFC_KEY, s + d), now)).toBeNull();
    expect(matchTotp(RFC_KEY, '12345', now)).toBeNull();
    expect(matchTotp(RFC_KEY, 'abcdef', now)).toBeNull();
    const code = hotp(RFC_KEY, s);
    expect(matchTotp(RFC_KEY, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(s);
  });
});

describe('base32', () => {
  it('round-trips and matches RFC 4648', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw 6ytb-oi').toString()).toBe('foobar');
    const b = Buffer.from(Array.from({ length: 20 }, (_, i) => i * 13));
    expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
  });
});

describe('secret at rest', () => {
  const server = 'x'.repeat(40);
  it('decrypts with the same server secret only, and refuses tampering', () => {
    const enc = encryptSecret(RFC_KEY, server);
    expect(enc).not.toContain(base32Encode(RFC_KEY));
    expect(decryptSecret(enc, server)!.equals(RFC_KEY)).toBe(true);
    expect(decryptSecret(enc, 'y'.repeat(40))).toBeNull();
    const parts = enc.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(decryptSecret(parts.join('.'), server)).toBeNull();
    expect(decryptSecret('garbage', server)).toBeNull();
  });
});

describe('recovery codes', () => {
  it('are 10 distinct 80-bit codes, matched regardless of case, spaces or dashes', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) {
      expect(c).toMatch(/^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/);
      expect(looksLikeRecoveryCode(c)).toBe(true);
    }
    expect(hashRecoveryCode(codes[0]!.toUpperCase().replace(/-/g, ' '))).toBe(hashRecoveryCode(codes[0]!));
    expect(looksLikeRecoveryCode('123456')).toBe(false);
  });
});

describe('set-up QR code', () => {
  it('is a plain SVG with only drawing markup', () => {
    const uri = otpauthUri('Funeral Quest', 'boss', RFC_KEY);
    expect(uri).toBe('otpauth://totp/Funeral%20Quest%3Aboss?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Funeral+Quest&algorithm=SHA1&digits=6&period=30');
    const svg = qrSvg(uri);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).not.toMatch(/<script|on\w+=|href/i);
    expect(svg).not.toContain('Funeral');
  });
});
