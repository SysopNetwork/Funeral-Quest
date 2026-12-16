// 26.11.26.5 01:09AM
/**
 * The game engine: turns a player's button press into the next Scene.
 *
 * Ports commands_main.cpp (desk), commands_newday.cpp (new day), commands_customer.cpp (wait
 * for customer), commands_customer_risk.cpp (risks), command_random.cpp (special events),
 * commands_complicated.cpp (the sale, via ./negotiation), commands_news.cpp (newspaper),
 * broadcast.cpp (message-queue playback) and the event scripts bonus_tag.c and arson.c.
 * See DOCS/GAMEPLAY.MD for every rule.
 *
 * Every action runs in one store transaction and is serialized per player, so double clicks
 * and replays cannot race. Only tokens from the last scene are accepted.
 */
import type { ActionRequest, Scene } from '../../shared/protocol.js';
import { parseRichText } from '../../shared/richtext.js';
import type { Encounter, EncounterData, GameState, Player, RiskEntry, Settings } from './model.js';
import { Custom, TAG_TYPES } from './model.js';
import { describe, generateCustomer, type Catalog, type Customer } from './negotiation/customer.js';
import { finishSale, guilt, hardSell, openNegotiation, softSell, sympathy, type ActionResult, type SaleTerms } from './negotiation/negotiation.js';
import { noEvents, type GameEvents } from './events.js';
import type { Rng } from './rng.js';
import { SceneBuilder } from './scene.js';
import { commsHandlers } from './comms.js';
import { parlorHandlers, resolveAbandonedBattle } from './parlors.js';
import { townHandlers } from './town.js';
import { expMod, luckMod, rewardText, turnsMod } from './stats.js';
import type { GameStore, Store } from './store.js';
import { cash, f32 } from './text.js';

export type Clock = () => Date;

export interface Ctx {
  s: GameStore;
  events: GameEvents;
  me: Player;
  settings: Settings;
  state: GameState;
  enc: Encounter | null;
  rng: Rng;
}

/** A handler's result: the scene plus the screen/data to remember. */
export interface Next {
  scene: SceneBuilder;
  screen: string;
  data?: EncounterData;
  /** Parlor visits: the player whose parlor this one is inside (blocks their logon and other visitors). */
  lock?: number | null;
}

export type Handler = (ctx: Ctx, arg: string | number | undefined, req: ActionRequest) => Promise<Next>;

class KeyedMutex {
  private readonly tails = new Map<number, Promise<unknown>>();
  run<T>(key: number, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => { if (this.tails.get(key) === tail) this.tails.delete(key); });
    return next;
  }
}

/** What location modules (town.ts) may use from the core engine. */
export interface GameApi {
  desk(ctx: Ctx): Promise<Next>;
  news(ctx: Ctx, day: number): Promise<Next>;
}

const num = (s: Settings, k: string): number => s[k] as number;
const bool = (s: Settings, k: string): boolean => s[k] as boolean;

export function tournamentEndsToday(settings: Settings, gameAge: number): boolean {
  return bool(settings, 'tournament.enabled') && gameAge === num(settings, 'tournament.days') + 1;
}

/**
 * Whether the logo may take the player home from this screen: it must already offer a button to
 * the desk or the town map, show no input popup, and not be inside a rival's parlor. A sale, a
 * fight and a risk offer neither, so they can never be skipped this way.
 */
export function canGoHome(enc: Encounter): boolean {
  if (enc.lockedTargetId !== null || enc.scene?.input) return false;
  return Object.values(enc.offers).some((o) => o.action === 'desk' || o.action === 'map');
}

export class Game {
  private readonly mutex = new KeyedMutex();
  private readonly handlers: Record<string, Handler>;
  private readonly api: GameApi = {
    desk: (ctx) => this.desk(ctx),
    news: (ctx, day) => this.newsPage(ctx, day, 'front'),
  };

