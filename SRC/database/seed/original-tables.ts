// 26.11.25.1 09:41PM
/**
 * Parsers for the original Funeral Quest text tables (REFERENCE/FuneralQuest/dist/*.txt).
 *
 * Faithful to CTextParse + separate_string (source/shared/CTextParse.cpp, all.cpp):
 *  - Fields are split on '|' with no trimming; the first field is the command word.
 *  - There is NO comment syntax: "//..." and ";..." lines simply never match a command.
 *  - risks / soft_sell / hard_sell build into ONE reused record that is never cleared, so a
 *    record missing a field inherits the previous record's value. Reproduced here.
 *  - events / news_blurbs / fortunes: each start_entry begins a fresh record with the
 *    CEvent defaults (picture embalming-room or money_bag_2, all modifiers 0).
 * Literal "\n" sequences become real newlines (the original converted them at display time).
 */

const unescapeNewlines = (s: string): string => s.replace(/\\n/g, '\n');

function lines(text: string): string[][] {
  return text.replace(/^﻿/, '').split('\n').map((l) => l.replace(/\r$/, '').split('|'));
}

const field = (f: string[], n: number): string => f[n] ?? '';
const intField = (f: string[], n: number): number => {
  const v = Number.parseInt(field(f, n), 10); // atoi semantics: leading number, else 0
  return Number.isNaN(v) ? 0 : v;
};

// ── Bracketed entries: events.txt, news_blurbs.txt, no_customers.txt, yangs*.txt ──

export interface BracketedEntry {
  rangeMin: number;
  rangeMax: number;
  title: string;
  message: string;
  picture: string;
  giveRandom: string;
  addLog: string;
  bp: [number, number];
  luck: [number, number];
  turns: [number, number];
}

export function parseBracketed(text: string, defaultPicture: string): BracketedEntry[] {
  const out: BracketedEntry[] = [];
  let range: [number, number] | null = null;
  let cur: BracketedEntry | null = null;
  for (const f of lines(text)) {
    const cmd = field(f, 0);
    if (cmd === 'range') {
      range = [intField(f, 1), intField(f, 2)];
      cur = null;
    } else if (cmd === 'start_entry') {
      if (!range) continue; // entries outside a range are unreachable in the original
      cur = {
        rangeMin: range[0], rangeMax: range[1], title: '', message: 'No message.',
        picture: defaultPicture, giveRandom: '', addLog: '', bp: [0, 0], luck: [0, 0], turns: [0, 0],
      };
      out.push(cur);
    } else if (cur) {
      switch (cmd) {
        case 'message': cur.message = unescapeNewlines(field(f, 1)); break;
        case 'title': cur.title = field(f, 1); break;
        case 'set_pic': cur.picture = field(f, 1); break;
        case 'give_random': cur.giveRandom = unescapeNewlines(field(f, 1)); break;
        case 'add_log': cur.addLog = unescapeNewlines(field(f, 1)); break;
        case 'mod_bp': cur.bp = [intField(f, 1), intField(f, 2)]; break;
        case 'mod_luck': cur.luck = [intField(f, 1), intField(f, 2)]; break;
        case 'mod_turns': cur.turns = [intField(f, 1), intField(f, 2)]; break;
      }
    }
  }
  return out;
}

export const EVENT_DEFAULT_PICTURE = 'flash/places/embalming-room.swf';
export const NEWS_DEFAULT_PICTURE = 'flash/stuff/money_bag_2.swf';

// ── risks.txt ──

export interface RiskEntry {
  startMessage: string; startPicture: string; startBackground: string;
  acceptLabel: string; riskLabel: string;
  acceptMessage: string; acceptPicture: string; acceptBackground: string;
  successMessage: string; successPicture: string; successBackground: string;
  failMessage: string; failPicture: string; failBackground: string;
}

const RISK_FIELDS: Record<string, keyof RiskEntry> = {
  start_message: 'startMessage', start_url: 'startPicture', start_url_bg: 'startBackground',
  normal: 'acceptLabel', risk: 'riskLabel',
  normal_message: 'acceptMessage', normal_url: 'acceptPicture', normal_url_bg: 'acceptBackground',
  success_message: 'successMessage', success_url: 'successPicture', success_url_bg: 'successBackground',
  fail_message: 'failMessage', fail_url: 'failPicture', fail_url_bg: 'failBackground',
};

