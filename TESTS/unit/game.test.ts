// 26.11.26.5 01:09AM
// Whole-flow tests of the engine against the in-memory store (DOCS/GAMEPLAY.MD §2-§5, §10).
import { beforeEach, describe, expect, it } from 'vitest';
import type { Scene } from '../../SRC/shared/protocol.js';
import { stripRichText } from '../../SRC/shared/richtext.js';
import { Accounts, applySwearFilter, stripDangerous } from '../../SRC/server/engine/accounts.js';
import { canGoHome, Game } from '../../SRC/server/engine/game.js';
import { Custom } from '../../SRC/server/engine/model.js';
import { createSeededRng } from '../../SRC/server/engine/rng.js';
import { MemoryStore } from '../support/memory-store.js';

const text = (s: Scene): string => stripRichText(s.text.map((t) => (t.c ? `\`${t.c}` : '') + t.t).join(''));
const press = (s: Scene, label: string): string => {
  const b = s.buttons.find((x) => x.label === label);
  if (!b) throw new Error(`No "${label}" button; have: ${s.buttons.map((x) => x.label).join(', ')}`);
  return b.token;
};

let store: MemoryStore;
let game: Game;
const noEvents = (): void => {
  Object.assign(store.data.settings, { 'events.normalOdds': 0, 'events.riskOdds': 0, 'events.scriptOdds': 0 });
};

beforeEach(() => {
  store = new MemoryStore();
  game = new Game(store, createSeededRng(42));
});

describe('logon, newspaper, new day and the desk', () => {
  it('logon shows the newspaper; Continue goes to the desk with the original greeting', async () => {
    const me = store.addPlayer({ displayName: 'Seth' });
    const news = await game.start(me.id);
    expect(news.kind).toBe('news');
    expect(stripRichText(news.news!.body.map((t) => t.t).join(''))).toBe('Nothing has happened today.');
    expect(stripRichText(news.news!.topToday.map((t) => t.t).join(''))).toBe('Sadly, no one has managed to sell anything yet today.');
    const desk = await game.act(me.id, { token: press(news, 'Continue') });
    expect(text(desk)).toBe('Welcome back, Seth.  Unfinished business?\n');
    expect(desk.picture).toBe('flash/places/desk.swf');
    expect(desk.buttons.map((b) => b.label)).toEqual(['Wait for customer', 'Read the paper', 'Town map', 'Inventory', 'Mail', 'Rankings']);
  });

  it("a new game day refills turns (+ hearse bonus) and resets today's counters", async () => {
    store.data.state.gameAge = 5;
    const me = store.addPlayer({ lastGameDay: 4, turns: 0, bpToday: 33, vehicleId: 2, visitsToday: 2, policeProtected: true, kickedOutOfYangs: true });
    const news = await game.start(me.id);
    const morning = await game.act(me.id, { token: press(news, 'Continue') });
    expect(morning.picture).toBe('flash/morning_coffee.swf');
    expect(text(morning)).toContain('Welcome back, Player1!');
    expect(text(morning)).toContain('Your Medalist gives you time for 4 extra customers.');
    const p = store.player(me.id);
    expect(p).toMatchObject({ turns: 15 + 4, bpToday: 0, visitsToday: 0, policeProtected: false, kickedOutOfYangs: false, lastGameDay: 5 });
  });

  it('a brand-new player is welcomed to Funeral Quest (D12: the original always said "Welcome back")', async () => {
    const me = store.addPlayer({ lastGameDay: 0 });
    const news = await game.start(me.id);
    const morning = await game.act(me.id, { token: press(news, 'Continue') });
    expect(text(morning)).toContain('Welcome to Funeral Quest, Player1.  Good luck.');
  });

  it('tokens are single-use; a stale button re-shows the screen with a notice and changes nothing', async () => {
    const me = store.addPlayer();
    const news = await game.start(me.id);
    const token = press(news, 'Continue');
    const desk = await game.act(me.id, { token });
    const again = await game.act(me.id, { token });
    expect(again.notice).toBe('That option is no longer available.');
    expect(again.buttons).toEqual(desk.buttons);
    expect(await game.act(me.id, { token: 'forged' })).toMatchObject({ notice: 'That option is no longer available.' });
  });
});

