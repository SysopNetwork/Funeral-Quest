// 26.11.25.4 10:42PM
/**
 * The funeral sale - port of commands_complicated.cpp (DOCS/GAMEPLAY.MD §5.2-5.5).
 *
 * Pure functions: each takes the customer state and an Rng and returns the new state, the
 * dialogue (original wording, with backtick color codes) and what happened. Persisting the
 * customer, paying out Bury Points and rewarding a rival on a walk-out are the caller's job.
 */
import type { Rng } from '../rng.js';
import { cash, f32 } from '../text.js';
import { bill, Casket, describe, pickPortrait, UPGRADE_NONE, type Catalog, type Customer } from './customer.js';

export type ActionResult =
  /** The customer is still talking; show `text` with the five negotiation buttons. */
  | { kind: 'continue'; customer: Customer; text: string }
  /** The customer storms out. The caller rewards a random rival (GAMEPLAY.MD §5.5). */
  | { kind: 'walkout'; customer: Customer; text: string };

export interface SaleTerms {
  bpPerDollar: number;
  perfectSaleBonus: number;
  greatTradeBonus: number;
  closeRange: number;
}

const speaker = (c: Customer): string => `\`w${describe.youngMan(c)}: \`$`;
const pitch = (playerName: string): string => `\`w${playerName}: \`$`;

/** Original figure_complicated_total. */
export function totalLine(c: Customer, cat: Catalog): string {
  let s = `\n\nTotal: $${cash(bill(c, cat))}`;
  if (c.showResistance) s += ` \`5(Resistance: \`#${Math.round(c.cheapness * 10)}%\`5)`;
  return s;
}

// ── Opening: the customer arrives (command_complicated_customer) ─────────────

export interface Opening { customer: Customer; text: string; background: string }

export function openNegotiation(rng: Rng, c0: Customer, cat: Catalog, psych: number): Opening {
  const c: Customer = { ...c0, options: [...c0.options] };
  c.picture = pickPortrait(rng, c.customerMale, c.customerAge); // drawn before the psych checks, as in the original
  const found: string[] = [];
  if (rng.yesNo(20 + psych * 13, 0.98)) {
    found.push(`\`wYou successfully analyze ${describe.his(c)} resistance.\`$`);
    c.showResistance = true;
  }
  if (psych > 0 && rng.yesNo(psych * 14, 0.98)) {
    found.push(c.loved ? `\`w${describe.He(c)} seems heartbroken.\`$` : `\`w${describe.He(c)} seems guilty.\`$`);
  }
  if (psych > 4 && rng.yesNo(psych * 15 - 65, 0.98)) {
    found.push('`wSpending limit doubled.`$');
    c.budget *= 2;
  }
  if (psych > 1 && rng.yesNo(psych * 15 - 25, 0.98)) {
    found.push(`\`wYou estimate ${describe.he(c)} is worth about $${cash(c.budget)}.\`$`);
  }
  if (psych > 2 && rng.yesNo(psych * 15 - 35, 0.98)) {
    found.push('`wResistance cut in half.`$');
    c.cheapness = f32(c.cheapness * 0.5);
  }
  if (psych > 3 && rng.yesNo(psych * 15 - 50, 0.98)) {
    found.push('`wMood cut in half.`$');
    c.mood = f32(c.mood * 0.5);
  }
  const insight = found.length === 0
    ? `\n\n\`$You are unable to analyze anything extra about ${describe.him(c)}.`
    : `\n\n${found.join(' ')}`;
  const text = `\`w${describe.youngMan(c)}: \`$"Please, I need a funeral service for my ${describe.relation(c)}. `
    + `I would need a plot and a ${describe.casket(c.casket)} casket for ${describe.dhim(c)}."`
    + insight + totalLine(c, cat);
  const background = `flash/background/background_${rng.random(4) + 1}.swf`;
  return { customer: c, text, background };
}

// ── Walking out (leave_pissed / pissed_over_limit) ───────────────────────────