  constructor(private readonly store: Store, private readonly rng: Rng, private readonly events: GameEvents = noEvents) {
    this.handlers = {
      desk: (ctx) => this.desk(ctx),
      news: (ctx, arg) => this.newsPage(ctx, Number(arg), 'front'),
      crime: (ctx, arg) => this.newsPage(ctx, Number(arg), 'crime'),
      wait: (ctx) => this.waitForCustomer(ctx),
      risk_accept: (ctx) => this.riskAccept(ctx),
      risk_take: (ctx) => this.riskTake(ctx),
      neg_soft: (ctx) => this.negotiate(ctx, softSell),
      neg_hard: (ctx) => this.negotiate(ctx, hardSell),
      neg_guilt: (ctx) => this.negotiate(ctx, guilt),
      neg_sympathy: (ctx) => this.negotiate(ctx, sympathy),
      neg_done: (ctx) => this.finish(ctx),
      arson_hire: (ctx) => this.arsonHire(ctx),
      arson_target: (ctx, _arg, req) => this.arsonTarget(ctx, req.playerId ?? null),
      ...townHandlers(this.api),
      ...parlorHandlers(this.api),
      ...commsHandlers(this.api),
      cafe: (ctx) => this.cafe(ctx),
    };
  }

  /** After logon: the newspaper is the first thing a player sees (original check_name_and_password). */
  start(playerId: number): Promise<Scene> {
    return this.withPlayer(playerId, async (ctx) => {
      const next = await this.newsPage(ctx, ctx.state.gameAge, 'front');
      next.data = { ...next.data, greet: true };
      return next;
    });
  }

  /** The current scene (a page reload), or the desk when there is none. */
  current(playerId: number): Promise<Scene> {
    return this.mutex.run(playerId, () => this.store.transaction(async (s) => {
      const enc = await s.getEncounter(playerId);
      if (enc?.scene) return enc.scene;
      return this.runInTx(s, playerId, async (ctx) => this.desk(ctx));
    }));
  }

  /**
   * The in-game logo: straight to the desk, but only where the screen already offers a plain
   * way home (canGoHome). Nothing new becomes reachable: it is the exit the player could click
   * anyway, plus the town map's own "Funeral Home" step. Anywhere else the screen stays as it is.
   */
  home(playerId: number): Promise<Scene> {
    return this.mutex.run(playerId, () => this.store.transaction(async (s) => {
      const enc = await s.getEncounter(playerId);
      if (enc?.scene && !canGoHome(enc)) return enc.scene;
      return this.runInTx(s, playerId, async (ctx) => this.desk(ctx));
    }));
  }

  act(playerId: number, req: ActionRequest): Promise<Scene> {
    return this.withPlayer(playerId, async (ctx) => {
      const offer = ctx.enc?.offers[req.token];
      if (!offer) {
        if (ctx.enc?.scene) {
          // Stale or unknown button: show the same screen again, unchanged.
          return { scene: rebuild(ctx.enc), screen: ctx.enc.screen, data: ctx.enc.data, lock: ctx.enc.lockedTargetId };
        }
        return this.desk(ctx);
      }
      const handler = this.handlers[offer.action];
      if (!handler) throw new Error(`No handler for action "${offer.action}"`);
      return handler(ctx, offer.arg, req);
    });
  }

  /**
   * The player's session ended (logoff, idle timeout, logon elsewhere). Resolve whatever they
   * were doing the way the original online_delete_guy did: a sale in progress completes.
   */
  abandon(playerId: number): Promise<void> {
    return this.mutex.run(playerId, () => this.store.transaction(async (s) => {
      const enc = await s.getEncounter(playerId);
      const me = await s.getPlayer(playerId, true);
      if (!enc || !me) return;
      if (enc.screen === 'cafe') this.events.cafeLeave(me.id, me.displayName);
      if (enc.screen === 'customer' && enc.data.customer) {
        const settings = await s.settings();
        const state = await s.gameState();
        const result = finishSale(enc.data.customer, await this.catalog(s, settings), saleTerms(settings));
        await this.applySale(s, me, enc.data.customer, result.bp, result.bonus === 'perfect', state.gameAge);
        this.events.tv(`"${me.displayName} has fainted in ${me.isMale ? 'his' : 'her'} parlor.  Working too hard maybe?" a guy reports.`);
        await s.enqueue(playerId, [
          { type: 'text', text: '\n`wYou fainted while dealing with a customer.`$\n\nYou vaguely remember riding in an ambulance.\n\n'
            + `\`$When you get home you find \`w${cash(result.bp)} \`$Bury Points and a ${describe.casket(enc.data.customer.casket)} tag on the desk!` },
          { type: 'picture', picture: 'flash/places/hospital_ambulance.swf' },
          { type: 'continue' },
        ], 'high');
        await s.savePlayer(me);
      }
      if (enc.screen === 'battle' && enc.lockedTargetId !== null) {
        const settings = await s.settings();
        const target = await s.getPlayer(enc.lockedTargetId, true);
        if (target && settings['parlors.disconnectLosesBattle'] === true) {
          await resolveAbandonedBattle({ s, events: this.events, me, settings, state: await s.gameState(), enc, rng: this.rng }, target);
          this.events.tv(`It looks like ${me.displayName} was taken to the hospital.`);
          await s.savePlayer(me);
        }
      }
      await s.saveEncounter(playerId, null);
    }));
  }

