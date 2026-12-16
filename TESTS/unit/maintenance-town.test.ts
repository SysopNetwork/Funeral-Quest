// 26.11.25.6 11:20PM
// Daily maintenance (maint.cpp) and the town locations (GAMEPLAY.MD §6-§8, §12.4-12.5, §13).
import { beforeEach, describe, expect, it } from 'vitest';
import type { Scene } from '../../SRC/shared/protocol.js';
import { stripRichText } from '../../SRC/shared/richtext.js';
import { Game } from '../../SRC/server/engine/game.js';
import { maintainIfDue, runMaintenance } from '../../SRC/server/engine/maintenance.js';
import { Custom } from '../../SRC/server/engine/model.js';
import { createSeededRng } from '../../SRC/server/engine/rng.js';
import { MemoryStore } from '../support/memory-store.js';

const text = (s: Scene): string => stripRichText(s.text.map((t) => t.t).join(''));
const press = (s: Scene, label: string): string => {
  const b = s.buttons.find((x) => x.label === label);
  if (!b) throw new Error(`No "${label}" button; have: ${s.buttons.map((x) => x.label).join(', ')}`);
  return b.token;
};

let store: MemoryStore;
let game: Game;
beforeEach(() => {
  store = new MemoryStore({}, 3);
  game = new Game(store, createSeededRng(5));
});
/** Walk through Continue screens (morning, queued messages) collecting the text until the desk menu. */
async function readMail(id: number): Promise<string> {
  let s = await game.current(id);
  let all = text(s);
  for (let i = 0; i < 10 && !s.buttons.some((b) => b.label === 'Wait for customer'); i++) {
    s = await game.act(id, { token: press(s, 'Continue') });
    all += `
${text(s)}`;
  }
  return all;
}
const maint = (): ReturnType<typeof runMaintenance> => store.transaction((s) => runMaintenance(s, createSeededRng(1), new Date('2026-11-26T06:00:00Z')));