export function parseRisks(text: string): RiskEntry[] {
  const out: RiskEntry[] = [];
  const cur = Object.fromEntries(Object.values(RISK_FIELDS).map((k) => [k, ''])) as unknown as RiskEntry;
  for (const f of lines(text)) {
    const cmd = field(f, 0);
    if (cmd === 'add_risk') {
      out.push({ ...cur });
      continue;
    }
    const key = RISK_FIELDS[cmd];
    if (!key) continue;
    let v = field(f, 1);
    if (key.endsWith('Message')) v = unescapeNewlines(v);
    if (key === 'acceptLabel' || key === 'riskLabel') v = v.trim(); // padding was for Flash centering
    cur[key] = v;
  }
  return out;
}

// ── soft_sell.txt / hard_sell.txt ──

export interface SellItem { article: string; name: string; price: number }

export function parseSellItems(text: string): SellItem[] {
  const out: SellItem[] = [];
  const cur: SellItem = { article: '', name: '', price: 0 };
  for (const f of lines(text)) {
    switch (field(f, 0)) {
      case 'reference': cur.article = field(f, 1); break;
      case 'name': cur.name = field(f, 1); break;
      case 'price': cur.price = intField(f, 1); break; // atol
      case 'add_item': out.push({ ...cur }); break;
    }
  }
  return out;
}

// ── ratings.txt / karma.txt: "N|text", N in 1..100 ──

export function parseNumberedStrings(text: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const f of lines(text)) {
    const n = intField(f, 0);
    if (n >= 1 && n <= 100) out.set(n, field(f, 1));
  }
  return out;
}

// ── swear_words.txt: "addword|bad|good" ──

export function parseSwearWords(text: string): Array<{ bad: string; good: string }> {
  return lines(text).filter((f) => field(f, 0) === 'addword').map((f) => ({ bad: field(f, 1), good: field(f, 2) }));
}

// ── ban.txt: "ban|ip-prefix|comment" ──

export function parseBans(text: string): Array<{ prefix: string; comment: string }> {
  return lines(text).filter((f) => field(f, 0) === 'ban').map((f) => ({ prefix: field(f, 1), comment: field(f, 2) }));
}

// ── Vehicles: hard-coded in source/transportation.cpp ──

export const ORIGINAL_VEHICLES = [
  { id: 0, name: 'Bicycle', priceGold: 4, bonusTurns: 0, asset: null,
    description: '(you start with this, you can trade it in for 2)' },
  { id: 1, name: 'Budget Hearse', priceGold: 12, bonusTurns: 2, asset: 'flash/hearse/hearse1.swf',
    description: 'The ever humble Budget Hearse can fulfill all your transportation needs.  Children may laugh and point somewhat, but it sure beats a bike.' },
  { id: 2, name: 'Medalist', priceGold: 30, bonusTurns: 4, asset: 'flash/hearse/hearse2.swf',
    description: 'The new Medalist very simply is the greatest value available today in the funeral profession. Flowing body lines and a graceful roof make this coach a winner.' },
  { id: 3, name: 'Statesman', priceGold: 50, bonusTurns: 7, asset: 'flash/hearse/hearse3.swf',
    description: 'The paradigm of contemporary elegance and styling, the Statesman funeral coach gracefully integrates form and function with dramatic design.' },
  { id: 4, name: 'Crown Sovereign', priceGold: 80, bonusTurns: 10, asset: 'flash/hearse/hearse4.swf',
    description: 'Beautifully proportioned, this new funeral coach reflects the prestige and styling of lasting beauty, an investment in your business future that is as distinguished and distinctive as the service you provide.' },
] as const;

/** Read a table file the way the original did (ANSI text; UTF-16 if it carries a BOM). */
export function decodeTableFile(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  return new TextDecoder('windows-1252').decode(bytes);
}
