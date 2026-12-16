// 26.11.25.3 10:40PM
/**
 * Customer generation and description - port of create_customer.cpp and the text helpers in
 * online_struct.cpp (DOCS/GAMEPLAY.MD §5.1). Random draws happen in the original's order.
 */
import type { Rng } from '../rng.js';
import { capitalize, cash, f32 } from '../text.js';

export const AgeRange = { Kid: 0, Teen: 1, Adult: 2, Old: 3 } as const;
export type AgeRange = (typeof AgeRange)[keyof typeof AgeRange];

export const Relation = {
  None: 0, Sibling: 1, Parent: 2, Child: 3, Spouse: 4, Cousin: 5, GrandParent: 6, Lover: 7, GrandChild: 8, Friend: 9,
} as const;
export type Relation = (typeof Relation)[keyof typeof Relation];

export const Income = { Poor: 0, Average: 1, Rich: 2, SuperRich: 3 } as const;
export type Income = (typeof Income)[keyof typeof Income];

export const Casket = { Wood: 0, Silver: 1, Gold: 2 } as const;
export type Casket = (typeof Casket)[keyof typeof Casket];

/** "No upgrade bought yet" (original C_UPGRADE_NONE). */
export const UPGRADE_NONE = -1;

export interface SellItem { article: string; name: string; price: number }

/** Everything that prices a funeral. Prices come from admin settings; items from content tables. */
export interface Catalog {
  casketPrices: readonly [number, number, number];
  softSell: readonly SellItem[];
  hardSell: readonly SellItem[];
}

export interface Customer {
  customerMale: boolean;
  customerAge: number;
  deceasedMale: boolean;
  deceasedAge: number;
  relation: Relation;
  income: Income;
  /** The most this customer will pay (original i_money_to_spend). */
  budget: number;
  loved: boolean;
  /** 0 calm … ≥10 walks out (single-precision, like the original float). */
  mood: number;
  /** "Resistance" 0 … 10. */
  cheapness: number;
  deathObject: number;
  deathMethod: number;
  casket: Casket;
  /** Soft-sell items bought, as indexes into Catalog.softSell (repeats allowed, as in the original). */
  options: number[];
  /** Index of the last hard-sell upgrade bought, or UPGRADE_NONE. */
  upgrade: number;
  showResistance: boolean;
  /** Portrait, an original Flash path (resolved through the asset manifest). */
  picture: string;
}

const DEATH_OBJECTS = ['car', 'tractor', 'fridge', 'piano', 'bull', 'elephant', 'truck', 'fork-lift',
  'exercise machine', 'power boat', 'computer', 'house'] as const;
const DEATH_METHODS = ['hit by', 'smashed by', 'run over by', 'thrown by', 'crushed by', 'done in by',
  'fatally stuck inside', 'smacked a good one by'] as const;

export function ageRange(age: number): AgeRange {
  if (age >= 60) return AgeRange.Old;
  if (age >= 28) return AgeRange.Adult;
  if (age >= 15) return AgeRange.Teen;
  return AgeRange.Kid;
}

function randomAge(rng: Rng, range: AgeRange): number {
  switch (range) {
    case AgeRange.Kid: return rng.randomRange(7, 11);
    case AgeRange.Teen: return rng.randomRange(15, 19);
    case AgeRange.Adult: return rng.randomRange(28, 40);
    default: return rng.randomRange(60, 99);
  }
}

