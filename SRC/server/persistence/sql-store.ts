// 26.11.26.1 12:04AM
/** MariaDB implementation of the engine Store and the SessionStore (schema: migration 0001). */
import { type Kysely, sql, type Transaction } from 'kysely';
import type { Database } from '../../database/db.js';
import { defaultSettings } from '../../shared/settings.js';
import type { RankingRow } from '../../shared/protocol.js';
import type { Content, Encounter, GameState, NewPlayer, Player, QueuedItem, Settings } from '../engine/model.js';
import type { GameStore, SessionRecord, SessionStore, Store } from '../engine/store.js';

type Db = Kysely<Database> | Transaction<Database>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export function toPlayer(r: Row): Player {
  return {
    id: Number(r.id), logonName: r.logon_name, passwordHash: r.password_hash, displayName: r.display_name,
    parlorName: r.parlor_name, email: r.email, isMale: Boolean(r.is_male), status: r.status,
    turns: r.turns, bpTotal: r.bp_total, bpToday: r.bp_today, luck: r.luck,
    tags: { wood: r.tags_wood, silver: r.tags_silver, gold: r.tags_gold },
    plots: r.plots, psych: r.psych, strength: r.strength, hp: r.hp, hpMax: r.hp_max, vehicleId: r.vehicle_id,
    visitsToday: r.visits_today, yangsSentToday: r.yangs_sent_today, tagsReceivedToday: r.tags_received_today,
    policeProtected: Boolean(r.police_protected), kickedOutOfYangs: Boolean(r.kicked_out_of_yangs),
    skipIpCheck: Boolean(r.skip_ip_check), lastGameDay: r.last_game_day, money: r.money, karma: r.karma, rating: r.rating,
  };
}

export function fromPlayer(p: NewPlayer): Row {
  return {
    logon_name: p.logonName, password_hash: p.passwordHash, display_name: p.displayName, parlor_name: p.parlorName,
    email: p.email, is_male: p.isMale, status: p.status, turns: p.turns, bp_total: p.bpTotal, bp_today: p.bpToday,
    luck: p.luck, tags_wood: p.tags.wood, tags_silver: p.tags.silver, tags_gold: p.tags.gold, plots: p.plots,
    psych: p.psych, strength: p.strength, hp: p.hp, hp_max: p.hpMax, vehicle_id: p.vehicleId,
    visits_today: p.visitsToday, yangs_sent_today: p.yangsSentToday, tags_received_today: p.tagsReceivedToday,
    police_protected: p.policeProtected, kicked_out_of_yangs: p.kickedOutOfYangs, skip_ip_check: p.skipIpCheck,
    last_game_day: p.lastGameDay, money: p.money, karma: p.karma, rating: p.rating,
  };
}

/** JSON columns arrive as text (db.ts jsonStrings) and are parsed here, once. */
const json = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v);

class SqlGameStore implements GameStore {
  constructor(private readonly db: Db) {}

