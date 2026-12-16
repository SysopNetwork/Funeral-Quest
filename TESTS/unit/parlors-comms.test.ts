// 26.11.26.5 01:09AM
// Rival parlors and battle (GAMEPLAY.MD §9), mail, announcements and rankings (§12).
import { beforeEach, describe, expect, it } from 'vitest';
import type { Scene } from '../../SRC/shared/protocol.js';
import { stripRichText } from '../../SRC/shared/richtext.js';
import { quoteLetter } from '../../SRC/server/engine/comms.js';
import { Game } from '../../SRC/server/engine/game.js';
import { Custom } from '../../SRC/server/engine/model.js';
import { createSeededRng, type Rng } from '../../SRC/server/engine/rng.js';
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
  store = new MemoryStore();
  game = new Game(store, createSeededRng(11));
});

async function toCompetition(id: number): Promise<Scene> {
  store.data.encounters.delete(id); // start from the desk
  const map = await game.act(id, { token: press(await game.current(id), 'Town map') });
  return game.act(id, { token: press(map, 'Competition') });
}
async function visit(id: number, targetId: number): Promise<Scene> {
  const comp = await toCompetition(id);
  const ask = await game.act(id, { token: press(comp, 'Visit') });
  return game.act(id, { token: ask.input!.token, playerId: targetId });
}