function leavePissed(rng: Rng, c: Customer, before: string): ActionResult {
  const lines = [
    '"You know what? I really don\'t like the way you work. Bye."',
    '"Enough is enough.  I\'m sick of you."',
    '"I just realized that you disgust me.  Sayoonara."',
    '"Can we cut the crap for a second here?  I guess not, bye."',
  ];
  return { kind: 'walkout', customer: c, text: `${before}${speaker(c)}${lines[rng.random(4)]!}\n` };
}

function pissedOverLimit(rng: Rng, c: Customer, before: string): ActionResult {
  const lines = [
    '"That would put me over my limit.. I don\'t have time for this, bye."',
    `"Damn, you see, I can only spend $${cash(c.budget)}.  I'm leaving."`,
    `"My visa only goes to $${cash(c.budget)}... I'll try next-door."`,
  ];
  return { kind: 'walkout', customer: c, text: `${before}${speaker(c)}${lines[rng.random(3)]!}\n` };
}

const affordable = (c: Customer, cat: Catalog, extra: number): boolean => bill(c, cat) + extra <= c.budget;

// ── Soft sell (command_complicated_soft_sell) ────────────────────────────────

export function softSell(rng: Rng, c0: Customer, cat: Catalog, playerName: string): ActionResult {
  const c: Customer = { ...c0, options: [...c0.options] };
  const i = rng.randomRange(0, cat.softSell.length - 1);
  const item = cat.softSell[i]!;
  const offer = `${item.article} ${item.name}`;
  const price = cash(item.price);
  const pitches = [
    `"You know, your neighbor was in here recently.. he bought ${offer} for only $${price}. Impeccable taste."`,
    `"I can tell by the fine clothes you're wearing that you appreciate the finer things. How about ${offer} for $${price}?"`,
    `"I don't mean to rush you, but this isn't really something you can wait a week thinking about. We do have ${offer} for $${price}..."`,
    `"You know..  I bet your ${describe.relation(c)}'s social security death benefits would probably cover ${offer} for $${price}?"`,
  ];
  const said = `${pitch(playerName)}${pitches[rng.random(4)]!}\n\n`;
  const who = speaker(c);

  if (rng.frandom(10) < c.cheapness) {
    c.mood = f32(c.mood + f32(0.4 + rng.frandom(0.7)));
    if (c.mood >= 10) return leavePissed(rng, c, said);
    const x = rng.random(6);
    const answers = [
      `"I really don't think my ${describe.relation(c)} needs that."`,
      `"Actually, my ${describe.relation(c)} wanted a very simple funeral."`,
      '"Um, no."',
      c.loved
        ? `"When my ${describe.relation(c)} was alive ${describe.dhe(c)} asked me not to buy that.  I'm sorry."`
        : `"I'm not gonna pay another $${price} for an 'effing ${describe.relation(c)} I barely knew!"`,
      '"You\'ve got to be kidding."',
      '"I\'m not saying I can\'t afford that, but I don\'t think I really need it."',
    ];
    return { kind: 'continue', customer: c, text: said + who + answers[x]! + totalLine(c, cat) };
  }

  const mood = c.mood;
  let answer: string;
  if (affordable(c, cat, item.price)) {
    c.options.push(i);
    answer = mood < 2 ? '"Thank you, I\'ll take it."'
      : mood < 4 ? `"You don't say? ${item.name} is something I want then."`
      : mood < 7 ? '"Fine, I\'ll take it."'
      : mood < 9 ? '"I think I\'m getting ripped off here but I\'ll take it."'
      : '"WHATEVER!! Just give it to me I guess."';
  } else {
    if (mood > 9) return pissedOverLimit(rng, c, ''); // the original discards the pitch text here
    c.mood = f32(c.mood + f32(0.4 + rng.frandom(1)));
    answer = '"That would put me over my limit.. how about something cheaper?"';
  }
  return { kind: 'continue', customer: c, text: said + who + answer + totalLine(c, cat) };
}

// ── Hard sell (command_complicated_hard_sell + complicated_upgrade) ──────────