  async getPlayer(id: number, lock = false): Promise<Player | null> {
    let q = this.db.selectFrom('players').selectAll().where('id', '=', id);
    if (lock) q = q.forUpdate();
    const r = await q.executeTakeFirst();
    return r ? toPlayer(r) : null;
  }
  async findPlayerByLogon(n: string): Promise<Player | null> {
    const r = await this.db.selectFrom('players').selectAll().where('logon_name', '=', n).executeTakeFirst();
    return r ? toPlayer(r) : null;
  }
  async findPlayerByDisplayName(n: string): Promise<Player | null> {
    const r = await this.db.selectFrom('players').selectAll().where('display_name', '=', n).executeTakeFirst();
    return r ? toPlayer(r) : null;
  }
  async createPlayer(p: NewPlayer): Promise<Player> {
    const res = await this.db.insertInto('players').values(fromPlayer(p)).executeTakeFirstOrThrow();
    return (await this.getPlayer(Number(res.insertId)))!;
  }
  async savePlayer(p: Player): Promise<void> {
    await this.db.updateTable('players').set(fromPlayer(p)).where('id', '=', p.id).execute();
  }
  async countActivePlayers(): Promise<number> {
    const r = await this.db.selectFrom('players').select(sql<number>`COUNT(*)`.as('n')).where('status', '=', 'active').executeTakeFirstOrThrow();
    return Number(r.n);
  }
  async searchPlayers(query: string, limit: number): Promise<Array<Pick<Player, 'id' | 'displayName' | 'parlorName'>>> {
    const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await this.db.selectFrom('players').select(['id', 'display_name', 'parlor_name'])
      .where('status', '=', 'active').where('display_name', 'like', pattern).orderBy('display_name').limit(limit).execute();
    return rows.map((r) => ({ id: Number(r.id), displayName: r.display_name, parlorName: r.parlor_name }));
  }
  async activePlayerIds(): Promise<number[]> {
    return (await this.db.selectFrom('players').select('id').where('status', '=', 'active').orderBy('id').execute()).map((r) => Number(r.id));
  }
  async isOnline(playerId: number): Promise<boolean> {
    const r = await this.db.selectFrom('sessions').select('player_id').where('player_id', '=', playerId)
      .where('expires_at', '>', sql<Date>`UTC_TIMESTAMP(3)`).limit(1).executeTakeFirst();
    return r !== undefined;
  }
  async onlineCount(): Promise<number> {
    const r = await this.db.selectFrom('sessions').select(sql<number>`COUNT(DISTINCT player_id)`.as('n'))
      .where('expires_at', '>', sql<Date>`UTC_TIMESTAMP(3)`).executeTakeFirstOrThrow();
    return Number(r.n);
  }
  async activePlayersFromIpToday(ip: string, gameDay: number): Promise<number[]> {
    const rows = await this.db.selectFrom('players').select('id')
      .where('status', '=', 'active').where('skip_ip_check', '=', false).where('last_game_day', '=', gameDay)
      .where((eb) => eb.or([eb('last_ip', '=', sql`INET6_ATON(${ip})`), eb('prev_ip', '=', sql`INET6_ATON(${ip})`)]))
      .execute();
    return rows.map((r) => Number(r.id));
  }
  async recordLogonIp(playerId: number, ip: string): Promise<void> {
    await this.db.updateTable('players')
      .set({ prev_ip: sql`last_ip`, last_ip: sql`INET6_ATON(${ip})`, last_logon_at: sql`UTC_TIMESTAMP(3)` })
      .where('id', '=', playerId).execute();
  }

  async getCustom(playerId: number, slot: number): Promise<number> {
    const r = await this.db.selectFrom('player_custom').select('value').where('player_id', '=', playerId).where('slot', '=', slot).executeTakeFirst();
    return r ? Number(r.value) : 0;
  }
  async setCustom(playerId: number, slot: number, value: number): Promise<void> {
    await sql`INSERT INTO player_custom (player_id, slot, value) VALUES (${playerId}, ${slot}, ${value})
      ON DUPLICATE KEY UPDATE value = VALUES(value)`.execute(this.db);
  }

  async getEncounter(playerId: number): Promise<Encounter | null> {
    const r = await this.db.selectFrom('encounters').selectAll().where('player_id', '=', playerId).executeTakeFirst();
    if (!r) return null;
    const state = json(r.state) as Pick<Encounter, 'screen' | 'data' | 'scene'>;
    return { ...state, offers: json(r.offered_actions) as Encounter['offers'], lockedTargetId: r.locked_target_id === null ? null : Number(r.locked_target_id) };
  }
  async saveEncounter(playerId: number, e: Encounter | null): Promise<void> {
    if (!e) {
      await this.db.deleteFrom('encounters').where('player_id', '=', playerId).execute();
      return;
    }
    const row = {
      kind: e.screen, state: JSON.stringify({ screen: e.screen, data: e.data, scene: e.scene }),
      offered_actions: JSON.stringify(e.offers), locked_target_id: e.lockedTargetId,
    };
    await sql`INSERT INTO encounters (player_id, kind, state, offered_actions, locked_target_id)
      VALUES (${playerId}, ${row.kind}, ${row.state}, ${row.offered_actions}, ${row.locked_target_id})
      ON DUPLICATE KEY UPDATE kind = VALUES(kind), state = VALUES(state), offered_actions = VALUES(offered_actions),
        locked_target_id = VALUES(locked_target_id)`.execute(this.db);
  }
  async whoLocked(targetId: number): Promise<number | null> {
    const r = await this.db.selectFrom('encounters').select('player_id').where('locked_target_id', '=', targetId).executeTakeFirst();
    return r ? Number(r.player_id) : null;
  }