describe('rival parlors', () => {
  it('approach checks: online owners, police, someone already in the bushes', async () => {
    const me = store.addPlayer();
    const other = store.addPlayer({ displayName: 'Other' });
    const online = store.addPlayer({ displayName: 'Home' });
    const cops = store.addPlayer({ displayName: 'Copper', policeProtected: true });
    store.online.add(online.id);
    expect(text(await visit(me.id, online.id))).toContain('talking earnestly to a young couple');
    expect(text(await visit(me.id, cops.id))).toContain('talking to some cops');
    expect(store.player(me.id).visitsToday).toBe(0); // refused approaches cost no visit

    const target = store.addPlayer({ displayName: 'Target' });
    const front = await visit(other.id, target.id);
    expect(text(front)).toContain('must be sleeping inside');
    expect(store.player(other.id).visitsToday).toBe(1);
    expect(text(await visit(me.id, target.id))).toContain("Oh, hey Player1.  Tell ya what, he's mine first, ok?");
  });

  it('a visit locks the parlor until the visitor leaves', async () => {
    const me = store.addPlayer();
    const target = store.addPlayer({ displayName: 'Target' });
    const front = await visit(me.id, target.id);
    expect(await store.transaction((s) => s.whoLocked(target.id))).toBe(me.id);
    await game.act(me.id, { token: press(front, 'Leave') });
    expect(await store.transaction((s) => s.whoLocked(target.id))).toBeNull();
  });

  it('padlock: a lockpick weakens it 5-10 and always breaks', async () => {
    const me = store.addPlayer();
    const target = store.addPlayer({ displayName: 'Target' });
    await store.transaction(async (s) => {
      await s.setCustom(target.id, Custom.Padlock, 1);
      await s.setCustom(target.id, Custom.PadlockStrength, 100);
      await s.setCustom(me.id, Custom.Lockpicks, 1);
    });
    let s = await visit(me.id, target.id);
    s = await game.act(me.id, { token: press(s, 'Try Door') });
    expect(text(s)).toContain('heavy padlock on the door at 100 percent strength');
    s = await game.act(me.id, { token: press(s, 'Pick Lock') });
    const strength = await store.transaction((t) => t.getCustom(target.id, Custom.PadlockStrength));
    expect(strength).toBeGreaterThanOrEqual(90);
    expect(strength).toBeLessThanOrEqual(95);
    expect(await store.transaction((t) => t.getCustom(me.id, Custom.Lockpicks))).toBe(0);
    s = await game.act(me.id, { token: press(s, 'Continue') });
    expect(text(s)).toContain('softly snoring in the back room');
  });

  it('a safe means there is nothing to steal', async () => {
    const me = store.addPlayer();
    const target = store.addPlayer({ displayName: 'Target' });
    await store.transaction((s) => s.setCustom(target.id, Custom.Safe, 1));
    let s = await visit(me.id, target.id);
    s = await game.act(me.id, { token: press(s, 'Try Door') });
    expect(text(s)).toContain("You won't be able to steal tags.");
    expect(s.buttons.map((b) => b.label)).toEqual(['Attack']);
  });

  it('a fight to the finish: police protection, BP 2% / 1%, crime news, the taunt reaches the victim', async () => {
    // Rigged: every swing lands at full damage, no soul smash, no sidestep.
    const rng: Rng = { random: (n) => (n === 20 || n === 10 ? 1 : 0), randomRange: (a) => a, frandom: (x) => x, yesNo: () => true };
    game = new Game(store, rng);
    const me = store.addPlayer({ strength: 9, plots: 5 });
    const target = store.addPlayer({ displayName: 'Victim', strength: 1, plots: 1, hpMax: 10, bpTotal: 1000, tags: { wood: 3, silver: 0, gold: 0 } });
    let s = await visit(me.id, target.id);
    s = await game.act(me.id, { token: press(s, 'Try Door') });
    s = await game.act(me.id, { token: press(s, 'Attack') });
    expect(text(s)).toContain('you get first swing!'); // more plots → first strike
    expect(s.battle?.him).toEqual({ name: 'Victim', hp: 10, hpMax: 10 });
    s = await game.act(me.id, { token: press(s, 'Attack') }); // str 9 → 5 + 5 = 10 damage
    expect(text(s)).toContain('Victim crumples to the floor. You have won the battle!');
    expect(text(s)).toContain('You earn 20 Bury Points.');
    expect(store.player(target.id)).toMatchObject({ policeProtected: true, bpTotal: 990, hp: 0 });
    s = await game.act(me.id, { token: press(s, 'Continue') });
    await game.act(me.id, { token: s.input!.token, text: 'Bury THIS!' });
    expect(store.data.news.find((n) => n.section === 'crime')?.body).toContain('"Bury THIS!"');
    expect(await store.transaction((t) => t.whoLocked(target.id))).toBeNull();
    expect(text(await game.current(target.id))).toContain('You were attacked in your sleep by Player1!');
  });

  it('disconnecting mid-battle: no penalty by default; with the option on, the attacker faints and loses', async () => {
    const setup = async (): Promise<{ me: number; target: number }> => {
      const me = store.addPlayer({ bpTotal: 1000, plots: 9 }).id;
      const target = store.addPlayer({ displayName: `Victim${me}`, bpTotal: 500 }).id;
      let s = await visit(me, target);
      s = await game.act(me, { token: press(s, 'Try Door') });
      await game.act(me, { token: press(s, 'Attack') });
      return { me, target };
    };
    let p = await setup();
    await game.abandon(p.me);
    expect(store.player(p.me).bpTotal).toBe(1000);
    expect(await store.transaction((t) => t.whoLocked(p.target))).toBeNull();

    store.data.settings['parlors.disconnectLosesBattle'] = true;
    p = await setup();
    await game.abandon(p.me);
    expect(store.player(p.me).bpTotal).toBe(995); // 0.5% lost
    expect(store.player(p.target).bpTotal).toBe(510); // 1% of the attacker's total
    expect(store.data.news.some((n) => n.body.includes('(who had fainted) in self defense'))).toBe(true);
  });
});