describe('wait for customer and the sale', () => {
  it('no turns left: closed sign, no customer', async () => {
    const me = store.addPlayer({ turns: 0 });
    const desk = await game.current(me.id);
    const closed = await game.act(me.id, { token: press(desk, 'Wait for customer') });
    expect(closed.picture).toBe('flash/closed.swf');
    expect(closed.customer).toBeUndefined();
  });

  it('a real customer costs one turn; Done pays BP, a casket tag and a plot', async () => {
    noEvents();
    const me = store.addPlayer({ turns: 15 });
    const desk = await game.current(me.id);
    const cust = await game.act(me.id, { token: press(desk, 'Wait for customer') });
    expect(cust.buttons.map((b) => b.label)).toEqual(['Sympathy', 'Guilt', 'Hard Sell', 'Soft Sell', 'Done']);
    expect(cust.customer?.mood).toBeTruthy();
    expect(text(cust)).toContain('Please, I need a funeral service for my');
    expect(store.player(me.id).turns).toBe(14);
    const done = await game.act(me.id, { token: press(cust, 'Done') });
    expect(text(done)).toContain('The service is a success!');
    const p = store.player(me.id);
    expect(p.bpTotal).toBeGreaterThan(0);
    expect(p.bpToday).toBe(p.bpTotal);
    expect(p.plots).toBe(1);
    expect(p.tags.wood + p.tags.silver + p.tags.gold).toBe(1);
  });

  it('special events cost no turn and apply their rewards', async () => {
    Object.assign(store.data.settings, { 'events.normalOdds': 1 });
    store.contentData.events = [{ bpMin: -1, bpMax: 999999, message: 'You find some embalming chemicals!', picture: 'flash/places/embalming-room.swf', bp: [3, 3], luck: [2, 2], turns: [0, 0] }];
    const me = store.addPlayer({ turns: 15, luck: 50 });
    const desk = await game.current(me.id);
    const ev = await game.act(me.id, { token: press(desk, 'Wait for customer') });
    expect(text(ev)).toBe('SPECIAL EVENT\n\nYou find some embalming chemicals!\n\nYou earn 3 Bury Points and 2 luck.');
    expect(store.player(me.id)).toMatchObject({ turns: 15, bpTotal: 3, bpToday: 3, luck: 52 });
  });

  it('a walk-out sends the customer to a rival, who sees it at their desk with the BP', async () => {
    noEvents();
    Object.assign(store.data.settings, { 'negotiation.walkoutBpMin': 7, 'negotiation.walkoutBpMax': 7 });
    const me = store.addPlayer({ displayName: 'Seth', parlorName: 'Restful' });
    const rival = store.addPlayer({ displayName: 'Akiko', parlorName: 'Peaceful' });
    let scene = await game.act(me.id, { token: press(await game.current(me.id), 'Wait for customer') });
    for (let i = 0; i < 60 && scene.customer; i++) scene = await game.act(me.id, { token: press(scene, 'Guilt') });
    expect(text(scene)).toContain('go into Peaceful to see Akiko!');

    const rivalDesk = await game.current(rival.id);
    expect(text(rivalDesk)).toContain('treated like crap by Seth of Restful');
    expect(rivalDesk.buttons.map((b) => b.label)).toEqual(['Continue']); // paused at the queued Continue
    expect(store.player(rival.id).bpTotal).toBe(7);
    const after = await game.act(rival.id, { token: press(rivalDesk, 'Continue') });
    expect(after.buttons.map((b) => b.label)).toEqual(['Wait for customer', 'Read the paper', 'Town map', 'Inventory', 'Mail', 'Rankings']);
  });

  it('logging off mid-sale completes the sale and leaves a "you fainted" message', async () => {
    noEvents();
    const me = store.addPlayer();
    await game.act(me.id, { token: press(await game.current(me.id), 'Wait for customer') });
    await game.abandon(me.id);
    const p = store.player(me.id);
    expect(p.plots).toBe(1);
    expect(p.bpTotal).toBeGreaterThan(0);
    const back = await game.current(me.id);
    expect(text(back)).toContain('You fainted while dealing with a customer.');
    expect(back.picture).toBe('flash/places/hospital_ambulance.swf');
  });
});

