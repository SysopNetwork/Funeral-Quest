// 26.11.25.2 09:56PM
/**
 * Seeds a fresh install:
 *  - game_state row (with this server's permanent server_id),
 *  - every setting at its default (only keys not already stored - never overwrites an operator's value),
 *  - content tables from the original text files, only for tables that are still empty.
 *
 * Usage: npm run seed:content [-- --source <dir containing the original dist/ text files>]
 * Default source: REFERENCE/FuneralQuest/dist (the read-only upstream clone).
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Kysely, sql } from 'kysely';
import { loadEnv } from '../../config/env.js';
import { SETTINGS } from '../../shared/settings.js';
import { createDb, type Database } from '../db.js';
import {
  decodeTableFile, EVENT_DEFAULT_PICTURE, NEWS_DEFAULT_PICTURE, ORIGINAL_VEHICLES,
  parseBracketed, parseNumberedStrings, parseRisks, parseSellItems, parseSwearWords,
} from './original-tables.js';

async function readTable(dir: string, name: string): Promise<string> {
  return decodeTableFile(await readFile(join(dir, name)));
}

async function isEmpty(db: Kysely<Database>, table: string): Promise<boolean> {
  const row = await db.selectFrom(table).select(sql<number>`COUNT(*)`.as('n')).executeTakeFirstOrThrow();
  return Number(row.n) === 0;
}

export async function seedAll(db: Kysely<Database>, sourceDir: string, log: (m: string) => void = console.log): Promise<void> {
  // game_state
  if (await isEmpty(db, 'game_state')) {
    await db.insertInto('game_state').values({ id: 1, game_age: 0, server_id: randomUUID() }).execute();
    log('game_state: created');
  }

  // settings: insert defaults for missing keys only
  const existing = new Set((await db.selectFrom('settings').select('key').execute()).map((r) => r.key as string));
  const missing = SETTINGS.filter((s) => !existing.has(s.key));
  if (missing.length > 0) {
    await db.insertInto('settings').values(missing.map((s) => ({ key: s.key, value: JSON.stringify(s.default) }))).execute();
  }
  log(`settings: ${missing.length} default(s) added`);

  const seedIfEmpty = async (table: string, rows: Record<string, unknown>[]): Promise<void> => {
    if (!(await isEmpty(db, table))) { log(`${table}: already has content, skipped`); return; }
    if (rows.length > 0) await db.insertInto(table).values(rows).execute();
    log(`${table}: ${rows.length} row(s)`);
  };

  const events = parseBracketed(await readTable(sourceDir, 'events.txt'), EVENT_DEFAULT_PICTURE);
  await seedIfEmpty('content_events', events.map((e) => ({
    bp_min: e.rangeMin, bp_max: e.rangeMax, message: e.message, picture: e.picture,
    bp_lo: e.bp[0], bp_hi: e.bp[1], luck_lo: e.luck[0], luck_hi: e.luck[1], turns_lo: e.turns[0], turns_hi: e.turns[1],
  })));

  const blurbs = parseBracketed(await readTable(sourceDir, 'news_blurbs.txt'), NEWS_DEFAULT_PICTURE);
  await seedIfEmpty('content_news_blurbs', blurbs.map((e) => ({
    day_min: e.rangeMin, day_max: e.rangeMax, title: e.title, message: e.message,
    give_random: e.giveRandom || null, add_log: e.addLog || null, picture: e.picture,
    bp_lo: e.bp[0], bp_hi: e.bp[1], luck_lo: e.luck[0], luck_hi: e.luck[1], turns_lo: e.turns[0], turns_hi: e.turns[1],
  })));

  const noCustomer = parseBracketed(await readTable(sourceDir, 'no_customers.txt'), EVENT_DEFAULT_PICTURE);
  await seedIfEmpty('content_no_customer', noCustomer.map((e) => ({ bp_min: e.rangeMin, bp_max: e.rangeMax, message: e.message })));

  const cursed = parseBracketed(await readTable(sourceDir, 'yangs.txt'), '');
  const nice = parseBracketed(await readTable(sourceDir, 'yangs_nice.txt'), '');
  await seedIfEmpty('content_fortunes', [
    ...cursed.map((e) => ({ kind: 'cursed', bp_min: e.rangeMin, bp_max: e.rangeMax, message: e.message })),
    ...nice.map((e) => ({ kind: 'nice', bp_min: e.rangeMin, bp_max: e.rangeMax, message: e.message })),
  ]);

  const risks = parseRisks(await readTable(sourceDir, 'risks.txt'));
  await seedIfEmpty('content_risks', risks.map((r) => ({
    start_message: r.startMessage, start_picture: r.startPicture || null, start_background: r.startBackground || null,
    accept_label: r.acceptLabel, risk_label: r.riskLabel,
    accept_message: r.acceptMessage, accept_picture: r.acceptPicture || null, accept_background: r.acceptBackground || null,
    success_message: r.successMessage, success_picture: r.successPicture || null, success_background: r.successBackground || null,
    fail_message: r.failMessage, fail_picture: r.failPicture || null, fail_background: r.failBackground || null,
  })));

  const soft = parseSellItems(await readTable(sourceDir, 'soft_sell.txt'));
  await seedIfEmpty('content_soft_sell', soft.map((s) => ({ article: s.article, name: s.name, price: s.price })));

  const hard = parseSellItems(await readTable(sourceDir, 'hard_sell.txt'));
  await seedIfEmpty('content_hard_sell', hard.map((s, i) => ({ sort_order: (i + 1) * 10, article: s.article, name: s.name, price: s.price })));

  const ratings = parseNumberedStrings(await readTable(sourceDir, 'ratings.txt'));
  await seedIfEmpty('content_ratings', [...ratings].map(([rank_pct, text]) => ({ rank_pct, text })));

  const karma = parseNumberedStrings(await readTable(sourceDir, 'karma.txt'));
  await seedIfEmpty('content_karma', [...karma].map(([level, text]) => ({ level, text })));

  const swears = parseSwearWords(await readTable(sourceDir, 'swear_words.txt'));
  await seedIfEmpty('content_swear_words', swears);

  await seedIfEmpty('content_vehicles', ORIGINAL_VEHICLES.map((v) => ({
    id: v.id, name: v.name, price_gold: v.priceGold, bonus_turns: v.bonusTurns, description: v.description, asset_id: v.asset,
  })));
}

async function main(): Promise<void> {
  const i = process.argv.indexOf('--source');
  const sourceDir = resolve(i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : 'REFERENCE/FuneralQuest/dist');
  const db = createDb(loadEnv().db);
  try {
    await seedAll(db, sourceDir);
  } finally {
    await db.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
