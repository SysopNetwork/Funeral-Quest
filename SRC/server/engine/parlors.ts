// 26.11.25.9 11:12PM
/**
 * Rival parlors: visits, break-ins, theft and fights. Port of commands_comp.cpp,
 * commands_battle.cpp and the hospital room in command_hospital.cpp (DOCS/GAMEPLAY.MD §9).
 *
 * A visit "locks" the target (Next.lock): nobody else can visit them and they cannot log on
 * until the visitor leaves - the original's b_locked.
 */
import type { Ctx, GameApi, Handler, Next } from './game.js';
import { Custom, TAG_TYPES, type Player } from './model.js';
import type { Rng } from './rng.js';
import { cleanText } from './playertext.js';
import { SceneBuilder } from './scene.js';
import { expModForceTotal } from './stats.js';
import { cash, f32 } from './text.js';

const num = (ctx: Ctx, k: string): number => ctx.settings[k] as number;
const he = (p: Player): string => (p.isMale ? 'he' : 'she');
const He = (p: Player): string => (p.isMale ? 'He' : 'She');
const him = (p: Player): string => (p.isMale ? 'him' : 'her');
const his = (p: Player): string => (p.isMale ? 'his' : 'her');
const TAG_WORD = ['wooden', 'silver', 'gold'] as const;

/** Original steal_random_caskets: one random tag type; -1 when they have none of it. */
function stealTags(rng: Rng, thief: Player, victim: Player, max: number): { stolen: number; word: string } {
  const type = rng.random(3);
  const key = TAG_TYPES[type]!;
  if (victim.tags[key] <= 0) return { stolen: -1, word: TAG_WORD[type]! };
  const n = Math.min(rng.randomRange(0, max), victim.tags[key]);
  victim.tags[key] -= n;
  thief.tags[key] += n;
  return { stolen: n, word: TAG_WORD[type]! };
}

/** Original hit formula: int(frandom((str+1)/2) + (str+1)/2), single precision. */
function hitDamage(rng: Rng, strength: number): number {
  const half = f32((strength + 1) / 2);
  return Math.trunc(f32(f32(rng.frandom(half)) + half));
}
const verb = (hit: number, mine: boolean): string => {
  const table: Array<[number, string, string]> = [[2, 'slap', 'slaps'], [4, 'sock', 'socks'], [6, 'punch', 'punches'], [8, 'kick', 'kicks'],
    [10, 'throw', 'throws'], [12, 'squeeze', 'squeezes'], [14, 'ninja', "ninja's"]];
  for (const [upTo, me, them] of table) if (hit >= upTo - 1 && hit <= upTo) return mine ? me : them;
  return mine ? 'slam' : 'slams';
};

