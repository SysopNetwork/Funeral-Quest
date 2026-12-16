// 26.11.25.10 11:23PM
/**
 * Extracts the original interface art the HTML client reuses from welcome.swf (the Flash UI
 * shell): the "Funeral Quest" logo and the Deathville town map. Writes WebP files to
 * SRC/client/public/ui/. Needs Java + FFDec like convert.ts.
 *
 * Usage: npx tsx TOOLS/assets/ui-art.ts
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const FFDEC = resolve('BUILD/tools/ffdec-26.4.0/app/ffdec.jar');
const SHELL = resolve('REFERENCE/FuneralQuest/dist/public/flash/welcome.swf');
const WORK = resolve('BUILD/tmp/ui-art');
const OUT = resolve('SRC/client/public/ui');

rmSync(WORK, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
// Sprite 10 = the logo, sprite 337 = the Deathville map (character ids inside welcome.swf).
execFileSync('java', ['-jar', FFDEC, '-zoom', '2', '-selectid', '337,10', '-format', 'sprite:png', '-export', 'sprite', WORK, SHELL], { stdio: 'pipe' });

// The map, cropped to its wooden frame (2× coordinates).
await sharp(`${WORK}/DefineSprite_337/1.png`).extract({ left: 88, top: 158, width: 898, height: 679 })
  .webp({ quality: 85, effort: 6 }).toFile(`${OUT}/map.webp`);
// The logo: trim the empty stage around it.
await sharp(`${WORK}/DefineSprite_10/1.png`).trim().webp({ quality: 90, alphaQuality: 95, effort: 6 }).toFile(`${OUT}/logo.webp`);
console.log('Wrote', `${OUT}/map.webp`, `${OUT}/logo.webp`);
