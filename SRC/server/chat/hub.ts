// 26.11.25.9 11:12PM
/**
 * WebSocket push hub: who is connected, who is in the Pale Horse Cafe, and delivery of the
 * original's broadcasts, cafe chat and TV. One process holds all sockets (ARCHITECTURE §3.1).
 */
import type { RichText } from '../../shared/richtext.js';
import { parseRichText } from '../../shared/richtext.js';
import type { GameEvents } from '../engine/events.js';

export type PushMessage =
  | { type: 'broadcast'; text: RichText }
  | { type: 'chat'; text: RichText }
  | { type: 'notice'; text: RichText }
  | { type: 'reconnect' };

/** The part of a socket the hub needs (ws.WebSocket fits). */
export interface PushSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  readonly readyState: number;
}
const OPEN = 1;

export class Hub implements GameEvents {
  private readonly sockets = new Map<number, Set<PushSocket>>();
  private readonly inCafe = new Map<number, string>();
  /** Shared TV switch (original g_tvOn); the cafe's /tv command flips it for everyone. */
  tvOn = true;

  constructor(private readonly clock: () => Date = () => new Date(), private readonly timeZone: () => string = () => 'UTC') {}

  add(playerId: number, socket: PushSocket): void {
    const set = this.sockets.get(playerId) ?? new Set();
    set.add(socket);
    this.sockets.set(playerId, set);
  }

  remove(playerId: number, socket: PushSocket): void {
    const set = this.sockets.get(playerId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) this.sockets.delete(playerId);
  }

  /** Close every socket of a player (logoff, idle timeout, logon elsewhere). */
  disconnect(playerId: number): void {
    for (const s of this.sockets.get(playerId) ?? []) s.close(4000, 'session ended');
    this.sockets.delete(playerId);
  }

  isConnected(playerId: number): boolean {
    return (this.sockets.get(playerId)?.size ?? 0) > 0;
  }

  isInCafe(playerId: number): boolean {
    return this.inCafe.has(playerId);
  }

  private sendTo(playerId: number, msg: PushMessage): void {
    const data = JSON.stringify(msg);
    for (const s of this.sockets.get(playerId) ?? []) if (s.readyState === OPEN) s.send(data);
  }

  private stamp(): string {
    return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: this.timeZone() }).format(this.clock());
  }

  // ── GameEvents ─────────────────────────────────────────────────────────────

  broadcast(text: string): void {
    // Original broadcast(): "<time>:<text>", shown on the desk and in the cafe.
    const msg: PushMessage = { type: 'broadcast', text: parseRichText(`\`w${this.stamp()}:${text}`) };
    for (const id of this.sockets.keys()) this.sendTo(id, msg);
  }

  tv(text: string): void {
    if (!this.tvOn) return;
    this.cafe(`\`7The TV: \`w${text}`);
  }

  /** Only reaches a player who is in the cafe, like the original broadcast_chat_to. */
  chatTo(playerId: number, text: string): void {
    if (!this.inCafe.has(playerId)) return;
    this.sendTo(playerId, { type: 'chat', text: parseRichText(text) });
  }

  cafe(text: string): void {
    const msg: PushMessage = { type: 'chat', text: parseRichText(text) };
    for (const id of this.inCafe.keys()) this.sendTo(id, msg);
  }

  cafeEnter(playerId: number, name: string): void {
    if (this.inCafe.has(playerId)) return;
    this.cafe(`\`5${name} saunters in.`);
    this.inCafe.set(playerId, name);
  }

  cafeLeave(playerId: number, name: string): void {
    if (!this.inCafe.delete(playerId)) return;
    this.cafe(`\`5${name} steps outside.`);
  }

  cafeOccupants(): Array<{ id: number; name: string }> {
    return [...this.inCafe.entries()].map(([id, name]) => ({ id, name }));
  }

  /** Tell every client to reload its scene (after daily maintenance, original force_reconnect). */
  reconnectAll(): void {
    for (const id of this.sockets.keys()) this.sendTo(id, { type: 'reconnect' });
  }
}