describe('mail, announcements and rankings', () => {
  it('a letter arrives with Reply; the reply is pre-filled with a quote', async () => {
    const me = store.addPlayer({ displayName: 'Seth' });
    const friend = store.addPlayer({ displayName: 'Akiko' });
    let s = await game.act(me.id, { token: press(await game.current(me.id), 'Mail') });
    s = await game.act(me.id, { token: s.input!.token, playerId: friend.id });
    s = await game.act(me.id, { token: s.input!.token, text: "Dinner at Yang's?\nMy treat." });
    expect(text(s)).toContain('Your letter to Akiko is on its way.');
    const inbox = await game.current(friend.id);
    expect(text(inbox)).toContain('You have received a letter from Seth:');
    expect(inbox.buttons.map((b) => b.label)).toEqual(['Reply', 'Continue']);
    const reply = await game.act(friend.id, { token: press(inbox, 'Reply') });
    expect(reply.input?.initial).toBe(">Dinner at Yang's?\n>My treat.\n\n");
  });

  it('quoteLetter drops earlier quotes so replies do not nest forever', () => {
    expect(quoteLetter('>old line\nnew line\n')).toBe('>new line\n\n');
  });

  it('announcements go on the front page, without color codes', async () => {
    const me = store.addPlayer({ displayName: 'Seth', parlorName: 'Restful' });
    let s = await game.start(me.id);
    s = await game.act(me.id, { token: press(s, 'Make Announcement') });
    s = await game.act(me.id, { token: s.input!.token, text: '`4Grand opening sale!' });
    const body = store.data.news.map((n) => n.body).join('');
    expect(body).toContain('Seth of Restful makes an announcement:');
    expect(body).toContain('4Grand opening sale!');
    expect(s.kind).toBe('news');
  });

  it('rankings: by total BP; the parlor "Look" list hides police-protected players', async () => {
    const me = store.addPlayer({ displayName: 'Me', bpTotal: 50 });
    store.addPlayer({ displayName: 'Top', bpTotal: 900, isMale: false });
    store.addPlayer({ displayName: 'Cop', bpTotal: 100, policeProtected: true });
    store.online.add(me.id);
    const r = await game.act(me.id, { token: press(await game.current(me.id), 'Rankings') });
    expect(r.rankings?.map((x) => [x.rank, x.name, x.sex, x.status])).toEqual([[1, 'Top', 'F', ''], [2, 'Cop', 'M', 'Protected'], [3, 'Me', 'M', 'on now']]);
    const comp = await toCompetition(me.id);
    const look = await game.act(me.id, { token: press(comp, 'Look') });
    expect(look.rankings?.map((x) => x.name)).toEqual(['Top', 'Me']);
  });
});

describe('the logo during parlor visits', () => {
  it('is off inside a rival parlor and during a fight, and the visit stays locked', async () => {
    const rng: Rng = { random: (n) => (n === 20 || n === 10 ? 1 : 0), randomRange: (a) => a, frandom: (x) => x, yesNo: () => true };
    game = new Game(store, rng);
    const me = store.addPlayer({ strength: 1, plots: 5 });
    const target = store.addPlayer({ displayName: 'Tough', strength: 1, plots: 1, hpMax: 500, hp: 500 });
    const front = await visit(me.id, target.id);
    expect(front.home).toBe(false);
    expect(await game.home(me.id)).toEqual(front);
    let s = await game.act(me.id, { token: press(front, 'Try Door') });
    s = await game.act(me.id, { token: press(s, 'Attack') });
    expect(s.battle).toBeDefined();
    expect(s.home).toBe(false);
    expect(await game.home(me.id)).toEqual(s);
    expect(await store.transaction((t) => t.whoLocked(target.id))).toBe(me.id);
  });

  it('a stale button pressed inside a parlor keeps the visit locked', async () => {
    const me = store.addPlayer();
    const target = store.addPlayer({ displayName: 'Target' });
    const front = await visit(me.id, target.id);
    const again = await game.act(me.id, { token: 'stale-or-forged' });
    expect(again.notice).toBe('That option is no longer available.');
    expect(again.home).toBe(false);
    expect(await store.transaction((t) => t.whoLocked(target.id))).toBe(me.id);
    expect(front.buttons.map((b) => b.label)).toEqual(again.buttons.map((b) => b.label));
  });
});
