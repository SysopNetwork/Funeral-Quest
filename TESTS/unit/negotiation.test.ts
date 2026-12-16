// 26.11.25.3 10:50PM
// Pins the funeral sale to the original (DOCS/GAMEPLAY.MD §5; commands_complicated.cpp, create_customer.cpp).
import { describe as suite, expect, it } from 'vitest';
import { createScriptedRng, createSeededRng } from '../../SRC/server/engine/rng.js';
import {
  ageRange, AgeRange, bill, Casket, describe, generateCustomer, Income, Relation, UPGRADE_NONE,
  type Catalog, type Customer,
} from '../../SRC/server/engine/negotiation/customer.js';
import {
  finishSale, guilt, hardSell, openNegotiation, softSell, sympathy, type SaleTerms,
} from '../../SRC/server/engine/negotiation/negotiation.js';

const CAT: Catalog = {
  casketPrices: [800, 2600, 5300],
  softSell: [
    { article: 'a', name: 'Floral Arrangement', price: 150 },
    { article: 'some', name: 'Grief Therapy', price: 300 },
  ],
  hardSell: [
    { article: 'a', name: 'Forest Lawn Premier Double Plot', price: 2250 },
    { article: 'a', name: 'Giant Headstone', price: 2560 },
  ],
};
const TERMS: SaleTerms = { bpPerDollar: 0.0064, perfectSaleBonus: 200, greatTradeBonus: 25, closeRange: 100 };

// Unit values that make the Rng return a chosen result.
const r = (k: number, n: number): number => (k + 0.5) / n;            // random(n) === k
const f = (v: number, x: number): number => v / x;                    // frandom(x) === v
const roll = (k: number): number => (k + 0.5) / 100;                  // random(100) === k (yesNo)

function customer(over: Partial<Customer> = {}): Customer {
  return {
    customerMale: true, customerAge: 35, deceasedMale: false, deceasedAge: 70, relation: Relation.Parent,
    income: Income.Average, budget: 4000, loved: true, mood: 3, cheapness: 2, deathObject: 2, deathMethod: 1,
    casket: Casket.Wood, options: [], upgrade: UPGRADE_NONE, showResistance: false, picture: '', ...over,
  };
}

suite('customer generation (create_customer.cpp)', () => {
  it('thousands of customers respect every original rule', () => {
    const rng = createSeededRng(2001);
    const budgets: Record<number, [number, number]> = { 0: [801, 2800], 1: [1900, 5400], 2: [3700, 7530], 3: [4600, 18500] };
    for (let i = 0; i < 5000; i++) {
      const c = generateCustomer(rng, CAT);
      expect(ageRange(c.customerAge)).not.toBe(AgeRange.Kid); // customers are never children
      const [lo, hi] = budgets[c.income]!;
      expect(c.budget).toBeGreaterThanOrEqual(lo);
      expect(c.budget).toBeLessThanOrEqual(hi);
      expect(bill(c, CAT)).toBeLessThanOrEqual(c.budget); // the wanted casket is always affordable
      expect(c.mood).toBeGreaterThanOrEqual(0);
      expect(c.mood).toBeLessThanOrEqual(10);
      if (c.relation === Relation.Lover || c.relation === Relation.Spouse) expect(c.customerMale).not.toBe(c.deceasedMale);
      expect(describe.relation(c)).not.toBe('Error');
    }
  });
  it('adult burying an adult: never lover or friend (the original branch is unreachable)', () => {
    const rng = createSeededRng(7);
    for (let i = 0; i < 4000; i++) {
      const c = generateCustomer(rng, CAT);
      if (ageRange(c.customerAge) === AgeRange.Adult && ageRange(c.deceasedAge) === AgeRange.Adult) {
        expect([Relation.Sibling, Relation.Spouse]).toContain(c.relation);
      }
    }
  });
});

