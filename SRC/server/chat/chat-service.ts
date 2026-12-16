// 26.11.25.9 11:12PM
/**
 * The Pale Horse Cafe chat - port of commands_bar.cpp process_chat_input / process_chat_command
 * (DOCS/GAMEPLAY.MD §11). Messages arrive over the WebSocket; only players whose current
 * screen is the cafe can talk.
 */
import { applySwearFilter } from '../engine/accounts.js';
import type { Store } from '../engine/store.js';
import { TAG_TYPES, type TagType } from '../engine/model.js';
import type { Hub } from './hub.js';

const FLOOD_WINDOW_MS = 5000;
const FLOOD_MAX = 6;

/** Original get_time_difference_in_text, approximately: "12 sec", "3 min", "2 hrs". */
export function sinceText(from: Date, now: Date): string {
  const s = Math.max(0, Math.round((now.getTime() - from.getTime()) / 1000));
  if (s < 60) return `${s} sec`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} hrs`;
}

const HELP = '\n** `$Cafe chat help **`w\n\n'
  + '`w/yell `$to send a message to everyone\n`w/me`$ to do a custom action\n'
  + '`w/all `$to see who is online now\n'
  + '`w/give name tag_type `$to give a tag. Example: `w/give Seth gold\n'
  + '`w/info `$to show how many BP\'s, turns and tags you have now.\n'
  + '`w/tv on (or off) `$to control the cafe tv.\n';

export class ChatService {
  private readonly recent = new Map<number, number[]>();

  constructor(private readonly store: Store, private readonly hub: Hub, private readonly now: () => Date = () => new Date()) {}

  /** A line typed in the cafe. Returns false when it was not accepted (not in the cafe). */
  async say(playerId: number, raw: string): Promise<boolean> {
    const ctx = await this.store.transaction(async (s) => {
      const enc = await s.getEncounter(playerId);
      const me = await s.getPlayer(playerId);
      return { inCafe: enc?.screen === 'cafe', me, settings: await s.settings(), words: await s.content.swearWords() };
    });
    if (!ctx.inCafe || !ctx.me || ctx.me.status !== 'active') return false;
    const me = ctx.me;

    const t = this.now().getTime();
    const times = (this.recent.get(playerId) ?? []).filter((x) => t - x < FLOOD_WINDOW_MS);
    if (times.length >= FLOOD_MAX) {
      this.hub.chatTo(playerId, '`4Slow down a little - the others can\'t keep up.');
      return true;
    }
    times.push(t);
    this.recent.set(playerId, times);

    const max = ctx.settings['chat.maxMessageLength'] as number;
    const filterOn = ctx.settings['server.swearFilter'] === true;
    const clean = (s: string): string => applySwearFilter(s.replace(/`/g, '').replace(/[\r\n]+/g, ' ').trim(), ctx.words, filterOn).slice(0, max);
    const text = raw.replace(/[\r\n]+/g, ' ').trim();
    if (text === '') return true;

    if (!text.startsWith('/')) {
      const line = clean(text);
      if (line === '') return true;
      this.hub.cafe(`\`$${me.displayName}: \`w${line}`);
      await this.store.transaction((s) => s.addChatLog(me.id, 'say', line));
      return true;
    }

    const [command = '', ...rest] = text.slice(1).split(' ');
    const args = rest.join(' ');
    switch (command.toLowerCase()) {
      case '?':
        this.hub.chatTo(playerId, HELP);
        break;
      case 'who': {
        const others = this.hub.cafeOccupants().filter((o) => o.id !== playerId);
        this.hub.chatTo(playerId, others.length === 0 ? '`$You are the only one here.' : `\`$Other people here: ${others.map((o) => o.name).join(', ')}`);
        break;
      }
      case 'info': {
        const visits = (ctx.settings['parlors.visitsPerDay'] as number) - me.visitsToday;
        this.hub.chatTo(playerId, `\`5You have \`w${me.turns}\`5 turns left today and \`w${visits}\`5 parlor visits.\nToday's BP's: \`w${me.bpToday.toLocaleString('en-US')}\`5, total BP's: \`w${me.bpTotal.toLocaleString('en-US')}\`5.\n`
          + `Casket tags: \`w${me.tags.wood}\`5 Wood, \`w${me.tags.silver}\`5 Silver, \`w${me.tags.gold}\`5 Gold.`);
        break;
      }
      case 'all': {
        const list = await this.store.transaction((s) => s.onlinePlayers());
        const now = this.now();
        let out = '\n`wName                 Status            Last hit\n`$-----------------------------------------------';
        for (const p of list) out += `\n${p.name.padEnd(20)} ${p.location.padEnd(12)}  ${sinceText(p.lastSeen, now)}`;
        this.hub.chatTo(playerId, out);
        break;
      }
      case 'me': {
        const action = clean(args);
        if (action) {
          this.hub.cafe(`\`$${me.displayName} ${action}`);
          await this.store.transaction((s) => s.addChatLog(me.id, 'me', action));
        }
        break;
      }
      case 'yell': {
        const yell = clean(args);
        if (yell) {
          this.hub.broadcast(`${me.displayName} yells: ${yell}`);
          await this.store.transaction((s) => s.addChatLog(me.id, 'yell', yell));
        }
        break;
      }
      case 'tv': {
        const v = args.trim().toLowerCase();
        if (v === '') this.hub.chatTo(playerId, this.hub.tvOn ? '`5The TV is currently on.' : '`5The TV is currently off, that stuff will rot your brain.');
        else if (v === 'on') { this.hub.tvOn = true; this.hub.chatTo(playerId, '`5You turn the tv on.'); }
        else { this.hub.tvOn = false; this.hub.chatTo(playerId, '`5You turn the tv off.'); }
        break;
      }
      case 'give':
        await this.give(playerId, args);
        break;
      default:
        this.hub.chatTo(playerId, 'Unknown command.  Do /? for the list.');
    }
    return true;
  }