/** Original define_relationship_with_the_deceased, including its unreachable adult/adult branch. */
function relationship(rng: Rng, c: Pick<Customer, 'customerAge' | 'deceasedAge' | 'customerMale' | 'deceasedMale'>): Relation {
  const diff = c.customerMale !== c.deceasedMale;
  const cr = ageRange(c.customerAge), dr = ageRange(c.deceasedAge);
  let r: Relation = Relation.None;
  if (cr === AgeRange.Kid) {
    if (dr === AgeRange.Kid || dr === AgeRange.Teen) r = Relation.Sibling;
    if (dr === AgeRange.Adult) r = Relation.Parent;
    if (dr === AgeRange.Old) r = Relation.GrandParent;
  }
  if (cr === AgeRange.Teen) {
    if (dr === AgeRange.Kid) r = Relation.Sibling;
    if (dr === AgeRange.Teen) { const x = rng.random(3); r = Relation.Sibling; if (x === 1 && diff) r = Relation.Lover; }
    if (dr === AgeRange.Adult) { const x = rng.random(3); r = Relation.Parent; if (x === 1 && diff) r = Relation.Lover; }
    if (dr === AgeRange.Old) r = Relation.GrandParent;
  }
  if (cr === AgeRange.Adult) {
    if (dr === AgeRange.Kid) r = Relation.Child;
    if (dr === AgeRange.Teen) { const x = rng.random(3); r = Relation.Child; if (x === 1 && diff) r = Relation.Lover; }
    if (dr === AgeRange.Adult) { const x = rng.random(6); r = Relation.Sibling; if (x > 3 && diff) r = Relation.Spouse; }
    if (dr === AgeRange.Old) {
      const x = rng.random(6); r = Relation.Parent;
      if (x === 1 && diff) r = Relation.Lover;
      if (x === 2 && diff) r = Relation.Spouse;
    }
  }
  if (cr === AgeRange.Old) {
    if (dr === AgeRange.Kid) r = Relation.GrandChild;
    if (dr === AgeRange.Teen) { const x = rng.random(10); r = Relation.GrandChild; if (x === 1 && diff) r = Relation.Lover; }
    if (dr === AgeRange.Adult) {
      const x = rng.random(10); r = Relation.Child;
      if (x === 1 && diff) r = Relation.Lover;
      if (x === 2 && diff) r = Relation.Spouse;
    }
    if (dr === AgeRange.Old) {
      const x = rng.random(6);
      r = diff ? Relation.Spouse : Relation.Sibling;
      if (x === 1 && diff) r = Relation.Lover;
      if (x === 2) r = Relation.Sibling;
    }
  }
  return r;
}

function budgetFor(rng: Rng, income: Income, woodPrice: number): number {
  switch (income) {
    case Income.Poor: return rng.randomRange(woodPrice + 1, 2800);
    case Income.Average: return rng.randomRange(1900, 5400);
    case Income.Rich: return rng.randomRange(3700, 7530);
    default: return rng.randomRange(4600, 18500);
  }
}

/** Original c_flash_url: a portrait matching the customer's sex and age (one random draw). */
export function pickPortrait(rng: Rng, male: boolean, age: number): string {
  const r = ageRange(age);
  const pick = (list: string[]): string => list[rng.random(list.length)]!;
  let name: string;
  if (male) {
    name = r === AgeRange.Kid ? 'm_kid'
      : r === AgeRange.Teen ? pick(['m_teen', 'm_teen_2'])
      : r === AgeRange.Adult ? pick(['m_adult', 'm_adult_2', 'm_adult_3', 'm_adult_4'])
      : pick(['m_old', 'm_old_2', 'm_old_5', 'm_old_6']);
  } else {
    name = r === AgeRange.Kid ? 'f_kid'
      : r === AgeRange.Teen ? pick(['f_teen', 'f_teen_2'])
      : r === AgeRange.Adult ? pick(['f_adult', 'f_adult_2'])
      : pick(['f_old', 'f_old_2']);
  }
  return `flash/people/${name}.swf`;
}

/** Bill for the customer's current choices (original get_price_int). */
export function bill(c: Customer, cat: Catalog): number {
  let total = cat.casketPrices[c.casket];
  for (const i of c.options) total += cat.softSell[i]!.price;
  for (let i = 0; i <= c.upgrade; i++) total += cat.hardSell[i]!.price;
  return total;
}

/**
 * Original create_random_customer. The portrait is drawn afterwards, as the original drew it
 * when the negotiation screen opened (before the psychology checks).
 */
export function generateCustomer(rng: Rng, cat: Catalog): Customer {
  const customerMale = rng.random(2) === 0;
  const customerAge = randomAge(rng, (1 + rng.random(3)) as AgeRange); // never a child
  const deceasedMale = rng.random(2) === 0;
  const deceasedAge = randomAge(rng, rng.random(4) as AgeRange);
  const relation = relationship(rng, { customerMale, customerAge, deceasedMale, deceasedAge });
  const income = rng.random(4) as Income;
  const budget = budgetFor(rng, income, cat.casketPrices[Casket.Wood]);
  const loved = rng.random(2) === 1;
  const mood = f32(rng.frandom(10));
  const cheapness = f32(rng.frandom(10));
  const deathObject = rng.random(DEATH_OBJECTS.length);
  const deathMethod = rng.random(DEATH_METHODS.length);
  const c: Customer = {
    customerMale, customerAge, deceasedMale, deceasedAge, relation, income, budget, loved, mood, cheapness,
    deathObject, deathMethod, casket: Casket.Wood, options: [], upgrade: UPGRADE_NONE, showResistance: false, picture: '',
  };
  // Original get_desired_casket: re-roll until affordable. Wood is always affordable (budget > wood price).
  do { c.casket = rng.random(3) as Casket; } while (bill(c, cat) > c.budget);
  return c;
}

