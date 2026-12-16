// 26.11.26.8 01:32AM
/**
 * Accounts: sign-up and logon rules (port of new_user.cpp and check_name_and_password in
 * funeral.cpp, with the modern security fixes: hashed passwords, real sessions - GAMEPLAY.MD
 * §2 and §14 D1, D2, D8, D11).
 */
import { randomBytes } from 'node:crypto';
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from '../security/passwords.js';
import { tournamentEndsToday } from './game.js';
import type { NewPlayer, Player, Settings } from './model.js';
import type { GameStore, Store } from './store.js';

export interface RegisterInput {
  logonName: string;
  displayName: string;
  parlorName: string;
  password: string;
  email: string;
  sex: 'm' | 'f';
}

/** `badCredentials` marks a wrong name or password (counted by the logon throttle), not other refusals. */
export type AccountResult = { ok: true; player: Player } | { ok: false; message: string; badCredentials?: true };

/** Original strip_dangerous_stuff: removes ?|=/\;:,{}@+`<>%$ and every character code >= 123. */
export function stripDangerous(s: string): string {
  return [...s].filter((ch) => !'?|=/\\;:,{}@+`<>%$'.includes(ch) && ch.charCodeAt(0) < 123).join('');
}

/** Original swear_check (security.cpp): case-insensitive replacement, when the filter is on. */
export function applySwearFilter(text: string, words: Array<{ bad: string; good: string }>, enabled: boolean): string {
  if (!enabled) return text;
  let out = text;
  for (const { bad, good } of words) {
    if (!bad) continue;
    out = out.replace(new RegExp(bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), good);
  }
  return out;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function signupsClosedReason(s: GameStore, settings: Settings): Promise<string | null> {
  const state = await s.gameState();
  const max = settings['server.maxPlayers'] as number;
  if ((await s.countActivePlayers()) >= max) return `The town is full.  (this server allows ${max} players max)  Come back later!`;
  // The original only asked the client to hide sign-up on these days; we enforce it (D11).
  if (state.gameAge === 0) return 'A new game is starting tomorrow, please come back then!';
  if (tournamentEndsToday(settings, state.gameAge)) return 'A new game is starting tomorrow, please come back then!';
  return null;
}

export class Accounts {
  constructor(private readonly store: Store) {}

  register(input: RegisterInput, ip: string | null): Promise<AccountResult> {
    return this.store.transaction(async (s) => {
      const settings = await s.settings();
      const closed = await signupsClosedReason(s, settings);
      if (closed) return fail(closed);

      if (ip && settings['server.onePlayerPerIp'] === true) {
        const state = await s.gameState();
        if ((await s.activePlayersFromIpToday(ip, state.gameAge)).length > 0) {
          return fail('Sorry, this game has activated a rule that only allows one player per IP address per day.');
        }
      }

      const filter = settings['server.swearFilter'] === true;
      const words = await s.content.swearWords();
      const displayName = applySwearFilter(stripDangerous(input.displayName.trim()), words, filter);
      const parlorName = applySwearFilter(stripDangerous(input.parlorName.trim()), words, filter);
      const logonName = input.logonName.trim();
      const email = input.email.trim();

      if (displayName.length < 3) return fail('Your name is too short.  Try a longer one.');
      if (displayName.length > 20) return fail('Your name is too long.  Try a shorter one.');
      if (await s.findPlayerByDisplayName(displayName)) return fail(`Someone is already using the name ${displayName}. Please try another.`);
      if (logonName.length < 3) return fail('Your logon name is too short.  Try a longer one.');
      if (logonName.length > 20) return fail('Your logon name is too long.  Try a shorter one.');
      if (!/^[A-Za-z0-9_.-]+$/.test(logonName)) return fail('Your logon name may only use letters, numbers, dots, dashes and underscores.');
      if (await s.findPlayerByLogon(logonName)) return fail(`Someone is already using the logon name of ${logonName}. Please try another.`);
      if (parlorName.length < 3) return fail('Your funeral parlor name is too short.  Try a longer one.');
      if (parlorName.length > 20) return fail('Your funeral parlor name is too long.  Try a shorter one.');
      const pwProblem = passwordProblem(input.password);
      if (pwProblem) return fail(pwProblem);
      if (email.length > 254 || !EMAIL_RE.test(email)) return fail('Email address required.  (Only used for game purposes)');
      if (input.sex !== 'm' && input.sex !== 'f') return fail('Please choose male or female.');

      const n = (k: string): number => settings[k] as number;
      const fresh: NewPlayer = {
        logonName, passwordHash: await hashPassword(input.password), displayName, parlorName, email,
        isMale: input.sex === 'm', status: 'active', turns: 0, bpTotal: 0, bpToday: 0,
        luck: n('accounts.startingLuck'),
        tags: { wood: n('accounts.startingTagsWood'), silver: n('accounts.startingTagsSilver'), gold: n('accounts.startingTagsGold') },
        plots: n('accounts.startingPlots'), psych: 0, strength: n('accounts.startingStrength'),
        hp: n('accounts.startingHp'), hpMax: n('accounts.startingHp'), vehicleId: 0, visitsToday: 0,
        yangsSentToday: 0, tagsReceivedToday: 0, policeProtected: false, kickedOutOfYangs: false,
        skipIpCheck: false, lastGameDay: 0, money: 500, karma: 50, rating: 40,
      };
      const player = await s.createPlayer(fresh);
      if (ip) await s.recordLogonIp(player.id, ip);
      const state = await s.gameState();
      await s.addNews(state.gameAge, 'front', `\`5A new parlor (${parlorName}) run by ${displayName} has been opened!\r\n\r\n`);
      return { ok: true, player };
    });
  }

  /**
   * Checks a logon. Wrong names and wrong passwords give the same answer, so the form cannot be
   * used to discover which logon names exist.
   */
  async login(logonName: string, password: string, ip: string | null): Promise<AccountResult> {
    // The password check is deliberately slow, so it runs outside any transaction: a burst of
    // logon attempts must not hold the database connections the game needs.
    const found = await this.store.transaction((s) => s.findPlayerByLogon(logonName.trim()));
    // Always run a hash verification so response time doesn't reveal whether the name exists.
    const ok = await verifyPassword(found?.passwordHash ?? (await dummy()), password);
    if (!found || !ok) return badCredentials();
    return this.store.transaction(async (s) => {
      const p = await s.getPlayer(found.id, true);
      // Re-read under lock: the password may have been changed (or the account closed) meanwhile.
      if (!p || p.passwordHash !== found.passwordHash || p.status !== 'active') return badCredentials();

      const settings = await s.settings();
      const maxOnline = settings['server.maxOnline'] as number;
      if (maxOnline > 0 && !(await s.isOnline(p.id)) && (await s.onlineCount()) >= maxOnline) {
        return fail(`Sorry, there are already ${maxOnline} players logged on right now which is the max this server will allow.  Please try again in a few minutes.`);
      }
      if ((await s.whoLocked(p.id)) !== null) {
        return fail('Someone is currently poking around your parlor...please log back on in a few minutes!');
      }
      if (ip && settings['server.onePlayerPerIp'] === true && !p.skipIpCheck) {
        const state = await s.gameState();
        const others = (await s.activePlayersFromIpToday(ip, state.gameAge)).filter((id) => id !== p.id);
        if (others.length > 0) return fail('Sorry, this game has activated a rule that only allows one player per IP address per day.');
      }
      if (needsRehash(p.passwordHash)) {
        p.passwordHash = await hashPassword(password);
        await s.savePlayer(p);
      }
      if (ip) await s.recordLogonIp(p.id, ip);
      return { ok: true, player: p };
    });
  }
}

function fail(message: string): AccountResult {
  return { ok: false, message };
}

function badCredentials(): AccountResult {
  return { ok: false, message: 'Unknown logon name or wrong password.', badCredentials: true };
}

// A real Argon2id hash of a random string, made once, to equalize timing for unknown logon names.
let dummyHash: Promise<string> | null = null;
function dummy(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(24).toString('base64url'));
  return dummyHash;
}
