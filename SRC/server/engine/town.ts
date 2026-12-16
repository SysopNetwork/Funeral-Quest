// 26.11.25.9 11:12PM
/**
 * The town of Deathville: the map and its locations. Ports of commands_map.cpp,
 * commands_yangs.cpp, commands_bank.cpp, command_store.cpp + store_supplies.c +
 * store_security.c, commands_spirit.cpp, command_hospital.cpp, commands_church.cpp,
 * stats.c and command_options.cpp (DOCS/GAMEPLAY.MD §6-§8, §13).
 *
 * The map has no City Hall: the original server had a handler, but the Flash map offered no
 * way to reach it. The graveyard was never built.
 */
import { applySwearFilter, stripDangerous } from './accounts.js';
import type { Ctx, GameApi, Handler, Next } from './game.js';
import { Custom, type Player, type TagType } from './model.js';
import { cleanText } from './playertext.js';
import { SceneBuilder } from './scene.js';
import { expMod, luckMod } from './stats.js';
import { cash, f32 } from './text.js';

const num = (ctx: Ctx, k: string): number => ctx.settings[k] as number;
const tagName = (t: TagType): string => ({ wood: 'Wood', silver: 'Silver', gold: 'Gold' })[t];
const youName = (me: Player): string => `\`w${me.displayName}: \`$`;

