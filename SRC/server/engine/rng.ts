// 26.11.25.2 09:56PM
/**
 * Random-number port with the exact semantics of the original Funeral Quest helpers
 * (REFERENCE/FuneralQuest/source/shared/all.cpp, funeral_util.cpp; see DOCS/GAMEPLAY.MD §0).
 *
 * The generator itself is not the original Mersenne Twister - only the *ranges* matter for
 * fidelity. Tests inject a seeded generator so every formula can be pinned exactly.
 */

export interface Rng {
  /** Integer 0 … n-1. random(0) returns 0 (original CRandom::Random). */
  random(n: number): number;
  /** Integer a … b inclusive; returns a when a === b (original random_range). */
  randomRange(a: number, b: number): number;
  /** Float 0 … x (original frandom: rand()/RAND_MAX * x). */
  frandom(x: number): number;
  /**
   * Original get_random_yes_no(i_luck, f_weight): pulls the chance toward 50 by (1 - weight),
   * then succeeds when random(100) <= chance.
   */
  yesNo(chance: number, weight: number): boolean;
}

/** Source of uniform floats in [0, 1). */
export type UnitSource = () => number;

export function createRng(next: UnitSource): Rng {
  const random = (n: number): number => {
    if (n <= 0) return 0;
    return Math.floor(next() * n);
  };
  return {
    random,
    randomRange(a, b) {
      if (a === b) return a;
      return random(b + 1 - a) + a;
    },
    frandom(x) {
      return next() * x;
    },
    yesNo(chance, weight) {
      // The original computes in 32-bit float: int((50 - L) * (1.0f - f_weight)).
      // Single precision matters: 1.0f - 0.90f = 0.100000024f, so (50-100)*that = -5.0000012
      // truncates to -5, whereas double math gives -4.999… → -4. Math.fround reproduces it.
      const f = Math.fround(1 - Math.fround(weight));
      const adjusted = chance + Math.trunc(Math.fround((50 - chance) * f));
      return random(100) <= adjusted;
    },
  };
}

/** sfc32: small, fast, seedable PRNG. Deterministic for tests and simulations. */
export function seededUnitSource(seed: number): UnitSource {
  let a = 0x9e3779b9 ^ seed;
  let b = 0x243f6a88 ^ (seed * 31);
  let c = 0xb7e15162 ^ (seed * 131);
  let d = 1;
  const nextU32 = (): number => {
    a |= 0; b |= 0; c |= 0; d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 12; i++) nextU32(); // warm up
  return () => nextU32() / 4294967296;
}

export function createSeededRng(seed: number): Rng {
  return createRng(seededUnitSource(seed));
}

/** Production generator (Math.random is fine for game randomness; nothing secret depends on it). */
export function createDefaultRng(): Rng {
  return createRng(Math.random);
}

/**
 * Scripted generator for tests: returns the given unit values in order, then throws.
 * Lets a test force an exact branch (for example "frandom(1) must be below 0.08").
 */
export function createScriptedRng(values: number[]): Rng {
  let i = 0;
  return createRng(() => {
    if (i >= values.length) throw new Error(`ScriptedRng exhausted after ${values.length} draws`);
    const v = values[i++]!;
    if (v < 0 || v >= 1) throw new Error(`ScriptedRng value out of [0,1): ${v}`);
    return v;
  });
}