export function parlorHandlers(api: GameApi): Record<string, Handler> {
  const compBase = (text: string): SceneBuilder => new SceneBuilder('Parlors', text)
    .described('A dense fog covers the row upon row of funeral homes. You see disturbed, emotionally unstable people trying to choose which parlor to patronize.  You fight the urge to hand out business cards, you have more important things to attend to.')
    .pictures('flash/blank.swf', 'flash/places/palors.swf');

  const comp: Handler = async (ctx) => {
    const left = num(ctx, 'parlors.visitsPerDay') - ctx.me.visitsToday;
    const t = left <= 0 ? 'You look at your watch, you should really get back to your parlor.\n'
      : left === 1 ? 'You look at your watch, you have time to visit `w1`$ more parlor today.\n'
      : `You look at your watch, you have time to visit \`w${left}\`$ more parlors today.\n`;
    return { scene: compBase(t).button('Visit', 'comp_visit').button('Look', 'comp_look').button('Leave', 'map'), screen: 'comp' };
  };

  const look: Handler = async (ctx) => {
    const b = new SceneBuilder('Parlors', '', 'rankings').rankings(await ctx.s.rankings(false)).button('Back', 'comp');
    return { scene: b, screen: 'comp' };
  };

  const visit: Handler = async (ctx) => {
    if (ctx.me.visitsToday >= num(ctx, 'parlors.visitsPerDay')) {
      return { scene: compBase('Is today look at everyone\'s parlor day?  No, it\'s not.  Maybe tomorrow.').button('Continue', 'comp'), screen: 'comp' };
    }
    return { scene: compBase('').ask('player', '`$Who\'s funeral home would you like to pay a little visit to?', 'comp_target'), screen: 'comp' };
  };

  const frontBase = (target: Player): SceneBuilder => new SceneBuilder('Parlors', '')
    .described(`You are standing in front of a funeral parlor.  The sign above the door proudly announces the name, "${target.parlorName}". `)
    .pictures('flash/music/music_sneak.swf', 'flash/places/funeral_enemy.swf');

  const target: Handler = async (ctx, _arg, req) => {
    const id = req.playerId;
    if (id == null || ctx.me.visitsToday >= num(ctx, 'parlors.visitsPerDay')) return comp(ctx, undefined, req);
    const t = await ctx.s.getPlayer(id, true);
    if (!t || t.status !== 'active') return comp(ctx, undefined, req);
    const leave = (b: SceneBuilder): Next => ({ scene: b.button('Leave', 'comp'), screen: 'comp' });
    if (t.id === ctx.me.id) {
      return { scene: frontBase(t).setText('This parlor looks strangely familiar.\n\nYou decide to go inside...').button('Continue', 'desk'), screen: 'comp' };
    }
    if (await ctx.s.isOnline(t.id)) {
      return leave(frontBase(t).setText(`You see ${t.displayName} through the window talking earnestly to a young couple, perhaps later would be better...`));
    }
    if (t.policeProtected) {
      const ride = (await ctx.s.content.vehicles()).find((v) => v.id === ctx.me.vehicleId)?.name ?? 'Bicycle';
      return leave(frontBase(t).pictures(null, 'flash/places/funeral_enemy_police.swf')
        .setText(`You park your ${ride} a few blocks away from ${t.parlorName}.  As you approach you see ${t.displayName} talking to some cops, maybe you should come back after things cool down.`));
    }
    const other = await ctx.s.whoLocked(t.id);
    if (other !== null && other !== ctx.me.id) {
      const o = await ctx.s.getPlayer(other);
      const on = o?.displayName ?? 'someone';
      return leave(frontBase(t).setText(`As you take your position behind a bush, you are surprised to see ${on} already sitting there.\n\n\`w${on}: \`$"Oh, hey ${ctx.me.displayName}.  Tell ya what, ${he(t)}'s mine first, ok?"\n\nYou agree to come back later.`));
    }
    ctx.me.visitsToday++;
    const ride = (await ctx.s.content.vehicles()).find((v) => v.id === t.vehicleId)?.name ?? 'Bicycle';
    const b = frontBase(t).setText(`The lights are off, the parlor is silent.  ${t.displayName} must be sleeping inside.\n\nNobody seems to be looking, you could try the door-knob if you like.\n\nYou see a \`w${ride}\`$ parked nearby.`)
      .button('Try Door', 'comp_door').button('Leave', 'comp');
    return { scene: b, screen: 'comp_front', data: { targetId: t.id }, lock: t.id };
  };

  /** The visit's target, only while the visit is in progress (locked). */
  const victimOf = async (ctx: Ctx): Promise<Player | null> => {
    const id = ctx.enc?.data.targetId as number | undefined;
    if (id === undefined || ctx.enc?.lockedTargetId !== id) return null;
    return ctx.s.getPlayer(id, true);
  };
  const keep = (t: Player, scene: SceneBuilder, screen: string): Next => ({ scene, screen, data: { targetId: t.id }, lock: t.id });

  const doorMenu = (b: SceneBuilder): SceneBuilder => b.button('Pick Lock', 'comp_pick').button('Leave', 'comp');
  const door: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    if (!t) return comp(ctx, undefined, { token: '' });
    if ((await ctx.s.getCustom(t.id, Custom.Padlock)) > 0) {
      const strength = await ctx.s.getCustom(t.id, Custom.PadlockStrength);
      const picks = await ctx.s.getCustom(ctx.me.id, Custom.Lockpicks);
      const text = picks > 0
        ? `There is a heavy padlock on the door at \`w${strength} percent strength\`y. What do you want to do?\n\nYou are holding \`w${cash(picks)}\`y lockpick(s).`
        : `There is a heavy padlock on the door at \`w${strength} percent strength\`y.  What do you want to do?`;
      return keep(t, doorMenu(frontBase(t).setText(`\`y${text}`)), 'comp_front');
    }
    return inside(ctx, t);
  };

  const pick: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    if (!t) return comp(ctx, undefined, { token: '' });
    const picks = await ctx.s.getCustom(ctx.me.id, Custom.Lockpicks);
    if (picks < 1) {
      return keep(t, doorMenu(frontBase(t).setText('You attempt to pick the lock with your finger.  No go.  Perhaps if you had a real lockpick...')), 'comp_front');
    }
    const dmg = ctx.rng.randomRange(num(ctx, 'parlors.lockpickDamageMin'), num(ctx, 'parlors.lockpickDamageMax'));
    const strength = (await ctx.s.getCustom(t.id, Custom.PadlockStrength)) - dmg;
    let text: string;
    if (strength < 1) {
      await ctx.s.setCustom(t.id, Custom.Padlock, 0);
      await ctx.s.setCustom(t.id, Custom.PadlockStrength, 0);
      text = 'As you are picking the lock the whole thing breaks and falls off!  Too bad your lockpick got stuck inside it.';
      await ctx.s.enqueue(t.id, [{ type: 'text', text: '`yYour padlock is `4damaged beyond repair`y by a prowler and falls off!' }], 'high');
    } else {
      await ctx.s.setCustom(t.id, Custom.PadlockStrength, strength);
      text = `\`yYou successfully pick the lock.  Your lockpick breaks as you try to get it out which causes the padlock \`w${dmg}\`y points of damage.`;
      await ctx.s.enqueue(t.id, [{ type: 'text', text: `\`yYour padlock is weakened by \`4${dmg}\`y down to \`w${strength} percent strength\`y by a prowler.` }], 'high');
    }
    await ctx.s.setCustom(ctx.me.id, Custom.Lockpicks, picks - 1);
    return keep(t, frontBase(t).setText(text).button('Continue', 'comp_inside'), 'comp_front');
  };

  const inside = async (ctx: Ctx, t: Player): Promise<Next> => {
    const safe = (await ctx.s.getCustom(t.id, Custom.Safe)) > 0;
    let text = `You quickly slip in and close the door.  You hear ${t.displayName} softly snoring in the back room.`;
    if (safe) text += '\n\nYou see a large combination `wSafe`$ in the corner.  You won\'t be able to steal tags.';
    text += `\n\nJudging from the room, you would guess ${t.displayName} has \`w${t.hpMax}\`$ hitpoints.`;
    const b = new SceneBuilder('Parlors', text).described(`You have broken into ${t.parlorName}.`).pictures(null, 'flash/places/desk_enemy.swf');
    if (!safe) b.button('Steal', 'comp_steal');
    b.button('Attack', 'comp_attack');
    return keep(t, b, 'comp_inside');
  };
  const insideH: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    return t ? inside(ctx, t) : comp(ctx, undefined, { token: '' });
  };

  const steal: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    if (!t || (await ctx.s.getCustom(t.id, Custom.Safe)) > 0) return comp(ctx, undefined, { token: '' });
    const { stolen, word } = stealTags(ctx.rng, ctx.me, t, num(ctx, 'parlors.stealMax'));
    let text = stolen === -1 ? 'You look around but can\'t find anything of value.'
      : stolen === 0 ? 'You begin wildly opening drawers and things looking for anything of value.'
      : stolen === 1 ? `You look around and find \`w1 ${word}\`$ tag hidden on top of the refrigerator!`
      : `You look around and find \`w${stolen} ${word}\`$ tags in a drawer!`;
    const clothes = ctx.me.isMale && !t.isMale ? 'lingerie' : 'pajamas';
    text += `\n\nYou are startled by a noise behind you.  It's ${t.displayName} in ${his(t)} ${clothes}! You crash through a window and run like hell.`;
    const caught = stolen === 1 ? `You scare ${him(ctx.me)} off.  You notice \`w${stolen} ${word} tag \`$is missing.`
      : stolen > 1 ? `You scare ${him(ctx.me)} off.  You notice \`w${stolen} ${word} tags \`$are missing.`
      : `You scare ${him(ctx.me)} off before ${he(ctx.me)} could steal anything.`;
    await ctx.s.enqueue(t.id, [
      { type: 'text', text: `\n\`wYou caught ${ctx.me.displayName} sneaking around inside your parlor!\`$\n${caught}` },
      { type: 'picture', picture: 'flash/people/man_prowl.swf' }, { type: 'continue' },
    ], 'high');
    await ctx.s.savePlayer(t);
    return { scene: new SceneBuilder('Parlors', text).pictures(null, 'flash/places/desk_enemy.swf').button('Leave', 'comp'), screen: 'comp' };
  };

  // ── battle ───────────────────────────────────────────────────────────────
  const battleScene = (ctx: Ctx, t: Player, text: string): SceneBuilder => new SceneBuilder('Battle', text)
    .described('You are in battle.').pictures('flash/music/music_fight.swf', 'flash/places/funeral_enemy.swf')
    .battle({ name: ctx.me.displayName, hp: ctx.me.hp, hpMax: ctx.me.hpMax }, { name: t.displayName, hp: t.hp, hpMax: t.hpMax });

  /** Defender swings (battle_get_hit): 1 in 20 misses. */
  const getHit = (ctx: Ctx, t: Player): string => {
    let hit = hitDamage(ctx.rng, t.strength);
    let line: string;
    if (ctx.rng.random(20) === 0 || hit === 0) { line = `${t.displayName} swings but you sidestep the blow.`; hit = 0; }
    else line = `${t.displayName} ${verb(hit, false)} you for \`4${hit}\`$ damage.`;
    ctx.me.hp -= hit;
    return `${line}\n\n`;
  };
  /** Attacker swings (battle_hit): 1 in 10 is a soul smash for double. */
  const hit = (ctx: Ctx, t: Player): string => {
    let h = hitDamage(ctx.rng, ctx.me.strength);
    let line: string;
    if (h === 0) line = `${t.displayName} dodges your swing.`;
    else if (ctx.rng.random(10) === 0) { h *= 2; line = `You \`wsoul smash\`$ ${t.displayName} for \`4${h}\`$ damage!`; }
    else line = `You ${verb(h, true)} ${t.displayName} for \`4${h}\`$ damage.`;
    t.hp -= h;
    return `${line}\n\n`;
  };

  const battleBp = (winner: Player, loser: Player, winPct: number, losePct: number): [number, number] => {
    const won = Math.trunc(loser.bpTotal * (winPct / 100));
    const lost = Math.trunc(loser.bpTotal * (losePct / 100));
    expModForceTotal(loser, -lost);
    expModForceTotal(winner, won);
    return [won, lost];
  };

  /** Original somebody_died. Returns the ending scene, or null while both stand. */
  const ending = async (ctx: Ctx, t: Player, text: string): Promise<Next | null> => {
    const me = ctx.me;
    if (t.hp < 1) {
      t.hp = 0;
      t.policeProtected = true;
      const { stolen, word } = stealTags(ctx.rng, me, t, num(ctx, 'parlors.battleStealMax'));
      const [won, lost] = battleBp(me, t, num(ctx, 'parlors.winBpPercent'), num(ctx, 'parlors.winBpLossPercent'));
      const victimLoss = stolen < 1 ? ' Nothing was stolen.' : stolen === 1 ? ` \`w${stolen}\`$ ${word} tag was stolen from your pocket.` : ` \`w${stolen}\`$ ${word} tags were stolen from your pockets.`;
      ctx.events.tv(`It looks like ${t.displayName} was taken to the hospital.`);
      await ctx.s.enqueue(t.id, [
        { type: 'text', text: `\n\`wYou were attacked in your sleep by ${me.displayName}!\`$\n\nYou are badly injured.  You vaguely remember riding in an ambulance.\n\n\`$You lose \`w${cash(lost)} \`$Bury Points.${victimLoss}` },
        { type: 'picture', picture: 'flash/stuff/battle_lose.swf' }, { type: 'continue' },
      ], 'high');
      await ctx.s.savePlayer(t);
      const pockets = stolen < 1 ? `You go through ${his(t)} pockets but find nothing.`
        : stolen === 1 ? `You go through ${his(t)} pockets and find \`w${stolen} \`$${word} tag.` : `You go through ${his(t)} pockets and find \`w${stolen} \`$${word} tags.`;
      const b = battleScene(ctx, t, `${text}${t.displayName} crumples to the floor. You have won the battle!\n\nYou earn \`w${cash(won)} \`$Bury Points. ${pockets}`)
        .pictures('flash/stuff/money_bag_2.swf').button('Continue', 'battle_yell_win');
      return keep(t, b, 'battle_won');
    }
    if (me.hp < 1) {
      me.hp = 0;
      const [won, lost] = battleBp(t, me, num(ctx, 'parlors.defenseBpPercent'), num(ctx, 'parlors.defenseBpLossPercent'));
      ctx.events.tv(`It looks like ${me.displayName} was taken to the hospital.`);
      await ctx.s.enqueue(t.id, [
        { type: 'text', text: `\n\`wYou were attacked in your sleep by ${me.displayName}!\`$\n\nYou woke up and kicked ${his(me)} ass!\n\n\`$You earn \`w${cash(won)} \`$Bury Points. (applied to day ${ctx.state.gameAge})` },
        { type: 'picture', picture: 'flash/places/hospital_ambulance.swf' }, { type: 'continue' },
      ], 'high');
      await ctx.s.savePlayer(t);
      const b = battleScene(ctx, t, `${text}You fall down, unable to get up.\n\nYou lose \`w${cash(lost)} \`$Bury Points.`)
        .pictures('flash/stuff/battle_lose.swf', 'flash/blank.swf').button('Continue', 'battle_yell_lost');
      return keep(t, b, 'battle_lost');
    }
    return null;
  };

  const attackStart: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    if (!t) return comp(ctx, undefined, { token: '' });
    ctx.me.hp = ctx.me.hpMax;
    t.hp = t.hpMax;
    const taunts = ['Stop stealing my customers!', 'I will BURY you!', `Messing with me was a grave mistake, dear ${t.displayName}.`,
      t.isMale ? 'Discount this, bastard!' : 'Discount this, bitch!', 'I was in this town first!', "You're an amateur! You don't belong here!"];
    let text = `\`w"${taunts[ctx.rng.random(6)]!}" \`$you scream as you break into ${his(t)} room.\n\n`;
    if (ctx.me.plots > t.plots) {
      text += `${t.displayName} is completely surprised, you get first swing!\n\n`;
    } else {
      text += `${t.displayName}'s eyes flick open, ${he(t)} knew you were in the house!\n\n`;
      text += getHit(ctx, t);
      const end = await ending(ctx, t, text);
      if (end) return end;
    }
    await ctx.s.savePlayer(t);
    return keep(t, battleScene(ctx, t, text).button('Attack', 'battle_attack').button('Run', 'battle_run'), 'battle');
  };

  const attack: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    if (!t || ctx.enc?.screen !== 'battle' || t.hp <= 0 || ctx.me.hp <= 0) return comp(ctx, undefined, { token: '' });
    let text = hit(ctx, t);
    let end = await ending(ctx, t, text);
    if (end) return end;
    text += getHit(ctx, t);
    end = await ending(ctx, t, text);
    if (end) return end;
    await ctx.s.savePlayer(t);
    return keep(t, battleScene(ctx, t, text).button('Attack', 'battle_attack').button('Run', 'battle_run'), 'battle');
  };

  const run: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    if (!t || ctx.enc?.screen !== 'battle') return comp(ctx, undefined, { token: '' });
    await ctx.s.enqueue(t.id, [
      { type: 'text', text: `\n\`wYou were attacked in your sleep by ${ctx.me.displayName}!\`$\n\n${He(ctx.me)} got scared and ran off.\n\n` },
      { type: 'picture', picture: 'flash/people/man_prowl.swf' }, { type: 'continue' },
    ], 'high');
    return { scene: new SceneBuilder('Parlors', 'You backflip through an open window and take off running.').button('Continue', 'comp'), screen: 'comp' };
  };

  const yellWin: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    if (!t || ctx.enc?.screen !== 'battle_won') return comp(ctx, undefined, { token: '' });
    const b = new SceneBuilder('Battle', '').ask('text', '`wYou hear police sirens in the distance... you can yell something as you leave or just hit ENTER to continue.', 'battle_yelled_win', { maxLength: 200 });
    return keep(t, b, 'battle_won');
  };
  const yelledWin: Handler = async (ctx, _arg, req) => {
    const t = await victimOf(ctx);
    if (!t || ctx.enc?.screen !== 'battle_won') return comp(ctx, undefined, req);
    const yell = await cleanText(ctx, req.text ?? '', 200);
    if (yell.length < 2) {
      await ctx.s.addNews(ctx.state.gameAge, 'crime', `\`8${ctx.me.displayName} brutally assaulted ${t.displayName}!\r\n\r\n`);
    } else {
      await ctx.s.addNews(ctx.state.gameAge, 'crime', `\`8${ctx.me.displayName} brutally assaulted ${t.displayName}!\`6\r\n"${yell}" \`8justified ${ctx.me.displayName}.\r\n\r\n`);
      await ctx.s.enqueue(t.id, [
        { type: 'text', text: `\`$While recovering you can't get what ${ctx.me.displayName} yelled while escaping out of your head...\n\n\`w"${yell}"\`$` },
        { type: 'picture', picture: 'flash/places/hospital_room.swf' }, { type: 'continue' },
      ], 'high');
    }
    return comp(ctx, undefined, req);
  };

  const yellLost: Handler = async (ctx) => {
    const t = await victimOf(ctx);
    if (!t || ctx.enc?.screen !== 'battle_lost') return comp(ctx, undefined, { token: '' });
    const b = new SceneBuilder('Battle', '').ask('text', '`wYou feel yourself being lifted into an ambulance.  Mutter something or just hit ENTER to continue.', 'battle_yelled_lost', { maxLength: 200 });
    return keep(t, b, 'battle_lost');
  };
  const yelledLost: Handler = async (ctx, _arg, req) => {
    const t = await victimOf(ctx);
    if (!t || ctx.enc?.screen !== 'battle_lost') return comp(ctx, undefined, req);
    const mutter = await cleanText(ctx, req.text ?? '', 200);
    if (mutter.length < 2) {
      await ctx.s.addNews(ctx.state.gameAge, 'crime', `\`8${t.displayName} assaulted ${ctx.me.displayName} in self defense!\r\n\r\n`);
    } else {
      await ctx.s.addNews(ctx.state.gameAge, 'crime', `\`8${t.displayName} assaulted ${ctx.me.displayName} in self defense!\`6\r\n"${mutter}" \`8moaned ${ctx.me.displayName} from the ambulance.\r\n\r\n`);
      await ctx.s.enqueue(t.id, [
        { type: 'picture', picture: 'flash/places/hospital_ambulance.swf' },
        { type: 'text', text: `\`$As ${ctx.me.displayName} is leaving you hear ${him(ctx.me)} moaning from the ambulance...\n\n\`w"${mutter}"\`$` },
        { type: 'continue' },
      ], 'high');
    }
    // command_hospital_room
    const b = new SceneBuilder('Hospital', '`$Your whole body aches.').described('You are lying on a bed, it doesn\'t look like your own.')
      .pictures('flash/blank.swf', 'flash/places/hospital_room.swf').button('Leave', 'hospital_wake');
    return { scene: b, screen: 'hospital' };
  };
  const wake: Handler = async (ctx) => {
    const nick = ctx.me.isMale ? 'prince charming' : 'sleeping beauty';
    const b = new SceneBuilder('Hospital', `\`wNurse: \`$"I see you finally woke up, ${nick}.  Hope you'll be more careful next time."`)
      .described('You are at the city hospital.  A nurse smiles at you.').pictures(null, 'flash/places/hospital_desk.swf').button('Leave', 'map');
    return { scene: b, screen: 'hospital' };
  };

  return {
    comp, comp_look: look, comp_visit: visit, comp_target: target, comp_door: door, comp_pick: pick, comp_inside: insideH,
    comp_steal: steal, comp_attack: attackStart, battle_attack: attack, battle_run: run,
    battle_yell_win: yellWin, battle_yelled_win: yelledWin, battle_yell_lost: yellLost, battle_yelled_lost: yelledLost, hospital_wake: wake,
  };
}