  async enqueue(playerId: number, items: Parameters<GameStore['enqueue']>[1], importance: 'normal' | 'high', expiresGameDay: number | null = null): Promise<void> {
    if (items.length === 0) return;
    if (importance === 'normal' && !(await this.isOnline(playerId))) return; // original: normal packets are not kept for offline players
    await this.db.insertInto('message_queue').values(items.map((item) => ({
      player_id: playerId, type: item.type, importance, payload: JSON.stringify(item), expires_game_day: expiresGameDay,
    }))).execute();
  }
  async pendingQueue(playerId: number): Promise<QueuedItem[]> {
    const rows = await this.db.selectFrom('message_queue').select(['id', 'payload', 'expires_game_day'])
      .where('player_id', '=', playerId).where('delivered_at', 'is', null).orderBy('id').execute();
    return rows.map((r) => ({ id: Number(r.id), item: json(r.payload) as QueuedItem['item'], expiresGameDay: r.expires_game_day === null ? null : Number(r.expires_game_day) }));
  }
  async markDelivered(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.updateTable('message_queue').set({ delivered_at: sql`UTC_TIMESTAMP(3)` }).where('id', 'in', ids).execute();
  }

  async addNews(gameDay: number, section: 'front' | 'crime', body: string, authorId: number | null = null): Promise<void> {
    await this.db.insertInto('news_items').values({ game_day: gameDay, section, body, author_player_id: authorId }).execute();
  }
  async news(gameDay: number, section: 'front' | 'crime'): Promise<string[]> {
    return (await this.db.selectFrom('news_items').select('body').where('game_day', '=', gameDay).where('section', '=', section).orderBy('id').execute()).map((r) => r.body as string);
  }

  async gameState(): Promise<GameState> {
    const r = await this.db.selectFrom('game_state').selectAll().where('id', '=', 1).executeTakeFirstOrThrow();
    return {
      gameAge: r.game_age, lastMaintAt: r.last_maint_at ?? null,
      topYesterday: r.top_yesterday_name ? { name: r.top_yesterday_name, parlor: r.top_yesterday_parlor, bp: r.top_yesterday_bp } : null,
    };
  }
  async lockGameState(): Promise<GameState> {
    await this.db.selectFrom('game_state').select('id').where('id', '=', 1).forUpdate().execute();
    return this.gameState();
  }
  async setTopYesterday(top: GameState['topYesterday']): Promise<void> {
    await this.db.updateTable('game_state').set({
      top_yesterday_name: top?.name ?? null, top_yesterday_parlor: top?.parlor ?? null, top_yesterday_bp: top?.bp ?? null,
    }).where('id', '=', 1).execute();
  }
  async topPlayersByTotal(limit: number): Promise<Player[]> {
    return (await this.db.selectFrom('players').selectAll().where('status', '=', 'active').where('bp_total', '>', 0)
      .orderBy('bp_total', 'desc').orderBy('id').limit(limit).execute()).map(toPlayer);
  }
  async playerRank(playerId: number): Promise<{ rank: number; of: number }> {
    const me = await this.getPlayer(playerId);
    const of = await this.countActivePlayers();
    if (!me) return { rank: 0, of };
    const r = await this.db.selectFrom('players').select(sql<number>`COUNT(*)`.as('n')).where('status', '=', 'active')
      .where((eb) => eb.or([eb('bp_total', '>', me.bpTotal), eb.and([eb('bp_total', '=', me.bpTotal), eb('id', '<', me.id)])]))
      .executeTakeFirstOrThrow();
    return { rank: Number(r.n) + 1, of };
  }
  async addDeed(gameDay: number, playerId: number | null, text: string): Promise<void> {
    await this.db.insertInto('deeds').values({ game_day: gameDay, player_id: playerId, text }).execute();
  }
  async addMail(fromId: number, toId: number, body: string): Promise<void> {
    await this.db.insertInto('mail').values({ from_player_id: fromId, to_player_id: toId, body }).execute();
  }
  async addChatLog(playerId: number | null, kind: 'say' | 'me' | 'yell' | 'system' | 'tv', body: string): Promise<void> {
    await this.db.insertInto('chat_log').values({ player_id: playerId, kind, body }).execute();
  }
  async onlinePlayers(): Promise<Array<{ id: number; name: string; location: string; lastSeen: Date }>> {
    const rows = await this.db.selectFrom('sessions as s').innerJoin('players as p', 'p.id', 's.player_id')
      .leftJoin('encounters as e', 'e.player_id', 's.player_id')
      .select(['p.id', 'p.display_name', 's.last_seen_at', 'e.state'])
      .where('s.expires_at', '>', sql<Date>`UTC_TIMESTAMP(3)`).orderBy('p.display_name').execute();
    return rows.map((r) => {
      let location = 'At Home';
      try { location = (json(r.state) as { scene?: { location?: string } } | null)?.scene?.location ?? location; } catch { /* keep default */ }
      return { id: Number(r.id), name: r.display_name, location, lastSeen: r.last_seen_at };
    });
  }
  async rankings(includeProtected: boolean): Promise<RankingRow[]> {
    let q = this.db.selectFrom('players as p').select(['p.id', 'p.display_name', 'p.is_male', 'p.parlor_name', 'p.bp_total', 'p.police_protected',
      sql<number>`EXISTS (SELECT 1 FROM sessions s WHERE s.player_id = p.id AND s.expires_at > UTC_TIMESTAMP(3))`.as('online')])
      .where('p.status', '=', 'active');
    if (!includeProtected) q = q.where('p.police_protected', '=', false);
    const rows = await q.orderBy('p.bp_total', 'desc').orderBy('p.id').execute();
    return rows.map((r, i) => ({
      rank: i + 1, name: r.display_name, sex: r.is_male ? 'M' : 'F', parlor: r.parlor_name, bp: r.bp_total,
      status: Number(r.online) ? 'on now' : r.police_protected ? 'Protected' : '',
    }));
  }
  async deeds(): Promise<string[]> {
    return (await this.db.selectFrom('deeds').select('text').orderBy('id').execute()).map((r) => r.text as string);
  }
  async resetWorld(): Promise<void> {
    for (const t of ['message_queue', 'mail', 'news_items', 'chat_log', 'encounters', 'sessions', 'player_custom']) {
      await sql.raw(`DELETE FROM ${t}`).execute(this.db);
    }
    await this.db.deleteFrom('players').execute();
    await this.db.updateTable('game_state').set({ game_age: 0, top_yesterday_player_id: null, top_yesterday_name: null, top_yesterday_parlor: null, top_yesterday_bp: null })
      .where('id', '=', 1).execute();
  }