  // ── plumbing ────────────────────────────────────────────────────────────────

  private withPlayer(playerId: number, fn: (ctx: Ctx) => Promise<Next>): Promise<Scene> {
    return this.mutex.run(playerId, () => this.store.transaction((s) => this.runInTx(s, playerId, fn)));
  }

  private async runInTx(s: GameStore, playerId: number, fn: (ctx: Ctx) => Promise<Next>): Promise<Scene> {
    const me = await s.getPlayer(playerId, true);
    if (!me || me.status !== 'active') throw new Error('Player is not active');
    const ctx: Ctx = { s, events: this.events, me, settings: await s.settings(), state: await s.gameState(), enc: await s.getEncounter(playerId), rng: this.rng };
    const next = await fn(ctx);
    if (ctx.enc?.screen === 'cafe' && next.screen !== 'cafe') this.events.cafeLeave(me.id, me.displayName);
    if (next.screen === 'cafe') this.events.cafeEnter(me.id, me.displayName);
    const scene = next.scene.build(ctx.me);
    const enc: Encounter = { screen: next.screen, data: next.data ?? {}, offers: next.scene.offers, scene, lockedTargetId: next.lock ?? null };
    scene.home = canGoHome(enc);
    await s.savePlayer(ctx.me);
    await s.saveEncounter(playerId, enc);
    return scene;
  }

  private async catalog(s: GameStore, settings: Settings): Promise<Catalog> {
    return {
      casketPrices: [num(settings, 'negotiation.priceWood'), num(settings, 'negotiation.priceSilver'), num(settings, 'negotiation.priceGold')],
      softSell: await s.content.softSell(),
      hardSell: await s.content.hardSell(),
    };
  }

  /** The desk's own buttons (the original drew these in the Flash client's main menu). */
  private menu(b: SceneBuilder, ctx: Ctx): SceneBuilder {
    return b.button('Wait for customer', 'wait').button('Read the paper', 'news', ctx.state.gameAge)
      .button('Town map', 'map').button('Inventory', 'stats').button('Mail', 'mail').button('Rankings', 'rankings');
  }

  private continueToDesk(b: SceneBuilder): SceneBuilder {
    return b.button('Continue', 'desk');
  }

  // ── desk, new day and the message queue (commands_main.cpp, broadcast.cpp) ──

  private async desk(ctx: Ctx): Promise<Next> {
    const { me, state } = ctx;
    const greet = ctx.enc?.data.greet === true;

    if (me.lastGameDay !== state.gameAge) {
      const text = await this.newDay(ctx, greet);
      return { scene: this.continueToDesk(new SceneBuilder('At Home', text).pictures('flash/morning_coffee.swf')), screen: 'morning' };
    }

    let message = greet ? `\`$Welcome back, \`w${me.displayName}\`$.  Unfinished business?\n` : '`$';
    let picture = 'flash/places/desk.swf';
    let background: string | undefined;
    let paused = false;
    let letter: { fromId: number; quote: string } | null = null;
    const delivered: number[] = [];
    for (const q of await ctx.s.pendingQueue(me.id)) {
      delivered.push(q.id);
      if (q.expiresGameDay !== null && q.expiresGameDay <= state.gameAge) continue;
      const item = q.item;
      if (item.type === 'text') message += `\`w${item.text}\n`;
      else if (item.type === 'picture') { if (item.picture) picture = item.picture; if (item.background) background = item.background; }
      else if (item.type === 'var') {
        if (item.stat === 'luck') luckMod(me, item.amount);
        else if (item.stat === 'bp') expMod(me, item.amount);
        else turnsMod(me, item.amount);
      } else if (item.type === 'news') await ctx.s.addNews(state.gameAge, item.section, item.text);
      else if (item.type === 'continue') { paused = true; break; }
      else if (item.type === 'mail') { paused = true; letter = { fromId: item.fromId, quote: item.quote }; break; }
    }
    await ctx.s.markDelivered(delivered);

    if (message === '`$') {
      message = me.policeProtected ? '`$You are sitting at your desk.  Police are outside, you feel safe.\n' : '`$You are sitting at your desk.\n';
    }
    const b = new SceneBuilder('At Home', message).pictures(picture, background);
    if (letter) return { scene: b.button('Reply', 'mail_reply', letter.fromId).button('Continue', 'desk'), screen: 'desk', data: { replyQuote: letter.quote } };
    return { scene: paused ? this.continueToDesk(b) : this.menu(b, ctx), screen: 'desk' };
  }