/**
 * Disconnecting mid-battle (setting parlors.disconnectLosesBattle). Off by default, as the game
 * shipped (Seth's rule was commented out). When on: the attacker faints and loses.
 */
export async function resolveAbandonedBattle(ctx: Ctx, t: Player): Promise<void> {
  const me = ctx.me;
  const won = Math.trunc(me.bpTotal * ((ctx.settings['parlors.defenseBpPercent'] as number) / 100));
  const lost = Math.trunc(me.bpTotal * ((ctx.settings['parlors.defenseBpLossPercent'] as number) / 100));
  expModForceTotal(me, -lost);
  expModForceTotal(t, won);
  await ctx.s.enqueue(t.id, [
    { type: 'text', text: `\n\`wYou were attacked in your sleep by ${me.displayName}!\`$\n\nYou woke up and kicked ${his(me)} ass!\n\n\`$You earn \`w${cash(won)} \`$Bury Points. (applied to day ${ctx.state.gameAge})` },
    { type: 'picture', picture: 'flash/places/hospital_ambulance.swf' }, { type: 'continue' },
  ], 'high');
  await ctx.s.enqueue(me.id, [
    { type: 'text', text: `\n\`wYou fainted while fighting ${t.displayName}.\`$\n\nYou vaguely remember riding in an ambulance.\n\n\`$You lose \`w${cash(lost)} \`$Bury Points.` },
    { type: 'picture', picture: 'flash/stuff/battle_lose.swf' }, { type: 'continue' },
  ], 'high');
  await ctx.s.addNews(ctx.state.gameAge, 'crime', `\`8${t.displayName} assaulted ${me.displayName} (who had fainted) in self defense!\r\n\r\n`);
  await ctx.s.savePlayer(t);
}
