// 26.11.25.9 11:12PM
/**
 * Live notifications from the engine (the original's broadcast(), broadcast_tv() and chat
 * packets). Implemented by the WebSocket hub (SRC/server/chat/hub.ts); a no-op by default so
 * the engine runs without it (tests, tools). Fire-and-forget: nothing here affects game state.
 */
export interface GameEvents {
  /** Everyone online (original broadcast(): logons, yells, closures). */
  broadcast(text: string): void;
  /** The cafe TV (original broadcast_tv), heard by players in the cafe while the TV is on. */
  tv(text: string): void;
  /** A line for one player's chat window (original broadcast_chat_to / send_to_chat). */
  chatTo(playerId: number, text: string): void;
  /** Everyone in the cafe (original broadcast_chat). */
  cafe(text: string): void;
  cafeEnter(playerId: number, name: string): void;
  cafeLeave(playerId: number, name: string): void;
  /** Players currently in the cafe. */
  cafeOccupants(): Array<{ id: number; name: string }>;
}

export const noEvents: GameEvents = {
  broadcast: () => undefined,
  tv: () => undefined,
  chatTo: () => undefined,
  cafe: () => undefined,
  cafeEnter: () => undefined,
  cafeLeave: () => undefined,
  cafeOccupants: () => [],
};