// ── Descriptions (original online_struct.cpp helpers) ────────────────────────

export const describe = {
  man: (c: Customer): string => {
    const r = ageRange(c.customerAge);
    if (c.customerMale) return r <= AgeRange.Teen ? 'boy' : 'man';
    return r <= AgeRange.Teen ? 'girl' : 'woman';
  },
  young: (c: Customer): string => ['little', 'teenage', 'middle aged', 'old'][ageRange(c.customerAge)]!,
  aYoung: (c: Customer): string => ['A little', 'A teenage', 'A middle aged', 'An old'][ageRange(c.customerAge)]!,
  /** "Middle aged man" - the speaker label in dialogue. */
  youngMan: (c: Customer): string => capitalize(`${describe.young(c)} ${describe.man(c)}`),
  income: (c: Customer): string => ['Poor', 'Average', 'Rich', 'Super Rich'][c.income]!,
  he: (c: Customer): string => (c.customerMale ? 'he' : 'she'),
  He: (c: Customer): string => (c.customerMale ? 'He' : 'She'),
  him: (c: Customer): string => (c.customerMale ? 'him' : 'her'),
  his: (c: Customer): string => (c.customerMale ? 'his' : 'her'),
  sir: (c: Customer): string => (c.customerMale ? 'sir' : "ma'am"),
  Sir: (c: Customer): string => (c.customerMale ? 'Sir' : "Ma'am"),
  dHe: (c: Customer): string => (c.deceasedMale ? 'He' : 'She'),
  dhe: (c: Customer): string => (c.deceasedMale ? 'he' : 'she'),
  dhim: (c: Customer): string => (c.deceasedMale ? 'him' : 'her'),
  relation: (c: Customer): string => {
    const kidSays = ageRange(c.customerAge) <= AgeRange.Teen;
    const m = c.deceasedMale;
    switch (c.relation) {
      case Relation.Sibling: return m ? 'brother' : 'sister';
      case Relation.Parent: return m ? (kidSays ? 'dad' : 'father') : (kidSays ? 'mom' : 'mother');
      case Relation.Child: return m ? 'son' : 'daughter';
      case Relation.Spouse: return m ? 'husband' : 'wife';
      case Relation.Cousin: return 'cousin';
      case Relation.GrandParent: return m ? 'grandfather' : 'grandmother';
      case Relation.Lover: return m ? 'boyfriend' : 'girlfriend';
      case Relation.GrandChild: return m ? 'grandson' : 'granddaughter';
      case Relation.Friend: return 'friend';
      default: return 'Error';
    }
  },
  deathObject: (c: Customer): string => DEATH_OBJECTS[c.deathObject] ?? 'Error',
  deathMethod: (c: Customer): string => DEATH_METHODS[c.deathMethod] ?? 'Error',
  casket: (casket: Casket): string => ['Wood', 'Silver', 'Gold'][casket]!,
  /** Original c_mood: the label depends on whether they loved the deceased. */
  mood: (c: Customer): string => {
    const loved = ['In Shock', 'Dazed', 'Confused', 'Crying', 'Numb', 'Disturbed', 'Frustrated', 'Irked', 'Angry', 'Pissed'];
    const notLoved = ['Chipper', 'In a hurry', 'Natural', 'Tight Lipped', 'Nervous', 'Frustrated', 'Annoyed', 'Irked', 'Angry', 'Pissed'];
    // in_range_float(mood, k, k+1) checked in order k = 0..8, then 9..100: bands include both ends,
    // so an exact integer k belongs to the LOWER band (k-1 … k).
    const table = c.loved ? loved : notLoved;
    for (let k = 0; k < 9; k++) if (c.mood >= k && c.mood <= k + 1) return table[k]!;
    if (c.mood >= 9 && c.mood <= 100) return table[9]!;
    return '';
  },
};