describe('risk events', () => {
  beforeEach(() => {
    Object.assign(store.data.settings, { 'events.normalOdds': 0, 'events.riskOdds': 1, 'events.riskBp': 50, 'events.riskSafeBpMin': 6, 'events.riskSafeBpMax': 6 });
    store.contentData.risks = [{
      startMessage: 'A woman asks about the ring, *SIR*.', startPicture: 'flash/mother/normal.swf', startBackground: null,
      acceptLabel: 'Give ring', riskLabel: 'Lie',
      acceptMessage: 'You give it back.', acceptPicture: null, acceptBackground: null,
      successMessage: 'The ring is yours!', successPicture: 'flash/Ring/ring.swf', successBackground: null,
      failMessage: 'She saw it.', failPicture: 'flash/mother/finger.swf', failBackground: null,
    }];
  });
  it('the safe choice pays the configured BP and costs no turn', async () => {
    const me = store.addPlayer({ turns: 15 });
    const risk = await game.act(me.id, { token: press(await game.current(me.id), 'Wait for customer') });
    expect(text(risk)).toBe('A woman asks about the ring, sir.');
    const res = await game.act(me.id, { token: press(risk, 'Give ring') });
    expect(text(res)).toContain('You earned 6 Bury Points.');
    expect(store.player(me.id)).toMatchObject({ turns: 15, bpTotal: 6 });
  });
  it("a failed risk can only take back today's BP (original exp_mod)", async () => {
    const me = store.addPlayer({ luck: 1, bpToday: 10, bpTotal: 500 });
    game = new Game(store, { random: () => 0, randomRange: (a) => a, frandom: () => 0, yesNo: () => false });
    const risk = await game.act(me.id, { token: press(await game.current(me.id), 'Wait for customer') });
    await game.act(me.id, { token: press(risk, 'Lie') });
    expect(store.player(me.id)).toMatchObject({ bpToday: 0, bpTotal: 490 });
  });
});

