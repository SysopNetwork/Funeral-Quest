// 26.11.25.2 09:56PM
// Pins the original random-helper ranges (DOCS/GAMEPLAY.MD §0, shared/all.cpp).
import { describe, expect, it } from 'vitest';
import { createScriptedRng, createSeededRng } from '../../SRC/server/engine/rng.js';

const ALMOST_ONE = 1 - Number.EPSILON;

describe('random(n): 0 … n-1', () => {
  it('covers both ends and never reaches n', () => {
    const rng = createScriptedRng([0, ALMOST_ONE]);
    expect(rng.random(5)).toBe(0);
    expect(rng.random(5)).toBe(4);
  });
  it('random(0) is 0 and consumes no draw', () => {
    expect(createScriptedRng([]).random(0)).toBe(0);
  });
});

describe('randomRange(a, b): inclusive of both ends', () => {
  it('can return a and b', () => {
    const rng = createScriptedRng([0, ALMOST_ONE]);
    expect(rng.randomRange(4, 10)).toBe(4);
    expect(rng.randomRange(4, 10)).toBe(10);
  });
  it('a === b returns a without drawing', () => {
    expect(createScriptedRng([]).randomRange(7, 7)).toBe(7);
  });
  it('seeded generator stays inside [a, b] and hits every value', () => {
    const rng = createSeededRng(42);
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      const v = rng.randomRange(801, 806);
      expect(v).toBeGreaterThanOrEqual(801);
      expect(v).toBeLessThanOrEqual(806);
      seen.add(v);
    }
    expect(seen.size).toBe(6);
  });
});

describe('yesNo(chance, weight): original get_random_yes_no', () => {
  // chance' = chance + trunc((50 - chance) * (1 - weight)); success when random(100) <= chance'
  it('luck 100 at weight 0.90 succeeds up to a roll of 95', () => {
    expect(createScriptedRng([0.95]).yesNo(100, 0.9)).toBe(true);  // roll 95
    expect(createScriptedRng([0.96]).yesNo(100, 0.9)).toBe(false); // roll 96
  });
  it('luck 1 at weight 0.90 succeeds up to a roll of 5', () => {
    // 1 + trunc(49 * 0.1) = 1 + 4 = 5
    expect(createScriptedRng([0.05]).yesNo(1, 0.9)).toBe(true);
    expect(createScriptedRng([0.06]).yesNo(1, 0.9)).toBe(false);
  });
  it('uses 32-bit float math like the original (double math would give a threshold of 96)', () => {
    // 1.0f - 0.90f = 0.100000024f → (50-100) * 0.100000024 = -5.0000012 → trunc -5 → 95.
    expect(createScriptedRng([0.955]).yesNo(100, 0.9)).toBe(true);
    expect(createScriptedRng([0.965]).yesNo(100, 0.9)).toBe(false);
  });
  it('negative chances (psych formulas) truncate toward zero like C', () => {
    // psych 1: 1*15-65 = -50; -50 + trunc(100 * 0.02) = -48: never succeeds
    expect(createScriptedRng([0]).yesNo(-50, 0.98)).toBe(false);
  });
});

describe('seeded generator', () => {
  it('is deterministic per seed', () => {
    const a = createSeededRng(7), b = createSeededRng(7);
    for (let i = 0; i < 100; i++) expect(a.frandom(10)).toBe(b.frandom(10));
  });
});
