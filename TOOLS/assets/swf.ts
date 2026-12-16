// 26.11.25.3 10:25PM
/**
 * Minimal SWF reader for the asset converter: header, frame rate, timeline frame counts,
 * nested sprite lengths, sounds, and simple stop() actions; plus a background-stripping writer.
 * Supports uncompressed (FWS) and zlib (CWS) movies - all original Funeral Quest art is Flash 5 FWS.
 */
import { inflateSync } from 'node:zlib';

export interface SwfInfo {
  version: number;
  width: number;
  height: number;
  fps: number;
  mainFrames: number;
  /** Frame counts of nested sprites (movie clips), by character id. */
  sprites: Map<number, number>;
  maxSpriteFrames: number;
  /** Event sounds (DefineSound) plus streaming sound. */
  soundCount: number;
  streamSound: boolean;
  /** 1-based main-timeline frame holding a bare stop() action, if any (first one wins). */
  stopFrame: number | null;
  /** Same, per nested sprite (by character id) - e.g. a clip that plays once then holds. */
  spriteStopFrames: Map<number, number>;
  /** Character id of the longest nested sprite (the one that defines the animation length). */
  longestSpriteId: number | null;
  animated: boolean;
}

const TAG_END = 0, TAG_SHOW_FRAME = 1, TAG_DO_ACTION = 12, TAG_DEFINE_SOUND = 14,
  TAG_SOUND_STREAM_HEAD = 18, TAG_SET_BACKGROUND_COLOR = 9, TAG_DEFINE_SPRITE = 39, TAG_SOUND_STREAM_HEAD2 = 45;
const ACTION_STOP = 0x07;

interface Tag { code: number; start: number; dataStart: number; end: number }

function body(swf: Uint8Array): { version: number; data: Buffer } {
  const sig = Buffer.from(swf.subarray(0, 3)).toString('latin1');
  const version = swf[3]!;
  if (sig === 'FWS') return { version, data: Buffer.from(swf.subarray(8)) };
  if (sig === 'CWS') return { version, data: inflateSync(swf.subarray(8)) };
  throw new Error(`Unsupported SWF signature "${sig}"`);
}

/** Parses the stage RECT; returns [xmin, xmax, ymin, ymax] in twips and the next offset. */
function readRect(data: Buffer, pos: number): [number[], number] {
  const nbits = data[pos]! >> 3;
  const totalBits = 5 + nbits * 4;
  const nbytes = Math.ceil(totalBits / 8);
  let bits = 0n;
  for (let i = 0; i < nbytes; i++) bits = (bits << 8n) | BigInt(data[pos + i]!);
  let shift = BigInt(nbytes * 8 - 5);
  const vals: number[] = [];
  for (let i = 0; i < 4; i++) {
    shift -= BigInt(nbits);
    let v = Number((bits >> shift) & ((1n << BigInt(nbits)) - 1n));
    if (nbits && v & (1 << (nbits - 1))) v -= 1 << nbits;
    vals.push(v);
  }
  return [vals, pos + nbytes];
}

function* tags(data: Buffer, pos: number, end: number): Generator<Tag> {
  while (pos + 2 <= end) {
    const start = pos;
    const codeLen = data.readUInt16LE(pos);
    pos += 2;
    const code = codeLen >> 6;
    let length = codeLen & 0x3f;
    if (length === 0x3f) { length = data.readUInt32LE(pos); pos += 4; }
    yield { code, start, dataStart: pos, end: pos + length };
    if (code === TAG_END) return;
    pos += length;
  }
}

function headerEnd(data: Buffer): { rect: number[]; fps: number; pos: number } {
  const [rect, p] = readRect(data, 0);
  const fps = data[p + 1]! + data[p]! / 256;
  return { rect, fps, pos: p + 4 };
}

/** A DoAction whose action list is exactly [ActionStop, ActionEnd]. */
function isBareStop(data: Buffer, t: Tag): boolean {
  return t.end - t.dataStart === 2 && data[t.dataStart] === ACTION_STOP && data[t.dataStart + 1] === 0;
}

export function readSwfInfo(swf: Uint8Array): SwfInfo {
  const { version, data } = body(swf);
  const { rect, fps, pos } = headerEnd(data);
  const info: SwfInfo = {
    version, width: (rect[1]! - rect[0]!) / 20, height: (rect[3]! - rect[2]!) / 20, fps,
    mainFrames: 0, sprites: new Map(), maxSpriteFrames: 0, soundCount: 0, streamSound: false,
    stopFrame: null, spriteStopFrames: new Map(), longestSpriteId: null, animated: false,
  };
  for (const t of tags(data, pos, data.length)) {
    switch (t.code) {
      case TAG_SHOW_FRAME: info.mainFrames++; break;
      case TAG_DEFINE_SOUND: info.soundCount++; break;
      case TAG_SOUND_STREAM_HEAD: case TAG_SOUND_STREAM_HEAD2: info.streamSound = true; break;
      case TAG_DO_ACTION:
        if (info.stopFrame === null && isBareStop(data, t)) info.stopFrame = info.mainFrames + 1;
        break;
      case TAG_DEFINE_SPRITE: {
        const id = data.readUInt16LE(t.dataStart);
        const frames = data.readUInt16LE(t.dataStart + 2);
        info.sprites.set(id, frames);
        if (frames > info.maxSpriteFrames) { info.maxSpriteFrames = frames; info.longestSpriteId = id; }
        let frame = 0;
        for (const inner of tags(data, t.dataStart + 4, t.end)) {
          if (inner.code === TAG_SHOW_FRAME) frame++;
          else if (inner.code === TAG_DO_ACTION && !info.spriteStopFrames.has(id) && isBareStop(data, inner)) {
            info.spriteStopFrames.set(id, frame + 1);
          }
        }
        break;
      }
    }
  }
  info.animated = info.mainFrames > 1 || info.maxSpriteFrames > 1;
  return info;
}

/**
 * Copy of the movie without SetBackgroundColor, so exporters render a transparent stage.
 * Matches the original client: a movie loaded into another never paints its own stage color.
 */
export function stripBackground(swf: Uint8Array): Buffer {
  const { version, data } = body(swf);
  const { pos } = headerEnd(data);
  const parts: Buffer[] = [data.subarray(0, pos)];
  for (const t of tags(data, pos, data.length)) {
    if (t.code !== TAG_SET_BACKGROUND_COLOR) parts.push(data.subarray(t.start, t.end));
  }
  const newBody = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.write('FWS', 0, 'latin1');
  header[3] = version;
  header.writeUInt32LE(newBody.length + 8, 4);
  return Buffer.concat([header, newBody]);
}
