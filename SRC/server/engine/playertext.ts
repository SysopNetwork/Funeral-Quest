// 26.11.25.9 11:12PM
/** Cleaning text that players type (fortunes, taunts, letters, announcements). */
import type { Ctx } from './game.js';
import { applySwearFilter } from './accounts.js';

/**
 * No color codes (players can't fake system text), the swear filter when the admin has it on
 * (public text only), and a length cap. Line breaks are kept only when `multiline` is set.
 */
export async function cleanText(ctx: Ctx, text: string, max: number, opts: { multiline?: boolean; filter?: boolean } = {}): Promise<string> {
  let t = text.replace(/`/g, '').replace(/\r\n?/g, '\n');
  t = opts.multiline ? t.replace(/\n{3,}/g, '\n\n') : t.replace(/\n+/g, ' ');
  t = t.trim();
  if (opts.filter !== false) t = applySwearFilter(t, await ctx.s.content.swearWords(), ctx.settings['server.swearFilter'] === true);
  return t.slice(0, max);
}
