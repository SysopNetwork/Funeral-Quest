// 26.11.25.1 09:41PM
import { describe, expect, it } from 'vitest';
import { parseRichText, sanitizePlayerText, stripRichText } from '../../SRC/shared/richtext.js';

describe('parseRichText (original seth_ansi)', () => {
  it('splits color runs; colors persist until the next code', () => {
    expect(parseRichText('`wJune: `$"Please leave now."')).toEqual([
      { t: 'June: ', c: 'w' },
      { t: '"Please leave now."', c: '$' },
    ]);
  });
  it('treats `y as the same yellow as `$', () => {
    expect(parseRichText('`yhi')).toEqual([{ t: 'hi', c: '$' }]);
  });
  it('handles font size `fN as 8 + N*2', () => {
    expect(parseRichText('`f3Big')).toEqual([{ t: 'Big', s: 14 }]);
  });
  it('`= is a literal equals sign; unknown codes are dropped', () => {
    expect(stripRichText('a`=b`%c`ad')).toBe('a=bcd');
  });
  it('a trailing lone backtick is kept as text', () => {
    expect(stripRichText('end`')).toBe('end`');
  });
  it('never produces markup: HTML in the input stays plain text', () => {
    const toks = parseRichText('`4<script>alert(1)</script>');
    expect(toks).toEqual([{ t: '<script>alert(1)</script>', c: '4' }]);
  });
});

describe('sanitizePlayerText', () => {
  it('removes color codes so players cannot inject them', () => {
    expect(sanitizePlayerText('`4red `wwhite')).toBe('4red wwhite');
  });
});