suite('descriptions', () => {
  it('teens say mom and dad; adults say mother and father', () => {
    expect(describe.relation(customer({ customerAge: 17, deceasedMale: true }))).toBe('dad');
    expect(describe.relation(customer({ customerAge: 35, deceasedMale: true }))).toBe('father');
    expect(describe.relation(customer({ customerAge: 17, deceasedMale: false }))).toBe('mom');
  });
  it('mood labels: loved vs not loved, integer boundaries go to the lower band', () => {
    expect(describe.mood(customer({ loved: true, mood: 0.5 }))).toBe('In Shock');
    expect(describe.mood(customer({ loved: false, mood: 0.5 }))).toBe('Chipper');
    expect(describe.mood(customer({ loved: true, mood: 1 }))).toBe('In Shock');
    expect(describe.mood(customer({ loved: true, mood: 9 }))).toBe('Angry');
    expect(describe.mood(customer({ loved: false, mood: 9.5 }))).toBe('Pissed');
  });
  it('speaker label', () => {
    expect(describe.youngMan(customer({ customerAge: 35, customerMale: true }))).toBe('Middle aged man');
    expect(describe.youngMan(customer({ customerAge: 70, customerMale: false }))).toBe('Old woman');
  });
});

suite('opening and psychology (command_complicated_customer)', () => {
  it('psych 0: resistance analysis only, at chance 20; nothing else is attempted', () => {
    // draws: portrait random(4), yesNo(20) roll, background random(4)
    const ok = openNegotiation(createScriptedRng([r(0, 4), roll(20), r(2, 4)]), customer(), CAT, 0);
    expect(ok.customer.showResistance).toBe(true);
    expect(ok.text).toContain('You successfully analyze his resistance.');
    expect(ok.text).toContain('Resistance: `#20%');
    expect(ok.background).toBe('flash/background/background_3.swf');
    const miss = openNegotiation(createScriptedRng([r(0, 4), roll(21), r(0, 4)]), customer(), CAT, 0);
    expect(miss.customer.showResistance).toBe(false);
    expect(miss.text).toContain('You are unable to analyze anything extra about him.');
  });
  it('psych 5 can double the limit, halve resistance and halve mood', () => {
    const c = customer({ budget: 3000, cheapness: 6, mood: 4 });
    // portrait, analyze, mood-read, double(10), estimate(50), half-res(40), half-mood(25), background
    const o = openNegotiation(createScriptedRng([r(1, 4), roll(0), roll(0), roll(0), roll(0), roll(0), roll(0), r(0, 4)]), c, CAT, 5);
    expect(o.customer.budget).toBe(6000);
    expect(o.customer.cheapness).toBe(3);
    expect(o.customer.mood).toBe(2);
    expect(o.text).toContain('You estimate he is worth about $6,000.');
    expect(o.text).toContain('seems heartbroken');
  });
  it('the opening line uses the original wording', () => {
    const o = openNegotiation(createScriptedRng([r(0, 4), roll(99), r(0, 4)]), customer({ casket: Casket.Silver }), CAT, 0);
    expect(o.text.startsWith('`wMiddle aged man: `$"Please, I need a funeral service for my mother. I would need a plot and a Silver casket for her."')).toBe(true);
    expect(o.text).toContain('Total: $2,600');
  });
});

