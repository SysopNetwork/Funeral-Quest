// 26.11.26.8 01:32AM
/**
 * Pauses password guessing against one account. Rate limits are per client address; this
 * counts failed logons per logon name (and per admin username) across all addresses, so many
 * addresses guessing at one account are slowed too.
 *
 * - It counts every submitted name, existing or not, and answers the same way for both, so it
 *   never reveals which logon names exist.
 * - While a name is paused even the right password is refused: that is the point.
 * - Logon names are private (players see display names), so other players cannot easily lock
 *   someone out by spamming their name.
 * - Kept in memory: the server is a single process, and a restart simply forgives everyone.
 */
import type { Settings } from '../engine/model.js';

export interface LoginPolicy {
  /** Failed logons for one name before it pauses; 0 = off. */
  maxFailures: number;
  /** How long the failures are remembered, and how long the pause lasts. */
  pauseMs: number;
}

export function loginPolicyFrom(settings: Settings): LoginPolicy {
  return {
    maxFailures: settings['server.loginMaxFailures'] as number,
    pauseMs: (settings['server.loginPauseMinutes'] as number) * 60_000,
  };
}

interface Entry { failures: number; firstAt: number }

/** At most this many names are tracked; the oldest are forgotten first. */
const MAX_TRACKED = 50_000;

export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  private static key(scope: string, name: string): string {
    return `${scope}:${name.trim().toLowerCase()}`;
  }

  private live(k: string, policy: LoginPolicy): Entry | undefined {
    const e = this.entries.get(k);
    if (e && this.now() - e.firstAt >= policy.pauseMs) {
      this.entries.delete(k);
      return undefined;
    }
    return e;
  }

  /** Minutes left in the pause (rounded up), or 0 when the name may try. */
  pausedFor(scope: string, name: string, policy: LoginPolicy): number {
    if (policy.maxFailures <= 0) return 0;
    const e = this.live(LoginThrottle.key(scope, name), policy);
    if (!e || e.failures < policy.maxFailures) return 0;
    return Math.max(1, Math.ceil((e.firstAt + policy.pauseMs - this.now()) / 60_000));
  }

  failed(scope: string, name: string, policy: LoginPolicy): void {
    if (policy.maxFailures <= 0) return;
    const k = LoginThrottle.key(scope, name);
    const e = this.live(k, policy);
    if (e) { e.failures++; return; }
    if (this.entries.size >= MAX_TRACKED) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(k, { failures: 1, firstAt: this.now() });
  }

  succeeded(scope: string, name: string): void {
    this.entries.delete(LoginThrottle.key(scope, name));
  }
}

export function pausedMessage(minutes: number): string {
  return `Too many failed logons for that name. Please wait ${minutes} minute${minutes === 1 ? '' : 's'} and try again.`;
}