describe('daily maintenance', () => {
  it('advances the day, resets daily counters and rewards the top seller and the podium', async () => {
    const a = store.addPlayer({ displayName: 'Ann', bpToday: 40, bpTotal: 400, yangsSentToday: 1, tagsReceivedToday: 1 });
    const b = store.addPlayer({ displayName: 'Bob', bpToday: 10, bpTotal: 300 });
    const c = store.addPlayer({ displayName: 'Cy', bpToday: 0, bpTotal: 200 });
    store.online.add(a.id); store.online.add(b.id); store.online.add(c.id);
    const r = await maint();
    expect(r.newGameAge).toBe(4);
    expect(r.topSeller).toBe('Ann');
    expect(store.data.state.topYesterday).toEqual({ name: 'Ann', parlor: a.parlorName, bp: 40 });
    expect(store.player(a.id)).toMatchObject({ bpToday: 0, yangsSentToday: 0, tagsReceivedToday: 0 });
    // Rewards arrive through the queue: Ann gets top seller (25/20) + top parlor (25/20).
    const annMail = await readMail(a.id);
    expect(annMail).toContain('You wake up the next morning'); // a new day first
    expect(annMail).toContain('You were the top seller for yesterday.');
    expect(annMail).toContain('You ran the top parlor in town yesterday.');
    expect(store.player(a.id)).toMatchObject({ luck: 100, bpTotal: 440 });
    // Second place gets half, third a quarter (integer).
    expect(await readMail(b.id)).toContain('You were the second highest parlor in town yesterday. You earn 12 luck and 10 Bury Points.');
    expect(await readMail(c.id)).toContain('third highest parlor in town yesterday. You earn 6 luck and 5 Bury Points.');
  });

  it('closes parlors inactive too long, and offline parlors with no Bury Points', async () => {
    const idle = store.addPlayer({ displayName: 'Idle', lastGameDay: 3 - 15, bpTotal: 50 });
    const zero = store.addPlayer({ displayName: 'Zero', bpTotal: 0 });
    const zeroOnline = store.addPlayer({ displayName: 'ZeroOn', bpTotal: 0 });
    store.online.add(zeroOnline.id);
    const ok = store.addPlayer({ displayName: 'Ok', bpTotal: 5 });
    const r = await maint();
    expect(r.closed.sort()).toEqual(['Idle', 'Zero']);
    expect(store.player(idle.id).status).toBe('closed');
    expect(store.player(zero.id).status).toBe('closed');
    expect(store.player(zeroOnline.id).status).toBe('active');
    expect(store.player(ok.id).status).toBe('active');
  });

  it("runs the day's news blurb; a give_random reward reaches one player, today only", async () => {
    store.contentData.newsBlurbs = [{
      dayMin: 0, dayMax: 999, title: 'NEW SPEED LIMIT SPEEDS DEATH', message: 'Maybe 55 in a residential is bad.',
      giveRandom: '`wThe phone rings - It\'s the DMV.', addLog: '`7DEATH CARE PROVIDER CHOSEN\n`^*HOME* is official.',
      picture: 'flash/stuff/money_bag_2.swf', bp: [30, 30], luck: [2, 2], turns: [0, 0],
    }];
    const p = store.addPlayer({ bpTotal: 10, parlorName: 'Restful' });
    const r = await maint();
    expect(r.newsTitle).toBe('NEW SPEED LIMIT SPEEDS DEATH');
    expect(store.data.news.filter((n) => n.day === 4).map((n) => n.body).join('')).toContain('Maybe 55 in a residential is bad.');
    expect(store.data.news.some((n) => n.body.includes('Restful is official.'))).toBe(false); // logged on delivery
    const mail = await readMail(p.id);
    expect(mail).toContain("The phone rings - It's the DMV.");
    expect(mail).toContain('You earn 30 Bury Points and 2 luck.');
    expect(store.data.news.some((n) => n.body.includes('Restful is official.'))).toBe(true);
    expect(store.player(p.id).bpTotal).toBe(10 + 20 + 30); // top-parlor bonus + the DMV
  });

  it('runs once per period at the configured time and time zone', async () => {
    Object.assign(store.data.settings, { 'maint.timeOfDay': '04:00', 'maint.timeZone': 'America/Chicago' });
    store.data.state.lastMaintAt = new Date('2026-11-25T10:00:00Z'); // 04:00 CST on the 25th
    expect(await maintainIfDue(store, createSeededRng(1), new Date('2026-11-26T09:59:00Z'))).toBeNull(); // 03:59 CST
    const r = await maintainIfDue(store, createSeededRng(1), new Date('2026-11-26T10:00:00Z'));
    expect(r?.newGameAge).toBe(4);
    expect(await maintainIfDue(store, createSeededRng(1), new Date('2026-11-26T18:00:00Z'))).toBeNull();
  });

  it('tournament: the last day names a winner in the news and the Book of Deeds; the next maintenance resets the world', async () => {
    Object.assign(store.data.settings, { 'tournament.enabled': true, 'tournament.days': 3 });
    const w = store.addPlayer({ displayName: 'Champ', bpTotal: 900, plots: 30 });
    store.online.add(w.id);
    const end = await maint(); // day 3 → 4 = days + 1: the results day
    expect(end.newsTitle).toBe('TOURNAMENT WINNER HAS BEEN DECLARED!');
    expect(store.data.deeds).toEqual(["Champ won the 'Best Funeral Directory In The Universe' award."]);
    expect(store.player(w.id).yangsSentToday).toBe(1); // no deliveries on the results day
    const reset = await maint();
    expect(reset.reset).toBe(true);
    expect(reset.newGameAge).toBe(1);
    expect(store.data.players.size).toBe(0);
    expect(store.data.deeds).toHaveLength(1); // the Book of Deeds survives
  });
});

