// 26.11.26.5 01:09AM
/**
 * Client/server protocol (see DOCS/ARCHITECTURE.MD §3.2 and DOCS/API.MD).
 *
 * The server sends a Scene describing everything on screen - like the original server's
 * variable packets - and the client only renders it. Buttons carry single-use tokens; the
 * client answers with the token of the button pressed (plus any typed text or chosen player).
 * Text travels as RichText tokens (never HTML).
 */
import type { RichText } from './richtext.js';

export type SceneKind = 'scene' | 'news' | 'map' | 'rankings' | 'chat';

export interface RankingRow {
  rank: number;
  name: string;
  sex: 'M' | 'F';
  parlor: string;
  bp: number;
  /** "on now", "Protected" or empty (original rankings status column). */
  status: string;
}

export interface BattleMeters {
  me: { name: string; hp: number; hpMax: number };
  him: { name: string; hp: number; hpMax: number };
}

export interface Button {
  label: string;
  token: string;
}

export interface StatusBar {
  turns: number;
  bpToday: number;
  bpTotal: number;
  luck: number;
  tags: { wood: number; silver: number; gold: number };
}

export interface InputRequest {
  /** 'text': free text. 'player': pick a player (via GET /api/players/search). */
  type: 'text' | 'player';
  prompt: RichText;
  /** Submit with this token; send an empty text / null player to cancel. */
  token: string;
  initial?: string;
  maxLength?: number;
}

export interface NewsPage {
  date: string;
  section: 'front' | 'crime';
  /** Whether this is today's paper (the original's i_yesterday flag inverted). */
  today: boolean;
  topToday: RichText;
  topYesterday: RichText;
  body: RichText;
}

export interface Scene {
  kind: SceneKind;
  /** Short location name shown in the status line ("At Home", "News"). */
  location: string;
  text: RichText;
  /** Location description panel (original st_generic_info). */
  description?: RichText;
  /** One-line status under the picture (original st_generic_status). */
  statusLine?: string;
  /** Asset keys (original Flash paths); resolve with SRC/shared/assets.ts findAsset(). */
  picture?: string;
  background?: string;
  buttons: Button[];
  status: StatusBar;
  /** Negotiation panel: customer mood and income class. */
  customer?: { mood: string; income: string };
  input?: InputRequest;
  news?: NewsPage;
  rankings?: RankingRow[];
  battle?: BattleMeters;
  /** A one-off notice, e.g. "That option is no longer available." */
  notice?: string;
  /**
   * True when the logo may take the player home to the desk (POST /api/home): the screen
   * already offers a plain way home (a button to the desk or the town map), no popup is open
   * and no parlor visit is under way. False during a sale, a fight, a risk or a popup.
   */
  home?: boolean;
}

export interface ActionRequest {
  token: string;
  text?: string;
  playerId?: number | null;
}

export interface SessionInfo {
  player: { id: number; displayName: string; parlorName: string } | null;
  csrf: string | null;
}

export interface ApiError {
  error: { code: string; message: string };
}
