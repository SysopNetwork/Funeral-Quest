// 26.11.25.3 10:25PM
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findAsset, normalizeAssetPath, type AssetManifest } from '../../SRC/shared/assets.js';
import { readSwfInfo, stripBackground } from '../../TOOLS/assets/swf.js';

const FLASH = join(process.cwd(), 'REFERENCE/FuneralQuest/dist/public/flash');
const haveRef = existsSync(FLASH);
const swf = (p: string): Buffer => readFileSync(join(FLASH, p));

describe('normalizeAssetPath / findAsset', () => {
  it('normalizes the inconsistent original references', () => {
    expect(normalizeAssetPath('flash\\places\\bank.swf')).toBe('flash/places/bank.swf');
    expect(normalizeAssetPath('flash\\\\people\\\\churchguy_h.swf')).toBe('flash/people/churchguy_h.swf');
    expect(normalizeAssetPath('flash/ring/ring.swf')).toBe(normalizeAssetPath('flash/Ring/ring.swf'));
    expect(normalizeAssetPath('./flash/wait.swf')).toBe('flash/wait.swf');
  });
  it('finds an asset regardless of case and slashes', () => {
    const m: AssetManifest = {
      generatedBy: 't', stage: { width: 550, height: 400, background: '#000000' },
      assets: { 'flash/ring/ring.swf': { kind: 'image', file: 'ring/ring.svg', width: 550, height: 400, sounds: [], source: 'flash/Ring/ring.swf', license: 'proton' } },
    };
    expect(findAsset(m, 'flash\\Ring\\ring.swf')?.file).toBe('ring/ring.svg');
    expect(findAsset(m, 'flash/missing.swf')).toBeUndefined();
  });
});

describe.skipIf(!haveRef)('readSwfInfo on the original movies', () => {
  it('a static portrait: one frame, no clips', () => {
    const i = readSwfInfo(swf('people/f_adult_2.swf'));
    expect(i).toMatchObject({ width: 550, height: 400, fps: 20, mainFrames: 1, maxSpriteFrames: 0, animated: false });
  });
  it('an animated portrait: the animation lives in a 90-frame clip', () => {
    const i = readSwfInfo(swf('people/m_adult.swf'));
    expect(i.mainFrames).toBe(1);
    expect(i.maxSpriteFrames).toBe(90);
    expect(i.animated).toBe(true);
  });
  it('morning coffee stops on main-timeline frame 28 (plays once)', () => {
    const i = readSwfInfo(swf('morning_coffee.swf'));
    expect(i.mainFrames).toBe(53);
    expect(i.stopFrame).toBe(28);
  });
  it('the wagging-finger mother stops inside her clip, at frame 55', () => {
    const i = readSwfInfo(swf('mother/finger.swf'));
    expect(i.stopFrame).toBeNull();
    expect(i.spriteStopFrames.get(i.longestSpriteId!)).toBe(55);
  });
  it('gotoAndPlay loops are not mistaken for stop()', () => {
    expect(readSwfInfo(swf('stuff/money_bag_2.swf')).stopFrame).toBeNull();
    expect(readSwfInfo(swf('places/desk.swf')).spriteStopFrames.size).toBe(0);
  });
});

describe.skipIf(!haveRef)('stripBackground', () => {
  it('removes only SetBackgroundColor; the movie still parses identically', () => {
    const original = swf('people/m_adult.swf');
    const stripped = stripBackground(original);
    expect(stripped.length).toBe(original.length - 5); // SetBackgroundColor: 2-byte header + RGB
    const a = readSwfInfo(original), b = readSwfInfo(stripped);
    expect({ ...b, sprites: [...b.sprites] }).toEqual({ ...a, sprites: [...a.sprites] });
    expect(stripped.readUInt32LE(4)).toBe(stripped.length); // header file length updated
  });
});
