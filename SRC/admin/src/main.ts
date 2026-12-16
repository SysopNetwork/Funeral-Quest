// 26.12.15.3 06:48PM
/**
 * Funeral Quest admin panel. A thin view over /admin/api: every permission is enforced by the
 * server, the panel only hides what the signed-in role can't use. All text goes through
 * textContent, so nothing a player typed is ever rendered as HTML here either.
 */
import './styles.css';
import { checkBuild } from '../../client/src/update-notice.js';

// ── api ──────────────────────────────────────────────────────────────────────
class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
let csrf: string | null = null;
/** The panel is served at the operator's FQ_ADMIN_PATH; its API sits right under it. */
const BASE = location.pathname.replace(/\/[^/]*$/, '');

async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Cannot reach the server.');
  }
  checkBuild(res.headers.get('x-fq-build'), __FQ_BUILD__);
  const data = (await res.json().catch(() => ({}))) as T & { error?: { code: string; message: string } };
  if (!res.ok) {
    const err = new ApiError(res.status, data.error?.code ?? 'ERROR', data.error?.message ?? `Request failed (${res.status}).`);
    if (res.status === 401 && !path.startsWith('/login')) { me = null; showLogin(err.message); }
    throw err;
  }
  return data;
}

// ── dom ──────────────────────────────────────────────────────────────────────
type Child = Node | string | number | null | undefined | false;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | number | boolean | undefined> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') n.className = String(v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) n.append(typeof c === 'number' ? String(c) : c);
  return n;
}
/** replaceChildren that skips the optional (null) sections. */
function put(node: Element, ...kids: Child[]): void {
  node.replaceChildren(...kids.filter((k): k is Node | string | number => k !== null && k !== undefined && k !== false).map((k) => (typeof k === 'number' ? String(k) : k)));
}
function on<T extends HTMLElement>(node: T, ev: string, fn: (e: Event) => void): T { node.addEventListener(ev, fn); return node; }
const fmtDate = (d: string | null | undefined): string => (d ? new Date(d).toLocaleString() : '—');
const num = (n: number): string => n.toLocaleString();

let toastTimer: number | undefined;
function toast(msg: string, kind: 'success' | 'error' = 'success'): void {
  document.querySelector('.toast')?.remove();
  const t = el('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, msg);
  document.body.append(t);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.remove(), kind === 'error' ? 8000 : 3500);
}
function fail(e: unknown): void {
  if (e instanceof ApiError && e.status === 401) return;
  toast(e instanceof Error ? e.message : 'Something went wrong.', 'error');
}

/** A button that needs a second click within 4 seconds: no browser dialogs, no accidents. */
function confirmButton(label: string, confirmLabel: string, cls: string, action: () => Promise<void>): HTMLButtonElement {
  const b = el('button', { class: cls, type: 'button' }, label);
  let armed = false;
  let timer: number | undefined;
  b.addEventListener('click', () => {
    if (!armed) {
      armed = true; b.textContent = confirmLabel;
      timer = window.setTimeout(() => { armed = false; b.textContent = label; }, 4000);
      return;
    }
    window.clearTimeout(timer); armed = false; b.textContent = label; b.disabled = true;
    action().catch(fail).finally(() => { b.disabled = false; });
  });
  return b;
}

/**
 * For things that can't be undone: the button only wakes up once `expected` is typed exactly,
 * and the server checks the same text again.
 */
function typeToConfirm(expected: string, what: string, label: string, action: (typed: string) => Promise<void>): HTMLElement {
  const input = el('input', { autocomplete: 'off', spellcheck: 'false', maxlength: 40, 'aria-label': `Type ${expected} to confirm`, placeholder: `Type ${expected}` });
  const go = el('button', { class: 'danger', type: 'submit', disabled: true }, label);
  input.addEventListener('input', () => { go.disabled = input.value !== expected; });
  const f = el('form', { class: 'row' }, input, go);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.value !== expected) return;
    go.disabled = true;
    action(input.value).catch((x: unknown) => { fail(x); go.disabled = false; });
  });
  return el('div', {}, el('p', { class: 'muted' }, `This cannot be undone. Type ${what} `, el('strong', {}, expected), ' to confirm.'), f);
}

/** Recovery codes, shown once. */
function recoveryCodesCard(codes: string[]): HTMLElement {
  return el('div', { class: 'card' }, el('h2', {}, 'Your recovery codes'),
    el('p', {}, 'Save these somewhere safe now (a password manager, or printed). Each one logs you in once if you lose your phone. They will not be shown again.'),
    el('pre', { class: 'codes' }, codes.join('\n')),
    on(el('button', { class: 'secondary', type: 'button' }, 'Copy'), 'click', () => {
      navigator.clipboard?.writeText(codes.join('\n')).then(() => toast('Copied.'), () => toast('Copy failed; select the codes and copy them by hand.', 'error'));
    }));
}

// ── session ──────────────────────────────────────────────────────────────────
interface Me { admin: { id: number; username: string; role: string; twoFactor: boolean }; permissions: string[]; csrf: string }
type LoginReply = Me | { admin: null; needs2fa: true; ticket: string };
let me: Me | null = null;
const has = (p: string): boolean => Boolean(me?.permissions.includes(p));
const app = document.getElementById('app')!;

