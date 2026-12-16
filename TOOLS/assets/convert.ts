// 26.11.25.3 10:25PM
/**
 * Converts the original Funeral Quest Flash movies into web assets + a manifest.
 *
 *   static movie (one frame, no animated clips) → SVG, transparent stage
 *   animated movie                              → animated WebP (lossy q80, sharp) at 2× scale, original frame rate;
 *                                                 a bare stop() on the main timeline = play once
 *   embedded sounds                             → MP3/WAV files, tagged "fq-only" (license)
 *
 * The UI shell (welcome.swf) is not converted - the client rebuilds it in HTML/CSS.
 * Requires Java and JPEXS FFDec (build-time only; FFDec is never shipped).
 *
 * Usage: npx tsx TOOLS/assets/convert.ts [--source <dist/public dir>] [--out <dir>]
 *                                        [--ffdec <ffdec.jar>] [--only <substring>]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { normalizeAssetPath, type AssetEntry, type AssetManifest, type AssetSound } from '../../SRC/shared/assets.js';
import { readSwfInfo, stripBackground } from './swf.js';

const SKIP = new Set(['welcome.swf']); // UI shell - rebuilt in HTML/CSS
const ANIM_SCALE = 2;
const STAGE = { width: 550, height: 400, background: '#000000' };

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const SOURCE = resolve(arg('--source', 'REFERENCE/FuneralQuest/dist/public'));
const OUT = resolve(arg('--out', 'SRC/assets'));
const FFDEC = resolve(arg('--ffdec', 'BUILD/tools/ffdec-26.4.0/app/ffdec.jar'));
const ONLY = arg('--only', '');
const WORK = resolve('BUILD/tmp/assets');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function ffdec(args: string[]): void {
  execFileSync('java', ['-jar', FFDEC, ...args], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
}

/** Output file stem for an asset key: "flash/ring/ring&hand.swf" → "ring/ring_hand". */
function stem(key: string): string {
  return key.replace(/^flash\//, '').replace(/\.swf$/, '').replace(/[^a-z0-9/_-]/g, '_');
}

function firstFile(dir: string, ext: string): string {
  const f = walk(dir).filter((p) => p.endsWith(ext)).sort((a, b) => {
    const na = Number.parseInt(basename(a), 10), nb = Number.parseInt(basename(b), 10);
    return (Number.isNaN(na) ? 0 : na) - (Number.isNaN(nb) ? 0 : nb);
  });
  if (f.length === 0) throw new Error(`FFDec produced no ${ext} in ${dir}`);
  return f[0]!;
}

/** Drop any full-stage background rectangle FFDec may still emit. */
function cleanSvg(svg: string): string {
  return svg.replace(/<rect fill="#[0-9a-fA-F]{6}" height="400\.0px" width="550\.0px"\/>\s*/g, '');
}

/**
 * Encode PNG frames as an animated WebP. Consecutive identical frames are merged into one
 * longer frame (same timing, smaller file). Lossy q80 was compared against lossless on the
 * desk scene and is visually indistinguishable at display size, at about 1/4.5 of the size.
 * Returns null when every frame is identical (a still image).
 */
async function encodeAnimation(pngs: string[], fps: number, loop: boolean): Promise<Buffer | null> {
  const frameMs = Math.round(1000 / fps);
  const frames: Buffer[] = [];
  const delays: number[] = [];
  let prev = '';
  for (const p of pngs) {
    const buf = readFileSync(p);
    const h = createHash('sha1').update(buf).digest('hex');
    if (h === prev) { delays[delays.length - 1]! += frameMs; continue; }
    prev = h;
    frames.push(buf);
    delays.push(frameMs);
  }
  if (frames.length < 2) return null;
  return sharp(frames, { join: { animated: true } })
    .webp({ quality: 80, alphaQuality: 90, effort: 6, loop: loop ? 0 : 1, delay: delays })
    .toBuffer();
}

async function main(): Promise<void> {
  if (!existsSync(FFDEC)) throw new Error(`FFDec not found at ${FFDEC}`);
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });

  const files = walk(join(SOURCE, 'flash')).filter((p) => p.toLowerCase().endsWith('.swf'));
  const manifest: AssetManifest = {
    generatedBy: 'TOOLS/assets/convert.ts with JPEXS FFDec 26.4.0 and sharp',
    stage: STAGE,
    assets: {},
  };
  const manifestPath = join(OUT, 'manifest.json');
  if (ONLY && existsSync(manifestPath)) Object.assign(manifest.assets, (JSON.parse(readFileSync(manifestPath, 'utf8')) as AssetManifest).assets);

  let n = 0;
  for (const file of files) {
    const rel = relative(SOURCE, file).replace(/\\/g, '/');
    const key = normalizeAssetPath(rel);
    if (SKIP.has(basename(key)) || (ONLY && !key.includes(ONLY.toLowerCase()))) continue;
    n++;
    const original = readFileSync(file);
    const info = readSwfInfo(original);
    const s = stem(key);
    const base: Omit<AssetEntry, 'kind' | 'file'> = {
      width: info.width, height: info.height, sounds: [], source: rel, license: 'proton',
    };

    if (original.length < 100) { // blank.swf: an empty movie used to clear a layer
      manifest.assets[key] = { ...base, kind: 'blank', file: '' };
      console.log(`blank      ${key}`);
      continue;
    }

    const work = join(WORK, s);
    const staged = join(work, 'in.swf');
    mkdirSync(work, { recursive: true });
    writeFileSync(staged, stripBackground(original));

    const exportStatic = (): void => {
      ffdec(['-select', '1', '-format', 'frame:svg', '-export', 'frame', join(work, 'svg'), staged]);
      const out = join(OUT, `${s}.svg`);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, cleanSvg(readFileSync(firstFile(join(work, 'svg'), '.svg'), 'utf8')));
      manifest.assets[key] = { ...base, kind: 'image', file: `${s}.svg` };
    };

    if (!info.animated) {
      exportStatic();
    } else {
      const mainTimeline = info.mainFrames > 1;
      const clipStop = info.longestSpriteId !== null ? info.spriteStopFrames.get(info.longestSpriteId) ?? null : null;
      const frames = mainTimeline ? (info.stopFrame ?? info.mainFrames) : (clipStop ?? info.maxSpriteFrames);
      const loop = mainTimeline ? info.stopFrame === null : clipStop === null;
      const select = mainTimeline ? ['-select', `1-${frames}`] : ['-sublength', String(frames)];
      ffdec(['-zoom', String(ANIM_SCALE), ...select, '-format', 'frame:png', '-export', 'frame', join(work, 'png'), staged]);
      const pngs = walk(join(work, 'png')).filter((p) => p.endsWith('.png'))
        .sort((a, b) => Number.parseInt(basename(a), 10) - Number.parseInt(basename(b), 10));
      const anim = await encodeAnimation(pngs, info.fps, loop);
      if (anim === null) {
        // Clips whose frames never change are really still images: keep them vector.
        exportStatic();
      } else {
        const out = join(OUT, `${s}.webp`);
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, anim);
        manifest.assets[key] = { ...base, kind: 'animation', file: `${s}.webp`, fps: info.fps, frames, loop };
      }
    }

    if (info.soundCount > 0 || info.streamSound) {
      ffdec(['-export', 'sound', join(work, 'sound'), file]);
      const sounds: AssetSound[] = [];
      const dir = join(work, 'sound');
      if (existsSync(dir)) {
        for (const snd of walk(dir).filter((p) => /\.(mp3|wav)$/i.test(p) && statSync(p).size > 1024).sort()) {
          const name = `sounds/${s.replace(/\//g, '_')}_${sounds.length + 1}${snd.slice(snd.lastIndexOf('.')).toLowerCase()}`;
          mkdirSync(join(OUT, 'sounds'), { recursive: true });
          copyFileSync(snd, join(OUT, name));
          sounds.push({ file: name, license: 'fq-only' });
        }
      }
      manifest.assets[key]!.sounds = sounds;
    }
    const e = manifest.assets[key]!;
    console.log(`${e.kind.padEnd(10)} ${key}${e.kind === 'animation' ? ` (${e.frames} frames @ ${e.fps} fps, ${e.loop ? 'loop' : 'once'})` : ''}${e.sounds.length ? ` +${e.sounds.length} sound` : ''}`);
  }

  manifest.assets = Object.fromEntries(Object.entries(manifest.assets).sort(([a], [b]) => a.localeCompare(b)));
  mkdirSync(OUT, { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
  console.log(`\nConverted ${n} movie(s); manifest has ${Object.keys(manifest.assets).length} assets → ${relative(process.cwd(), manifestPath)}`);
}

await main();