  /** Original base_new_day + new_day_logon / online_day_logon. */
  private async newDay(ctx: Ctx, freshLogon: boolean): Promise<string> {
    const { me, settings, state } = ctx;
    const firstEver = me.lastGameDay === 0;
    const vehicles = await ctx.s.content.vehicles();
    const vehicle = vehicles.find((v) => v.id === me.vehicleId) ?? vehicles[0];
    me.turns = num(settings, 'turns.perDay') + (vehicle?.bonusTurns ?? 0);
    me.bpToday = 0;
    me.kickedOutOfYangs = false;
    me.lastGameDay = state.gameAge;
    me.visitsToday = 0;
    me.policeProtected = false;
    if (tournamentEndsToday(settings, state.gameAge)) {
      me.turns = 0;
      me.visitsToday = num(settings, 'parlors.visitsPerDay');
    }
    let bonus = '';
    if (vehicle && me.vehicleId > 0) bonus += `Your ${vehicle.name} gives you time for \`w${vehicle.bonusTurns}\`$ extra customers. `;
    if (!freshLogon) {
      return '`wYou\'re eyes grow heavy.  You wake up the next morning, still at your desk.\n\n'
        + `\`$You quickly freshen up.. who knows what great things await ${me.parlorName} Funeral Parlor today?\n\n${bonus}`;
    }
    // The original tested "first ever logon" after already stamping today's date, so new players
    // always saw "Welcome back". We test before stamping (GAMEPLAY.MD §14 D12).
    const hello = firstEver ? `\`wWelcome to Funeral Quest, ${me.displayName}.  Good luck.\`^` : `\`wWelcome back, ${me.displayName}!\`^`;
    return `${hello}\n\n\`$You unlock the front door and enter your beloved ${me.parlorName} Funeral Parlor.  Ah, it's great to be alive.\n\n${bonus}`;
  }

  // ── Pale Horse Cafe (commands_bar.cpp command_chat_start); chat itself runs over WebSocket ──

  private async cafe(ctx: Ctx): Promise<Next> {
    const others = this.events.cafeOccupants().filter((o) => o.id !== ctx.me.id);
    const here = others.length === 0 ? '`$You are the only one here.' : `\`$Other people here: ${others.map((o) => o.name).join(', ')}`;
    const text = '`$The `wPale Horse `$has been here since before you can remember.  A great place to gossip'
      + ' or just sip a mochachino and watch tv.\n\nYou always wondered why they had that'
      + ` big glass bottle on the roof.\n\n${here}\nEnter /? for help.\n\n`;
    return { scene: new SceneBuilder('in cafe', text, 'chat').pictures(null, 'flash/bar.swf').button('Leave', 'map'), screen: 'cafe' };
  }

  // ── newspaper (commands_news.cpp) ───────────────────────────────────────────

  private async newsPage(ctx: Ctx, day: number, section: 'front' | 'crime'): Promise<Next> {
    const { settings, state } = ctx;
    let body = '';
    if (section === 'front' && bool(settings, 'tournament.enabled') && state.gameAge + 5 > num(settings, 'tournament.days')) {
      const days = num(settings, 'tournament.days');
      if (state.gameAge === days) body += '`5Today is the final day of the tournament - a winner will be declared at midnight!\n\n';
      else if (!tournamentEndsToday(settings, state.gameAge)) {
        body += state.gameAge === days - 1 ? '`5Tomorrow is the last day of the tournament.\n\n'
          : `\`5Only ${days - state.gameAge} days left before a tournament winner shall be declared!\n\n`;
      }
    }
    const items = await ctx.s.news(day, section);
    body += items.length > 0 ? items.join('') : section === 'front' ? 'Nothing has happened today.' : 'There has been no crime reported today.';
    const top = await ctx.s.topSellerToday(state.gameAge);
    const topToday = top ? `${top.displayName} from ${top.parlorName} with ${top.bpToday} Bury Points.` : 'Sadly, no one has managed to sell anything yet today.';
    const y = state.topYesterday;
    const topYesterday = y ? `${y.name} from ${y.parlor} with ${y.bp} Bury Points.\n\n` : 'No one died yesterday.';
    const b = new SceneBuilder('News', '', 'news').newsPage({
      date: `Day ${day}`, section, today: day === state.gameAge,
      topToday: parseRichText(topToday), topYesterday: parseRichText(topYesterday), body: parseRichText(body),
    });
    b.button('Continue', 'desk');
    if (section === 'front') b.button('Crime', 'crime', day); else b.button('Front page', 'news', day);
    if (day > 1 && day === state.gameAge) b.button("Yesterday's paper", 'news', day - 1);
    if (section === 'front' && day === state.gameAge) b.button('Make Announcement', 'announce');
    return { scene: b, screen: 'news', data: { ...(ctx.enc?.data.greet ? { greet: true } : {}), newsDay: day } };
  }