function showLogin(message = ''): void {
  app.replaceChildren();
  const err = el('p', { class: 'bad', role: 'alert' }, message);
  const form = el('form', { class: 'login-sheet', 'aria-label': 'Admin log in' },
    el('h1', {}, 'Admin Panel'),
    el('label', {}, 'Username', el('input', { name: 'username', autocomplete: 'username', required: true, maxlength: 40 })),
    el('label', {}, 'Password', el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, maxlength: 200 })),
    el('button', { type: 'submit' }, 'Log in'), err);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    api<LoginReply>('POST', '/login', { username: String(f.get('username')), password: String(f.get('password')) })
      .then((r) => { if (r.admin) { me = r; csrf = r.csrf; route(); } else showCodeStep(form, r.ticket); })
      .catch((x: unknown) => { err.textContent = x instanceof Error ? x.message : 'Login failed.'; });
  });
  app.append(el('div', { class: 'login' },
    el('a', { class: 'login-logo-link', href: '/', title: 'Back to the game' }, el('img', { class: 'login-logo', src: '/ui/logo.webp', alt: 'Funeral Quest: back to the game' })),
    el('div', { class: 'login-frame' }, form),
    el('p', { class: 'login-foot' }, el('a', { href: '/' }, 'Back to the game'))));
  (form.querySelector('input') as HTMLInputElement).focus();
}

/** The second login step: the password was right; now the authenticator (or a recovery) code. */
function showCodeStep(passwordForm: HTMLFormElement, ticket: string): void {
  const err = el('p', { class: 'bad', role: 'alert' });
  const code = el('input', { name: 'code', autocomplete: 'one-time-code', inputmode: 'numeric', required: true, maxlength: 40 });
  const form = el('form', { class: 'login-sheet', 'aria-label': 'Two-factor code' },
    el('h1', {}, 'Admin Panel'),
    el('label', {}, 'Code from your authenticator app', code),
    el('p', { class: 'hint' }, 'Lost your phone? Type one of your recovery codes instead.'),
    el('button', { type: 'submit' }, 'Log in'), err,
    on(el('button', { class: 'linklike', type: 'button' }, 'Start over'), 'click', () => showLogin()));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    api<Me>('POST', '/login/2fa', { ticket, code: code.value.trim() })
      .then((m) => { me = m; csrf = m.csrf; route(); })
      .catch((x: unknown) => {
        if (x instanceof ApiError && x.code === 'LOGIN_EXPIRED') { showLogin(x.message); return; }
        err.textContent = x instanceof Error ? x.message : 'Login failed.';
        code.select();
      });
  });
  passwordForm.replaceWith(form);
  code.focus();
}

// ── layout and routing ───────────────────────────────────────────────────────
const SECTIONS: Array<{ hash: string; label: string; perm: string }> = [
  { hash: 'dashboard', label: 'Dashboard', perm: 'view' },
  { hash: 'players', label: 'Players', perm: 'view' },
  { hash: 'settings', label: 'Settings', perm: 'view' },
  { hash: 'news', label: 'News', perm: 'view' },
  { hash: 'chat', label: 'Chat log', perm: 'view' },
  { hash: 'audit', label: 'Audit log', perm: 'audit.view' },
  { hash: 'admins', label: 'Admins', perm: 'admins.manage' },
];

function shell(active: string): HTMLElement {
  const main = el('main', { class: 'main', id: 'main' });
  const logout = on(el('button', { class: 'secondary', type: 'button' }, 'Log out'), 'click', () => {
    api('POST', '/logout').finally(() => { me = null; csrf = null; showLogin('You have logged out.'); });
  });
  const nav = el('nav', { class: 'nav', 'aria-label': 'Admin sections' }, el('div', { class: 'brand' }, 'Funeral Quest Admin'));
  for (const s of SECTIONS) if (has(s.perm)) nav.append(el('a', { href: `#${s.hash}`, 'aria-current': s.hash === active ? 'page' : undefined }, s.label));
  nav.append(el('div', { class: 'who' }, el('div', {}, `${me!.admin.username} (${me!.admin.role})`),
    el('a', { href: '#account', 'aria-current': active === 'account' ? 'page' : undefined }, 'My account'),
    el('a', { href: '/', target: '_blank', rel: 'noopener' }, 'Open the game'), el('div', { class: 'mt' }, logout)));
  app.replaceChildren(el('div', { class: 'layout' }, nav, main));
  return main;
}

