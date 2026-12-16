// 26.11.26.6 01:22AM
/** Talking to the game server: JSON over HTTPS for actions, a WebSocket for live push. */
import type { ActionRequest, ApiError, Scene, SessionInfo } from '../../shared/protocol.js';
import type { RichText } from '../../shared/richtext.js';
import { checkBuild } from './update-notice.js';

export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

let csrf: string | null = null;

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method === 'POST' && csrf) headers['x-csrf-token'] = csrf;
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    throw new ApiFailure(0, 'OFFLINE', 'Cannot reach the Funeral Quest server. Check your connection; trying again may help.');
  }
  checkBuild(res.headers.get('x-fq-build'), __FQ_BUILD__);
  const data = (await res.json().catch(() => ({}))) as T & Partial<ApiError>;
  if (!res.ok) {
    throw new ApiFailure(res.status, data.error?.code ?? 'ERROR', data.error?.message ?? 'Something went wrong on the server.');
  }
  return data;
}

export interface ServerInfo {
  name: string;
  logonMessage: RichText;
  gameDay: number;
  playersOnline: number;
  players: number;
  signupsOpen: boolean;
  signupsClosedReason: string | null;
  tournament: { enabled: boolean; days: number };
  publicRankings: boolean;
  version: string;
  build: string;
}

export interface RegisterForm {
  logonName: string; displayName: string; parlorName: string; password: string; email: string; sex: 'm' | 'f';
}

export const api = {
  server: (): Promise<ServerInfo> => request('GET', '/api/server'),
  async session(): Promise<SessionInfo> {
    const s = await request<SessionInfo>('GET', '/api/session');
    csrf = s.csrf;
    return s;
  },
  async login(logonName: string, password: string): Promise<{ session: SessionInfo; scene: Scene }> {
    const r = await request<{ session: SessionInfo; scene: Scene }>('POST', '/api/auth/login', { logonName, password });
    csrf = r.session.csrf;
    return r;
  },
  async register(form: RegisterForm): Promise<{ session: SessionInfo; scene: Scene }> {
    const r = await request<{ session: SessionInfo; scene: Scene }>('POST', '/api/auth/register', form);
    csrf = r.session.csrf;
    return r;
  },
  async logout(): Promise<void> {
    await request('POST', '/api/auth/logout', {});
    csrf = null;
  },
  scene: async (): Promise<Scene> => (await request<{ scene: Scene }>('GET', '/api/scene')).scene,
  act: async (a: ActionRequest): Promise<Scene> => (await request<{ scene: Scene }>('POST', '/api/action', a)).scene,
  home: async (): Promise<Scene> => (await request<{ scene: Scene }>('POST', '/api/home', {})).scene,
  searchPlayers: async (q: string): Promise<Array<{ id: number; displayName: string; parlorName: string }>> =>
    (await request<{ players: Array<{ id: number; displayName: string; parlorName: string }> }>('GET', `/api/players/search?q=${encodeURIComponent(q)}`)).players,
  rankings: async (): Promise<Array<{ rank: number; name: string; sex: string; parlor: string; bp: number }>> =>
    (await request<{ rankings: Array<{ rank: number; name: string; sex: string; parlor: string; bp: number }> }>('GET', '/api/rankings')).rankings,
};

export type PushMessage =
  | { type: 'broadcast'; text: RichText }
  | { type: 'chat'; text: RichText }
  | { type: 'notice'; text: RichText }
  | { type: 'reconnect' };

/** The live channel. Reconnects with backoff while the player is logged on. */
export class Push {
  private ws: WebSocket | null = null;
  private stopped = true;
  private delay = 1000;

  constructor(private readonly onMessage: (m: PushMessage) => void, private readonly onState: (connected: boolean) => void) {}

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    this.ws?.close();
    this.ws = null;
  }

  say(text: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({ type: 'say', text }));
    return true;
  }

  private open(): void {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => { this.delay = 1000; this.onState(true); };
    ws.onmessage = (e) => {
      try { this.onMessage(JSON.parse(String(e.data)) as PushMessage); } catch { /* ignore malformed */ }
    };
    ws.onclose = (e) => {
      this.onState(false);
      if (this.stopped || e.code === 4000 || e.code === 4001) return; // session ended: don't retry
      setTimeout(() => { if (!this.stopped) this.open(); }, this.delay);
      this.delay = Math.min(this.delay * 2, 30_000);
    };
  }
}