describe('town', () => {
  const go = async (id: number, place: string): Promise<Scene> => {
    const map = await game.act(id, { token: press(await game.current(id), 'Town map') });
    expect(map.kind).toBe('map');
    return game.act(id, { token: press(map, place) });
  };

  it("Yang's: a cursed tiger costs 20 BP today and takes 10 luck from the target", async () => {
    const me = store.addPlayer({ bpToday: 30, bpTotal: 30 });
    const target = store.addPlayer({ displayName: 'Rival', luck: 50 });
    let s = await go(me.id, "Yang's");
    s = await game.act(me.id, { token: press(s, 'Order #3') });
    expect(s.input?.type).toBe('player');
    s = await game.act(me.id, { token: s.input!.token, playerId: target.id });
    s = await game.act(me.id, { token: s.input!.token, text: 'You will step on a `4lego' });
    expect(text(s)).toBe('Mr. Yang leaves to deliver the food.');
    expect(store.player(me.id)).toMatchObject({ bpToday: 10, yangsSentToday: 1 });
    const rivalDesk = await game.current(target.id);
    expect(text(rivalDesk)).toContain('"You will step on a 4lego"'); // color codes stripped from player text
    expect(store.player(target.id).luck).toBe(40);
    // One delivery per day by default
    s = await game.act(me.id, { token: press(s, 'Continue') });
    s = await game.act(me.id, { token: press(s, 'Order #2') });
    expect(text(s)).toContain('my dad is out delivering food');
  });

  it('bank: 4 wood → 1 gold; rounding only consumes what is converted', async () => {
    const me = store.addPlayer({ tags: { wood: 9, silver: 0, gold: 0 } });
    let s = await go(me.id, 'Bank');
    s = await game.act(me.id, { token: press(s, 'Exchange') });
    s = await game.act(me.id, { token: press(s, 'Wood') });
    s = await game.act(me.id, { token: press(s, 'Gold') });
    expect(text(s.input ? { ...s, text: s.input.prompt } : s)).toContain('4 Wood tag(s) = 1 Gold tag(s).');
    s = await game.act(me.id, { token: s.input!.token, text: '9' });
    expect(text(s)).toContain('I have converted 8 Wood tag(s) to 2 Gold tag(s).');
    expect(store.player(me.id).tags).toEqual({ wood: 1, silver: 0, gold: 2 });
  });

  it('Di-Mart: a hearse costs its price minus half the trade-in, and adds turns immediately', async () => {
    const me = store.addPlayer({ tags: { wood: 0, silver: 0, gold: 20 }, turns: 5 });
    let s = await go(me.id, 'Di-Mart');
    s = await game.act(me.id, { token: press(s, 'Hearses') });
    s = await game.act(me.id, { token: press(s, 'View #1') });
    expect(text(s)).toContain('After trading in your Bicycle for 2 gold tags, the cost will be 10 gold tags.');
    s = await game.act(me.id, { token: press(s, 'Buy it') });
    expect(store.player(me.id)).toMatchObject({ vehicleId: 1, turns: 7, tags: { gold: 10 } });
  });

  it('Di-Mart security: buying a padlock sets it to full strength; you cannot own two', async () => {
    const me = store.addPlayer({ tags: { wood: 0, silver: 0, gold: 20 } });
    let s = await go(me.id, 'Di-Mart');
    s = await game.act(me.id, { token: press(s, 'Security') });
    s = await game.act(me.id, { token: press(s, 'View #1') });
    s = await game.act(me.id, { token: press(s, 'Buy it') });
    expect(text(s)).toContain('You purchase the Heavy Padlock for 6 gold tags.');
    expect(await store.transaction((t) => t.getCustom(me.id, Custom.PadlockStrength))).toBe(100);
    s = await game.act(me.id, { token: press(s, 'Continue') });
    s = await game.act(me.id, { token: press(s, 'View #1') });
    s = await game.act(me.id, { token: press(s, 'Buy it') });
    expect(text(s)).toContain('Wait until the one you have breaks.');
    expect(store.player(me.id).tags.gold).toBe(14);
  });

  it('Spirit U: PSY costs 4 + 2×level gold and shows levels 1-based, like the stats screen', async () => {
    const me = store.addPlayer({ tags: { wood: 0, silver: 0, gold: 10 } });
    let s = await go(me.id, 'Spirit University');
    expect(text(s)).toContain('PSY - Social Psychology (cost: 4 gold tags)');
    s = await game.act(me.id, { token: press(s, 'Take PSY') });
    expect(text(s)).toContain('Your psychology level is raised to 2!');
    expect(text(s)).toContain('You have learned a new skill: Mood reading');
    expect(store.player(me.id)).toMatchObject({ psych: 1, tags: { gold: 6 } });
  });

  it('Inventory shows the rank, the rating line and the 1-based psych level', async () => {
    const me = store.addPlayer({ bpTotal: 500 });
    store.addPlayer({ bpTotal: 10 });
    const s = await game.act(me.id, { token: press(await game.current(me.id), 'Inventory') });
    expect(text(s)).toContain('Funeral Status: #1 - THE BEST!!!');
    expect(text(s)).toContain('Psych Profile Skill: Level 1');
  });

  it('name change costs a gold tag and makes the news', async () => {
    const me = store.addPlayer({ displayName: 'Old', tags: { wood: 0, silver: 0, gold: 1 } });
    let s = await game.act(me.id, { token: press(await game.current(me.id), 'Inventory') });
    s = await game.act(me.id, { token: press(s, 'Name') });
    s = await game.act(me.id, { token: press(s, 'Yes') });
    s = await game.act(me.id, { token: s.input!.token, text: 'Newname' });
    expect(text(s)).toBe('You will now be known as Newname.');
    expect(store.player(me.id)).toMatchObject({ displayName: 'Newname', tags: { gold: 0 } });
    expect(store.data.news.some((n) => n.body.includes('NAME CHANGE: Old has changed his name to Newname.'))).toBe(true);
  });
});