function route(): void {
  if (!me) { showLogin(); return; }
  const [section = 'dashboard', arg] = location.hash.replace(/^#/, '').split('/');
  const main = shell(section);
  const views: Record<string, (m: HTMLElement, arg?: string) => Promise<void>> = {
    dashboard, players: arg ? (m) => playerView(m, Number(arg)) : players, settings, news, chat, audit, admins, account,
  };
  (views[section] ?? dashboard)(main, arg).catch(fail);
}
window.addEventListener('hashchange', route);

// ── dashboard ────────────────────────────────────────────────────────────────
interface Dashboard {
  gameDay: number; lastMaintAt: string | null; maintenance: { timeOfDay: string; timeZone: string };
  tournament: { enabled: boolean; days: number };
  online: Array<{ id: number; name: string; location: string; lastSeen: string }>;
  stats: { players: { active: number; closed: number; banned: number }; newPlayersToday: number; playedToday: number; sessions: number };
  db: boolean;
}
async function dashboard(m: HTMLElement): Promise<void> {
  const d = await api<Dashboard>('GET', '/status');
  const stat = (n: string | number, l: string): HTMLElement => el('div', { class: 'stat' }, el('div', { class: 'n' }, typeof n === 'number' ? num(n) : n), el('div', { class: 'l' }, l));
  const maint = has('game.maintenance')
    ? confirmButton('Run maintenance now', 'Click again: start a new game day', 'danger', async () => {
      const r = await api<{ report: { newGameAge: number; closed: string[] } }>('POST', '/game/maintenance');
      toast(`Maintenance ran: day ${r.report.newGameAge} begins.${r.report.closed.length ? ` Closed: ${r.report.closed.join(', ')}.` : ''}`);
      route();
    })
    : null;
  put(m, 
    el('div', { class: 'row' }, el('h1', {}, 'Dashboard'), el('span', { class: 'spacer' }), on(el('button', { class: 'secondary', type: 'button' }, 'Refresh'), 'click', route)),
    el('div', { class: 'grid card' },
      stat(d.gameDay, d.tournament.enabled ? `Game day (tournament of ${d.tournament.days})` : 'Game day'),
      stat(d.online.length, 'Online now'), stat(d.stats.playedToday, 'Played today'), stat(d.stats.newPlayersToday, 'New in the last 24 h'),
      stat(d.stats.players.active, 'Active parlors'), stat(d.stats.players.closed + d.stats.players.banned, 'Closed or banned'),
      el('div', { class: 'stat' }, el('div', { class: `n ${d.db ? 'ok' : 'bad'}` }, d.db ? 'Up' : 'Down'), el('div', { class: 'l' }, 'Database'))),
    el('div', { class: 'card' }, el('h2', {}, 'Maintenance'),
      el('p', {}, `Runs daily at ${d.maintenance.timeOfDay} (${d.maintenance.timeZone}). Last run: ${fmtDate(d.lastMaintAt)}.`), maint),
    el('div', { class: 'card' }, el('h2', {}, 'Online now'),
      d.online.length === 0 ? el('p', { class: 'muted' }, 'Nobody is logged on.') :
        el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Player'), el('th', {}, 'Where'), el('th', {}, 'Last active'))),
          el('tbody', {}, ...d.online.map((o) => el('tr', {}, el('td', {}, el('a', { href: `#players/${o.id}` }, o.name)), el('td', {}, o.location), el('td', {}, fmtDate(o.lastSeen))))))));
}

// ── players ──────────────────────────────────────────────────────────────────
interface PlayerRow { id: number; logonName: string; displayName: string; parlorName: string; email: string; status: string; bpTotal: number; bpToday: number; turns: number; online: boolean; lastLogonAt: string | null }
let playerQuery = '';
let playerStatus = '';
let playerPage = 1;
async function players(m: HTMLElement): Promise<void> {
  const qs = new URLSearchParams();
  if (playerQuery) qs.set('q', playerQuery);
  if (playerStatus) qs.set('status', playerStatus);
  qs.set('page', String(playerPage));
  const r = await api<{ rows: PlayerRow[]; total: number; page: number; pageSize: number }>('GET', `/players?${qs}`);
  const search = el('input', { type: 'search', placeholder: 'Name, logon, parlor or email', value: playerQuery, 'aria-label': 'Search players', maxlength: 60 });
  const status = el('select', { 'aria-label': 'Status' }, ...['', 'active', 'closed', 'banned'].map((s) => el('option', { value: s, selected: s === playerStatus }, s || 'Any status')));
  const form = el('form', { class: 'row card' }, search, status, el('button', { type: 'submit' }, 'Search'));
  form.addEventListener('submit', (e) => { e.preventDefault(); playerQuery = search.value.trim(); playerStatus = status.value; playerPage = 1; route(); });
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  const pager = el('div', { class: 'row' },
    on(el('button', { class: 'secondary', type: 'button', disabled: r.page <= 1 }, 'Previous'), 'click', () => { playerPage--; route(); }),
    el('span', { class: 'muted' }, `Page ${r.page} of ${pages} (${num(r.total)} players)`),
    on(el('button', { class: 'secondary', type: 'button', disabled: r.page >= pages }, 'Next'), 'click', () => { playerPage++; route(); }));
  put(m, el('h1', {}, 'Players'), form,
    el('div', { class: 'card' },
      el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Name'), el('th', { class: 'hide-sm' }, 'Parlor'), el('th', { class: 'hide-sm' }, 'Logon'), el('th', {}, 'Status'),
          el('th', { class: 'num' }, 'Total BP'), el('th', { class: 'num hide-sm' }, 'Today'), el('th', { class: 'hide-sm' }, 'Last logon'))),
        el('tbody', {}, ...r.rows.map((p) => el('tr', {},
          el('td', {}, el('a', { href: `#players/${p.id}` }, p.displayName), ' ', p.online ? el('span', { class: 'pill on' }, 'online') : null),
          el('td', { class: 'hide-sm' }, p.parlorName), el('td', { class: 'hide-sm' }, p.logonName),
          el('td', {}, el('span', { class: `pill ${p.status}` }, p.status)),
          el('td', { class: 'num' }, num(p.bpTotal)), el('td', { class: 'num hide-sm' }, num(p.bpToday)), el('td', { class: 'hide-sm' }, fmtDate(p.lastLogonAt)))))),
      r.rows.length === 0 ? el('p', { class: 'muted' }, 'No players match.') : null),
    pager);
  search.focus();
}

