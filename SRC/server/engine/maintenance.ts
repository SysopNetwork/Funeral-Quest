// 26.11.25.6 10:56PM
/**
 * Daily maintenance - port of maint.cpp maint_new_day() and reset_game.cpp
 * (DOCS/GAMEPLAY.MD §12.4-12.5), in the original's order.
 *
 * Runs once per maintenance period (operator-chosen time of day and time zone, see
 * ../maint/schedule.ts). The whole run is one transaction holding the game_state row lock,
 * and it re-checks "is it due?" under that lock, so it can never run twice for one period.
 */
import { isMaintDue } from '../maint/schedule.js';
import type { Player, Settings } from './model.js';
import type { Rng } from './rng.js';
import { rewardText } from './stats.js';
import type { GameStore, Store } from './store.js';
import { cash } from './text.js';

export interface MaintReport {
  newGameAge: number;
  reset: boolean;
  topSeller: string | null;
  closed: string[];
  newsTitle: string | null;
  randomRewardTo: string | null;
}

const num = (s: Settings, k: string): number => s[k] as number;

/** Runs maintenance if the current period has not had it yet. Returns null when not due. */
export function maintainIfDue(store: Store, rng: Rng, now: Date): Promise<MaintReport | null> {
  return store.transaction(async (s) => {
    const settings = await s.settings();
    const state = await s.lockGameState();
    const schedule = { timeOfDay: settings['maint.timeOfDay'] as string, timeZone: settings['maint.timeZone'] as string };
    if (state.gameAge > 0 && !isMaintDue(now, state.lastMaintAt, schedule)) return null;
    return runMaintenance(s, rng, now);
  });
}

/** One maintenance run (also used by the admin's "run maintenance now"). Call inside a transaction. */
export async function runMaintenance(s: GameStore, rng: Rng, now: Date): Promise<MaintReport> {
  const settings = await s.settings();
  let state = await s.lockGameState();
  const tourn = settings['tournament.enabled'] === true;
  const days = num(settings, 'tournament.days');
  let reset = false;

  // The day after the final tournament day: the world ends (original reset_game + server_init).
  if (tourn && state.gameAge === days + 1) {
    await s.resetWorld();
    reset = true;
    state = await s.gameState();
  }

  const endsTomorrow = tourn && state.gameAge === days;
  const luckBonus = num(settings, 'rewards.topBonusLuck');
  const bpBonus = num(settings, 'rewards.topBonusBp');

  // Top seller of the day (process_highest_seller_of_the_day).
  const top = await s.topSellerToday(state.gameAge);
  if (top) {
    await s.setTopYesterday({ name: top.displayName, parlor: top.parlorName, bp: top.bpToday });
    if (!endsTomorrow) {
      await s.enqueue(top.id, [
        { type: 'text', text: `\`wCongratulations!\n\`$You were the top seller for yesterday.  You earn \`w${cash(luckBonus)}\`$ luck and \`w${cash(bpBonus)}\`$ Bury Points.\n` },
        { type: 'var', stat: 'luck', amount: luckBonus },
        { type: 'var', stat: 'bp', amount: bpBonus },
      ], 'high');
    }
  } else {
    await s.setTopYesterday(null);
  }

  // Top three parlors by total Bury Points (process_highest_parlor_of_the_day).
  if (!endsTomorrow) {
    const podium = await s.topPlayersByTotal(3);
    const places = ['You ran the top parlor in town yesterday.', 'You were the second highest parlor in town yesterday.', 'You were the third highest parlor in town yesterday.'];
    const shares = [1, 0.5, 0.25];
    for (let i = 0; i < podium.length; i++) {
      const luck = Math.trunc(luckBonus * shares[i]!), bp = Math.trunc(bpBonus * shares[i]!);
      const sep = i === 0 ? '  ' : ' ';
      await s.enqueue(podium[i]!.id, [
        { type: 'text', text: `\`wCongratulations!\n\`$${places[i]}${sep}You earn \`w${cash(luck)}\`$ luck and \`w${cash(bp)}\`$ Bury Points.\n` },
        { type: 'var', stat: 'luck', amount: luck },
        { type: 'var', stat: 'bp', amount: bp },
      ], 'high');
    }
  }

  // A new day.
  const age = state.gameAge + 1;
  await s.setGameAge(age, now);
  const endsToday = tourn && age === days + 1;

  // Every active player (process_users_for_maint / do_maint_on_user).
  const closed: string[] = [];
  for (const id of await s.activePlayerIds()) {
    const p = await s.getPlayer(id, true);
    if (!p) continue;
    p.bpToday = 0;
    p.yangsSentToday = 0;
    p.tagsReceivedToday = 0;
    if (endsToday) p.yangsSentToday = num(settings, 'yangs.deliveriesPerDay');
    if (p.lastGameDay + num(settings, 'maint.inactiveDays') < age) {
      p.status = 'closed';
      closed.push(p.displayName); // original broadcast: "X closes shop and leaves town."
    }
    if (p.lastGameDay + 1 < age) p.policeProtected = false;
    if (p.status === 'active' && settings['maint.closeZeroBp'] === true && p.bpTotal === 0 && !(await s.isOnline(p.id))) {
      p.status = 'closed';
      closed.push(p.displayName); // "X closes shop and leaves town without a single sale."
    }
    await s.savePlayer(p);
  }

  // The day's newspaper (add_random_news_sayings).
  let newsTitle: string | null = null;
  let randomRewardTo: string | null = null;
  if (endsToday) {
    const [winner] = await s.topPlayersByTotal(1);
    if (winner) {
      await s.addNews(age, 'front', '`7TOURNAMENT WINNER HAS BEEN DECLARED!\r\n');
      await s.addNews(age, 'front', `\`^With ${cash(winner.bpTotal)} Bury Points and ${cash(winner.plots)} plots, ${winner.displayName} has been declared the victor.\r\n\r\n`);
    }
    await s.addNews(age, 'front', '`7GIANT METEOR TO DESTROY THE WORLD AT MIDNIGHT!\r\n');
    await s.addNews(age, 'front', '`^"This is a real bummer, but at least we have time to read our mail and stuff.  But who will bury us?," comments a local astronomer.\r\n\r\n');
    if (winner) await s.addDeed(age, winner.id, `${winner.displayName} won the 'Best Funeral Directory In The Universe' award.`);
    newsTitle = 'TOURNAMENT WINNER HAS BEEN DECLARED!';
  } else {
    const blurbs = (await s.content.newsBlurbs()).filter((b) => age >= b.dayMin && age <= b.dayMax);
    if (blurbs.length > 0) {
      const b = blurbs[rng.random(blurbs.length)]!;
      newsTitle = b.title;
      await s.addNews(age, 'front', `\`7${b.title}\r\n`);
      await s.addNews(age, 'front', `\`^${b.message}\r\n\r\n`);
      if (b.giveRandom) randomRewardTo = await giveRandom(s, rng, b, age);
    }
  }

  return { newGameAge: age, reset, topSeller: top?.displayName ?? null, closed, newsTitle, randomRewardTo };
}