  async setGameAge(age: number, lastMaintAt: Date): Promise<void> {
    await this.db.updateTable('game_state').set({ game_age: age, last_maint_at: lastMaintAt }).where('id', '=', 1).execute();
  }
  async topSellerToday(gameDay: number): Promise<Player | null> {
    const r = await this.db.selectFrom('players').selectAll().where('status', '=', 'active').where('last_game_day', '=', gameDay)
      .where('bp_today', '>', 0).orderBy('bp_today', 'desc').orderBy('id').limit(1).executeTakeFirst();
    return r ? toPlayer(r) : null;
  }

  async settings(): Promise<Settings> {
    const out = defaultSettings();
    for (const r of await this.db.selectFrom('settings').select(['key', 'value']).execute()) out[r.key as string] = json(r.value) as Settings[string];
    return out;
  }

  get content(): Content {
    const db = this.db;
    return {
      events: async () => (await db.selectFrom('content_events').selectAll().where('enabled', '=', true).orderBy('id').execute()).map((r) => ({
        bpMin: r.bp_min, bpMax: r.bp_max, message: r.message, picture: r.picture ?? 'flash/places/embalming-room.swf',
        bp: [r.bp_lo, r.bp_hi] as [number, number], luck: [r.luck_lo, r.luck_hi] as [number, number], turns: [r.turns_lo, r.turns_hi] as [number, number],
      })),
      risks: async () => (await db.selectFrom('content_risks').selectAll().where('enabled', '=', true).orderBy('id').execute()).map((r) => ({
        startMessage: r.start_message, startPicture: r.start_picture, startBackground: r.start_background,
        acceptLabel: r.accept_label, riskLabel: r.risk_label,
        acceptMessage: r.accept_message, acceptPicture: r.accept_picture, acceptBackground: r.accept_background,
        successMessage: r.success_message, successPicture: r.success_picture, successBackground: r.success_background,
        failMessage: r.fail_message, failPicture: r.fail_picture, failBackground: r.fail_background,
      })),
      softSell: async () => (await db.selectFrom('content_soft_sell').select(['article', 'name', 'price']).where('enabled', '=', true).orderBy('id').execute())
        .map((r) => ({ article: r.article, name: r.name, price: r.price })),
      hardSell: async () => (await db.selectFrom('content_hard_sell').select(['article', 'name', 'price']).where('enabled', '=', true).orderBy('sort_order').orderBy('id').execute())
        .map((r) => ({ article: r.article, name: r.name, price: r.price })),
      vehicles: async () => (await db.selectFrom('content_vehicles').selectAll().orderBy('id').execute()).map((r) => ({
        id: r.id, name: r.name, priceGold: r.price_gold, bonusTurns: r.bonus_turns, description: r.description, asset: r.asset_id,
      })),
      swearWords: async () => (await db.selectFrom('content_swear_words').select(['bad', 'good']).execute()).map((r) => ({ bad: r.bad, good: r.good })),
      newsBlurbs: async () => (await db.selectFrom('content_news_blurbs').selectAll().where('enabled', '=', true).orderBy('id').execute()).map((r) => ({
        dayMin: r.day_min, dayMax: r.day_max, title: r.title, message: r.message, giveRandom: r.give_random ?? '', addLog: r.add_log ?? '',
        picture: r.picture ?? 'flash/stuff/money_bag_2.swf',
        bp: [r.bp_lo, r.bp_hi] as [number, number], luck: [r.luck_lo, r.luck_hi] as [number, number], turns: [r.turns_lo, r.turns_hi] as [number, number],
      })),
      fortunes: async () => (await db.selectFrom('content_fortunes').selectAll().where('enabled', '=', true).orderBy('id').execute())
        .map((r) => ({ kind: r.kind, bpMin: r.bp_min, bpMax: r.bp_max, message: r.message })),
      ratings: async () => new Map((await db.selectFrom('content_ratings').select(['rank_pct', 'text']).execute()).map((r) => [Number(r.rank_pct), r.text as string])),
    };
  }
}

