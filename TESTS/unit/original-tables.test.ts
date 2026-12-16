// 26.11.25.1 09:41PM
// Parses the REAL original text tables from the read-only reference clone.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeTableFile, EVENT_DEFAULT_PICTURE, parseBracketed, parseNumberedStrings, parseRisks,
  parseSellItems, parseSwearWords,
} from '../../SRC/database/seed/original-tables.js';

const DIST = join(process.cwd(), 'REFERENCE/FuneralQuest/dist');
const haveRef = existsSync(join(DIST, 'events.txt'));
const read = (f: string): string => decodeTableFile(readFileSync(join(DIST, f)));

describe('format semantics (synthetic input)', () => {
  it('sell items inherit fields from the previous record, like the original reused buffer', () => {
    const items = parseSellItems('reference|a\nname|Urn\nprice|100\nadd_item|\nname|Vase\nadd_item|\n');
    expect(items).toEqual([
      { article: 'a', name: 'Urn', price: 100 },
      { article: 'a', name: 'Vase', price: 100 },
    ]);
  });
  it('comment lines are ignored only because they match no command', () => {
    const e = parseBracketed('// range|1|2\nrange|0|10\n//start_entry\nstart_entry\nmessage|Hi\\nthere\n', EVENT_DEFAULT_PICTURE);
    expect(e).toHaveLength(1);
    expect(e[0]!.message).toBe('Hi\nthere');
    expect(e[0]!.picture).toBe(EVENT_DEFAULT_PICTURE);
  });
  it('entries before any range are unreachable and skipped', () => {
    expect(parseBracketed('start_entry\nmessage|x\n', '')).toHaveLength(0);
  });
  it('fields are not trimmed (atoi semantics on numbers)', () => {
    expect(parseSellItems('name| Spaced \nprice|12abc\nadd_item|\n')[0]).toMatchObject({ name: ' Spaced ', price: 12 });
  });
});

describe.skipIf(!haveRef)('original tables', () => {
  it('soft_sell.txt starts with the Floral Arrangement at $150', () => {
    const items = parseSellItems(read('soft_sell.txt'));
    expect(items[0]).toEqual({ article: 'a', name: 'Floral Arrangement', price: 150 });
    expect(items.every((i) => i.price > 0 && i.name.length > 0)).toBe(true);
  });
  it('hard_sell.txt keeps its significant order', () => {
    const items = parseSellItems(read('hard_sell.txt'));
    expect(items[0]).toEqual({ article: 'a', name: 'Forest Lawn Premier Double Plot', price: 2250 });
    expect(items[1]!.name).toBe('Giant Headstone');
  });
  it('risks.txt: the ruby-ring risk parses completely', () => {
    const risks = parseRisks(read('risks.txt'));
    expect(risks.length).toBeGreaterThan(0);
    expect(risks[0]!.startMessage).toContain('giant ruby ring');
    expect(risks[0]!.acceptLabel).toBe('Give ring');
    expect(risks[0]!.riskLabel).toBe('Lie');
    for (const r of risks) {
      expect(r.successMessage.length).toBeGreaterThan(0);
      expect(r.failMessage.length).toBeGreaterThan(0);
    }
  });
  it('events, news blurbs, fortunes and no-customer texts all parse', () => {
    expect(parseBracketed(read('events.txt'), EVENT_DEFAULT_PICTURE).length).toBeGreaterThan(5);
    const news = parseBracketed(read('news_blurbs.txt'), '');
    expect(news[0]!.title).toBe('DEATH WITH DIGNITY');
    expect(news.some((n) => n.giveRandom.length > 0 && n.bp[1] > 0)).toBe(true);
    expect(parseBracketed(read('yangs.txt'), '').length).toBeGreaterThan(5);
    expect(parseBracketed(read('yangs_nice.txt'), '').length).toBeGreaterThan(0);
    expect(parseBracketed(read('no_customers.txt'), '')[0]!.message).toBe('Time passes slowly.  Your door remains unshadowed.');
  });
  it('ratings and karma tables index 1-100', () => {
    const ratings = parseNumberedStrings(read('ratings.txt'));
    expect(ratings.get(1)).toBe('You are running the crappiest parlor in the city!');
    expect([...ratings.keys()].every((k) => k >= 1 && k <= 100)).toBe(true);
    expect(parseNumberedStrings(read('karma.txt')).get(2)).toBe('Satan Himself');
  });
  it('swear filter list', () => {
    expect(parseSwearWords(read('swear_words.txt'))).toContainEqual({ bad: 'shit', good: 'shoot' });
  });
});