export function townHandlers(_api: GameApi): Record<string, Handler> {
  const toMap = (b: SceneBuilder, label = 'Leave'): SceneBuilder => b.button(label, 'map');

  // ── map (commands_map.cpp) ───────────────────────────────────────────────
  const map: Handler = async () => ({
    scene: new SceneBuilder('Town Map', '`$Deathville', 'map')
      .button('Funeral Home', 'desk').button('Pale Horse Cafe', 'cafe').button("Yang's", 'yangs').button('Bank', 'bank').button('Di-Mart', 'store')
      .button('Spirit University', 'spirit').button('Competition', 'comp').button('Hospital', 'hospital').button('Church', 'church'),
    screen: 'map',
  });

  // ── hospital and church (flavour) ────────────────────────────────────────
  const hospital: Handler = async (ctx) => ({
    scene: toMap(new SceneBuilder('Hospital', `\`wNurse: \`$"Hi ${ctx.me.displayName}.  I don't recall you having a pick-up today."`)
      .described('You are at the city hospital.  A nurse smiles at you.').pictures(null, 'flash/places/hospital_desk.swf')),
    screen: 'hospital',
  });
  const church: Handler = async (ctx) => ({
    scene: toMap(new SceneBuilder('Church', `\`wFather Smyth: \`y"Why hello there, ${ctx.me.displayName}.  Isn't it a wonderfully fantastic day today?  Praise the Lord."`)
      .described('Father Smyth greets you warmly, a little too warmly.  You wonder if he has anything on under that robe.')
      .pictures('flash/people/churchguy_h.swf', 'flash/background/background_church.swf')),
    screen: 'church',
  });

  // ── Yang's (commands_yangs.cpp) ──────────────────────────────────────────
  const yangsBase = (text: string, status: string): SceneBuilder => new SceneBuilder("Yang's", text)
    .described('What could be luckier than a box of delectable grilled teriyaki spread over hot rice? Your mouth waters at the very thought of it.')
    .status(status).pictures(null, 'flash/places/yangs.swf');
  const yangsMenuText = (ctx: Ctx): string => '`wThe Menu\n\n'
    + `\`w#1\`$ - Lucky Dragon (adds \`w${num(ctx, 'yangs.dragonLuck')} \`$luck, for here only) Cost: \`w${num(ctx, 'yangs.dragonCostBp')}\`$ Bury Points\n`
    + `\`w#2\`$ - Lucky Sparrow (adds \`w${num(ctx, 'yangs.sparrowLuck')} \`$luck, for delivery only) Cost: \`w${num(ctx, 'yangs.sparrowCostBp')}\`$ Bury Points\n`
    + `\`w#3\`$ - Cursed Tiger (removes \`w${num(ctx, 'yangs.tigerLuck')}\`$ luck, for delivery only) Cost: \`w${num(ctx, 'yangs.tigerCostBp')}\`$ Bury Points\n`;
  const yangsMenu = (b: SceneBuilder): SceneBuilder => b.button('Order #1', 'yangs_dragon').button('Order #2', 'yangs_sparrow').button('Order #3', 'yangs_tiger').button('Leave', 'map');
  const backToMenu = (b: SceneBuilder): SceneBuilder => b.button('Continue', 'yangs_menu');

  const yangs: Handler = async (ctx) => {
    if (ctx.me.kickedOutOfYangs) {
      return { scene: toMap(yangsBase(`${youName(ctx.me)}"Hello? I'd like some service here!"\n\n\`wJune: \`$"Just leave, asshole."`, 'June glances at you nervously.')), screen: 'yangs' };
    }
    return { scene: yangsMenu(yangsBase(yangsMenuText(ctx), 'June waits for you to order.')), screen: 'yangs' };
  };
  const yangsMenuH: Handler = async (ctx) => ({ scene: yangsMenu(yangsBase(yangsMenuText(ctx), 'June waits for you to order.')), screen: 'yangs' });

  const dragon: Handler = async (ctx) => {
    const cost = num(ctx, 'yangs.dragonCostBp');
    let text: string;
    if (ctx.me.luck >= num(ctx, 'yangs.dragonMaxLuck')) {
      text = `\`$Maybe later.  You especially like to eat Yang's when you're feeling down on your luck. (like less than ${num(ctx, 'yangs.dragonMaxLuck')} percent for instance)`;
    } else if (ctx.me.bpToday < cost) {
      text = '`$You check your wallet.. shoot, not enough Bury Points!';
    } else {
      expMod(ctx.me, -cost);
      luckMod(ctx.me, num(ctx, 'yangs.dragonLuck'));
      text = `\`$You relish every bite of your General Tso's Chicken.\n\nYou gain \`w${num(ctx, 'yangs.dragonLuck')}\`$ luck.`;
    }
    return { scene: backToMenu(yangsBase(text, 'June waits for you to order.')), screen: 'yangs' };
  };

  const deliveryStart = (kind: 'sparrow' | 'tiger'): Handler => async (ctx) => {
    if (ctx.me.yangsSentToday >= num(ctx, 'yangs.deliveriesPerDay')) {
      const ask = kind === 'tiger' ? `${youName(ctx.me)}"I would like a cursed tiger delivered, please."\n\n` : '`wYou: `$"I would like a lucky sparrow delivered, please."\n\n';
      const b = yangsBase(`${ask}\`wJune: \`$"I'm sorry, my dad is out delivering food right now.  How about something for here?"`, 'June waits for you to order.')
        .button('Continue', 'yangs_menu').button('Get Bitchy', 'yangs_bitchy');
      return { scene: b, screen: 'yangs' };
    }
    const prompt = kind === 'tiger'
      ? '`wJune: `$"Ah.. someone you are not too fond of, I take it.  Who would this unlucky person be?" '
      : '`wJune: `$"That\'s very nice of you.  Who\'s the lucky person?"';
    return { scene: yangsBase('', 'June waits for you to order.').ask('player', prompt, 'yangs_to', { arg: kind }), screen: 'yangs' };
  };

  const deliveryTo: Handler = async (ctx, arg, req) => {
    if (req.playerId == null) return yangsMenuH(ctx, undefined, req);
    const b = yangsBase('', 'June waits for you to order.')
      .ask('text', '`wJune: `$"If you would like to write a custom fortune, enter it now."', 'yangs_send', { arg: String(arg), maxLength: 200 });
    return { scene: b, screen: 'yangs', data: { yangsTarget: req.playerId } };
  };

  const deliverySend: Handler = async (ctx, arg, req) => {
    const kind = arg === 'tiger' ? 'tiger' : 'sparrow';
    const targetId = ctx.enc?.data.yangsTarget as number | undefined;
    if (req.text === undefined || targetId === undefined) return yangsMenuH(ctx, undefined, req);
    const base = (t: string): Next => ({ scene: backToMenu(yangsBase(t, 'June waits for you to order.')), screen: 'yangs' });
    const perDay = num(ctx, 'yangs.deliveriesPerDay');
    if (ctx.me.yangsSentToday >= perDay) return base(`\`$"We only allow ${perDay} delivery per day," Mr Yang tells you apologetically. `);
    if (targetId === ctx.me.id) {
      const t = `${youName(ctx.me)}"If you could just deliver that to my parlor, that would be great, m'kay?"\n\n\`wJune: \`$"Why don't you just get food for here?"\n\n${youName(ctx.me)}"Ok, fine."\n\n`;
      return base(t);
    }
    const target = await ctx.s.getPlayer(targetId, true);
    if (!target || target.status !== 'active') return base('`$Error delivering food, he wasn\'t home.');
    const cost = num(ctx, kind === 'tiger' ? 'yangs.tigerCostBp' : 'yangs.sparrowCostBp');
    if (ctx.me.bpToday < cost) return base('`$You don\'t have enough Bury Points.  You realize you would just look stupid trying to order now...');

    ctx.me.yangsSentToday++;
    expMod(ctx.me, -cost);
    let fortune = await cleanText(ctx, req.text, 200);
    if (!fortune) {
      const pool = (await ctx.s.content.fortunes()).filter((f) => f.kind === (kind === 'tiger' ? 'cursed' : 'nice') && target.bpTotal >= f.bpMin && target.bpTotal <= f.bpMax);
      fortune = pool.length > 0 ? pool[ctx.rng.random(pool.length)]!.message : '';
    }
    const luck = num(ctx, kind === 'tiger' ? 'yangs.tigerLuck' : 'yangs.sparrowLuck');
    ctx.events.tv(`A Yang's commercial comes on. It looks like ${target.parlorName} in the background.`);
    if (kind === 'tiger') {
      if (ctx.rng.random(4) === 1) {
        const me = ctx.me.displayName;
        const stories = [
          `\`7SPOTLIGHT ON OUR TOWN\r\n\`^Local mortician ${me} is seen buying some Yang's for delivery.\r\n\r\n`,
          `\`7YANG'S NOW DELIVERS\r\n\`^"Yes, delivery is very popular.  You see this package from ${me}? I'm going deliver it all the way to ${target.parlorName}, no extra charge!" Mr Yang smiles.\r\n\r\n`,
          `\`7YANG'S DOING WELL\r\n\`^"Ah, yes.  Business is very good today! People like ${me} buying so much delivery," Mr Yang comments.\r\n\r\n`,
          `\`7YANG'S MAKES A GREAT GIFT\r\n\`^Looking for that special gift?  How about food? Today ${me} was seen buying some, seems popular.\r\n\r\n`,
        ];
        await ctx.s.addNews(ctx.state.gameAge, 'front', stories[ctx.rng.random(4)]!);
      }
      await ctx.s.enqueue(target.id, [
        { type: 'text', text: `\n\`$Some delicious smelling chinese food has been left on your doorstep.\nYour fortune cookie reads:\n\`w"${fortune}"\n\`$You lose \`w${luck}\`$ luck!\n` },
        { type: 'var', stat: 'luck', amount: -luck }, { type: 'picture', picture: 'flash/chinese_takeout.swf' }, { type: 'continue' },
      ], 'high');
    } else {
      await ctx.s.enqueue(target.id, [
        { type: 'text', text: `\n\`$${ctx.me.displayName} has sent you some chinese food.\nYour fortune cookie reads:\n\`w"${fortune}"\n\`$You gain \`w${luck}\`$ luck!\n` },
        { type: 'var', stat: 'luck', amount: luck }, { type: 'picture', picture: 'flash/chinese_takeout.swf' }, { type: 'continue' },
      ], 'high');
    }
    return base('`$Mr. Yang leaves to deliver the food.');
  };

  const bitchy: Handler = async (ctx) => {
    ctx.me.kickedOutOfYangs = true;
    const t = `${youName(ctx.me)}"That's very interesting.  Now get the god damn teriyaki, put it in a box, and deliver it."\n\n\`wJune: \`$"Please leave now."`;
    return { scene: toMap(yangsBase(t, 'June glances at you nervously.')), screen: 'yangs' };
  };

  // ── bank (commands_bank.cpp) ─────────────────────────────────────────────
  const value = (ctx: Ctx, t: TagType): number => num(ctx, `bank.value${tagName(t)}`);
  const bankBase = (text: string): SceneBuilder => new SceneBuilder('Bank', text)
    .described('You are at the city bank.  This facility allows you to exchange casket sales tags and transfer them to other accounts.')
    .pictures(null, 'flash/places/bank.swf');
  const bankHome = (b: SceneBuilder): SceneBuilder => b.button('Exchange', 'bank_exchange').button('All to gold', 'bank_all_gold').button('All to wood', 'bank_all_wood').button('Leave', 'map');
  const bank: Handler = async (ctx) => ({ scene: bankHome(bankBase(`\`wTeller: \`$"How's business, ${ctx.me.displayName}?"`)), screen: 'bank' });
  const pickSource = (b: SceneBuilder): SceneBuilder => b.button('Gold', 'bank_from', 'gold').button('Silver', 'bank_from', 'silver').button('Wood', 'bank_from', 'wood').button('Back', 'bank');
  const exchange: Handler = async () => ({ scene: pickSource(bankBase('`wTeller: `$"Which kind tag would you like to exchange?"')), screen: 'bank' });
  const from: Handler = async (_ctx, arg) => {
    const f = arg as TagType;
    const b = bankBase(`\`wTeller: \`$"What would you like to convert your ${tagName(f)} to?"`);
    for (const t of (['gold', 'silver', 'wood'] as TagType[]).filter((x) => x !== f)) b.button(tagName(t), 'bank_to', `${f}:${t}`);
    return { scene: b.button('Back', 'bank_exchange'), screen: 'bank' };
  };
  const to: Handler = async (ctx, arg) => {
    const [f, t] = String(arg).split(':') as [TagType, TagType];
    const fv = value(ctx, f), tv = value(ctx, t);
    const [holdFrom, holdTo] = tv >= fv ? [Math.trunc(tv / fv), 1] : [1, Math.trunc(fv / tv)];
    const b = bankBase('').ask('text',
      `\`wTeller: \`$"${holdFrom} ${tagName(f)} tag(s) = ${holdTo} ${tagName(t)} tag(s).  How many ${tagName(f)} tags would you like to exchange?"`,
      'bank_do', { arg: `${f}:${t}`, initial: String(ctx.me.tags[f]), maxLength: 10 });
    return { scene: b, screen: 'bank' };
  };
  const doExchange: Handler = async (ctx, arg, req) => {
    const [f, t] = String(arg).split(':') as [TagType, TagType];
    const back = (text: string): Next => ({ scene: bankBase(text).button('Continue', 'bank_exchange'), screen: 'bank' });
    if (req.text === undefined || req.text.trim() === '') return exchange(ctx, undefined, req);
    const count = Number.parseInt(req.text.trim(), 10) || 0; // original atol
    if (count === 0) return exchange(ctx, undefined, req);
    if (count < 0) return back(`\`wTeller: \`$"You are very amusing ${ctx.me.isMale ? 'sir' : "ma'am"}."`);
    if (count > ctx.me.tags[f]) return back('`wTeller: `$"You can\'t exchange what you don\'t have.  I\'m trying to be nice here, but please, think next time."');
    const fv = value(ctx, f), tv = value(ctx, t);
    if (Math.trunc((fv * count) / tv) < 1) return back(`\`wTeller: \`$"You don't understand, do you. You can't trade just ${count} for a ${tagName(t)} tag, alright?"`);
    const gained = Math.trunc(count * (fv / tv));
    const lost = Math.trunc((gained * tv) / fv);
    ctx.me.tags[f] -= lost;
    ctx.me.tags[t] += gained;
    const b = pickSource(bankBase(`\`wTeller: \`$"Very good, I have converted ${lost} ${tagName(f)} tag(s) to ${gained} ${tagName(t)} tag(s). Any other tags you would like to convert?"`));
    return { scene: b, screen: 'bank' };
  };
  const allToWood = (ctx: Ctx): void => {
    const wv = value(ctx, 'wood');
    ctx.me.tags.wood += Math.trunc((ctx.me.tags.silver * value(ctx, 'silver')) / wv) + Math.trunc((ctx.me.tags.gold * value(ctx, 'gold')) / wv);
    ctx.me.tags.silver = 0;
    ctx.me.tags.gold = 0;
  };
  const allWood: Handler = async (ctx) => {
    allToWood(ctx);
    return { scene: bankHome(bankBase('`wA teller converts all your tags to Wood for you.')), screen: 'bank' };
  };
  const allGold: Handler = async (ctx) => {
    allToWood(ctx);
    const wv = value(ctx, 'wood'), gv = value(ctx, 'gold');
    const gained = Math.trunc(ctx.me.tags.wood * (wv / gv));
    if (gained >= 1) {
      ctx.me.tags.wood -= Math.trunc((gained * gv) / wv);
      ctx.me.tags.gold += gained;
    }
    return { scene: bankHome(bankBase('`wA teller converts all your tags to Gold for you.')), screen: 'bank' };
  };

  // ── Di-Mart (command_store.cpp, store_supplies.c, store_security.c) ───────
  const storeBase = (text: string, picture = 'flash/people/store_guy.swf'): SceneBuilder => new SceneBuilder('Store', text)
    .described('Di-Mart is not only an official DuraRest (tm) reseller but also carries many other useful supplies for the death care industry.\n\nA really creepy looking guy in a suit smiles at you.')
    .pictures(picture, 'flash/places/store.swf');
  const store: Handler = async (ctx) => ({
    scene: storeBase(`\`wElijah: \`$"What can I get for you today, ${ctx.me.displayName}?"`)
      .button('Security', 'store_security').button('Supplies', 'store_supplies').button('Hearses', 'store_hearses').button('Leave', 'map'),
    screen: 'store',
  });
  const hearses: Handler = async (ctx) => {
    const vehicles = await ctx.s.content.vehicles();
    let text = '`wElijah: `$"We carry nothing but the best in funeral transportation."\n\n';
    const b = storeBase('');
    for (const v of vehicles.filter((x) => x.id >= 1)) {
      text += `\`w${v.id}\`$ - ${v.name} - Cost: \`w${v.priceGold}\`$ gold tags.\n`;
      b.button(`View #${v.id}`, 'store_view', v.id);
    }
    b.setText(text).button('Back', 'store');
    return { scene: b, screen: 'store' };
  };
  const view: Handler = async (ctx, arg) => {
    const vehicles = await ctx.s.content.vehicles();
    const v = vehicles.find((x) => x.id === Number(arg));
    const mine = vehicles.find((x) => x.id === ctx.me.vehicleId) ?? vehicles[0]!;
    if (!v) return hearses(ctx, undefined, { token: '' });
    const tradeIn = Math.trunc(mine.priceGold / 2);
    const text = `\`wThe ${v.name}\`$ - ${v.description}\n\nEffect: \`w${v.bonusTurns}\`$ extra turns per day.\n\n`
      + `After trading in your ${mine.name} for \`w${tradeIn}\`$ gold tags, the cost will be \`w${v.priceGold - tradeIn}\`$ gold tags.`;
    const b = new SceneBuilder('Store', text).pictures('flash/blank.swf', v.asset).button('Buy it', 'store_buy', v.id).button('Back', 'store_hearses');
    return { scene: b, screen: 'store' };
  };
  const buy: Handler = async (ctx, arg) => {
    const vehicles = await ctx.s.content.vehicles();
    const v = vehicles.find((x) => x.id === Number(arg));
    const mine = vehicles.find((x) => x.id === ctx.me.vehicleId) ?? vehicles[0]!;
    if (!v || v.id < 1) return hearses(ctx, undefined, { token: '' });
    const price = v.priceGold - Math.trunc(mine.priceGold / 2);
    if (price > ctx.me.tags.gold) {
      const t = `\`wElijah: \`$"I'm sorry, I really don't have time to waste.  You obviously cannot afford a luxury sedan such as the ${v.name}."`;
      return { scene: new SceneBuilder('Store', t).pictures(null, v.asset).button('Back', 'store_hearses'), screen: 'store' };
    }
    ctx.me.tags.gold -= price;
    ctx.me.vehicleId = v.id;
    ctx.me.turns += v.bonusTurns;
    const t = `You trade in your ${mine.name} for a brand new ${v.name}!\n\nYou have time for an extra \`w${v.bonusTurns}\`$ customers today.`;
    return { scene: new SceneBuilder('Store', t).pictures('flash/stuff/money_bag_2.swf', v.asset).button('Back', 'store_hearses'), screen: 'store' };
  };

  const supplies: Handler = async (ctx) => {
    const price = num(ctx, 'store.lockpickGold');
    const b = storeBase(`\`wElijah: \`y"We carry a wide assortment of useful items."\n\n\`w1\`y - Lockpick - Cost: \`w${price}\`y gold tag\n`)
      .described('You are in the supplies section.').button('View #1', 'store_lockpick').button('Back', 'store');
    return { scene: b, screen: 'store' };
  };
  const lockpick: Handler = async (ctx) => {
    const price = num(ctx, 'store.lockpickGold');
    const have = await ctx.s.getCustom(ctx.me.id, Custom.Lockpicks);
    const t = `Have you ever accidently locked yourself out of your parlor?  A \`wLockpick\`y can 'let' you back in!  These are \`w${price}\`y gold tag each.  (You currently have \`w${have}\`y lockpick(s))\n\n\`wEffect: \`yWill instantly open any parlor front door.  One time use.`;
    return { scene: storeBase(`\`y${t}`, 'flash/stuff/lockpick.swf').button('Buy one', 'store_lockpick_buy').button('Back', 'store_supplies'), screen: 'store' };
  };
  const lockpickBuy: Handler = async (ctx) => {
    const price = num(ctx, 'store.lockpickGold');
    if (ctx.me.tags.gold < price) {
      return { scene: storeBase('`wElija: `y"You don\'t have a single gold tag at the moment?  That\'s too bad.  These are great little lockpicks."').button('Continue', 'store_supplies'), screen: 'store' };
    }
    ctx.me.tags.gold -= price;
    await ctx.s.setCustom(ctx.me.id, Custom.Lockpicks, (await ctx.s.getCustom(ctx.me.id, Custom.Lockpicks)) + 1);
    return { scene: storeBase(`\`yYou purchase a \`wLockpick\`y for \`w${price}\`y gold tag.`, 'flash/stuff/money_bag_2.swf').button('Continue', 'store_lockpick'), screen: 'store' };
  };

  const SECURITY = {
    padlock: { slot: Custom.Padlock, setting: 'store.padlockGold', name: 'Heavy Padlock', picture: 'flash/stuff/padlock.swf',
      pitch: (p: number) => `\`ySecure your parlor and stop intruders with a new steel laminated \`wHeavy Padlock\`y.  The shackle is crome plated and hardened to maximize its strength. Only \`w${p}\`y gold tags.\n\n\`wEffect: \`yCasual thieves will no longer be able to break into your parlor.`,
      own: '`wElija: `y"Wait until the one you have breaks. Sorry, company policy."',
      broke: '`wElija: `y"I\'m sorry, you seem to be lacking in funds.  Perhaps another time?"\n\nYou mumble something about leaving the gold tags in your other pants.' },
    smoke: { slot: Custom.FireAlarm, setting: 'store.smokeDetectorGold', name: 'Smoke Detector', picture: 'flash/stuff/fire_alarm.swf',
      pitch: (p: number) => `\`yA \`wSmoke Detector\`y will allow you to notice fires and call the fire department much quicker.  It retails here for \`w${p}\`y gold tags.\n\n\`wEffect: \`yReduce the risk of a fire getting large enough to cause damage to 20 percent.`,
      own: '`wElija: `y"Your parlor is quite small.  You really don\'t need two of these things."\n\nYou nod in agreement.  Why waste the cash?',
      broke: '`wElija: `y"I\'m sorry, you seem to be lacking in funds.  Perhaps another time?"\n\nYou feel like a complete dumbass.  He\'s right.' },
    safe: { slot: Custom.Safe, setting: 'store.safeGold', name: 'Safe', picture: 'flash/stuff/safe.swf',
      pitch: (p: number) => `\`yOur commercial \`wSafe\`y is the perfect way to product your valuables.  Features steel castors and automatic re-locking system.  Only \`w${p}\`y gold tags.\n\n\`wEffect: \`ySales tags cannot be stolen or damaged in a fire.`,
      own: '`wElija: `y"You already own a Safe.  You shouldn\'t need two."',
      broke: '`wElija: `y"I\'m sorry, you seem to be lacking in funds.  Perhaps another time?"\n\nYou nod in agreement.' },
  } as const;
  type SecurityItem = keyof typeof SECURITY;

  const security: Handler = async (ctx) => {
    const own = async (slot: number): Promise<number> => ctx.s.getCustom(ctx.me.id, slot);
    const strength = await own(Custom.PadlockStrength);
    let t = '`wElijah: `y"This town seems accident prone.  Investing in security is a great idea."\n\n';
    t += `\`w1\`y - Heavy Padlock - Cost: \`w${num(ctx, 'store.padlockGold')}\`y gold tags${(await own(Custom.Padlock)) === 1 ? ` (\`walready own one at ${strength} percent strength\`y)` : ''}\n`;
    t += `\`w2\`y - Smoke Detector - Cost: \`w${num(ctx, 'store.smokeDetectorGold')}\`y gold tags${(await own(Custom.FireAlarm)) === 1 ? ' (`walready own one`y)' : ''}\n`;
    t += `\`w3\`y - Safe - Cost: \`w${num(ctx, 'store.safeGold')}\`y gold tags${(await own(Custom.Safe)) === 1 ? ' (`walready own one`y)' : ''}\n`;
    const b = storeBase(t).described('You are in the supplies section.')
      .button('View #1', 'store_sec_view', 'padlock').button('View #2', 'store_sec_view', 'smoke').button('View #3', 'store_sec_view', 'safe').button('Back', 'store');
    return { scene: b, screen: 'store' };
  };
  const secView: Handler = async (ctx, arg) => {
    const item = SECURITY[arg as SecurityItem];
    if (!item) return security(ctx, undefined, { token: '' });
    return { scene: storeBase(item.pitch(num(ctx, item.setting)), item.picture).button('Buy it', 'store_sec_buy', arg).button('Back', 'store_security'), screen: 'store' };
  };
  const secBuy: Handler = async (ctx, arg) => {
    const item = SECURITY[arg as SecurityItem];
    if (!item) return security(ctx, undefined, { token: '' });
    const done = (t: string, pic = 'flash/people/store_guy.swf'): Next => ({ scene: storeBase(t, pic).button('Continue', 'store_security'), screen: 'store' });
    if ((await ctx.s.getCustom(ctx.me.id, item.slot)) === 1) return done(item.own);
    const price = num(ctx, item.setting);
    if (ctx.me.tags.gold < price) return done(item.broke);
    ctx.me.tags.gold -= price;
    await ctx.s.setCustom(ctx.me.id, item.slot, 1);
    if (arg === 'padlock') await ctx.s.setCustom(ctx.me.id, Custom.PadlockStrength, 100);
    return done(`\`yYou purchase the \`w${item.name}\`y for \`w${price}\`y gold tags.`, 'flash/stuff/money_bag_2.swf');
  };

  // ── Spirit University (commands_spirit.cpp) ──────────────────────────────
  const psyCost = (ctx: Ctx): number => num(ctx, 'university.psyBaseGold') + ctx.me.psych * num(ctx, 'university.psyPerLevelGold');
  const peCost = (ctx: Ctx): number => Math.trunc(f32(ctx.me.hpMax * f32(num(ctx, 'university.peCostPerHp'))));
  const stCost = (ctx: Ctx): number => ctx.me.strength * num(ctx, 'university.stCostPerStrength');
  const spiritBase = (text: string): SceneBuilder => new SceneBuilder('Spirit U', text)
    .described('The role of the funeral director is constantly changing, encompassing more and more responsibilities each year. (for a fee, of course)')
    .status('Taking classes at SU is a great way to expand your options.').pictures(null, 'flash/places/psych.swf');
  const classes = (ctx: Ctx): SceneBuilder => spiritBase(`\`wClass schedules\n\n\`$PSY - Social Psychology (cost: \`w${psyCost(ctx)}\`$ gold tags)`
    + `\n\`$PE - Physical Education (cost: \`w${peCost(ctx)}\`$ gold tags)\n\`$ST - Strength Training (cost: \`w${stCost(ctx)}\`$ gold tags)`)
    .button('Take PSY', 'spirit_psy').button('Take PE', 'spirit_pe').button('Take ST', 'spirit_st').button('Library', 'spirit_library').button('Leave', 'map');
  const spirit: Handler = async (ctx) => ({ scene: classes(ctx), screen: 'spirit' });
  const afterClass = (text: string): Next => ({ scene: spiritBase(text).button('Continue', 'spirit'), screen: 'spirit' });
  const noGold = 'You fumble through your pockets in vain - you don\'t have enough gold tags to pay for the class.';
  const SKILLS = ['Mood reading', 'Financial Estimation', 'Cutting resistance in half', 'Cutting mood in half', 'Doubling spending limit'];
  const psy: Handler = async (ctx) => {
    const cost = psyCost(ctx);
    if (cost > ctx.me.tags.gold) return afterClass(noGold);
    ctx.me.tags.gold -= cost;
    ctx.me.psych++;
    const skill = SKILLS[ctx.me.psych - 1];
    // Levels are shown 1-based everywhere (stats.c too): psych 0 is "Level 1".
    return afterClass(`You study hard for about an hour.  Your psychology level is raised to \`w${ctx.me.psych + 1}\`$!${skill ? `\n\n\`$You have learned a new skill: \`w${skill}` : ''}`);
  };
  const pe: Handler = async (ctx) => {
    const cost = peCost(ctx);
    if (cost > ctx.me.tags.gold) return afterClass(noGold);
    ctx.me.tags.gold -= cost;
    const hp = ctx.rng.randomRange(num(ctx, 'university.peHpMin'), num(ctx, 'university.peHpMax'));
    ctx.me.hpMax += hp;
    return afterClass(`You run laps around the gym.  You gain \`w${hp}\`$ hitpoints!`);
  };
  const st: Handler = async (ctx) => {
    const cost = stCost(ctx);
    if (cost > ctx.me.tags.gold) return afterClass(noGold);
    ctx.me.tags.gold -= cost;
    ctx.me.strength++;
    return afterClass('You lift weights for a while.  You gain `w1`$ strength!');
  };
  const libraryText = 'You are in the library.\n\n`$Students are quietly studying here.  You see one nerdy looking kid hogging the lone library computer.\n\n`$The book of deeds is sitting on a pedestal close by.';
  const library: Handler = async () => ({
    scene: spiritBase(libraryText).button('Old Papers', 'spirit_papers').button('View Deeds', 'spirit_deeds').button('Back', 'spirit'),
    screen: 'spirit',
  });
  const papers: Handler = async (ctx) => ({
    scene: spiritBase('').ask('text', `Which old newspaper would you like to look at?  You can choose between 1 and ${ctx.state.gameAge - 1}.`, 'spirit_paper', { maxLength: 6 }),
    screen: 'spirit',
  });
  const paper: Handler = async (ctx, _arg, req) => {
    if (req.text === undefined || req.text.trim() === '') return library(ctx, undefined, req);
    const day = Number.parseInt(req.text.trim(), 10) || 0;
    let text: string;
    if (day < 1 || day > ctx.state.gameAge - 1) {
      text = `You desperately hunt around for anything dealing with a day ${day} but fail.`;
    } else {
      text = `You find a yellowing paper from day ${day}, it looks like it may have been peed on.\`$\n\n`
        + (await ctx.s.news(day, 'front')).join('').replaceAll('`7', '`w').replaceAll('`^', '`$');
    }
    return { scene: spiritBase(text).button('Back', 'spirit_library'), screen: 'spirit' };
  };
  const deeds: Handler = async (ctx) => {
    let text = 'The Book Of Deeds`$\n\n';
    const list = await ctx.s.deeds();
    if (list.length > 0) {
      text += list.join('\n');
    } else {
      text += 'No one in Deathville has ever done anything worthing noting.\n\nIt\'s sad, really.\n';
      const [top] = await ctx.s.topPlayersByTotal(1);
      if (top) text += `\nThere is a glimmer of hope in \`w${top.displayName}\`$, but ${top.isMale ? 'he' : 'she'} has a way to go.`;
    }
    return { scene: spiritBase(text).button('Back', 'spirit_library'), screen: 'spirit' };
  };

  // ── Inventory / stats (stats.c) and name change (command_options.cpp) ─────
  const ratingText = (ratings: Map<number, string>, pct: number): string => {
    // The original showed "(No text for this rating.  Email Seth some ideas!)" for gaps in the
    // ratings file; we use the nearest lower line instead (GAMEPLAY.MD §14 D14).
    for (let p = Math.min(100, Math.max(1, pct)); p >= 1; p--) { const t = ratings.get(p); if (t) return t; }
    return '';
  };
  const stats: Handler = async (ctx) => {
    const me = ctx.me;
    const custom = async (slot: number): Promise<number> => ctx.s.getCustom(me.id, slot);
    let extra = '`y';
    if ((await custom(Custom.FireAlarm)) === 1) extra += 'Smoke detector installed.\n';
    if ((await custom(Custom.Padlock)) === 1) extra += `Your parlor entrance is padlocked. (\`w${await custom(Custom.PadlockStrength)} percent strength\`y)\n`;
    if ((await custom(Custom.Safe)) === 1) extra += 'You own a safe.\n';
    if (extra === '`y') extra += 'Your stats.';
    const { rank, of } = await ctx.s.playerRank(me.id);
    const pct = of > 0 ? 100 - Math.trunc(((rank - 1) / of) * 100) : 100;
    const vehicles = await ctx.s.content.vehicles();
    const ride = vehicles.find((v) => v.id === me.vehicleId)?.name ?? 'Bicycle';
    const t = `${extra}\n\n\`$Funeral Status: \`w#${rank} - ${ratingText(await ctx.s.content.ratings(), pct)}\n`
      + `\`$Today's BP's: \`w${cash(me.bpToday)}\`$   Total BPs: \`w${cash(me.bpTotal)}\`$   Turns left: \`w${me.turns}\n`
      + `\`$Casket Sales Tags: \`wWood ${cash(me.tags.wood)}  Silver ${cash(me.tags.silver)}  Gold ${cash(me.tags.gold)}\n`
      + `\`$Total Occupied Plots: \`w${cash(me.plots)}\n`
      + `\`$Psych Profile Skill: \`wLevel ${cash(me.psych + 1)}\`$   Hitpoints: \`w${cash(me.hpMax)}\`$   Strength: \`w${cash(me.strength)}\n`
      + `\`$Lockpicks: \`w${cash(await custom(Custom.Lockpicks))}\`$   Transportation: \`w${ride}\n`
      + `\`$Yang's Left: \`w${cash(num(ctx, 'yangs.deliveriesPerDay') - me.yangsSentToday)}\`$   Visits Left: \`w${cash(num(ctx, 'parlors.visitsPerDay') - me.visitsToday)}`;
    return { scene: new SceneBuilder('Inventory', t).button('Name', 'name').button('Back', 'desk'), screen: 'stats' };
  };
  const nameBase = (text: string): SceneBuilder => new SceneBuilder('Change Name', text)
    .described('You stare at yourself in the mirror.\n\nMaybe it\'s time for a change.').pictures('flash/stuff/question.swf');
  const name: Handler = async (ctx) => {
    const cost = num(ctx, 'accounts.nameChangeCostGold');
    if (cost < 1) {
      return { scene: nameBase('`$This server doesn\'t allow name changes.  You\'re stuck with what your parents gave you.').button('Continue', 'stats'), screen: 'name' };
    }
    return { scene: nameBase(`\`$Announcing your new name in the newspaper will cost \`w${cost}\`$ gold tag(s).  Do it?`).button('Yes', 'name_input').button('No', 'stats'), screen: 'name' };
  };
  const nameInput: Handler = async () => ({ scene: nameBase('').ask('text', '`wEnter your new name.', 'name_set', { maxLength: 20 }), screen: 'name' });
  const nameSet: Handler = async (ctx, _arg, req) => {
    const cost = num(ctx, 'accounts.nameChangeCostGold');
    if (cost < 1 || req.text === undefined || req.text.trim() === '') return name(ctx, undefined, req);
    const again = (t: string, to = 'name'): Next => ({ scene: nameBase(t).button('Continue', to), screen: 'name' });
    const wanted = applySwearFilter(stripDangerous(req.text.trim()), await ctx.s.content.swearWords(), ctx.settings['server.swearFilter'] === true);
    if (ctx.me.tags.gold < cost) return again('`$You don\'t have enough gold tags.  Go exchange your woods or something.', 'stats');
    if (wanted === ctx.me.displayName) return again(`\`$Yeah, ${wanted}.. you like the sound of that... oh wait...`);
    if (wanted.length < 3) return again('`$What, are those initials?  Pick a longer name.');
    if (wanted.length > 20) return again('`$Is that a name or a lecture?  Try something shorter.');
    const taken = await ctx.s.findPlayerByDisplayName(wanted);
    if (taken && taken.id !== ctx.me.id) return again(`\`$Um, don't you think the real ${wanted} would kind of be pissed?  Try something original.`);
    ctx.me.tags.gold -= cost;
    await ctx.s.addNews(ctx.state.gameAge, 'front', `\`5NAME CHANGE: ${ctx.me.displayName} has changed ${ctx.me.isMale ? 'his' : 'her'} name to ${wanted}.\r\n\r\n`);
    ctx.me.displayName = wanted;
    return again(`\`$You will now be known as \`w${wanted}\`$.`, 'stats');
  };

  return {
    map, hospital, church,
    yangs, yangs_menu: yangsMenuH, yangs_dragon: dragon, yangs_sparrow: deliveryStart('sparrow'), yangs_tiger: deliveryStart('tiger'),
    yangs_to: deliveryTo, yangs_send: deliverySend, yangs_bitchy: bitchy,
    bank, bank_exchange: exchange, bank_from: from, bank_to: to, bank_do: doExchange, bank_all_wood: allWood, bank_all_gold: allGold,
    store, store_hearses: hearses, store_view: view, store_buy: buy, store_supplies: supplies, store_lockpick: lockpick,
    store_lockpick_buy: lockpickBuy, store_security: security, store_sec_view: secView, store_sec_buy: secBuy,
    spirit, spirit_psy: psy, spirit_pe: pe, spirit_st: st, spirit_library: library, spirit_papers: papers, spirit_paper: paper, spirit_deeds: deeds,
    stats, name, name_input: nameInput, name_set: nameSet,
  };
}

