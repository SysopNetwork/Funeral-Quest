// 26.11.25.9 11:12PM
/** Engine data model - the modern form of the original player_struct and friends. */
import type { Scene } from '../../shared/protocol.js';
import type { SettingValue } from '../../shared/settings.js';
import type { Customer, SellItem } from './negotiation/customer.js';

export type TagType = 'wood' | 'silver' | 'gold';
export const TAG_TYPES: readonly TagType[] = ['wood', 'silver', 'gold'];

export interface Player {
  id: number;
  logonName: string;
  passwordHash: string;
  displayName: string;
  parlorName: string;
  email: string;
  isMale: boolean;
  status: 'active' | 'closed' | 'banned';
  turns: number;
  bpTotal: number;
  bpToday: number;
  luck: number;
  tags: Record<TagType, number>;
  plots: number;
  psych: number;
  strength: number;
  hp: number;
  hpMax: number;
  vehicleId: number;
  visitsToday: number;
  yangsSentToday: number;
  tagsReceivedToday: number;
  policeProtected: boolean;
  kickedOutOfYangs: boolean;
  skipIpCheck: boolean;
  lastGameDay: number;
  money: number;
  karma: number;
  rating: number;
}

export type NewPlayer = Omit<Player, 'id'>;

/** Original a_custom slots used by the shipped scripts (init.c). */
export const Custom = { FireAlarm: 0, Safe: 1, Padlock: 2, Lockpicks: 3, PadlockStrength: 4 } as const;

/** What the server offered on the current screen: token → action. */
export interface Offer {
  action: string;
  arg?: string | number;
}

export interface Encounter {
  /** Current screen id, e.g. 'desk', 'customer', 'risk', 'arson'. */
  screen: string;
  data: EncounterData;
  offers: Record<string, Offer>;
  /** The last scene sent, so a reload shows exactly the same screen. */
  scene: Scene | null;
  /** Player whose parlor this player is currently "poking around" (parlor visits). */
  lockedTargetId: number | null;
}

export interface EncounterData {
  customer?: Customer;
  riskIndex?: number;
  /** Set at logon; the desk greets "Welcome back … Unfinished business?" once. */
  greet?: boolean;
  newsDay?: number;
  [k: string]: unknown;
}

/** Original class_que packet types, as data. */
export type QueueItem =
  | { type: 'text'; text: string }
  | { type: 'var'; stat: 'luck' | 'bp' | 'turns'; amount: number }
  | { type: 'picture'; picture?: string; background?: string }
  | { type: 'continue' }
  /** A letter: pauses with Reply and Continue (original send_packet_mail). */
  | { type: 'mail'; fromId: number; fromName: string; quote: string }
  | { type: 'news'; section: 'front' | 'crime'; text: string };

export interface QueuedItem {
  id: number;
  item: QueueItem;
  expiresGameDay: number | null;
}

export interface GameState {
  gameAge: number;
  lastMaintAt: Date | null;
  topYesterday: { name: string; parlor: string; bp: number } | null;
}

export interface EventEntry {
  bpMin: number; bpMax: number; message: string; picture: string;
  bp: [number, number]; luck: [number, number]; turns: [number, number];
}

export interface RiskEntry {
  startMessage: string; startPicture: string | null; startBackground: string | null;
  acceptLabel: string; riskLabel: string;
  acceptMessage: string; acceptPicture: string | null; acceptBackground: string | null;
  successMessage: string; successPicture: string | null; successBackground: string | null;
  failMessage: string; failPicture: string | null; failBackground: string | null;
}

export interface NewsBlurb {
  dayMin: number; dayMax: number; title: string; message: string;
  giveRandom: string; addLog: string; picture: string;
  bp: [number, number]; luck: [number, number]; turns: [number, number];
}

export interface Fortune { kind: 'cursed' | 'nice'; bpMin: number; bpMax: number; message: string }

export interface Vehicle { id: number; name: string; priceGold: number; bonusTurns: number; description: string; asset: string | null }

export interface Content {
  events(): Promise<EventEntry[]>;
  risks(): Promise<RiskEntry[]>;
  softSell(): Promise<SellItem[]>;
  hardSell(): Promise<SellItem[]>;
  vehicles(): Promise<Vehicle[]>;
  swearWords(): Promise<Array<{ bad: string; good: string }>>;
  newsBlurbs(): Promise<NewsBlurb[]>;
  fortunes(): Promise<Fortune[]>;
  /** Parlor rating lines by rank percentile 1..100 (gaps allowed, as in the original file). */
  ratings(): Promise<Map<number, string>>;
}

export type Settings = Record<string, SettingValue>;