  // ── wait for customer (commands_customer.cpp) ───────────────────────────────

  private async waitForCustomer(ctx: Ctx): Promise<Next> {
    const { me, settings, rng } = ctx;
    if (me.turns < 1) {
      const msg = ['You are out of turns for the day, come back tomorrow!', "It's closing time, you'll have to wait until tomorrow.",
        'You look at your watch - it\'s late.  Maybe tomorrow.'][rng.random(3)]!;
      return { scene: this.menu(new SceneBuilder('At Home', `\`$${msg}`).pictures('flash/closed.swf'), ctx), screen: 'desk' };
    }
    if (rng.frandom(1) < num(settings, 'events.normalOdds')) return this.specialEvent(ctx);

    const cat = await this.catalog(ctx.s, settings);
    const customer = generateCustomer(rng, cat);
    if (rng.frandom(1) < num(settings, 'events.riskOdds')) return this.riskStart(ctx);
    if (rng.frandom(1) < num(settings, 'events.scriptOdds')) {
      return rng.randomRange(1, 2) === 1 ? this.arsonOffer(ctx, '') : this.bonusTag(ctx);
    }
    me.turns--;
    const open = openNegotiation(rng, customer, cat, me.psych);
    return this.customerScene(open.customer, open.text, open.background);
  }

  private customerScene(c: Customer, text: string, background?: string): Next {
    const b = new SceneBuilder('With a customer', text).pictures(c.picture, background)
      .customerPanel(describe.mood(c), describe.income(c))
      .button('Sympathy', 'neg_sympathy').button('Guilt', 'neg_guilt')
      .button('Hard Sell', 'neg_hard').button('Soft Sell', 'neg_soft').button('Done', 'neg_done');
    return { scene: b, screen: 'customer', data: { customer: c, background } };
  }

  // ── special events (command_random.cpp) ─────────────────────────────────────

  private async specialEvent(ctx: Ctx): Promise<Next> {
    const { me, rng } = ctx;
    const matching = (await ctx.s.content.events()).filter((e) => me.bpTotal >= e.bpMin && me.bpTotal <= e.bpMax);
    const e = matching.length > 0 ? matching[rng.random(matching.length)]! : null;
    const message = e?.message ?? 'No message.';
    const luck = e ? rng.randomRange(e.luck[0], e.luck[1]) : 0;
    const bp = e ? rng.randomRange(e.bp[0], e.bp[1]) : 0;
    const turns = e ? rng.randomRange(e.turns[0], e.turns[1]) : 0;
    const reward = rewardText([['Bury Point', 'Bury Points', bp], ['luck', 'luck', luck], ['turn', 'turns', turns]]);
    expMod(me, bp);
    luckMod(me, luck);
    turnsMod(me, turns);
    const b = new SceneBuilder('At Home', `\`wSPECIAL EVENT\n\n\`$${message}${reward}`).pictures(e?.picture ?? 'flash/places/embalming-room.swf');
    return { scene: this.menu(b, ctx), screen: 'desk' };
  }

  // ── risk events (commands_customer_risk.cpp) ────────────────────────────────

  private replaceWords(text: string, me: Player): string {
    return text.replaceAll('*SIR*', me.isMale ? 'sir' : "ma'am").replaceAll('*NAME*', me.displayName).replaceAll('*PARLOR*', me.parlorName);
  }

  private async riskStart(ctx: Ctx): Promise<Next> {
    const risks = await ctx.s.content.risks();
    if (risks.length === 0) return this.desk(ctx);
    const i = ctx.rng.random(risks.length);
    const r = risks[i]!;
    const b = new SceneBuilder('At Home', this.replaceWords(r.startMessage, ctx.me)).pictures(r.startPicture, r.startBackground)
      .button(r.riskLabel, 'risk_take').button(r.acceptLabel, 'risk_accept');
    return { scene: b, screen: 'risk', data: { riskIndex: i } };
  }