/** The original player editor's fields (server: PLAYER_FIELDS in admin-service.ts). */
const PLAYER_EDIT: Array<{ key: string; label: string; type: 'text' | 'int' | 'bool' | 'sex'; get: (p: Record<string, unknown>) => unknown }> = [
  { key: 'displayName', label: 'Name', type: 'text', get: (p) => p.displayName },
  { key: 'parlorName', label: 'Parlor name', type: 'text', get: (p) => p.parlorName },
  { key: 'logonName', label: 'Logon name', type: 'text', get: (p) => p.logonName },
  { key: 'email', label: 'Email', type: 'text', get: (p) => p.email },
  { key: 'isMale', label: 'Sex', type: 'sex', get: (p) => p.isMale },
  { key: 'turns', label: 'Turns left', type: 'int', get: (p) => p.turns },
  { key: 'bpTotal', label: 'Total Bury Points', type: 'int', get: (p) => p.bpTotal },
  { key: 'bpToday', label: "Today's Bury Points", type: 'int', get: (p) => p.bpToday },
  { key: 'luck', label: 'Luck (1-100)', type: 'int', get: (p) => p.luck },
  { key: 'tagsWood', label: 'Wood tags', type: 'int', get: (p) => (p.tags as Record<string, number>).wood },
  { key: 'tagsSilver', label: 'Silver tags', type: 'int', get: (p) => (p.tags as Record<string, number>).silver },
  { key: 'tagsGold', label: 'Gold tags', type: 'int', get: (p) => (p.tags as Record<string, number>).gold },
  { key: 'plots', label: 'Occupied plots', type: 'int', get: (p) => p.plots },
  { key: 'psych', label: 'Psych profile level', type: 'int', get: (p) => p.psych },
  { key: 'strength', label: 'Strength', type: 'int', get: (p) => p.strength },
  { key: 'hp', label: 'Hitpoints', type: 'int', get: (p) => p.hp },
  { key: 'hpMax', label: 'Max hitpoints', type: 'int', get: (p) => p.hpMax },
  { key: 'vehicleId', label: 'Vehicle id', type: 'int', get: (p) => p.vehicleId },
  { key: 'visitsToday', label: 'Parlor visits used today', type: 'int', get: (p) => p.visitsToday },
  { key: 'yangsSentToday', label: "Yang's deliveries used today", type: 'int', get: (p) => p.yangsSentToday },
  { key: 'tagsReceivedToday', label: 'Tags received today', type: 'int', get: (p) => p.tagsReceivedToday },
  { key: 'policeProtected', label: 'Police protection', type: 'bool', get: (p) => p.policeProtected },
  { key: 'kickedOutOfYangs', label: "Kicked out of Yang's today", type: 'bool', get: (p) => p.kickedOutOfYangs },
  { key: 'skipIpCheck', label: 'Exempt from one-player-per-IP', type: 'bool', get: (p) => p.skipIpCheck },
];

interface PlayerDetail {
  player: Record<string, unknown> & { id: number; displayName: string; status: string };
  online: boolean; createdAt: string; lastLogonAt: string | null; lastActionAt: string | null; lastIp: string | null; prevIp: string | null;
  custom: Record<string, number>; encounter: { screen: string; location: string | null; lockedTargetId: number | null } | null;
}