export class SqlStore implements Store, SessionStore {
  constructor(private readonly db: Kysely<Database>) {}

  transaction<T>(fn: (s: GameStore) => Promise<T>): Promise<T> {
    return this.db.transaction().execute((trx) => fn(new SqlGameStore(trx)));
  }

  async createSession(idHash: string, playerId: number, expiresAt: Date, ip: string | null, userAgent: string | null): Promise<void> {
    await this.db.insertInto('sessions').values({
      id_hash: idHash, player_id: playerId, expires_at: expiresAt,
      ip: ip ? sql`INET6_ATON(${ip})` : null, user_agent: userAgent ? userAgent.slice(0, 255) : null,
    }).execute();
  }
  async getSession(idHash: string): Promise<SessionRecord | null> {
    const r = await this.db.selectFrom('sessions').select(['id_hash', 'player_id', 'last_seen_at', 'expires_at']).where('id_hash', '=', idHash).executeTakeFirst();
    return r ? { idHash: r.id_hash, playerId: Number(r.player_id), lastSeenAt: r.last_seen_at, expiresAt: r.expires_at } : null;
  }
  async touchSession(idHash: string, lastSeenAt: Date, expiresAt: Date): Promise<void> {
    await this.db.updateTable('sessions').set({ last_seen_at: lastSeenAt, expires_at: expiresAt }).where('id_hash', '=', idHash).execute();
  }
  async deleteSession(idHash: string): Promise<void> {
    await this.db.deleteFrom('sessions').where('id_hash', '=', idHash).execute();
  }
  async deleteSessionsForPlayer(playerId: number): Promise<void> {
    await this.db.deleteFrom('sessions').where('player_id', '=', playerId).execute();
  }
  async expiredSessions(now: Date): Promise<SessionRecord[]> {
    const rows = await this.db.selectFrom('sessions').select(['id_hash', 'player_id', 'last_seen_at', 'expires_at']).where('expires_at', '<=', now).limit(500).execute();
    return rows.map((r) => ({ idHash: r.id_hash, playerId: Number(r.player_id), lastSeenAt: r.last_seen_at, expiresAt: r.expires_at }));
  }
}