  private async currentRisk(ctx: Ctx): Promise<RiskEntry | null> {
    const i = ctx.enc?.data.riskIndex;
    if (ctx.enc?.screen !== 'risk' || i === undefined) return null;
    return (await ctx.s.content.risks())[i] ?? null;
  }

  private async riskAccept(ctx: Ctx): Promise<Next> {
    const r = await this.currentRisk(ctx);
    if (!r) return this.desk(ctx);
    const bp = ctx.rng.randomRange(num(ctx.settings, 'events.riskSafeBpMin'), num(ctx.settings, 'events.riskSafeBpMax'));
    expMod(ctx.me, bp);
    const earned = bp === 1 ? '`$You earned one Bury Point, not bad.\n' : `\`$You earned \`w${bp}\`$ Bury Points.\n`;
    const b = new SceneBuilder('At Home', `${this.replaceWords(r.acceptMessage, ctx.me)}\n\n${earned}`).pictures(r.acceptPicture, r.acceptBackground);
    return { scene: this.continueToDesk(b), screen: 'result' };
  }

  private async riskTake(ctx: Ctx): Promise<Next> {
    const r = await this.currentRisk(ctx);
    if (!r) return this.desk(ctx);
    const amount = num(ctx.settings, 'events.riskBp');
    let b: SceneBuilder;
    if (!ctx.rng.yesNo(ctx.me.luck, 0.9)) {
      expMod(ctx.me, -amount);
      b = new SceneBuilder('At Home', `${this.replaceWords(r.failMessage, ctx.me)}\n\n\`$You lose \`#${amount}\`$ Bury Points.`).pictures(r.failPicture, r.failBackground);
    } else {
      expMod(ctx.me, amount);
      b = new SceneBuilder('At Home', `${this.replaceWords(r.successMessage, ctx.me)}\n\n\`$You earned \`w${amount}\`$ Bury Points!`).pictures(r.successPicture, r.successBackground);
    }
    return { scene: this.continueToDesk(b), screen: 'result' };
  }

  // ── the sale (commands_complicated.cpp via ./negotiation) ───────────────────

  private async negotiate(ctx: Ctx, action: (rng: Rng, c: Customer, cat: Catalog, name: string) => ActionResult): Promise<Next> {
    const c = ctx.enc?.screen === 'customer' ? ctx.enc.data.customer : undefined;
    if (!c) return this.desk(ctx);
    const cat = await this.catalog(ctx.s, ctx.settings);
    const res = action(ctx.rng, c, cat, ctx.me.displayName);
    if (res.kind === 'continue') return this.customerScene(res.customer, res.text, ctx.enc?.data.background as string | undefined);
    const gone = res.customer;
    this.events.tv(`"A ${describe.income(gone)} ${describe.young(gone)} ${describe.man(gone)} just left ${ctx.me.parlorName} looking pissed," a reporter says.`);
    const other = await this.walkoutToRival(ctx, res.customer);
    const b = new SceneBuilder('At Home', res.text + other).pictures('flash/stuff/money_bag.swf');
    return { scene: this.continueToDesk(b), screen: 'result' };
  }

  /** Original leave_pissed/pissed_over_limit tail: the customer takes the body to a rival. */
  private async walkoutToRival(ctx: Ctx, c: Customer): Promise<string> {
    const others = (await ctx.s.activePlayerIds()).filter((id) => id !== ctx.me.id);
    if (others.length === 0) return '';
    const rival = await ctx.s.getPlayer(others[ctx.rng.random(others.length)]!, true);
    if (!rival) return '';
    const points = ctx.rng.randomRange(num(ctx.settings, 'negotiation.walkoutBpMin'), num(ctx.settings, 'negotiation.walkoutBpMax'));
    await ctx.s.enqueue(rival.id, [
      { type: 'text', text: `\n\`$${describe.aYoung(c)} ${describe.man(c)} walks in with a dead body. "Hello ${rival.isMale ? 'sir' : "ma'am"}, I would like you to know I got treated like crap by`
        + ` ${ctx.me.displayName} of ${ctx.me.parlorName}. I know you'll do a better job!"\n\nYou earn \`w${points}\`$ Bury Points for stealing this sale!\n` },
      { type: 'picture', background: 'flash/background/background_2.swf', picture: c.picture },
      { type: 'var', stat: 'bp', amount: points },
      { type: 'continue' },
    ], 'high');
    return `\n\`$You watch ${describe.him(c)} through the window after ${describe.he(c)} leaves.  You see ${describe.him(c)} go into ${rival.parlorName} to see ${rival.displayName}!`;
  }