async function playerView(m: HTMLElement, id: number): Promise<void> {
  const d = await api<PlayerDetail>('GET', `/players/${id}`);
  const p = d.player;
  const editable = has('players.edit');
  const inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
  const fields = PLAYER_EDIT.map((f) => {
    const v = f.get(p);
    let input: HTMLInputElement | HTMLSelectElement;
    if (f.type === 'bool') input = el('input', { type: 'checkbox', checked: Boolean(v) });
    else if (f.type === 'sex') input = el('select', {}, el('option', { value: 'm', selected: v === true }, 'Male'), el('option', { value: 'f', selected: v === false }, 'Female'));
    else input = el('input', { type: f.type === 'int' ? 'number' : 'text', value: String(v ?? ''), step: f.type === 'int' ? 1 : undefined });
    input.disabled = !editable;
    input.id = `f-${f.key}`;
    inputs.set(f.key, input);
    const row = el('div', { class: 'field' }, el('label', { for: input.id }, f.label), input);
    input.addEventListener('input', () => row.classList.add('changed'));
    input.addEventListener('change', () => row.classList.add('changed'));
    return row;
  });
  const save = el('button', { type: 'submit' }, 'Save changes');
  const form = el('form', { class: 'card' }, el('h2', {}, 'Stats and details'), ...fields, editable ? el('div', { class: 'row mt' }, save) : el('p', { class: 'muted' }, 'Your role can view but not edit players.'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const patch: Record<string, unknown> = {};
    for (const f of PLAYER_EDIT) {
      const input = inputs.get(f.key)!;
      const value = f.type === 'bool' ? (input as HTMLInputElement).checked : f.type === 'sex' ? input.value === 'm' : f.type === 'int' ? Number(input.value) : input.value;
      if (value !== f.get(p)) patch[f.key] = value;
    }
    if (Object.keys(patch).length === 0) { toast('Nothing changed.'); return; }
    api('PATCH', `/players/${id}`, patch).then(() => { toast('Saved.'); route(); }).catch(fail);
  });

  const actions = el('div', { class: 'row' });
  if (has('players.moderate')) {
    if (d.online) actions.append(confirmButton('Kick', 'Click again to kick', 'secondary', async () => { await api('POST', `/players/${id}/kick`); toast('Kicked.'); route(); }));
    if (p.status === 'active') {
      actions.append(confirmButton('Close account', 'Click again to close', 'danger', async () => { await api('POST', `/players/${id}/close`); toast('Account closed.'); route(); }));
      actions.append(confirmButton('Ban', 'Click again to ban', 'danger', async () => { await api('POST', `/players/${id}/ban`); toast('Banned.'); route(); }));
    } else {
      actions.append(confirmButton('Reopen account', 'Click again to reopen', 'secondary', async () => { await api('POST', `/players/${id}/reopen`); toast('Account reopened.'); route(); }));
    }
  }
  let pwCard: HTMLElement | null = null;
  if (editable) {
    const pw = el('input', { type: 'password', autocomplete: 'new-password', minlength: 8, maxlength: 128, 'aria-label': 'New password', placeholder: 'New password (8+ characters)' });
    const pwForm = el('form', { class: 'row' }, pw, el('button', { type: 'submit', class: 'secondary' }, 'Set password'));
    pwForm.addEventListener('submit', (e) => {
      e.preventDefault();
      api('POST', `/players/${id}/password`, { password: pw.value }).then(() => { pw.value = ''; toast('Password set; their sessions were ended.'); }).catch(fail);
    });
    pwCard = el('div', { class: 'card' }, el('h2', {}, 'Password'), el('p', { class: 'muted' }, 'Passwords are never shown. Setting a new one logs the player out.'), pwForm);
  }

  const deleteCard = has('players.delete')
    ? el('div', { class: 'card danger-zone' }, el('h2', {}, 'Delete this player'),
      el('p', {}, 'Removes the account for good: their parlor, stats, messages and mail to them. News stories and chat lines stay, without the link to them. To stop someone playing but keep the record, close or ban the account instead.'),
      typeToConfirm(String(p.logonName), 'their logon name', 'Delete player', async (typed) => {
        await api('POST', `/players/${id}/delete`, { confirm: typed });
        toast(`${p.displayName} was deleted.`);
        location.hash = '#players';
      }))
    : null;

  put(m, 
    el('div', { class: 'row' }, el('a', { href: '#players' }, '← Players')),
    el('h1', {}, `${p.displayName} `, el('span', { class: `pill ${p.status}` }, p.status), ' ', d.online ? el('span', { class: 'pill on' }, 'online') : null),
    el('div', { class: 'card' },
      el('p', {}, `Parlor: ${String(p.parlorName)} · Player #${p.id} · Joined ${fmtDate(d.createdAt)} · Last logon ${fmtDate(d.lastLogonAt)} · Last action ${fmtDate(d.lastActionAt)}`),
      el('p', { class: 'muted' }, `Last IP ${d.lastIp ?? '—'} · Previous IP ${d.prevIp ?? '—'}`),
      d.encounter ? el('p', {}, `Right now: ${d.encounter.location ?? d.encounter.screen} (${d.encounter.screen})${d.encounter.lockedTargetId ? `, inside parlor #${d.encounter.lockedTargetId}` : ''}`) : null,
      actions),
    form, pwCard,
    Object.keys(d.custom).length ? el('div', { class: 'card' }, el('h2', {}, 'Script variables'),
      el('table', {}, el('tbody', {}, ...Object.entries(d.custom).map(([k, v]) => el('tr', {}, el('td', {}, `Slot ${k}`), el('td', { class: 'num' }, num(v))))))) : null,
    deleteCard);
}

// ── settings ─────────────────────────────────────────────────────────────────
interface SettingRow {
  key: string; category: string; label: string; help: string; type: string; value: unknown; default: unknown; editable: boolean;
  min?: number; max?: number; maxLength?: number; options?: string[]; source: string;
}
async function settings(m: HTMLElement): Promise<void> {
  const { settings: rows } = await api<{ settings: SettingRow[] }>('GET', '/settings');
  const inputs = new Map<string, { row: SettingRow; read: () => unknown }>();
  const zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  const groups = new Map<string, HTMLElement>();
  for (const r of rows) {
    let input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    let read: () => unknown;
    if (r.type === 'bool') { const i = el('input', { type: 'checkbox', checked: Boolean(r.value) }); input = i; read = () => i.checked; }
    else if (r.type === 'int' || r.type === 'float') {
      const i = el('input', { type: 'number', value: String(r.value), min: r.min, max: r.max, step: r.type === 'float' ? 'any' : 1 }); input = i; read = () => Number(i.value);
    } else if (r.type === 'enum') {
      const s = el('select', {}, ...(r.options ?? []).map((o) => el('option', { value: o, selected: o === r.value }, o))); input = s; read = () => s.value;
    } else if (r.type === 'text') { const t = el('textarea', { maxlength: r.maxLength }); t.value = String(r.value); input = t; read = () => t.value; }
    else if (r.type === 'time') { const i = el('input', { type: 'time', value: String(r.value) }); input = i; read = () => i.value; }
    else if (r.type === 'timezone') { const i = el('input', { type: 'text', value: String(r.value), list: 'tz-list' }); input = i; read = () => i.value.trim(); }
    else { const i = el('input', { type: 'text', value: String(r.value), maxlength: r.maxLength }); input = i; read = () => i.value; }
    input.id = `s-${r.key}`;
    input.disabled = !r.editable;
    inputs.set(r.key, { row: r, read });
    const field = el('div', { class: 'field' }, el('label', { for: input.id }, r.label), input,
      el('div', { class: 'help' }, r.help, ` Default: ${String(r.default)}.`, r.editable ? '' : ' (Owner only.)'));
    input.addEventListener('input', () => field.classList.add('changed'));
    input.addEventListener('change', () => field.classList.add('changed'));
    let g = groups.get(r.category);
    if (!g) { g = el('section', { class: 'card' }, el('h2', {}, r.category[0]!.toUpperCase() + r.category.slice(1))); groups.set(r.category, g); }
    g.append(field);
  }
  const save = el('button', { type: 'submit' }, 'Save changes');
  const form = el('form', {}, ...groups.values(), el('div', { class: 'row' }, save));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const patch: Record<string, unknown> = {};
    for (const [key, { row, read }] of inputs) if (row.editable && read() !== row.value) patch[key] = read();
    if (Object.keys(patch).length === 0) { toast('Nothing changed.'); return; }
    api('PATCH', '/settings', patch).then(() => { toast(`Saved ${Object.keys(patch).length} setting(s). They apply at once.`); route(); }).catch(fail);
  });
  put(m, el('h1', {}, 'Settings'),
    el('p', { class: 'muted' }, 'Every value defaults to the original game. Changes apply immediately and are recorded in the audit log.'),
    el('datalist', { id: 'tz-list' }, ...zones.map((z) => el('option', { value: z }))), form);
}

