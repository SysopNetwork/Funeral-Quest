// 26.11.25.9 11:12PM
/**
 * Storage port used by the engine. Two implementations: MariaDB (SRC/server/persistence) and
 * in-memory (TESTS/support). Every engine action runs inside Store.transaction(), so an action
 * either happens completely or not at all; actions touching two players lock both rows.
 */
import type { RankingRow } from '../../shared/protocol.js';
import type { Content, Encounter, GameState, NewPlayer, Player, QueueItem, QueuedItem, Settings } from './model.js';

export interface GameStore {
  /** Load a player; `lock` takes a row lock for the rest of the transaction. */
  getPlayer(id: number, lock?: boolean): Promise<Player | null>;
  findPlayerByLogon(logonName: string): Promise<Player | null>;
  findPlayerByDisplayName(displayName: string): Promise<Player | null>;
  createPlayer(p: NewPlayer): Promise<Player>;
  savePlayer(p: Player): Promise<void>;
  countActivePlayers(): Promise<number>;
  /** Original get_id_from_full_or_partial_handle: case-insensitive partial match on display name. */
  searchPlayers(query: string, limit: number): Promise<Array<Pick<Player, 'id' | 'displayName' | 'parlorName'>>>;
  activePlayerIds(): Promise<number[]>;
  /** Players with a live session. */
  isOnline(playerId: number): Promise<boolean>;
  onlineCount(): Promise<number>;
  /** Active players who already played today from this IP (for the optional one-per-IP rule). */
  activePlayersFromIpToday(ip: string, gameDay: number): Promise<number[]>;
  recordLogonIp(playerId: number, ip: string): Promise<void>;

  getCustom(playerId: number, slot: number): Promise<number>;
  setCustom(playerId: number, slot: number, value: number): Promise<void>;

  getEncounter(playerId: number): Promise<Encounter | null>;
  saveEncounter(playerId: number, e: Encounter | null): Promise<void>;
  /** The player currently holding a lock on `targetId`'s parlor, if any. */
  whoLocked(targetId: number): Promise<number | null>;

  enqueue(playerId: number, items: QueueItem[], importance: 'normal' | 'high', expiresGameDay?: number | null): Promise<void>;
  pendingQueue(playerId: number): Promise<QueuedItem[]>;
  markDelivered(ids: number[]): Promise<void>;

  addNews(gameDay: number, section: 'front' | 'crime', body: string, authorId?: number | null): Promise<void>;
  news(gameDay: number, section: 'front' | 'crime'): Promise<string[]>;

  gameState(): Promise<GameState>;
  /** gameState() with a row lock, so maintenance cannot run twice at once. */
  lockGameState(): Promise<GameState>;
  setTopYesterday(top: GameState['topYesterday']): Promise<void>;
  /** Active players with total BP > 0, best first; ties keep the oldest account first (original strict >). */
  topPlayersByTotal(limit: number): Promise<Player[]>;
  /** 1-based rank by total BP among active players, and the number ranked. */
  playerRank(playerId: number): Promise<{ rank: number; of: number }>;
  addDeed(gameDay: number, playerId: number | null, text: string): Promise<void>;
  addMail(fromId: number, toId: number, body: string): Promise<void>;
  addChatLog(playerId: number | null, kind: 'say' | 'me' | 'yell' | 'system' | 'tv', body: string): Promise<void>;
  /** Logged-on players with where they are and when they last did anything (cafe /all). */
  onlinePlayers(): Promise<Array<{ id: number; name: string; location: string; lastSeen: Date }>>;
  /** Active players by total BP. `includeProtected` false hides police-protected parlors (add_rankings_alive). */
  rankings(includeProtected: boolean): Promise<RankingRow[]>;
  deeds(): Promise<string[]>;
  /** Tournament reset (original reset_game): every player, the news, mail and messages go. */
  resetWorld(): Promise<void>;
  setGameAge(age: number, lastMaintAt: Date): Promise<void>;
  /** Highest bp_today among players who logged on during `gameDay` (original get_top_player_of_the_day). */
  topSellerToday(gameDay: number): Promise<Player | null>;

  settings(): Promise<Settings>;
  content: Content;
}

export interface Store {
  transaction<T>(fn: (s: GameStore) => Promise<T>): Promise<T>;
}

export interface SessionRecord {
  idHash: string;
  playerId: number;
  lastSeenAt: Date;
  expiresAt: Date;
}

export interface SessionStore {
  createSession(idHash: string, playerId: number, expiresAt: Date, ip: string | null, userAgent: string | null): Promise<void>;
  getSession(idHash: string): Promise<SessionRecord | null>;
  touchSession(idHash: string, lastSeenAt: Date, expiresAt: Date): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
  deleteSessionsForPlayer(playerId: number): Promise<void>;
  /** Sessions idle past their expiry, for the sweeper. */
  expiredSessions(now: Date): Promise<SessionRecord[]>;
}