  private async finish(ctx: Ctx): Promise<Next> {
    const c = ctx.enc?.screen === 'customer' ? ctx.enc.data.customer : undefined;
    if (!c) return this.desk(ctx);
    const result = finishSale(c, await this.catalog(ctx.s, ctx.settings), saleTerms(ctx.settings));
    await this.applySale(ctx.s, ctx.me, c, result.bp, result.bonus === 'perfect', ctx.state.gameAge);
    if (result.bp > (ctx.settings['negotiation.tvSaleThreshold'] as number)) {
      this.events.tv(`"It appears ${ctx.me.displayName} just made a ${result.bp} BP sale," a guy reports.`);
    }
    const b = new SceneBuilder('At Home', result.text).pictures('flash/stuff/money_bag_2.swf');
    return { scene: this.continueToDesk(b), screen: 'result' };
  }

  private async applySale(s: GameStore, me: Player, c: Customer, bp: number, perfect: boolean, gameDay: number): Promise<void> {
    if (perfect) await s.addNews(gameDay, 'front', `\`7${me.displayName} makes a perfect sale, the industry is in awe.\r\n\r\n`);
    expMod(me, bp);
    me.tags[TAG_TYPES[c.casket]!]++;
    me.plots++;
  }

  // ── script events: bonus_tag.c and arson.c ──────────────────────────────────

  private bonusTag(ctx: Ctx): Next {
    const type = ctx.rng.randomRange(0, 2);
    const places = ['davenport', 'shed', 'desk', 'embalming fluids', 'stereo', 'parlor'];
    const place = places[ctx.rng.randomRange(0, 5)]!;
    ctx.me.tags[TAG_TYPES[type]!]++;
    const b = new SceneBuilder('At Home', `\`yWhile cleaning behind the ${place} you find a \`w${TAG_TYPES[type]} tag\`y.`).pictures('flash/stuff/money_bag_2.swf');
    return { scene: this.continueToDesk(b), screen: 'result' };
  }

  private arsonOffer(ctx: Ctx, note: string): Next {
    const cost = num(ctx.settings, 'arson.costGold');
    const intro = `\`wThe Twins: \`y"We like to play with fire.  We'll discreetly pay a 'visit' to any funeral parlor in town for only ${cost} gold tags."\n\n`
      + `A fire will destroy 5 percent of the parlors gravestones and burn all wood tags. If the parlor has a fire alarm, there is only a 20 percent chance of success.`;
    const b = new SceneBuilder('At Home', note || intro).pictures('flash/people/m_old_3.swf', 'flash/background/background_5.swf')
      .button('Hire Twins', 'arson_hire').button('No Thanks', 'desk');
    return { scene: b, screen: 'arson' };
  }

  private async arsonHire(ctx: Ctx): Promise<Next> {
    if (ctx.enc?.screen !== 'arson') return this.desk(ctx);
    if (ctx.me.tags.gold < num(ctx.settings, 'arson.costGold')) {
      // The original showed this and then carried on anyway, driving gold negative (GAMEPLAY.MD §14 D4).
      const b = new SceneBuilder('At Home', '`wThe Twins: `y"You don\'t have enough gold tags, fool!  We shall come again..."');
      return { scene: this.continueToDesk(b), screen: 'result' };
    }
    const b = new SceneBuilder('At Home', '').pictures('flash/people/m_old_3.swf', 'flash/background/background_5.swf')
      .ask('player', 'Who would you like the Twins to pay a visit to?', 'arson_target');
    return { scene: b, screen: 'arson' };
  }