// ── news ─────────────────────────────────────────────────────────────────────
interface NewsRow { id: number; gameDay: number; section: string; body: string; authorName: string | null; createdAt: string }
let newsDay: number | undefined;
async function news(m: HTMLElement): Promise<void> {
  const r = await api<{ gameDay: number; items: NewsRow[] }>('GET', `/news${newsDay !== undefined ? `?day=${newsDay}` : ''}`);
  const day = el('input', { type: 'number', min: 0, value: String(r.gameDay), 'aria-label': 'Game day' });
  const pick = el('form', { class: 'row card' }, el('label', { for: 'news-day' }, 'Game day'), day, el('button', { type: 'submit', class: 'secondary' }, 'Show'));
  day.id = 'news-day';
  pick.addEventListener('submit', (e) => { e.preventDefault(); newsDay = Number(day.value); route(); });
  let post: HTMLElement | null = null;
  if (has('news.post')) {
    const body = el('textarea', { maxlength: 2000, 'aria-label': 'News text', placeholder: 'Announcement text. Color codes such as `$ work as in the game.' });
    const section = el('select', { 'aria-label': 'Section' }, el('option', { value: 'front' }, 'Front page'), el('option', { value: 'crime' }, 'Crime'));
    const f = el('form', { class: 'card' }, el('h2', {}, "Post to today's paper"), body, el('div', { class: 'row mt' }, section, el('button', { type: 'submit' }, 'Post')));
    f.addEventListener('submit', (e) => { e.preventDefault(); api('POST', '/news', { section: section.value, body: body.value }).then(() => { newsDay = undefined; toast('Posted.'); route(); }).catch(fail); });
    post = f;
  }
  const rows = r.items.map((n) => el('tr', {},
    el('td', {}, n.section), el('td', {}, el('pre', {}, n.body)), el('td', { class: 'hide-sm' }, n.authorName ?? 'System'),
    el('td', {}, has('news.delete') ? confirmButton('Delete', 'Confirm', 'secondary', async () => { await api('DELETE', `/news/${n.id}`); toast('Deleted.'); route(); }) : null)));
  put(m, el('h1', {}, 'News'), pick, post,
    el('div', { class: 'card' }, el('h2', {}, `Day ${r.gameDay}`),
      rows.length ? el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Section'), el('th', {}, 'Text'), el('th', { class: 'hide-sm' }, 'By'), el('th', {}, ''))), el('tbody', {}, ...rows))
        : el('p', { class: 'muted' }, 'No news that day.')));
}

// ── chat log ─────────────────────────────────────────────────────────────────
async function chat(m: HTMLElement): Promise<void> {
  const r = await api<{ items: Array<{ id: number; playerName: string | null; kind: string; body: string; createdAt: string }> }>('GET', '/chat');
  put(m, el('h1', {}, 'Chat log'), el('p', { class: 'muted' }, 'The latest 100 lines from the Pale Horse Cafe, newest first.'),
    el('div', { class: 'card' }, r.items.length === 0 ? el('p', { class: 'muted' }, 'Nothing has been said yet.') :
      el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'When'), el('th', {}, 'Who'), el('th', {}, 'Kind'), el('th', {}, 'Said'), el('th', {}, ''))),
        el('tbody', {}, ...r.items.map((c) => el('tr', {}, el('td', {}, fmtDate(c.createdAt)), el('td', {}, c.playerName ?? (['say', 'me', 'yell'].includes(c.kind) ? '(deleted player)' : 'System')), el('td', {}, c.kind),
          el('td', {}, el('pre', {}, c.body)),
          el('td', {}, has('chat.delete') ? confirmButton('Delete', 'Confirm', 'secondary', async () => { await api('DELETE', `/chat/${c.id}`); toast('Deleted.'); route(); }) : null)))))));
}

// ── audit log ────────────────────────────────────────────────────────────────
async function audit(m: HTMLElement): Promise<void> {
  const r = await api<{ items: Array<{ id: number; adminName: string | null; action: string; targetType: string | null; targetId: string | null; before: unknown; after: unknown; ip: string | null; createdAt: string }> }>('GET', '/audit');
  const show = (v: unknown): string => (v === null || v === undefined ? '' : JSON.stringify(v, null, 1));
  put(m, el('h1', {}, 'Audit log'), el('p', { class: 'muted' }, 'Every admin change, newest first (latest 100).'),
    el('div', { class: 'card' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'When'), el('th', {}, 'Admin'), el('th', {}, 'Action'), el('th', {}, 'Target'), el('th', {}, 'Before'), el('th', {}, 'After'), el('th', { class: 'hide-sm' }, 'IP'))),
      el('tbody', {}, ...r.items.map((a) => el('tr', {}, el('td', {}, fmtDate(a.createdAt)), el('td', {}, a.adminName ?? '—'), el('td', {}, a.action),
        el('td', {}, a.targetType === 'player' && a.targetId ? el('a', { href: `#players/${a.targetId}` }, `player #${a.targetId}`) : [a.targetType, a.targetId].filter(Boolean).join(' #')),
        el('td', {}, el('pre', {}, show(a.before))), el('td', {}, el('pre', {}, show(a.after))), el('td', { class: 'hide-sm' }, a.ip ?? '')))))));
}

