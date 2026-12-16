// 26.11.25.4 10:42PM
/** Stat changes with the original clamps (funeral_util.cpp; DOCS/GAMEPLAY.MD §5.6). */
import type { Player } from './model.js';

const MAX = 2_000_000_000;

/**
 * Original exp_mod: adds to today's AND total BP. A loss can never take today's BP below 0 -
 * so a player can only lose Bury Points earned today.
 */
export function expMod(p: Player, amount: number): void {
  let v = amount;
  if (p.bpToday + v < 0) v = -p.bpToday;
  p.bpToday = Math.min(MAX, Math.max(0, p.bpToday + v));
  p.bpTotal = Math.min(MAX, Math.max(0, p.bpTotal + v));
}

/** Original exp_mod_force_total (combat): the total really drops even when today's BP is 0. */
export function expModForceTotal(p: Player, amount: number): void {
  p.bpToday = Math.min(MAX, Math.max(0, p.bpToday + amount));
  p.bpTotal = Math.min(MAX, Math.max(0, p.bpTotal + amount));
}

/** Original luck_mod: clamped 1..100. */
export function luckMod(p: Player, amount: number): void {
  p.luck = Math.min(100, Math.max(1, p.luck + amount));
}

/** Original turns_mod: never below 0. */
export function turnsMod(p: Player, amount: number): void {
  p.turns = Math.min(MAX, Math.max(0, p.turns + amount));
}

/**
 * Original add_reward_text: "\n\nYou earn 3 Bury Points and 2 luck." with losses in red.
 * Call once per stat, in order; `count` tracks how many have been added.
 */
export function rewardText(parts: Array<[name: string, plural: string, amount: number]>): string {
  let s = '';
  let n = 0;
  for (const [one, many, amount] of parts) {
    if (amount === 0) continue;
    const name = Math.abs(amount) === 1 ? one : many;
    n++;
    if (n === 1) {
      s += amount > 0 ? `\n\n\`$You earn \`w${amount}\`$ ${name}` : `\n\n\`4You lose \`w${Math.abs(amount)}\`4 ${name}`;
    } else {
      s += amount > 0 ? ` and \`w${amount}\`$ ${name}` : ` and \`w${Math.abs(amount)}\`4 ${name}`;
    }
  }
  return n > 0 ? `${s}.` : s;
}