describe('arson (arson.c)', () => {
  const setup = (): { me: number; target: number } => {
    Object.assign(store.data.settings, { 'events.normalOdds': 0, 'events.riskOdds': 0, 'events.scriptOdds': 1 });
    const me = store.addPlayer({ tags: { wood: 0, silver: 0, gold: 10 } }).id;
    const target = store.addPlayer({ displayName: 'Victim', parlorName: 'Ashes', plots: 100, tags: { wood: 9, silver: 1, gold: 1 } }).id;
    // randomRange(1,2) === 1 picks arson
    game = new Game(store, { random: () => 0, randomRange: (a) => a, frandom: () => 0.5, yesNo: () => true });
    return { me, target };
  };
  it('burns 5% of plots and all wood tags, costs 6 gold, makes the news and tells the victim', async () => {
    const { me, target } = setup();
    const offer = await game.act(me, { token: press(await game.current(me), 'Wait for customer') });
    const ask = await game.act(me, { token: press(offer, 'Hire Twins') });
    expect(ask.input?.type).toBe('player');
    const fire = await game.act(me, { token: ask.input!.token, playerId: target });
    expect(text(fire)).toContain('Victim loses 5 gravestone(s) and 9 wood tag(s).');
    expect(store.player(me).tags.gold).toBe(4);
    expect(store.player(target)).toMatchObject({ plots: 95, tags: { wood: 0, silver: 1, gold: 1 } });
    expect(store.data.news.some((n) => n.body.includes('Ashes'))).toBe(true);
  });
  it('a safe protects the tags; a smoke detector can stop the fire', async () => {
    const { me, target } = setup();
    await store.transaction(async (s) => { await s.setCustom(target, Custom.FireAlarm, 1); });
    const offer = await game.act(me, { token: press(await game.current(me), 'Wait for customer') });
    const ask = await game.act(me, { token: press(offer, 'Hire Twins') });
    const res = await game.act(me, { token: ask.input!.token, playerId: target });
    expect(text(res)).toContain('Damn smoke detectors!');
    expect(store.player(target)).toMatchObject({ plots: 100, tags: { wood: 9, silver: 1, gold: 4 } });
    expect(store.player(me).tags.gold).toBe(4); // the twins still get paid
  });
  it('without enough gold it stops there - the original carried on and went negative (D4)', async () => {
    const { me } = setup();
    const p = store.player(me); p.tags.gold = 2; store.data.players.set(me, p);
    const offer = await game.act(me, { token: press(await game.current(me), 'Wait for customer') });
    const res = await game.act(me, { token: press(offer, 'Hire Twins') });
    expect(text(res)).toContain("You don't have enough gold tags, fool!");
    expect(res.input).toBeUndefined();
    expect(store.player(me).tags.gold).toBe(2);
  });
  it('refuses targets who are online, or yourself', async () => {
    const { me, target } = setup();
    store.online.add(target);
    const offer = await game.act(me, { token: press(await game.current(me), 'Wait for customer') });
    let ask = await game.act(me, { token: press(offer, 'Hire Twins') });
    let res = await game.act(me, { token: ask.input!.token, playerId: target });
    expect(text(res)).toContain('Apparently they saw Victim working in the yard.');
    ask = await game.act(me, { token: press(res, 'Hire Twins') });
    res = await game.act(me, { token: ask.input!.token, playerId: me });
    expect(text(res)).toContain('burn down your own building');
  });
});

describe('accounts', () => {
  const accounts = (): Accounts => new Accounts(store);
  const valid = { logonName: 'seth', displayName: 'Seth', parlorName: 'Restful Acres', password: 'correct horse', email: 'seth@example.com', sex: 'm' as const };

  it('registers with the original starting values and announces the new parlor', async () => {
    const r = await accounts().register(valid, '10.0.0.1');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.player).toMatchObject({ luck: 50, hp: 10, strength: 3, tags: { wood: 0, silver: 0, gold: 0 }, plots: 0, lastGameDay: 0 });
    expect(r.player.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(store.data.news[0]!.body).toContain('A new parlor (Restful Acres) run by Seth has been opened!');
  });
  it('enforces the original name rules and uniqueness', async () => {
    await accounts().register(valid, null);
    expect(await accounts().register({ ...valid, logonName: 'other' }, null)).toEqual({ ok: false, message: 'Someone is already using the name Seth. Please try another.' });
    expect(await accounts().register({ ...valid, displayName: 'Al' }, null)).toMatchObject({ ok: false, message: expect.stringContaining('too short') });
    expect(await accounts().register({ ...valid, displayName: 'Other', parlorName: 'x'.repeat(21) }, null)).toMatchObject({ ok: false });
  });
  it('strips dangerous characters and applies the swear filter, like the original', () => {
    expect(stripDangerous('<b>Seth</b>%$')).toBe('bSethb');
    expect(applySwearFilter('Shit Happens', [{ bad: 'shit', good: 'shoot' }], true)).toBe('shoot Happens');
  });
  it('refuses sign-ups on game day 0, enforced on the server (D11)', async () => {
    store.data.state.gameAge = 0;
    expect(await accounts().register(valid, null)).toMatchObject({ ok: false, message: expect.stringContaining('A new game is starting tomorrow') });
  });
  it('wrong logon name and wrong password give the same answer', async () => {
    await accounts().register(valid, null);
    const a = await accounts().login('seth', 'wrong password', null);
    const b = await accounts().login('nobody', 'correct horse', null);
    expect(a).toEqual(b);
    expect((await accounts().login('SETH', 'correct horse', null)).ok).toBe(true);
  });
  it('optional one-player-per-IP rule', async () => {
    store.data.settings['server.onePlayerPerIp'] = true;
    await accounts().register(valid, '10.0.0.9');
    expect(await accounts().register({ ...valid, logonName: 'two', displayName: 'Two' }, '10.0.0.9'))
      .toMatchObject({ ok: false, message: expect.stringContaining('one player per IP') });
  });
});