// ── admin accounts ───────────────────────────────────────────────────────────
async function admins(m: HTMLElement): Promise<void> {
  const r = await api<{ admins: Array<{ id: number; username: string; role: string; disabled: boolean; twoFactor: boolean; createdAt: string }> }>('GET', '/admins');
  const deleteSlot = el('div', {});
  const roleSelect = (value: string): HTMLSelectElement => el('select', {}, ...['owner', 'admin', 'moderator'].map((o) => el('option', { value: o, selected: o === value }, o)));
  const rows = r.admins.map((a) => {
    const role = roleSelect(a.role);
    role.setAttribute('aria-label', `Role for ${a.username}`);
    role.addEventListener('change', () => { api('PATCH', `/admins/${a.id}`, { role: role.value }).then(() => { toast('Role changed.'); route(); }).catch((e) => { fail(e); route(); }); });
    const toggle = confirmButton(a.disabled ? 'Enable' : 'Disable', 'Confirm', a.disabled ? 'secondary' : 'danger', async () => {
      await api('PATCH', `/admins/${a.id}`, { disabled: !a.disabled }); toast(a.disabled ? 'Enabled.' : 'Disabled; their sessions ended.'); route();
    });
    const self = a.id === me!.admin.id;
    const reset2fa = a.twoFactor && !self
      ? confirmButton('Reset 2FA', 'Click again: turn off their 2FA', 'secondary', async () => {
        await api('POST', `/admins/${a.id}/reset-2fa`); toast(`Two-factor login is off for ${a.username}; their sessions ended.`); route();
      })
      : null;
    const del = self ? null : on(el('button', { class: 'secondary', type: 'button' }, 'Delete…'), 'click', () => {
      const panel = el('div', { class: 'card danger-zone' }, el('h2', {}, `Delete admin ${a.username}`),
        el('p', {}, 'Their account and sessions go for good. The audit log keeps their name on what they did. To lock someone out but keep the account, disable it instead.'),
        typeToConfirm(a.username, 'their username', 'Delete admin', async (typed) => {
          await api('POST', `/admins/${a.id}/delete`, { confirm: typed }); toast(`${a.username} was deleted.`); route();
        }),
        on(el('button', { class: 'secondary mt', type: 'button' }, 'Cancel'), 'click', () => { deleteSlot.replaceChildren(); }));
      deleteSlot.replaceChildren(panel);
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (panel.querySelector('input') as HTMLInputElement).focus();
    });
    return el('tr', {}, el('td', {}, a.username, self ? ' (you)' : ''), el('td', {}, role), el('td', {}, a.disabled ? el('span', { class: 'pill banned' }, 'disabled') : 'active'),
      el('td', {}, a.twoFactor ? el('span', { class: 'pill on' }, 'on') : el('span', { class: 'muted' }, 'off')),
      el('td', { class: 'hide-sm' }, fmtDate(a.createdAt)), el('td', {}, el('div', { class: 'row' }, toggle, reset2fa, del)));
  });
  const user = el('input', { maxlength: 40, required: true, autocomplete: 'off', 'aria-label': 'Username', placeholder: 'Username' });
  const pw = el('input', { type: 'password', minlength: 8, maxlength: 128, required: true, autocomplete: 'new-password', 'aria-label': 'Password', placeholder: 'Password (8+ characters)' });
  const role = roleSelect('moderator');
  role.setAttribute('aria-label', 'Role');
  const add = el('form', { class: 'card' }, el('h2', {}, 'Add an admin'), el('div', { class: 'row' }, user, pw, role, el('button', { type: 'submit' }, 'Add')));
  add.addEventListener('submit', (e) => {
    e.preventDefault();
    api('POST', '/admins', { username: user.value, password: pw.value, role: role.value }).then(() => { toast('Admin added.'); route(); }).catch(fail);
  });
  put(m, el('h1', {}, 'Admins'),
    el('p', { class: 'muted' }, 'Owners manage everything; admins edit players, settings and news; moderators kick, close and clean up. There must always be one active owner.'),
    el('div', { class: 'card' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Username'), el('th', {}, 'Role'), el('th', {}, 'Status'), el('th', {}, '2FA'), el('th', { class: 'hide-sm' }, 'Created'), el('th', {}, ''))), el('tbody', {}, ...rows))),
    deleteSlot, add);
}

// ── your own account ─────────────────────────────────────────────────────────
async function account(m: HTMLElement): Promise<void> {
  const field = (label: string, name: string, auto: string): HTMLElement =>
    el('div', { class: 'field' }, el('label', { for: `pw-${name}` }, label),
      el('input', { id: `pw-${name}`, name, type: 'password', autocomplete: auto, required: true, maxlength: 128, minlength: name === 'current' ? undefined : 8 }));
  const err = el('p', { class: 'bad', role: 'alert' });
  const form = el('form', { class: 'card' }, el('h2', {}, 'Change my password'),
    el('p', { class: 'muted' }, 'At least 8 characters. Your other admin sessions (other browsers or devices) are logged out; this one stays signed in.'),
    field('Current password', 'current', 'current-password'),
    field('New password', 'password', 'new-password'),
    field('New password again', 'password2', 'new-password'),
    el('div', { class: 'row mt' }, el('button', { type: 'submit' }, 'Change password')), err);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    err.textContent = '';
    if (f.get('password') !== f.get('password2')) { err.textContent = 'The two new passwords do not match.'; return; }
    api('POST', '/me/password', { current: String(f.get('current')), password: String(f.get('password')) })
      .then(() => { form.reset(); toast('Password changed. Your other sessions were logged out.'); })
      .catch((x: unknown) => { if (!(x instanceof ApiError && x.status === 401)) err.textContent = x instanceof Error ? x.message : 'Could not change the password.'; });
  });
  const twoFactorCard = el('div', { class: 'card' });
  await renderTwoFactor(twoFactorCard);
  put(m, el('h1', {}, 'My account'),
    el('div', { class: 'card' }, el('p', {}, `Signed in as ${me!.admin.username} (${me!.admin.role}).`)), twoFactorCard, form);
}