  private async arsonTarget(ctx: Ctx, targetId: number | null): Promise<Next> {
    if (ctx.enc?.screen !== 'arson') return this.desk(ctx);
    const { s, me, settings, rng, state } = ctx;
    if (targetId === null) return this.arsonOffer(ctx, '`yThe twins look confused.  Better try again.');
    if (targetId === me.id) return this.arsonOffer(ctx, '`yEven as a joke you don\'t think you should suggest the twins burn down your own building.  Try again.');
    const target = await s.getPlayer(targetId, true);
    if (!target || target.status !== 'active') return this.arsonOffer(ctx, '`yThe twins look confused.  Better try again.');
    if (await s.isOnline(target.id)) {
      return this.arsonOffer(ctx, `\`yThe twins shake their heads vigorously.  Apparently they saw ${target.displayName} working in the yard.`);
    }
    const cost = num(settings, 'arson.costGold');
    me.tags.gold -= cost;
    const home = target.parlorName, name = target.displayName;

    if ((await s.getCustom(target.id, Custom.FireAlarm)) === 1 && rng.frandom(1) < num(settings, 'arson.smokeDetectorSaveChance')) {
      const reward = num(settings, 'arson.alarmRewardGold');
      target.tags.gold += reward;
      await s.savePlayer(target);
      await s.addNews(state.gameAge, 'front', `\`7EARLY WARNING SAVES PARLOR\n\`^A small fire was quickly put out at local business ${home} before any damage was done. "It was a close call," said a relieved ${name}.\n\n`);
      await s.enqueue(target.id, [
        { type: 'text', text: `\n\`yA mysterious fire was started on your property.  Thanks to your smoke detector the fire was put out before any serious damage was done.  The police chief awards you \`w${reward}\`y gold tags!\n` },
        { type: 'picture', picture: 'flash/stuff/fire_alarm.swf' }, { type: 'continue' },
      ], 'high');
      this.events.tv(`You see some breaking news.  It looks like ${name}'s parlor was saved by a smoke detector.`);
      const b = new SceneBuilder('At Home', '`yYou watch from your window.\n\n`4The fire is put out before it can do any serious damage!\n\n`yDamn smoke detectors!').pictures('flash/blank.swf');
      return { scene: this.continueToDesk(b), screen: 'result' };
    }

    const burned = Math.trunc(f32(target.plots * f32(num(settings, 'arson.plotsBurnedFraction'))));
    const hasSafe = (await s.getCustom(target.id, Custom.Safe)) > 0;
    const woodLost = target.tags.wood;
    const text = hasSafe
      ? `\`yYou watch from your window.\n\n\`wA fire engulfs ${home}!\n\n\`y${name} loses \`w${burned}\`y gravestone(s).  You see a shiny safe through a window.`
      : `\`yYou watch from your window.\n\n\`wA fire engulfs ${home}!\n\n\`y${name} loses \`w${burned}\`y gravestone(s) and \`w${woodLost}\`y wood tag(s).`;
    const story = rng.randomRange(1, 2) === 1
      ? `\`7PARLOR DAMAGED BY FIRE, ARSON SUSPECTED\n\`^A small fire was not noticed until too late at ${home} today.  "This isn't happening!" said ${name}, still in shock.\n\n`
      : `\`7PARLOR GETS BURNED\n\`^A small fire was not noticed until too late at ${home} today.  "Faulty wiring my ass, someone is gonna pay for this!" said a distraught ${name}.\n\n`;
    await s.addNews(state.gameAge, 'front', story);
    this.events.tv(`You see some breaking news.  It looks like ${name}'s parlor caught on fire.`);
    await s.enqueue(target.id, [
      { type: 'text', text: hasSafe
        ? `\n\`yA mysterious fire was started on your property.  You lost \`4${burned}\`y gravestone(s) but your \`wSafe\`y protected all your tags.\n`
        : `\n\`yA mysterious fire was started on your property.  You lost \`4${burned}\`y gravestone(s) and \`4${woodLost}\`y wood tag(s).\n` },
      { type: 'picture', picture: 'flash/stuff/fire_alarm.swf' }, { type: 'continue' },
    ], 'high');
    if (!hasSafe) target.tags.wood = 0;
    target.plots = Math.max(0, target.plots - burned);
    await s.savePlayer(target);
    const b = new SceneBuilder('At Home', text).pictures('flash/places/fire.swf');
    return { scene: this.continueToDesk(b), screen: 'result' };
  }
}

export function saleTerms(s: Settings): SaleTerms {
  return {
    bpPerDollar: num(s, 'negotiation.bpPerDollar'), perfectSaleBonus: num(s, 'negotiation.perfectSaleBonus'),
    greatTradeBonus: num(s, 'negotiation.greatTradeBonus'), closeRange: num(s, 'negotiation.closeRange'),
  };
}

/** Rebuild a scene's builder from the stored encounter so its offers stay valid (stale-token path). */
function rebuild(enc: Encounter): SceneBuilder {
  return new ReplayBuilder(enc);
}

class ReplayBuilder extends SceneBuilder {
  constructor(private readonly enc: Encounter) {
    super(enc.scene!.location, '');
    Object.assign(this.offers, enc.offers);
  }
  override build(): Scene {
    return { ...this.enc.scene!, notice: 'That option is no longer available.' };
  }
}