/** Original process_news_mail: today's story rewards one random player (delivered today only). */
async function giveRandom(s: GameStore, rng: Rng, b: Awaited<ReturnType<GameStore['content']['newsBlurbs']>>[number], age: number): Promise<string | null> {
  const ids = await s.activePlayerIds();
  if (ids.length === 0) return null;
  const p: Player | null = await s.getPlayer(ids[rng.random(ids.length)]!);
  if (!p) return null;
  const luck = rng.randomRange(b.luck[0], b.luck[1]);
  const bp = rng.randomRange(b.bp[0], b.bp[1]);
  const turns = rng.randomRange(b.turns[0], b.turns[1]);
  const reward = rewardText([['Bury Point', 'Bury Points', bp], ['luck', 'luck', luck], ['turn', 'turns', turns]]);
  const log = `${b.addLog.replaceAll('*NAME*', p.displayName).replaceAll('*HOME*', p.parlorName)}\n\n`;
  const expires = age + 1;
  await s.enqueue(p.id, [
    { type: 'continue' },
    { type: 'text', text: `${b.giveRandom}${reward}` },
    ...(luck !== 0 ? [{ type: 'var' as const, stat: 'luck' as const, amount: luck }] : []),
    ...(bp !== 0 ? [{ type: 'var' as const, stat: 'bp' as const, amount: bp }] : []),
    ...(turns !== 0 ? [{ type: 'var' as const, stat: 'turns' as const, amount: turns }] : []),
    { type: 'picture', picture: b.picture },
    { type: 'continue' },
    ...(b.addLog ? [{ type: 'news' as const, section: 'front' as const, text: log }] : []),
  ], 'high', expires);
  return p.displayName;
}