export function hardSell(rng: Rng, c0: Customer, cat: Catalog, playerName: string): ActionResult {
  const c: Customer = { ...c0, options: [...c0.options] };
  if (c.casket === Casket.Gold) return upgrade(rng, c, cat, playerName);

  let price: number;
  let said: string;
  const [wood, silver, gold] = cat.casketPrices;
  if (c.casket === Casket.Wood) {
    price = silver - wood;
    said = rng.random(2) === 0
      ? `${pitch(playerName)}"Well, I suppose you COULD go with a wood casket.. except it really doesn't offer much protection from worms and the like.  How about a Silver Casket for only $${cash(price)} additional?"\n\n`
      : `${pitch(playerName)}"Wouldn't your ${describe.relation(c)} prefer our traditional Silver Casket for only $${cash(price)} more?"\n\n`;
  } else {
    price = gold - silver;
    said = rng.random(2) === 0
      ? `${pitch(playerName)}"Just think of the beautiful memory picture you would have of your ${describe.relation(c)} in a Gold Casket - a bargain for only $${cash(price)} more!"\n\n`
      : `${pitch(playerName)}"A Gold Casket (only $${cash(price)} additional) reflects character and station in life.. its suberb styling reflects a successful living."\n\n`;
  }
  const next = c.casket === Casket.Silver ? 'gold' : 'silver';
  const who = speaker(c);

  if (rng.frandom(10) < c.cheapness || c.cheapness > 8) {
    c.mood = f32(c.mood + f32(0.6 + rng.frandom(1)));
    if (c.mood >= 10) return leavePissed(rng, c, said);
    const x = rng.random(6);
    const answers = [
      `"I really don't think my ${describe.relation(c)} needs that."`,
      `"Actually, my ${describe.relation(c)} wanted a very simple funeral."`,
      '"A casket is a casket, right?"',
      c.loved ? '"No way, for that much it should have AC and a stereo!"' : `"My ${describe.relation(c)} doesn't deserve ${next}."`,
      '"I don\'t want to spend that much."',
      '"I\'ve got the dough, but I would rather give to charity."',
    ];
    return { kind: 'continue', customer: c, text: said + who + answers[x]! + totalLine(c, cat) };
  }

  const mood = c.mood;
  let answer: string;
  if (affordable(c, cat, price)) {
    c.casket = (c.casket + 1) as Casket;
    if (mood < 7) {
      answer = ['"Alright, I\'ll take it."', '"Ok, I\'ll do the upgrade."', '"Well, since you put it that way, ok."'][rng.random(3)]!;
    } else {
      answer = `"Fine, I'll take the damn ${next} casket, ok?"`;
    }
  } else {
    if (mood > 9) return pissedOverLimit(rng, c, said);
    c.mood = f32(c.mood + f32(0.4 + rng.frandom(1)));
    answer = '"That casket would put me over my limit.. how about something cheaper?"';
  }
  return { kind: 'continue', customer: c, text: said + who + answer + totalLine(c, cat) };
}

