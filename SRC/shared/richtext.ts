// 26.11.25.1 09:41PM
/**
 * RichText: the original "Seth-ANSI" backtick color codes parsed into safe tokens.
 * Mirrors seth_ansi() in REFERENCE/FuneralQuest/source/funeral_util.cpp.
 *
 * Original semantics kept:
 *  - `X switches the current color; colors persist until the next code (tags were never closed).
 *  - `$ and `y are the same yellow.
 *  - `fN sets font size 8 + N*2 (original Flash point size).
 *  - `a (font face) is a no-op; `= is a literal '='.
 * Changed on purpose: an unknown code is dropped entirely. The original emitted a stray
 * backtick and swallowed the next character, which was never intended output.
 *
 * Tokens are plain data. Renderers (web, ANSI terminal, BBS door) must escape `t` themselves.
 */

export type ColorCode =
  | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '0'
  | '!' | '@' | '#' | '$' | 'w' | '^';

export interface RichToken {
  /** Text, raw (never HTML). */
  t: string;
  /** Color code in effect, if any. 'y' is normalized to '$'. */
  c?: ColorCode;
  /** Font size in effect, if changed with `fN. */
  s?: number;
}

export type RichText = RichToken[];

/** Original Flash colors (funeral_util.cpp). Clients may theme these, but defaults match. */
export const COLOR_HEX: Record<ColorCode, string> = {
  '1': '#0000A8', '2': '#007000', '3': '#008080', '4': '#FF0000',
  '5': '#CC66CC', '6': '#A85400', '7': '#808080', '8': '#505050',
  '9': '#5454FC', '0': '#00B000', '!': '#00A0A0', '@': '#FC5454',
  '#': '#FC54FC', '$': '#FFFF33', 'w': '#FFFFFF', '^': '#000000',
};

const COLOR_CODES = new Set<string>(Object.keys(COLOR_HEX));

export function parseRichText(input: string): RichText {
  const out: RichText = [];
  let color: ColorCode | undefined;
  let size: number | undefined;
  let buf = '';

  const flush = (): void => {
    if (buf.length === 0) return;
    const tok: RichToken = { t: buf };
    if (color !== undefined) tok.c = color;
    if (size !== undefined) tok.s = size;
    out.push(tok);
    buf = '';
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch !== '`' || i + 1 >= input.length) {
      buf += ch;
      continue;
    }
    const code = input[++i]!;
    if (code === '=') {
      buf += '=';
    } else if (code === 'y' || COLOR_CODES.has(code)) {
      flush();
      color = (code === 'y' ? '$' : code) as ColorCode;
    } else if (code === 'f') {
      if (i + 1 < input.length) {
        const n = Number.parseInt(input[++i]!, 10);
        flush();
        size = 8 + (Number.isNaN(n) ? 0 : n) * 2;
      }
    }
    // 'a' and unknown codes: dropped.
  }
  flush();
  return out;
}

/** Plain text with all codes removed (original StripSethAnsi). */
export function stripRichText(input: string): string {
  return parseRichText(input).map((t) => t.t).join('');
}

/**
 * Remove backtick codes from player-entered text before it is stored, so players cannot
 * inject colors into announcements/chat (the original stripped '`' from announcements).
 */
export function sanitizePlayerText(input: string): string {
  return input.replace(/`/g, '');
}
