// 26.11.25.2 09:56PM
/**
 * Password hashing (replaces the original's plaintext st_password - DOCS/GAMEPLAY.MD §14 D2).
 * Argon2id with OWASP-recommended minimum parameters (19 MiB memory, 2 iterations).
 * The encoded hash carries its own salt and parameters, so they can be raised later and
 * old hashes are upgraded transparently on the next successful logon (needsRehash).
 */
import { hash, verify } from '@node-rs/argon2';

// Algorithm.Argon2id is an ambient const enum (value 2), which verbatimModuleSyntax cannot import.
const ARGON2ID = 2;

const PARAMS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456, // KiB
  timeCost: 2,
  parallelism: 1,
} as const;

/** The original allowed 1-20 characters; modern minimum is 8, and long passphrases are fine. */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export function passwordProblem(pw: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Your password must be at least ${PASSWORD_MIN} characters.`;
  if (pw.length > PASSWORD_MAX) return `Your password is too long (${PASSWORD_MAX} characters max).`;
  return null;
}

export function hashPassword(pw: string): Promise<string> {
  return hash(pw, PARAMS);
}

export async function verifyPassword(encoded: string, pw: string): Promise<boolean> {
  try {
    return await verify(encoded, pw);
  } catch {
    return false; // malformed hash: treat as a failed logon, never as an error page
  }
}

export function needsRehash(encoded: string): boolean {
  const m = /\$argon2id\$v=\d+\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(encoded);
  if (!m) return true;
  return +m[1]! < PARAMS.memoryCost || +m[2]! < PARAMS.timeCost;
}