function upgrade(rng: Rng, c: Customer, cat: Catalog, playerName: string): ActionResult {
  const next = c.upgrade + 1;
  if (next > cat.hardSell.length - 1) {
    return {
      kind: 'continue', customer: c,
      text: `\`yThis ${describe.man(c)} has already bought everything big you can think of.  It's a great feeling.${totalLine(c, cat)}`,
    };
  }
  const item = cat.hardSell[next]!;
  const last = c.upgrade === UPGRADE_NONE ? 'Gold Casket' : cat.hardSell[c.upgrade]!.name;
  // The original's third pitch is an `if` after an if/else-if, so random()==2 still selects it.
  const r = rng.random(3);
  const pitches = [
    `"A simple ${last} may be enough for some.  But tell me, don't the words '${item.name}' (only $${cash(item.price)} additional) give you goosebumps?"`,
    `"I would feel guilty if I didn't mention we do offer a ${item.name} for a small fee of $${cash(item.price)}."`,
    `"${item.name}'s are a great idea for an enternal slumber. A fee of $${cash(item.price)} will be charged, alright?"`,
  ];
  const said = `${pitch(playerName)}${pitches[r]!}\n\n`;
  const who = speaker(c);

  if (rng.frandom(10) < c.cheapness || c.cheapness > 8) {
    c.mood = f32(c.mood + f32(0.7 + rng.frandom(1)));
    if (c.mood >= 10) return leavePissed(rng, c, said);
    const x = rng.random(6);
    const answers = [
      '"No."',
      `"Actually I want a simple funeral for my ${describe.relation(c)}."`,
      '"I would rather spend money getting drunk after this."',
      c.loved
        ? '"God, can\'t you see this is hurting me talking about this now?"'
        : `"In case you haven't noticed, I wasn't overly fond of my ${describe.relation(c)}.  Forget it."`,
      `"You just said $${item.price} right? I hope you're kidding."`,
      '"I\'ve got the dough, but I would rather spend it on something that matters."',
    ];
    return { kind: 'continue', customer: c, text: said + who + answers[x]! + totalLine(c, cat) };
  }

  const mood = c.mood;
  let answer: string;
  if (affordable(c, cat, item.price)) {
    c.upgrade = next;
    answer = mood < 7 ? ['"Alright, I\'ll take it."', '"Ok."', '"Maybe you\'re right.  Ok."'][rng.random(3)]! : '"Fine, whatever, ok?"';
  } else {
    if (mood > 9) return leavePissed(rng, c, said); // the original uses the plain walk-out lines here
    c.mood = f32(c.mood + f32(0.4 + rng.frandom(1)));
    answer = '"That would put me over my limit.. how about something cheaper?"';
  }
  return { kind: 'continue', customer: c, text: said + who + answer + totalLine(c, cat) };
}

// ── Guilt and sympathy ───────────────────────────────────────────────────────

export function guilt(rng: Rng, c0: Customer, cat: Catalog, playerName: string): ActionResult {
  const c: Customer = { ...c0, options: [...c0.options] };
  if (c.mood >= 10) return leavePissed(rng, c, '`$You are interrupted!\n\n');
  const pitches = [
    `"The funeral is not occasion for a display of cheapness, ${describe.sir(c)}."`,
    `"${describe.Sir(c)},  let me ask you one simple thing.  Did you hate ${describe.dhim(c)}?  Why else wouldn't you make this funeral something to be proud of?"`,
    '"Some believe an expensive funeral absolves the purchaser from any sin.  I happen to believe this, my friend."',
    '"I would stay away from cremation.  Your loved one deserves better than \'bake and shake\' - people would talk."',
    '"Resistance to a \'proper\' funeral will send the wrong message, wouldn\'t you agree?"',
  ];
  const said = `${pitch(playerName)}${pitches[rng.random(5)]!}\n\n`;
  const who = speaker(c);
  c.mood = f32(c.mood + f32(rng.frandom(1)));
  let answer: string;
  if (c.loved) {
    c.mood = f32(c.mood + f32(1 + rng.frandom(2)));
    answer = [
      `"I LOVED ${describe.dhim(c)}! Don't you get it? None of that stuff matters to me!"`,
      `"My ${describe.relation(c)} was ${describe.deathMethod(c)} a ${describe.deathObject(c)} for god-sake! How can you say something like that?"`,
      '"If you want to keep my business you\'re going to stop saying stuff like that."',
    ][rng.random(3)]!;
  } else {
    c.cheapness = clamp10(f32(c.cheapness - f32(0.7 + rng.frandom(2))));
    answer = [
      '"You\'re right. I should be a little looser with my money."',
      `"Good call.  I guess it would be appropriate to spend more on my ${describe.relation(c)}."`,
      '"You\'ve got a point there.. It makes me mad but you\'re right."',
      `"I agree in principle.. but I only want to spend $${cash(c.budget)} on this."`,
    ][rng.random(4)]!;
  }
  return { kind: 'continue', customer: c, text: said + who + answer + totalLine(c, cat) };
}

