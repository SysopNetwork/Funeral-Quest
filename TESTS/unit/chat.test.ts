// 26.11.26.1 12:04AM
// Pale Horse Cafe (GAMEPLAY.MD §11): hub routing, the cafe screen, chat commands and the /ws route.
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../../SRC/config/env.js';
import { buildApp } from '../../SRC/server/app.js';
import { ChatService } from '../../SRC/server/chat/chat-service.js';
import { Hub, type PushSocket } from '../../SRC/server/chat/hub.js';
import { Accounts } from '../../SRC/server/engine/accounts.js';
import { Game } from '../../SRC/server/engine/game.js';
import { createSeededRng } from '../../SRC/server/engine/rng.js';
import { registerGameRoutes, SESSION_COOKIE } from '../../SRC/server/routes/game-routes.js';
import type { Scene } from '../../SRC/shared/protocol.js';
import { stripRichText } from '../../SRC/shared/richtext.js';
import { MemoryStore } from '../support/memory-store.js';

class FakeSocket implements PushSocket {
  readyState = 1;
  sent: Array<{ type: string; text?: Array<{ t: string }> }> = [];
  send(data: string): void { this.sent.push(JSON.parse(data)); }
  close(): void { this.readyState = 3; }
  lines(): string[] { return this.sent.map((m) => stripRichText((m.text ?? []).map((t) => t.t).join(''))); }
}
const press = (s: Scene, label: string): string => {
  const b = s.buttons.find((x) => x.label === label);
  if (!b) throw new Error(`No "${label}"; have: ${s.buttons.map((x) => x.label).join(', ')}`);
  return b.token;
};

let store: MemoryStore;
let hub: Hub;
let game: Game;
let chat: ChatService;
beforeEach(() => {
  store = new MemoryStore();
  hub = new Hub(() => new Date('2026-11-26T04:30:00Z'), () => 'America/Chicago');
  game = new Game(store, createSeededRng(3), hub);
  chat = new ChatService(store, hub);
});

async function enterCafe(id: number): Promise<Scene> {
  store.data.encounters.delete(id);
  const map = await game.act(id, { token: press(await game.current(id), 'Town map') });
  return game.act(id, { token: press(map, 'Pale Horse Cafe') });
}
function connect(id: number): FakeSocket {
  const s = new FakeSocket();
  hub.add(id, s);
  return s;
}

describe('cafe screen and hub', () => {
  it('entering announces you; the next visitor sees who is here; leaving says you stepped outside', async () => {
    const a = store.addPlayer({ displayName: 'Ann' });
    const b = store.addPlayer({ displayName: 'Bob' });
    const sa = connect(a.id);
    const first = await enterCafe(a.id);
    expect(first.kind).toBe('chat');
    expect(stripRichText(first.text.map((t) => t.t).join(''))).toContain('You are the only one here.');
    const second = await enterCafe(b.id);
    expect(stripRichText(second.text.map((t) => t.t).join(''))).toContain('Other people here: Ann');
    expect(sa.lines()).toContain('Bob saunters in.');
    await game.act(b.id, { token: press(second, 'Leave') });
    expect(sa.lines()).toContain('Bob steps outside.');
    expect(hub.cafeOccupants().map((o) => o.name)).toEqual(['Ann']);
  });

  it('broadcasts reach everyone online, stamped with the game-time-zone clock', () => {
    const s1 = connect(1);
    const s2 = connect(2);
    hub.broadcast('Seth logged on.');
    expect(s1.lines()).toEqual(['10:30 PM:Seth logged on.']);
    expect(s2.sent[0]!.type).toBe('broadcast');
  });

  it('the TV and private chat lines only reach the cafe; /tv off silences the TV for everyone', async () => {
    const a = store.addPlayer({ displayName: 'Ann' });
    const outside = store.addPlayer({ displayName: 'Out' });
    const sa = connect(a.id);
    const so = connect(outside.id);
    await enterCafe(a.id);
    hub.tv('It looks like Bob was taken to the hospital.');
    hub.chatTo(outside.id, 'You have mail waiting for you at your parlor.');
    expect(sa.lines()).toContain('The TV: It looks like Bob was taken to the hospital.');
    expect(so.sent).toHaveLength(0);
    await chat.say(a.id, '/tv off');
    hub.tv('Breaking news');
    expect(sa.lines().some((l) => l.includes('Breaking news'))).toBe(false);
  });

  it('a big sale makes the cafe TV (original broadcast_tv)', async () => {
    Object.assign(store.data.settings, { 'events.normalOdds': 0, 'events.riskOdds': 0, 'events.scriptOdds': 0, 'negotiation.tvSaleThreshold': 0 });
    const watcher = store.addPlayer({ displayName: 'Watcher' });
    const seller = store.addPlayer({ displayName: 'Seller' });
    const sw = connect(watcher.id);
    await enterCafe(watcher.id);
    const cust = await game.act(seller.id, { token: press(await game.current(seller.id), 'Wait for customer') });
    await game.act(seller.id, { token: press(cust, 'Done') });
    expect(sw.lines().some((l) => /It appears Seller just made a \d+ BP sale/.test(l))).toBe(true);
  });
});