suite('soft sell', () => {
  it('refusal: frandom(10) < cheapness → mood rises by 0.4 + frandom(0.7)', () => {
    const c = customer({ cheapness: 9, mood: 3 });
    // option, pitch, frandom(10)=1, frandom(0.7)=0.35, answer
    const res = softSell(createScriptedRng([r(0, 2), r(0, 4), f(1, 10), f(0.35, 0.7), r(4, 6)]), c, CAT, 'Seth');
    expect(res.kind).toBe('continue');
    expect(res.customer.mood).toBeCloseTo(3.75, 5);
    expect(res.customer.options).toEqual([]);
    expect(res.text).toContain('`wSeth: `$"You know, your neighbor was in here recently.. he bought a Floral Arrangement for only $150.');
    expect(res.text).toContain('"You\'ve got to be kidding."');
  });
  it('purchase when affordable; the answer depends on mood', () => {
    const res = softSell(createScriptedRng([r(1, 2), r(1, 4), f(9.9, 10)]), customer({ mood: 1 }), CAT, 'Seth');
    expect(res.customer.options).toEqual([1]);
    expect(bill(res.customer, CAT)).toBe(800 + 300);
    expect(res.text).toContain('"Thank you, I\'ll take it."');
  });
  it('over the limit and mood > 9: walks out, and (original quirk) the pitch text is dropped', () => {
    const c = customer({ budget: 850, mood: 9.5 });
    const res = softSell(createScriptedRng([r(0, 2), r(0, 4), f(9.9, 10), r(1, 3)]), c, CAT, 'Seth');
    expect(res.kind).toBe('walkout');
    expect(res.text).not.toContain('Seth:');
    expect(res.text).toContain('"Damn, you see, I can only spend $850.  I\'m leaving."');
  });
  it('a refusal that pushes mood to 10 walks out with the pitch kept', () => {
    const res = softSell(createScriptedRng([r(0, 2), r(0, 4), f(0, 10), f(0.7, 0.7) - 1e-9, r(0, 4)]), customer({ cheapness: 5, mood: 8.95 }), CAT, 'Seth');
    expect(res.kind).toBe('walkout');
    expect(res.text).toContain('Seth:');
    expect(res.text).toContain("I really don't like the way you work. Bye.");
  });
});

suite('hard sell', () => {
  it('wood → silver for the price difference', () => {
    const res = hardSell(createScriptedRng([r(0, 2), f(9.9, 10), r(0, 3)]), customer({ cheapness: 2, budget: 4000 }), CAT, 'Seth');
    expect(res.customer.casket).toBe(Casket.Silver);
    expect(res.text).toContain('How about a Silver Casket for only $1,800 additional?');
  });
  it('cheapness above 8 always refuses, whatever the roll', () => {
    const res = hardSell(createScriptedRng([r(0, 2), f(9.99, 10), f(0, 1), r(2, 6)]), customer({ cheapness: 8.5, mood: 1 }), CAT, 'Seth');
    expect(res.customer.casket).toBe(Casket.Wood);
    expect(res.customer.mood).toBeCloseTo(1.6, 5);
    expect(res.text).toContain('"A casket is a casket, right?"');
  });
  it('a gold casket moves on to the upgrades, in list order', () => {
    const c = customer({ casket: Casket.Gold, budget: 20000, cheapness: 1 });
    const one = hardSell(createScriptedRng([r(0, 3), f(9.9, 10), r(1, 3)]), c, CAT, 'Seth');
    expect(one.customer.upgrade).toBe(0);
    expect(one.text).toContain("'Forest Lawn Premier Double Plot' (only $2,250 additional)");
    const two = hardSell(createScriptedRng([r(2, 3), f(9.9, 10), r(0, 3)]), one.customer, CAT, 'Seth');
    expect(two.customer.upgrade).toBe(1);
    expect(two.text).toContain("Giant Headstone's are a great idea for an enternal slumber.");
    const done = hardSell(createScriptedRng([]), two.customer, CAT, 'Seth');
    expect(done.text).toContain('has already bought everything big you can think of');
    expect(bill(done.customer, CAT)).toBe(5300 + 2250 + 2560);
  });
});

