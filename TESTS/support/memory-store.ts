// 26.11.26.1 12:04AM
/**
 * In-memory Store + SessionStore for engine and API tests. Values are deep-copied on the way in
 * and out (like a database), and a failed transaction rolls back to the state before it began.
 */
import { defaultSettings } from '../../SRC/shared/settings.js';
import type { Content, Encounter, EventEntry, Fortune, GameState, NewPlayer, NewsBlurb, Player, QueueItem, QueuedItem, RiskEntry, Settings, Vehicle } from '../../SRC/server/engine/model.js';
import type { SellItem } from '../../SRC/server/engine/negotiation/customer.js';
import type { GameStore, SessionRecord, SessionStore, Store } from '../../SRC/server/engine/store.js';
import { ORIGINAL_VEHICLES } from '../../SRC/database/seed/original-tables.js';

interface Data {
  players: Map<number, Player>;
  custom: Map<string, number>;
  encounters: Map<number, Encounter>;
  queue: Array<{ id: number; playerId: number; item: QueueItem; importance: string; expiresGameDay: number | null; delivered: boolean }>;
  news: Array<{ id: number; day: number; section: string; body: string }>;
  deeds: string[];
  mail: Array<{ from: number; to: number; body: string }>;
  chat: Array<{ id: number; pid: number | null; kind: string; body: string; at: Date }>;
  ips: Map<number, Array<{ ip: string; day: number }>>;
  sessions: Map<string, SessionRecord>;
  state: GameState;
  settings: Settings;
  nextId: number;
  nextQueueId: number;
  nextRowId: number;
}