describe('chat commands (commands_bar.cpp)', () => {
  it('only players in the cafe can talk; text is filtered and stripped of color codes', async () => {
    const a = store.addPlayer({ displayName: 'Ann' });
    const sa = connect(a.id);
    expect(await chat.say(a.id, 'hello')).toBe(false);
    await enterCafe(a.id);
    await chat.say(a.id, '`4oh shit');
    expect(sa.lines()).toContain('Ann: 4oh shoot');
    expect(store.data.chat.at(-1)).toMatchObject({ pid: a.id, kind: 'say', body: '4oh shoot' });
  });

  it('/give: one tag to someone in the cafe, limited per day; empty pockets', async () => {
    const a = store.addPlayer({ displayName: 'Ann', isMale: false, tags: { wood: 0, silver: 0, gold: 2 } });
    const b = store.addPlayer({ displayName: 'Bob' });
    const sa = connect(a.id);
    await enterCafe(a.id);
    await enterCafe(b.id);
    await chat.say(a.id, '/give bo gold');
    expect(sa.lines()).toContain('Ann gives Bob a Gold tag.');
    expect(store.player(b.id)).toMatchObject({ tags: { gold: 1 }, tagsReceivedToday: 1 });
    await chat.say(a.id, '/give bob gold');
    expect(sa.lines().at(-1)).toBe("Ann is unable to give Bob a Gold tag. (he's already received 1 today)");
    await chat.say(a.id, '/give bob wood');
    expect(sa.lines().at(-1)).toBe('Ann looks in her pocket for a Wood tag but comes up empty.');
    await chat.say(a.id, '/give zed gold');
    expect(sa.lines().at(-1)).toBe("You look around the room but don't see anyone with 'zed' in their name.");
  });

  it('/yell reaches everyone online; /me is an emote; unknown commands get help', async () => {
    const a = store.addPlayer({ displayName: 'Ann' });
    const elsewhere = store.addPlayer({ displayName: 'Far' });
    const sa = connect(a.id);
    const sf = connect(elsewhere.id);
    await enterCafe(a.id);
    await chat.say(a.id, '/yell Free coffee!');
    expect(sf.lines()).toContain('10:30 PM:Ann yells: Free coffee!');
    await chat.say(a.id, '/me waves');
    expect(sa.lines()).toContain('Ann waves');
    await chat.say(a.id, '/dance');
    expect(sa.lines().at(-1)).toBe('Unknown command.  Do /? for the list.');
  });

  it('flood guard: more than 6 lines in 5 seconds are dropped', async () => {
    const a = store.addPlayer({ displayName: 'Ann' });
    const sa = connect(a.id);
    await enterCafe(a.id);
    for (let i = 0; i < 9; i++) await chat.say(a.id, `line ${i}`);
    expect(sa.lines().filter((l) => l.startsWith('Ann: line'))).toHaveLength(6);
    expect(sa.lines().at(-1)).toContain('Slow down');
  });
});

describe('/ws route', () => {
  let app: FastifyInstance;
  const env = loadEnv({ NODE_ENV: 'test', FQ_SESSION_SECRET: 's'.repeat(40), FQ_DB_NAME: 'fq', FQ_DB_USER: 'fq', FQ_PUBLIC_URL: 'https://fq.example' });
  beforeEach(async () => {
    app = await buildApp({ env, checkDb: async () => true, routes: (a) => registerGameRoutes(a, { env, store, sessions: store, game, accounts: new Accounts(store), hub, chat }) });
    await app.ready();
  });
  const signup = async (logon: string, name: string): Promise<{ cookie: string; csrf: string; scene: Scene }> => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { logonName: logon, displayName: name, parlorName: `${name} Rest`, password: 'long enough pw', email: `${logon}@x.io`, sex: 'f' } });
    return { cookie: `${SESSION_COOKIE}=${res.cookies.find((c) => c.name === SESSION_COOKIE)!.value}`, csrf: res.json().session.csrf, scene: res.json().scene };
  };
  const toCafe = async (u: { cookie: string; csrf: string; scene: Scene }): Promise<void> => {
    const act = async (s: Scene, label: string): Promise<Scene> =>
      (await app.inject({ method: 'POST', url: '/api/action', headers: { cookie: u.cookie, 'x-csrf-token': u.csrf }, payload: { token: press(s, label) } })).json().scene;
    let s = await act(u.scene, 'Continue');
    s = await act(s, 'Continue');
    s = await act(s, 'Town map');
    await act(s, 'Pale Horse Cafe');
  };
  const nextMessage = (ws: { once: (e: string, f: (d: Buffer) => void) => void }): Promise<{ type: string; text: Array<{ t: string }> }> =>
    new Promise((resolve) => ws.once('message', (d: Buffer) => resolve(JSON.parse(d.toString()))));

  it('two players chat in real time over the socket', async () => {
    const ann = await signup('ann', 'Ann');
    const bob = await signup('bob', 'Bob');
    await toCafe(ann);
    await toCafe(bob);
    const wsAnn = await app.injectWS('/ws', { headers: { cookie: ann.cookie } });
    const wsBob = await app.injectWS('/ws', { headers: { cookie: bob.cookie } });
    const got = nextMessage(wsBob);
    wsAnn.send(JSON.stringify({ type: 'say', text: 'Anyone for mochachino?' }));
    const msg = await got;
    expect(msg.type).toBe('chat');
    expect(stripRichText(msg.text.map((t) => t.t).join(''))).toBe('Ann: Anyone for mochachino?');
    wsAnn.terminate(); wsBob.terminate();
  });

  it('refuses sockets without a session, and from other websites', async () => {
    const closed = (ws: { once: (e: string, f: (code: number) => void) => void }): Promise<number> => new Promise((r) => ws.once('close', (code: number) => r(code)));
    const anon = await app.injectWS('/ws');
    expect(await closed(anon)).toBe(4001);
    const ann = await signup('ann2', 'Annie');
    const evil = await app.injectWS('/ws', { headers: { cookie: ann.cookie, origin: 'https://evil.example' } });
    expect(await closed(evil)).toBe(1008);
  });
});