export function sympathy(rng: Rng, c0: Customer, cat: Catalog, playerName: string): ActionResult {
  const c: Customer = { ...c0, options: [...c0.options] };
  if (c.mood >= 10) return leavePissed(rng, c, '`$You are interrupted!\n\n');
  const pitches = [
    `"${describe.Sir(c)}, I understand you've been through a lot, please tell me what happened."`,
    `"I know how you feel.  I know someone who lost a ${describe.relation(c)} once."`,
    `"So you two were close?  ${describe.dHe(c)} sounds very special."`,
    '"I\'m not a licensed therapist.. but keep talking, get the pain out."',
    `"Any time a ${describe.deathObject(c)} is involved in an accident it's going to be traumatic."`,
  ];
  const said = `${pitch(playerName)}${pitches[rng.random(5)]!}\n\n`;
  const who = speaker(c);
  c.mood = f32(c.mood + f32(0.4 + rng.frandom(1)));
  let answer: string;
  if (!c.loved) {
    c.mood = f32(c.mood + f32(1 + rng.frandom(2)));
    answer = [
      '"Sorry, I don\'t read ya, pard."',
      '"I don\'t go for all this touchy feeling crap, ok?  Don\'t hug me."',
      `"Um yeah.. except I actually have another ${describe.relation(c)}, so it ain't so bad.  No more wasting my time, ok?"`,
    ][rng.random(3)]!;
  } else {
    c.cheapness = clamp10(f32(c.cheapness - f32(0.7 + rng.frandom(2))));
    answer = [
      `"It's just.. I feel like ${describe.dhe(c)} is just in another room, you know?"`,
      `"I still have dreams.. of ${describe.dhim(c)} getting ${describe.deathMethod(c)} a ${describe.deathObject(c)} over and over."`,
      `"I mean, usually someone's ${describe.relation(c)} is close.. but we were REALLY close if you know what I mean."`,
      `"I appreciate what you're trying to do but I need to get this over with..for $${cash(c.budget)} or less.."`,
    ][rng.random(4)]!;
  }
  return { kind: 'continue', customer: c, text: said + who + answer + totalLine(c, cat) };
}

function clamp10(v: number): number {
  return Math.min(10, Math.max(0, v));
}

// ── Done: finishing the sale (command_complicated_finish) ────────────────────

export type BonusKind = 'perfect' | 'great' | 'nice' | null;

export interface SaleResult {
  total: number;
  bp: number;
  bonus: BonusKind;
  bonusBp: number;
  casket: Casket;
  /** Text for the player (omitted by the caller when the player had disconnected). */
  text: string;
}

/** Original number_is_close: |a - b| <= range. */
function isClose(a: number, b: number, range: number): boolean {
  return a > b ? a <= b + range : a >= b - range;
}

export function finishSale(c: Customer, cat: Catalog, terms: SaleTerms): SaleResult {
  const total = bill(c, cat);
  // Original: int( float(price) * 0.0064f ) - single-precision product, truncated.
  let bp = Math.trunc(f32(total * f32(terms.bpPerDollar)));
  let bonus: BonusKind = null;
  let bonusBp = 0;
  let extra = '';
  const half = Math.trunc(terms.closeRange / 2);
  if (total === c.budget) {
    bonus = 'perfect';
    bonusBp = terms.perfectSaleBonus;
    extra = `\`wEXCELLENT! \`$For making this funeral cost the max ${describe.he(c)} could pay you receive a \`w${bonusBp}\`$ BP bonus!\n\n`;
  } else if (isClose(total, c.budget, half)) {
    bonus = 'great';
    bonusBp = terms.greatTradeBonus + 10;
    extra = `\`wGREAT! \`$For getting within ${half} of this customers limit you receive a \`w${bonusBp}\`$ BP bonus!\n\n`;
  } else if (isClose(total, c.budget, terms.closeRange)) {
    bonus = 'nice';
    bonusBp = terms.greatTradeBonus;
    extra = `\`wNICE! \`$For getting within ${terms.closeRange} of this customers limit you receive a \`w${bonusBp}\`$ BP bonus!\n\n`;
  }
  bp += bonusBp;
  const text = `\`w\`$The service is a success!  Total bill is $${cash(total)}.\n\n${extra}You earn \`w${bp}\`$ Bury Points and a ${describe.casket(c.casket)} sales tag.`;
  return { total, bp, bonus, bonusBp, casket: c.casket, text };
}