describe('the logo takes you home only where the screen already offers a way home', () => {
  it('town screens: the logo goes straight to the desk', async () => {
    noEvents();
    const me = store.addPlayer();
    const desk = await game.current(me.id);
    expect(desk.home).toBe(true);
    const map = await game.act(me.id, { token: press(desk, 'Town map') });
    const bank = await game.act(me.id, { token: press(map, 'Bank') });
    expect(bank.home).toBe(true);
    const home = await game.home(me.id);
    expect(home.picture).toBe('flash/places/desk.swf');
    expect(home.buttons.map((b) => b.label)).toContain('Wait for customer');
  });

  it('a sale in progress cannot be skipped: same screen, same customer, no turn refunded', async () => {
    noEvents();
    const me = store.addPlayer({ turns: 15 });
    const cust = await game.act(me.id, { token: press(await game.current(me.id), 'Wait for customer') });
    expect(cust.home).toBe(false);
    const before = store.data.encounters.get(me.id);
    const after = await game.home(me.id);
    expect(after).toEqual(cust);
    expect(store.data.encounters.get(me.id)).toEqual(before);
    expect(store.player(me.id).turns).toBe(14);
    // The old buttons still work.
    expect((await game.act(me.id, { token: press(after, 'Done') })).text.length).toBeGreaterThan(0);
  });

  it('a risk cannot be skipped', async () => {
    Object.assign(store.data.settings, { 'events.normalOdds': 0, 'events.riskOdds': 1 });
    store.contentData.risks = [{
      startMessage: 'A woman asks about the ring.', startPicture: null, startBackground: null, acceptLabel: 'Give ring', riskLabel: 'Lie',
      acceptMessage: 'x', acceptPicture: null, acceptBackground: null, successMessage: 'x', successPicture: null, successBackground: null,
      failMessage: 'x', failPicture: null, failBackground: null,
    }];
    const me = store.addPlayer();
    const risk = await game.act(me.id, { token: press(await game.current(me.id), 'Wait for customer') });
    expect(risk.buttons.map((b) => b.label)).toEqual(['Lie', 'Give ring']);
    expect(risk.home).toBe(false);
    expect(await game.home(me.id)).toEqual(risk);
  });

  it('the rule itself: a desk or map exit, no popup open, not inside a rival parlor', () => {
    const enc = (over: object) => ({ screen: 'x', data: {}, offers: { t1: { action: 'map' } }, scene: null, lockedTargetId: null, ...over });
    expect(canGoHome(enc({}))).toBe(true);
    expect(canGoHome(enc({ offers: { t1: { action: 'desk' } } }))).toBe(true);
    expect(canGoHome(enc({ offers: { t1: { action: 'neg_done' } } }))).toBe(false);
    expect(canGoHome(enc({ lockedTargetId: 7 }))).toBe(false);
    const withPopup = { input: { type: 'text', prompt: [], token: 't2' } } as unknown as Scene;
    expect(canGoHome(enc({ scene: withPopup }))).toBe(false);
  });

  it('a popup (here: who to mail) must be answered or cancelled first', async () => {
    const me = store.addPlayer();
    const ask = await game.act(me.id, { token: press(await game.current(me.id), 'Mail') });
    expect(ask.input).toBeDefined();
    expect(ask.home).toBe(false);
    expect(await game.home(me.id)).toEqual(ask);
  });
});