  /** Original ChatGiveTag: "/give name wood|silver|gold" to someone in the cafe. */
  private async give(playerId: number, args: string): Promise<void> {
    const [who = '', kind = ''] = args.trim().split(/\s+/);
    const target = this.hub.cafeOccupants().find((o) => who !== '' && o.name.toLowerCase().includes(who.toLowerCase()));
    if (!target) {
      this.hub.chatTo(playerId, `\`5You look around the room but don't see anyone with \`w'${who}'\`5 in their name.`);
      return;
    }
    const type = TAG_TYPES.find((t) => t === kind.toLowerCase()) as TagType | undefined;
    if (!type) {
      this.hub.chatTo(playerId, '`5Valid tag types are wood, silver and gold.');
      return;
    }
    const label = { wood: 'Wood', silver: 'Silver', gold: 'Gold' }[type];
    const line = await this.store.transaction(async (s) => {
      const [first, second] = playerId < target.id ? [playerId, target.id] : [target.id, playerId];
      const a = await s.getPlayer(first, true);
      const b = await s.getPlayer(second, true);
      const me = a?.id === playerId ? a : b;
      const them = a?.id === target.id ? a : b;
      if (!me || !them) return null;
      if (me.tags[type] < 1) return `\`5${me.displayName} looks in ${me.isMale ? 'his' : 'her'} pocket for a ${label} tag but comes up empty.`;
      if (me.id === them.id) return `\`5${me.displayName} absently tosses a ${label} tag into the air and catches it.`;
      const limit = (await s.settings())['chat.tagsReceivablePerDay'] as number;
      if (them.tagsReceivedToday >= limit) {
        return limit === 0
          ? `\`5${me.displayName} is unable to give \`w${them.displayName} \`5a ${label} tag. (the admin has disabled tag transfer)`
          : `\`5${me.displayName} is unable to give \`w${them.displayName} \`5a ${label} tag. (${them.isMale ? "he's" : "she's"} already received ${them.tagsReceivedToday} today)`;
      }
      me.tags[type]--;
      them.tags[type]++;
      them.tagsReceivedToday++;
      await s.savePlayer(me);
      await s.savePlayer(them);
      return `\`5${me.displayName} gives \`w${them.displayName} \`5a ${label} tag.`;
    });
    if (line) this.hub.cafe(line);
  }
}