export interface MemoryContent {
  events: EventEntry[];
  risks: RiskEntry[];
  softSell: SellItem[];
  hardSell: SellItem[];
  vehicles: Vehicle[];
  swearWords: Array<{ bad: string; good: string }>;
  newsBlurbs: NewsBlurb[];
  fortunes: Fortune[];
  ratings: Map<number, string>;
}

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryStore implements Store, SessionStore {
  data: Data;
  contentData: MemoryContent;

  constructor(content: Partial<MemoryContent> = {}, gameAge = 1) {
    this.data = {
      players: new Map(), custom: new Map(), encounters: new Map(), queue: [], news: [], ips: new Map(),
      deeds: [], mail: [], chat: [], sessions: new Map(), state: { gameAge, lastMaintAt: null, topYesterday: null }, settings: defaultSettings(),
      nextId: 1, nextQueueId: 1, nextRowId: 1,
    };
    this.contentData = {
      events: [], risks: [],
      softSell: [{ article: 'a', name: 'Floral Arrangement', price: 150 }, { article: 'some', name: 'Grief Therapy', price: 300 }],
      hardSell: [{ article: 'a', name: 'Forest Lawn Premier Double Plot', price: 2250 }, { article: 'a', name: 'Giant Headstone', price: 2560 }],
      vehicles: ORIGINAL_VEHICLES.map((v) => ({ id: v.id, name: v.name, priceGold: v.priceGold, bonusTurns: v.bonusTurns, description: v.description, asset: v.asset })),
      swearWords: [{ bad: 'shit', good: 'shoot' }],
      newsBlurbs: [], fortunes: [], ratings: new Map([[1, 'You are running the crappiest parlor in the city!'], [100, 'THE BEST!!!']]),
      ...content,
    };
  }

  /** Online = holds a session (tests add sessions directly). */
  online = new Set<number>();

  async transaction<T>(fn: (s: GameStore) => Promise<T>): Promise<T> {
    const snapshot = clone({ ...this.data, sessions: new Map(this.data.sessions) });
    try {
      return await fn(this.gameStore());
    } catch (e) {
      this.data = snapshot;
      throw e;
    }
  }

  private gameStore(): GameStore {
    const d = (): Data => this.data;
    const content: Content = {
      events: async () => clone(this.contentData.events),
      risks: async () => clone(this.contentData.risks),
      softSell: async () => clone(this.contentData.softSell),
      hardSell: async () => clone(this.contentData.hardSell),
      vehicles: async () => clone(this.contentData.vehicles),
      swearWords: async () => clone(this.contentData.swearWords),
      newsBlurbs: async () => clone(this.contentData.newsBlurbs),
      fortunes: async () => clone(this.contentData.fortunes),
      ratings: async () => new Map(this.contentData.ratings),
    };
    return {
      getPlayer: async (id) => { const p = d().players.get(id); return p ? clone(p) : null; },
      findPlayerByLogon: async (n) => clone([...d().players.values()].find((p) => p.logonName.toLowerCase() === n.toLowerCase()) ?? null),
      findPlayerByDisplayName: async (n) => clone([...d().players.values()].find((p) => p.displayName.toLowerCase() === n.toLowerCase()) ?? null),
      createPlayer: async (p: NewPlayer) => { const full = { ...clone(p), id: d().nextId++ }; d().players.set(full.id, full); return clone(full); },
      savePlayer: async (p) => { d().players.set(p.id, clone(p)); },
      searchPlayers: async (q, limit) => [...d().players.values()].filter((p) => p.status === 'active' && p.displayName.toLowerCase().includes(q.toLowerCase()))
        .slice(0, limit).map((p) => ({ id: p.id, displayName: p.displayName, parlorName: p.parlorName })),
      countActivePlayers: async () => [...d().players.values()].filter((p) => p.status === 'active').length,
      activePlayerIds: async () => [...d().players.values()].filter((p) => p.status === 'active').map((p) => p.id),
      isOnline: async (id) => this.online.has(id),
      onlineCount: async () => this.online.size,
      activePlayersFromIpToday: async (ip, day) => [...d().ips.entries()]
        .filter(([pid, list]) => d().players.get(pid)?.status === 'active' && !d().players.get(pid)?.skipIpCheck && list.some((x) => x.ip === ip && x.day === day))
        .map(([pid]) => pid),
      recordLogonIp: async (pid, ip) => { const l = d().ips.get(pid) ?? []; l.push({ ip, day: d().state.gameAge }); d().ips.set(pid, l); },
      getCustom: async (pid, slot) => d().custom.get(`${pid}:${slot}`) ?? 0,
      setCustom: async (pid, slot, v) => { d().custom.set(`${pid}:${slot}`, v); },
      getEncounter: async (pid) => clone(d().encounters.get(pid) ?? null),
      saveEncounter: async (pid, e) => { if (e) d().encounters.set(pid, clone(e)); else d().encounters.delete(pid); },
      whoLocked: async (target) => [...d().encounters.entries()].find(([, e]) => e.lockedTargetId === target)?.[0] ?? null,
      enqueue: async (pid, items, importance, expires = null) => {
        if (importance === 'normal' && !this.online.has(pid)) return;
        for (const item of items) d().queue.push({ id: d().nextQueueId++, playerId: pid, item: clone(item), importance, expiresGameDay: expires, delivered: false });
      },
      pendingQueue: async (pid): Promise<QueuedItem[]> => d().queue.filter((q) => q.playerId === pid && !q.delivered)
        .map((q) => ({ id: q.id, item: clone(q.item), expiresGameDay: q.expiresGameDay })),
      markDelivered: async (ids) => { for (const q of d().queue) if (ids.includes(q.id)) q.delivered = true; },
      addNews: async (day, section, body) => { d().news.push({ id: d().nextRowId++, day, section, body }); },
      news: async (day, section) => d().news.filter((n) => n.day === day && n.section === section).map((n) => n.body),
      gameState: async () => clone(d().state),
      lockGameState: async () => clone(d().state),
      setTopYesterday: async (t) => { d().state.topYesterday = clone(t); },
      topPlayersByTotal: async (limit) => clone([...d().players.values()].filter((p) => p.status === 'active' && p.bpTotal > 0)
        .sort((a, b) => b.bpTotal - a.bpTotal || a.id - b.id).slice(0, limit)),
      playerRank: async (id) => {
        const list = [...d().players.values()].filter((p) => p.status === 'active').sort((a, b) => b.bpTotal - a.bpTotal || a.id - b.id);
        return { rank: list.findIndex((p) => p.id === id) + 1, of: list.length };
      },
      addDeed: async (_day, _pid, text) => { d().deeds.push(text); },
      addMail: async (from, to, body) => { d().mail.push({ from, to, body }); },
      addChatLog: async (pid, kind, body) => { d().chat.push({ id: d().nextRowId++, pid, kind, body, at: new Date() }); },
      onlinePlayers: async () => [...this.online].map((id) => ({ id, name: d().players.get(id)?.displayName ?? '?', location: d().encounters.get(id)?.scene?.location ?? 'At Home', lastSeen: new Date() })),
      rankings: async (includeProtected) => [...d().players.values()].filter((p) => p.status === 'active' && (includeProtected || !p.policeProtected))
        .sort((a, b) => b.bpTotal - a.bpTotal || a.id - b.id)
        .map((p, i) => ({ rank: i + 1, name: p.displayName, sex: p.isMale ? 'M' as const : 'F' as const, parlor: p.parlorName, bp: p.bpTotal,
          status: this.online.has(p.id) ? 'on now' : p.policeProtected ? 'Protected' : '' })),
      deeds: async () => [...d().deeds],
      resetWorld: async () => {
        d().players.clear(); d().custom.clear(); d().encounters.clear(); d().queue = []; d().news = []; d().ips.clear();
        d().sessions.clear(); this.online.clear(); d().state = { gameAge: 0, lastMaintAt: d().state.lastMaintAt, topYesterday: null };
      },
      setGameAge: async (age, at) => { d().state.gameAge = age; d().state.lastMaintAt = at; },
      topSellerToday: async (day) => {
        let best: Player | null = null;
        for (const p of d().players.values()) if (p.status === 'active' && p.lastGameDay === day && p.bpToday > (best?.bpToday ?? 0)) best = p;
        return clone(best);
      },
      settings: async () => clone(d().settings),
      content,
    };
  }

  // SessionStore
  async createSession(idHash: string, playerId: number, expiresAt: Date): Promise<void> {
    this.data.sessions.set(idHash, { idHash, playerId, lastSeenAt: new Date(), expiresAt });
    this.online.add(playerId);
  }
  async getSession(idHash: string): Promise<SessionRecord | null> { return this.data.sessions.get(idHash) ?? null; }
  async touchSession(idHash: string, lastSeenAt: Date, expiresAt: Date): Promise<void> {
    const s = this.data.sessions.get(idHash);
    if (s) { s.lastSeenAt = lastSeenAt; s.expiresAt = expiresAt; }
  }
  async deleteSession(idHash: string): Promise<void> {
    const s = this.data.sessions.get(idHash);
    this.data.sessions.delete(idHash);
    if (s && ![...this.data.sessions.values()].some((x) => x.playerId === s.playerId)) this.online.delete(s.playerId);
  }
  async deleteSessionsForPlayer(playerId: number): Promise<void> {
    for (const [k, s] of this.data.sessions) if (s.playerId === playerId) this.data.sessions.delete(k);
    this.online.delete(playerId);
  }
  async expiredSessions(now: Date): Promise<SessionRecord[]> {
    return [...this.data.sessions.values()].filter((s) => s.expiresAt <= now);
  }

  /** Test helper: a ready-made active player. */
  addPlayer(over: Partial<Player> = {}): Player {
    const id = this.data.nextId++;
    const p: Player = {
      id, logonName: `player${id}`, passwordHash: 'x', displayName: `Player${id}`, parlorName: `Parlor${id}`, email: 'a@b.c',
      isMale: true, status: 'active', turns: 15, bpTotal: 0, bpToday: 0, luck: 50, tags: { wood: 0, silver: 0, gold: 0 },
      plots: 0, psych: 0, strength: 3, hp: 10, hpMax: 10, vehicleId: 0, visitsToday: 0, yangsSentToday: 0, tagsReceivedToday: 0,
      policeProtected: false, kickedOutOfYangs: false, skipIpCheck: false, lastGameDay: this.data.state.gameAge,
      money: 500, karma: 50, rating: 40, ...over,
    };
    this.data.players.set(id, clone(p));
    return p;
  }

  player(id: number): Player { return clone(this.data.players.get(id)!); }
}