suite('guilt and sympathy', () => {
  it('guilt backfires on someone who loved the deceased', () => {
    const res = guilt(createScriptedRng([r(0, 5), f(0.5, 1), f(1, 2), r(2, 3)]), customer({ loved: true, mood: 2, cheapness: 5 }), CAT, 'Seth');
    expect(res.customer.mood).toBeCloseTo(4.5, 5);
    expect(res.customer.cheapness).toBe(5);
  });
  it('guilt works on someone who did not, lowering resistance (clamped at 0)', () => {
    const res = guilt(createScriptedRng([r(0, 5), f(0.2, 1), f(2, 2) - 1e-9, r(0, 4)]), customer({ loved: false, mood: 2, cheapness: 1 }), CAT, 'Seth');
    expect(res.customer.cheapness).toBe(0);
    expect(res.customer.mood).toBeCloseTo(2.2, 5);
  });
  it('sympathy is the mirror image', () => {
    const backfire = sympathy(createScriptedRng([r(0, 5), f(0.5, 1), f(1, 2), r(0, 3)]), customer({ loved: false, mood: 2 }), CAT, 'Seth');
    expect(backfire.customer.mood).toBeCloseTo(2 + 0.9 + 2, 5);
    const works = sympathy(createScriptedRng([r(0, 5), f(0.5, 1), f(1, 2), r(0, 4)]), customer({ loved: true, mood: 2, cheapness: 5 }), CAT, 'Seth');
    expect(works.customer.cheapness).toBeCloseTo(5 - 1.7, 5);
  });
  it('a customer already at mood 10 interrupts and leaves', () => {
    const res = guilt(createScriptedRng([r(0, 4)]), customer({ mood: 10 }), CAT, 'Seth');
    expect(res.kind).toBe('walkout');
    expect(res.text.startsWith('`$You are interrupted!')).toBe(true);
  });
});

suite('finishing the sale', () => {
  it('BP = trunc(total * 0.0064)', () => {
    expect(finishSale(customer({ casket: Casket.Gold, budget: 99999 }), CAT, TERMS).bp).toBe(33); // 5300 → 33.92
    const twentyFive = { ...CAT, casketPrices: [2500, 2600, 5300] as const };
    expect(finishSale(customer({ budget: 99999 }), twentyFive, TERMS).bp).toBe(16); // 2500 → 16.0 exactly
  });
  it('the original single-precision product and double math agree on every bill from $800 to $40,000', () => {
    // So the f32 in finishSale is belt-and-braces at the default rate; it matters only for odd admin rates.
    const k = Math.fround(0.0064);
    for (let t = 800; t <= 40_000; t++) expect(Math.trunc(Math.fround(t * k))).toBe(Math.trunc(t * 0.0064));
  });
  it('bonuses: exact limit +200, within 50 +35, within 100 +25, else none', () => {
    const at = (budget: number) => finishSale(customer({ casket: Casket.Silver, budget }), CAT, TERMS);
    expect(at(2600)).toMatchObject({ bonus: 'perfect', bonusBp: 200, bp: 16 + 200 });
    expect(at(2650)).toMatchObject({ bonus: 'great', bonusBp: 35 });
    expect(at(2651)).toMatchObject({ bonus: 'nice', bonusBp: 25 });
    expect(at(2700)).toMatchObject({ bonus: 'nice', bonusBp: 25 });
    expect(at(2701)).toMatchObject({ bonus: null, bonusBp: 0, bp: 16 });
  });
  it('sale text matches the original', () => {
    const res = finishSale(customer({ casket: Casket.Silver, budget: 2600 }), CAT, TERMS);
    expect(res.text).toContain('Total bill is $2,600.');
    expect(res.text).toContain('`wEXCELLENT! `$For making this funeral cost the max he could pay you receive a `w200`$ BP bonus!');
    expect(res.text).toContain('You earn `w216`$ Bury Points and a Silver sales tag.');
  });
});

suite('invariant: no sale ever exceeds what the customer can pay', () => {
  it('10,000 random negotiations with random actions', () => {
    const rng = createSeededRng(1958);
    const actions = [softSell, hardSell, guilt, sympathy];
    for (let n = 0; n < 10_000; n++) {
      let c = openNegotiation(rng, generateCustomer(rng, CAT), CAT, rng.random(7)).customer;
      for (let step = 0; step < 12; step++) {
        const res = actions[rng.random(4)]!(rng, c, CAT, 'Bot');
        c = res.customer;
        expect(bill(c, CAT)).toBeLessThanOrEqual(c.budget);
        expect(c.cheapness).toBeGreaterThanOrEqual(0);
        if (res.kind === 'walkout') break;
      }
    }
  });
});