interface TwoFactorStatus { enabled: boolean; pending: boolean; recoveryCodesLeft: number }
async function renderTwoFactor(card: HTMLElement): Promise<void> {
  const st = await api<TwoFactorStatus>('GET', '/me/2fa');
  const err = el('p', { class: 'bad', role: 'alert' });
  const shown = (x: unknown): void => { if (!(x instanceof ApiError && x.status === 401)) err.textContent = x instanceof Error ? x.message : 'That did not work.'; };
  const pwInput = (): HTMLInputElement => el('input', { type: 'password', autocomplete: 'current-password', required: true, maxlength: 128, 'aria-label': 'Your password', placeholder: 'Your password' });
  const codeInput = (): HTMLInputElement => el('input', { autocomplete: 'one-time-code', inputmode: 'numeric', required: true, maxlength: 40, 'aria-label': 'Code', placeholder: '6-digit code' });

  if (!st.enabled) {
    const pw = pwInput();
    const start = el('form', { class: 'row' }, pw, el('button', { type: 'submit' }, 'Set up two-factor login'));
    start.addEventListener('submit', (e) => {
      e.preventDefault();
      err.textContent = '';
      api<{ secret: string; uri: string; qrSvg: string }>('POST', '/me/2fa/setup', { password: pw.value }).then((s) => {
        const code = codeInput();
        const confirm = el('form', { class: 'row mt' }, code, el('button', { type: 'submit' }, 'Turn on'));
        confirm.addEventListener('submit', (ev) => {
          ev.preventDefault();
          err.textContent = '';
          api<{ recoveryCodes: string[] }>('POST', '/me/2fa/enable', { code: code.value.trim() }).then((r) => {
            me!.admin.twoFactor = true;
            toast('Two-factor login is on. Your other sessions were logged out.');
            put(card, el('h2', {}, 'Two-factor login'), el('p', { class: 'ok' }, 'On. You will be asked for a code each time you log in.'), recoveryCodesCard(r.recoveryCodes),
              on(el('button', { type: 'button' }, 'I have saved them'), 'click', () => { void renderTwoFactor(card).catch(fail); }));
          }).catch((x: unknown) => { shown(x); code.select(); });
        });
        put(card, el('h2', {}, 'Two-factor login: set up'),
          el('p', {}, '1. In an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy and the like), add an account by scanning this code:'),
          el('img', { class: 'qr', src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s.qrSvg)}`, alt: 'QR code for your authenticator app', width: 200, height: 200 }),
          el('p', { class: 'muted' }, 'Can\'t scan? Enter this key by hand (time-based):'),
          el('pre', { class: 'codes' }, s.secret.match(/.{1,4}/g)!.join(' ')),
          el('p', {}, '2. Type the 6-digit code the app shows:'), confirm, err,
          on(el('button', { class: 'secondary mt', type: 'button' }, 'Cancel'), 'click', () => { void renderTwoFactor(card).catch(fail); }));
        code.focus();
      }).catch(shown);
    });
    put(card, el('h2', {}, 'Two-factor login'),
      el('p', {}, 'Off. With it on, logging in needs your password and a code from an app on your phone, so a stolen password alone is not enough.'),
      el('p', { class: 'muted' }, 'Enter your password to start.'), start, err);
    return;
  }

  const pw = pwInput();
  const offCode = codeInput();
  const off = el('form', { class: 'row' }, pw, offCode, el('button', { class: 'danger', type: 'submit' }, 'Turn off'));
  off.addEventListener('submit', (e) => {
    e.preventDefault();
    err.textContent = '';
    api('POST', '/me/2fa/disable', { password: pw.value, code: offCode.value.trim() }).then(() => {
      me!.admin.twoFactor = false;
      toast('Two-factor login is off.');
      void renderTwoFactor(card).catch(fail);
    }).catch(shown);
  });
  const newCode = codeInput();
  const regen = el('form', { class: 'row' }, newCode, el('button', { class: 'secondary', type: 'submit' }, 'Make new recovery codes'));
  regen.addEventListener('submit', (e) => {
    e.preventDefault();
    err.textContent = '';
    api<{ recoveryCodes: string[] }>('POST', '/me/2fa/recovery-codes', { code: newCode.value.trim() }).then((r) => {
      put(card, el('h2', {}, 'Two-factor login'), el('p', {}, 'Your old recovery codes no longer work.'), recoveryCodesCard(r.recoveryCodes),
        on(el('button', { type: 'button' }, 'I have saved them'), 'click', () => { void renderTwoFactor(card).catch(fail); }));
    }).catch(shown);
  });
  put(card, el('h2', {}, 'Two-factor login'),
    el('p', { class: 'ok' }, `On. ${st.recoveryCodesLeft} recovery code${st.recoveryCodesLeft === 1 ? '' : 's'} left.`),
    st.recoveryCodesLeft <= 3 ? el('p', { class: 'bad' }, 'You are running low on recovery codes. Make new ones below.') : null,
    el('h3', {}, 'New recovery codes'), el('p', { class: 'muted' }, 'Needs a current code from your app. The old codes stop working.'), regen,
    el('h3', { class: 'mt' }, 'Turn off'), el('p', { class: 'muted' }, 'Needs your password and a code from your app (or a recovery code).'), off, err);
}

// ── boot ─────────────────────────────────────────────────────────────────────
api<Me | { admin: null }>('GET', '/session')
  .then((s) => { if (s.admin) { me = s as Me; csrf = me.csrf; } route(); })
  .catch(() => showLogin());
