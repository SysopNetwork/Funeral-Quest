// 26.11.26.6 01:22AM
/**
 * Funeral Quest browser client. A renderer for the server's Scenes (ARCHITECTURE §3.2): it
 * holds no game rules. Layout after the original Flash shell (welcome.swf): wood frame,
 * parchment status panel, picture window, text area and tab buttons; the Funeral Times on a
 * brick wall; the rankings board; parchment popups; the Deathville map.
 */
import './styles.css';
import { findAsset, type AssetManifest } from '../../shared/assets.js';
import type { Button, Scene } from '../../shared/protocol.js';
import { api, ApiFailure, Push, type PushMessage, type ServerInfo } from './api.js';
import { clear, el, plain, rich } from './dom.js';
import { pollBuild } from './update-notice.js';

const app = document.getElementById('app')!;
let manifest: AssetManifest | null = null;
let current: Scene | null = null;
let busy = false;
let lastPictures = '';
let chatLog: HTMLElement | null = null;
let pushWasDown = false;
const push = new Push(onPush, (up) => {
  document.body.classList.toggle('push-down', !up);
  // A deploy restarts the server and drops the live connection: when it comes back, check the build.
  if (up && pushWasDown) void pollBuild('/api/health', __FQ_BUILD__);
  pushWasDown = !up;
});

// ── preferences ──────────────────────────────────────────────────────────────
const prefs = {
  get sound(): boolean { try { return localStorage.getItem('fq.sound') !== 'off'; } catch { return true; } },
  set sound(on: boolean) { try { localStorage.setItem('fq.sound', on ? 'on' : 'off'); } catch { /* private mode */ } },
};

// ── assets ───────────────────────────────────────────────────────────────────
async function loadManifest(): Promise<void> {
  if (manifest) return;
  try { manifest = (await (await fetch('/assets/manifest.json')).json()) as AssetManifest; } catch { manifest = null; }
}
function assetUrl(key: string | undefined): string | null {
  if (!key || !manifest) return null;
  const a = findAsset(manifest, key);
  return a && a.kind !== 'blank' ? `/assets/${a.file}` : null;
}
function playSounds(keys: Array<string | undefined>): void {
  if (!prefs.sound || !manifest) return;
  for (const k of keys) {
    const a = k ? findAsset(manifest, k) : undefined;
    const s = a?.sounds[0];
    if (s) { void new Audio(`/assets/${s.file}`).play().catch(() => undefined); return; }
  }
}

// ── chrome: credits, ticker, errors ──────────────────────────────────────────
function credits(): HTMLElement {
  // Each credit is one unbreakable item; lines wrap only between items, so nothing is split.
  const line = (...items: Array<Node | string>): HTMLElement => el('p', {}, ...items.map((i) => el('span', {}, i)));
  return el('footer', { class: 'credits' },
    line('Funeral Quest © 2001 Robinson Technologies',
      el('a', { href: 'https://www.rtsoft.com/pages/funeral_quest.php', target: '_blank', rel: 'noopener' }, 'More about the original game')),
    line(el('span', {}, 'Created by ', el('strong', {}, 'Seth A. Robinson')), 'Art by Akiko Robinson', 'Additional design by Greg Smith'),
    line(el('span', {}, 'This product includes software written by Seth A. Robinson ', el('span', { class: 'nobr' }, '( www.rtsoft.com ).'))),
    line('Modern edition Created with Love <3 by Mark Laudenbach in Iowa, USA!'));
}

let tickerTimer: number | undefined;
function ticker(text: string): void {
  const t = document.querySelector('.ticker');
  if (!t) return;
  t.textContent = text;
  t.classList.add('show');
  window.clearTimeout(tickerTimer);
  tickerTimer = window.setTimeout(() => t.classList.remove('show'), 9000);
}

function showError(err: unknown): void {
  if (err instanceof ApiFailure && (err.status === 401 || err.code === 'NOT_LOGGED_ON')) {
    push.stop();
    void showLogon(err.message);
    return;
  }
  const msg = err instanceof ApiFailure ? err.message : 'Something went wrong. Please try again.';
  const bar = document.querySelector('.errorbar');
  if (bar) {
    bar.textContent = msg;
    bar.classList.add('show');
    window.setTimeout(() => bar.classList.remove('show'), 7000);
  } else {
    alertBox(msg);
  }
}
function alertBox(msg: string): void {
  const box = el('div', { class: 'errorbar show', role: 'alert' }, msg);
  app.prepend(box);
}

// ── push ─────────────────────────────────────────────────────────────────────
function onPush(m: PushMessage): void {
  if (m.type === 'reconnect') { void api.scene().then(renderScene).catch(showError); return; }
  if (m.type === 'broadcast') ticker(plain(m.text));
  if ((m.type === 'chat' || m.type === 'broadcast') && chatLog) {
    chatLog.append(rich(m.text, 'rich chatline'));
    chatLog.scrollTop = chatLog.scrollHeight;
  }
}

/** The big logo, outside the game: a link back to the main (logon) page. */
function homeLogo(): HTMLElement {
  const a = el('a', { class: 'logo-link', href: '/', title: 'Back to the main page' },
    el('img', { class: 'logo', src: '/ui/logo.webp', alt: 'Funeral Quest: back to the main page' }));
  a.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // let the browser open a new tab
    e.preventDefault();
    void showLogon();
  });
  return a;
}

// ── logon / new player ───────────────────────────────────────────────────────
async function showLogon(message?: string): Promise<void> {
  current = null;
  chatLog = null;
  clear(app);
  let info: ServerInfo | null = null;
  try { info = await api.server(); } catch { /* shown below */ }

  const err = el('p', { class: 'form-error', role: 'alert' }, message ?? '');
  const logon = el('form', { class: 'gate logon-form', 'aria-labelledby': 'logon-title' },
    el('h2', { class: 'gate-head', id: 'logon-title' }, 'Welcome to Deathville'),
    el('div', { class: 'sheet' },
      el('p', { class: 'sheet-prompt' }, 'Please enter your name and password.'),
      el('label', { class: 'field' }, el('span', {}, 'Logon Name'), el('input', { name: 'logon', autocomplete: 'username', required: true, maxlength: 20 })),
      el('label', { class: 'field' }, el('span', {}, 'Password'), el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, maxlength: 128 })),
      err),
    el('div', { class: 'tabs gate-tabs' }, el('button', { type: 'submit', class: 'tab' }, 'LOGON'), el('button', { type: 'button', class: 'tab', 'data-new': '1' }, 'NEW USER')));

  const page = el('div', { class: 'logon' },
    homeLogo(),
    el('div', { class: 'logon-info' },
      info ? el('p', { class: 'gamestats' }, `${info.name} - Day ${info.gameDay} - ${info.playersOnline} of ${info.players} players on now${info.tournament.enabled ? ` - Tournament: ${info.tournament.days} days` : ''}`) : el('p', { class: 'form-error' }, 'Connecting to server...'),
      info && info.logonMessage.length ? rich(info.logonMessage, 'rich servernews') : null),
    logon,
    info?.publicRankings ? el('p', { class: 'links' }, el('a', { href: '#rankings', 'data-rankings': '1' }, 'View Parlor Rankings')) : null,
    credits());
  app.append(page);

  logon.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(logon);
    err.textContent = '';
    api.login(String(f.get('logon')), String(f.get('password')))
      .then((r) => startGame(r.scene))
      .catch((x: unknown) => { err.textContent = x instanceof ApiFailure ? x.message : 'Bad name or password.'; });
  });
  logon.querySelector('[data-new]')!.addEventListener('click', () => showRegister(info));
  page.querySelector('[data-rankings]')?.addEventListener('click', (e) => { e.preventDefault(); void showPublicRankings(); });
  (logon.querySelector('input') as HTMLInputElement).focus();
}

function showRegister(info: ServerInfo | null): void {
  clear(app);
  const err = el('p', { class: 'form-error', role: 'alert' }, info && !info.signupsOpen ? (info.signupsClosedReason ?? '') : '');
  const field = (label: string, name: string, attrs: Record<string, string | number | boolean> = {}, cls = ''): HTMLElement =>
    el('label', { class: `field ${cls}` }, el('span', {}, label), el('input', { name, required: true, ...attrs }));
  const form = el('form', { class: 'gate register-form', 'aria-labelledby': 'register-title' },
    el('h2', { class: 'gate-head', id: 'register-title' }, 'New Player'),
    el('div', { class: 'sheet' },
      el('p', { class: 'sheet-prompt' }, 'So you would like to enter the death care industry, would you?'),
      el('div', { class: 'grid2' },
        field("What's your name?", 'displayName', { maxlength: 20, minlength: 3 }),
        el('fieldset', { class: 'field' }, el('legend', {}, "What's your sex?"),
          el('div', { class: 'choices' },
            el('label', { class: 'choice' }, el('input', { type: 'radio', name: 'sex', value: 'm', required: true }), el('span', {}, 'Male')),
            el('label', { class: 'choice' }, el('input', { type: 'radio', name: 'sex', value: 'f' }), el('span', {}, 'Female')))),
        field('Ok, great. What would you like to call your new business?', 'parlorName', { maxlength: 20, minlength: 3 }, 'full')),
      el('h3', { class: 'sheet-rule' }, 'Your account'),
      el('div', { class: 'grid2' },
        field('Logon Name', 'logonName', { maxlength: 20, minlength: 3, autocomplete: 'username', pattern: '[A-Za-z0-9_.\\-]+', title: 'Letters, numbers, dots, dashes and underscores' }),
        field('Email', 'email', { type: 'email', maxlength: 254, autocomplete: 'email' }),
        field('Password', 'password', { type: 'password', minlength: 8, maxlength: 128, autocomplete: 'new-password' }),
        field('Password Verify', 'password2', { type: 'password', minlength: 8, maxlength: 128, autocomplete: 'new-password' })),
      el('p', { class: 'hint' }, 'Other players will see your name and parlor. Write your logon name and password down!'),
      err),
    el('div', { class: 'tabs gate-tabs' }, el('button', { type: 'button', class: 'tab', 'data-back': '1' }, 'BACK'), el('button', { type: 'submit', class: 'tab' }, 'CREATE ACCOUNT')));
  app.append(el('div', { class: 'logon' }, homeLogo(), form, credits()));
  form.querySelector('[data-back]')!.addEventListener('click', () => void showLogon());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(form);
    if (f.get('password') !== f.get('password2')) { err.textContent = "Your passwords don't match!  Try again, genius."; return; }
    api.register({
      logonName: String(f.get('logonName')), displayName: String(f.get('displayName')), parlorName: String(f.get('parlorName')),
      password: String(f.get('password')), email: String(f.get('email')), sex: f.get('sex') === 'f' ? 'f' : 'm',
    }).then((r) => startGame(r.scene)).catch((x: unknown) => { err.textContent = x instanceof ApiFailure ? x.message : 'Could not create the account.'; });
  });
}

async function showPublicRankings(): Promise<void> {
  clear(app);
  let rows: Awaited<ReturnType<typeof api.rankings>> = [];
  try { rows = await api.rankings(); } catch { /* disabled or offline */ }
  const back = el('button', { class: 'tab' }, 'Continue');
  back.addEventListener('click', () => void showLogon());
  app.append(el('div', { class: 'logon' }, homeLogo()), el('div', { class: 'board' }, el('h1', {}, 'Funeral Quest Rankings'), rankingTable(rows.map((r) => ({ ...r, status: '' }))), back), credits());
}

// ── the game ─────────────────────────────────────────────────────────────────
async function startGame(scene: Scene): Promise<void> {
  await loadManifest();
  clear(app);
  const soundBtn = el('button', { class: 'chip', 'aria-pressed': String(prefs.sound) }, prefs.sound ? 'Sound: on' : 'Sound: off');
  soundBtn.addEventListener('click', () => {
    prefs.sound = !prefs.sound;
    soundBtn.textContent = prefs.sound ? 'Sound: on' : 'Sound: off';
    soundBtn.setAttribute('aria-pressed', String(prefs.sound));
  });
  const exit = el('button', { class: 'chip' }, 'Exit');
  exit.addEventListener('click', () => {
    push.stop();
    api.logout().catch(() => undefined).finally(() => void showLogon('You have logged off. Come back tomorrow!'));
  });
  app.append(
    el('div', { class: 'topbar' }, gameLogo(),
      el('div', { class: 'ticker', 'aria-live': 'polite' }), el('span', { class: 'offline' }, 'reconnecting…'), soundBtn, exit),
    el('div', { class: 'errorbar', role: 'alert' }),
    el('div', { id: 'announce', class: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' }),
    el('main', { id: 'view' }),
    credits());
  push.start();
  renderScene(scene);
}

/**
 * The small logo in the game: home to the desk, only where the server says the screen allows it
 * (scene.home: never during a sale, a fight, a risk or a popup). Elsewhere it does nothing.
 */
function gameLogo(): HTMLElement {
  const b = el('button', { type: 'button', class: 'logo-home', title: 'Back to your desk', 'aria-label': 'Funeral Quest: back to your desk' },
    el('img', { class: 'logo small', src: '/ui/logo.webp', alt: '' }));
  b.addEventListener('click', () => void goHome());
  return b;
}
function updateHomeLogo(scene: Scene): void {
  const b = document.querySelector<HTMLButtonElement>('.logo-home');
  if (!b) return;
  b.disabled = !scene.home;
  b.title = scene.home ? 'Back to your desk' : 'Finish what you are doing first';
}
async function goHome(): Promise<void> {
  if (busy || !current?.home) return;
  busy = true;
  document.body.classList.add('busy');
  try { renderScene(await api.home()); } catch (e) { showError(e); } finally {
    busy = false;
    document.body.classList.remove('busy');
  }
}

async function press(button: Button): Promise<void> {
  if (busy) return;
  busy = true;
  document.body.classList.add('busy');
  try { renderScene(await api.act({ token: button.token })); } catch (e) { showError(e); } finally {
    busy = false;
    document.body.classList.remove('busy');
  }
}

async function answer(token: string, extra: { text?: string; playerId?: number | null }): Promise<void> {
  try { renderScene(await api.act({ token, ...extra })); } catch (e) { showError(e); }
}

function buttonsBar(scene: Scene, className = 'tabs'): HTMLElement {
  const bar = el('nav', { class: className, 'aria-label': 'Choices' });
  scene.buttons.forEach((b, i) => {
    const btn = el('button', { class: 'tab', 'data-key': i + 1 }, b.label);
    btn.addEventListener('click', () => void press(b));
    bar.append(btn);
  });
  return bar;
}

function statusPanel(scene: Scene): HTMLElement {
  const s = scene.status;
  const meter = el('div', { class: 'luck', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': s.luck, 'aria-label': `Luck ${s.luck}` },
    el('span', { class: 'luck-label' }, 'LUCK METER'), el('div', { class: 'luck-bar' }, el('div', { class: 'luck-fill' })));
  (meter.querySelector('.luck-fill') as HTMLElement).style.height = `${Math.max(0, Math.min(100, s.luck))}%`;
  const tag = (kind: string, n: number): HTMLElement => el('span', { class: `tag tag-${kind}`, title: `${kind} tags` }, n.toLocaleString());
  return el('aside', { class: 'parchment' }, meter,
    el('dl', {},
      el('dt', {}, 'Bury Points earned today:'), el('dd', {}, s.bpToday.toLocaleString()),
      el('dt', {}, 'Total Bury Points:'), el('dd', {}, s.bpTotal.toLocaleString()),
      el('dt', {}, 'Turns left:'), el('dd', {}, String(s.turns)),
      el('dt', {}, 'Casket Tags:'), el('dd', { class: 'tags' }, tag('wood', s.tags.wood), tag('silver', s.tags.silver), tag('gold', s.tags.gold))));
}

/**
 * Play-once animations (morning coffee, the money bag...) must start over each time the picture
 * changes to them. Chrome keeps one decoded image per URL, so a second showing of the same URL
 * sits on its last frame (measured). Each fresh showing therefore gets its own object URL over a
 * Blob downloaded once. Same picture as before (a button press that keeps it) reuses the current
 * URL, so it doesn't restart.
 */
const onceBlobs = new Map<string, Promise<Blob>>();
const onceShown = new Map<string, string>();
let picturesChanged = true;
function layer(key: string | undefined): HTMLImageElement | null {
  const url = assetUrl(key);
  if (!url || !key || !manifest) return null;
  const img = el('img', { class: 'layer', alt: '' });
  const a = findAsset(manifest, key);
  if (a?.kind !== 'animation' || a.loop !== false) { img.src = url; return img; }
  const current = onceShown.get(url);
  if (current && !picturesChanged) { img.src = current; return img; }
  let blob = onceBlobs.get(url);
  if (!blob) {
    blob = fetch(url).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); });
    onceBlobs.set(url, blob);
    blob.catch(() => onceBlobs.delete(url));
  }
  blob.then((b) => {
    const fresh = URL.createObjectURL(b);
    const old = onceShown.get(url);
    if (old) URL.revokeObjectURL(old);
    onceShown.set(url, fresh);
    img.src = fresh;
  }).catch(() => { img.src = url; });
  return img;
}

function stage(scene: Scene): HTMLElement {
  const box = el('div', { class: 'stage', role: 'img', 'aria-label': scene.customer ? `${scene.location}: ${scene.customer.income} customer, ${scene.customer.mood}` : scene.location });
  box.append(...[layer(scene.background), layer(scene.picture)].filter((x): x is HTMLImageElement => x !== null));
  if (scene.customer) {
    box.append(el('div', { class: 'customer-panel' }, el('div', {}, 'Class: ', el('strong', {}, scene.customer.income)), el('div', {}, 'Mood: ', el('strong', {}, scene.customer.mood))));
  }
  return box;
}

function battleMeters(scene: Scene): HTMLElement | null {
  if (!scene.battle) return null;
  const bar = (who: { name: string; hp: number; hpMax: number }, cls: string): HTMLElement => {
    const fill = el('div', { class: `hp-fill ${cls}` });
    fill.style.width = `${who.hpMax > 0 ? Math.max(0, (who.hp / who.hpMax) * 100) : 0}%`;
    return el('div', { class: 'hp' }, el('span', {}, `${who.name} - ${who.hp}/${who.hpMax} hitpoints`), el('div', { class: 'hp-bar' }, fill));
  };
  return el('div', { class: 'battle' }, bar(scene.battle.me, 'me'), bar(scene.battle.him, 'him'));
}

function rankingTable(rows: Array<{ rank: number; name: string; sex: string; parlor: string; bp: number; status: string }>): HTMLElement {
  const body = el('tbody');
  for (const r of rows) {
    body.append(el('tr', {}, el('td', {}, String(r.rank)), el('td', {}, r.name), el('td', { class: r.sex === 'F' ? 'f' : '' }, r.sex),
      el('td', {}, r.parlor), el('td', { class: 'num' }, r.bp.toLocaleString()), el('td', {}, r.status)));
  }
  return el('table', { class: 'rankings' },
    el('thead', {}, el('tr', {}, el('th', {}, '#'), el('th', {}, 'Name'), el('th', {}, 'Sex'), el('th', {}, 'Parlor'), el('th', { class: 'num' }, 'Bury Points'), el('th', {}, ''))),
    body);
}

/** Hotspots on the original Deathville map art (percent of the 898×679 image). */
const MAP_SPOTS: Record<string, [number, number, number, number]> = {
  'Spirit University': [5.8, 4.7, 16.7, 17.7], "Yang's": [8.6, 31.2, 15.6, 15.5], 'Pale Horse Cafe': [44.2, 15.0, 11.1, 19.1],
  Church: [34.7, 37.1, 11.7, 15.5], 'Funeral Home': [59.2, 34.9, 15.0, 18.4], Competition: [79.8, 32.7, 17.3, 29.5],
  'Di-Mart': [56.5, 57.7, 14.5, 15.5], Hospital: [35.9, 66.6, 12.8, 21.4], Bank: [5.2, 72.2, 12.2, 19.4],
};

function renderMap(scene: Scene): HTMLElement {
  const map = el('div', { class: 'map' }, el('img', { src: '/ui/map.webp', alt: 'Deathville map' }));
  for (const b of scene.buttons) {
    const spot = MAP_SPOTS[b.label];
    if (!spot) continue;
    const a = el('button', { class: 'spot', title: b.label, 'aria-label': b.label }, el('span', {}, b.label));
    a.style.left = `${spot[0]}%`; a.style.top = `${spot[1]}%`; a.style.width = `${spot[2]}%`; a.style.height = `${spot[3]}%`;
    a.addEventListener('click', () => void press(b));
    map.append(a);
  }
  return el('div', { class: 'frame map-frame' }, map, buttonsBar(scene, 'tabs map-list'));
}

function renderNews(scene: Scene): HTMLElement {
  const n = scene.news!;
  return el('div', { class: 'brick' },
    el('div', { class: 'notices' },
      el('section', { class: 'notice' }, el('h2', {}, 'Top Seller Of The Day'), rich(n.topToday)),
      el('section', { class: 'notice' }, el('h2', {}, "Yesterday's Top Seller"), rich(n.topYesterday))),
    el('article', { class: 'paper' },
      el('header', {}, el('h1', {}, 'Funeral Times'), el('div', { class: 'dateline' }, el('span', {}, n.date), el('span', {}, n.section === 'front' ? 'Front Page' : 'Crime'), el('span', { class: 'since' }, 'since 1945.'))),
      rich(n.body, 'rich newsbody'),
      buttonsBar(scene, 'tabs paper-tabs')));
}

function renderChat(scene: Scene): HTMLElement {
  chatLog = el('div', { class: 'chatlog', role: 'log', 'aria-live': 'polite' }, rich(scene.text, 'rich chatline'));
  const input = el('input', { class: 'chatinput', maxlength: 300, 'aria-label': 'Say something (/? for help)', placeholder: 'Say something... (/? for help)' });
  const form = el('form', { class: 'chatform' }, input, el('button', { class: 'tab', type: 'submit' }, 'Send'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = input.value.trim();
    if (!t) return;
    if (!push.say(t)) showError(new ApiFailure(0, 'OFFLINE', 'The cafe connection dropped - reconnecting. Try again in a moment.'));
    input.value = '';
  });
  queueMicrotask(() => input.focus());
  return el('div', { class: 'frame chat-frame' }, el('h2', { class: 'chat-title' }, 'Pale Horse Cafe'), chatLog, form, buttonsBar(scene));
}

function renderGame(scene: Scene): HTMLElement {
  const text = el('div', { class: 'textarea' },
    scene.description ? rich(scene.description, 'rich description') : null,
    scene.kind === 'rankings' && scene.rankings ? el('div', { class: 'board inline' }, el('h1', {}, 'Funeral Quest Rankings'), rankingTable(scene.rankings)) : null,
    rich(scene.text));
  // Screens with no art (inventory, rankings, mail) put the text beside the status sheet
  // instead of leaving an empty black picture window.
  const hasArt = Boolean(assetUrl(scene.picture) || assetUrl(scene.background) || scene.battle);
  const frame = el('div', { class: 'frame' },
    el('div', { class: 'frame-head' }, el('span', { class: 'location' }, scene.location), scene.statusLine ? el('span', { class: 'statusline' }, scene.statusLine) : null),
    hasArt
      ? el('div', { class: 'upper' }, statusPanel(scene), el('div', { class: 'window' }, stage(scene), battleMeters(scene)))
      : el('div', { class: 'upper noart' }, statusPanel(scene), text),
    hasArt ? text : null,
    buttonsBar(scene));
  return frame;
}

function renderScene(scene: Scene): void {
  const view = document.getElementById('view');
  if (!view) return;
  current = scene;
  updateHomeLogo(scene);
  if (scene.kind !== 'chat') chatLog = null;
  clear(view);
  const pics = `${scene.picture ?? ''}|${scene.background ?? ''}`;
  picturesChanged = pics !== lastPictures;
  const node = scene.kind === 'news' ? renderNews(scene) : scene.kind === 'map' ? renderMap(scene) : scene.kind === 'chat' ? renderChat(scene) : renderGame(scene);
  view.append(node);
  if (scene.notice) ticker(scene.notice);
  announce(scene);
  if (scene.input) view.append(popup(scene));

  if (picturesChanged) { playSounds([scene.picture, scene.background]); lastPictures = pics; }
  const first = view.querySelector<HTMLElement>('.popup input, .popup textarea, .tabs .tab');
  if (first && !scene.input) first.focus({ preventScroll: true });
}

/** Screen readers hear each new scene once: where you are and what happened (not the whole page). */
function announce(scene: Scene): void {
  const live = document.getElementById('announce');
  if (!live) return;
  live.textContent = '';
  const said = scene.kind === 'news' ? `${scene.location}. ${plain(scene.news?.body).slice(0, 400)}` : `${scene.location}. ${plain(scene.text)}`;
  window.setTimeout(() => { live.textContent = said; }, 50);
}

/** Text and player-name popups (original i_get_text / i_getname), on the game's parchment sheet. Cancel sends no text, like the original's 12ABORT12. */
function popup(scene: Scene): HTMLElement {
  const req = scene.input!;
  const overlay = el('div', { class: 'popup', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'popup-title' });
  const cancel = el('button', { type: 'button', class: 'tab' }, 'CANCEL');
  const sheet = el('div', { class: 'sheet' }, rich(req.prompt, 'rich prompt'));
  const title = req.type === 'player' ? 'Find a Player' : scene.location;
  const form = el('form', { class: 'gate popup-form' }, el('h2', { class: 'gate-head', id: 'popup-title' }, title), sheet);
  if (req.type === 'text') {
    const multi = (req.maxLength ?? 200) > 300;
    const label = plain(req.prompt);
    const input = multi ? el('textarea', { rows: 8, maxlength: req.maxLength ?? 2000, 'aria-label': label }) : el('input', { maxlength: req.maxLength ?? 200, 'aria-label': label });
    input.value = req.initial ?? '';
    sheet.append(input);
    form.append(el('div', { class: 'tabs gate-tabs' }, cancel, el('button', { type: 'submit', class: 'tab' }, 'SUBMIT')));
    form.addEventListener('submit', (e) => { e.preventDefault(); void answer(req.token, { text: input.value }); });
    queueMicrotask(() => input.focus());
  } else {
    const input = el('input', { type: 'search', placeholder: 'Enter a full or partial name', 'aria-label': 'Player name', autocomplete: 'off' });
    const results = el('ul', { class: 'results', 'aria-live': 'polite' });
    let timer: number | undefined;
    input.addEventListener('input', () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const q = input.value.trim();
        clear(results);
        if (!q) return;
        api.searchPlayers(q).then((list) => {
          clear(results);
          if (list.length === 0) results.append(el('li', { class: 'none' }, 'Sorry, nobody by that name lives around here!'));
          for (const p of list) {
            const b = el('button', { type: 'button' }, el('span', { class: 'who' }, p.displayName), el('span', { class: 'parlor' }, p.parlorName));
            b.addEventListener('click', () => void answer(req.token, { playerId: p.id }));
            results.append(el('li', {}, b));
          }
        }).catch(showError);
      }, 250);
    });
    sheet.append(input, results);
    form.append(el('div', { class: 'tabs gate-tabs' }, cancel));
    form.addEventListener('submit', (e) => { e.preventDefault(); results.querySelector('button')?.click(); });
    queueMicrotask(() => input.focus());
  }
  cancel.addEventListener('click', () => void answer(req.token, req.type === 'player' ? { playerId: null } : {}));
  overlay.append(form);
  return overlay;
}

// Keyboard: 1-9 press the matching button (when not typing).
document.addEventListener('keydown', (e) => {
  if (!current || current.input || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  const n = Number.parseInt(e.key, 10);
  const b = current.buttons[n - 1];
  if (n >= 1 && b) { e.preventDefault(); void press(b); }
});

// ── boot ─────────────────────────────────────────────────────────────────────
async function boot(): Promise<void> {
  try {
    const s = await api.session();
    if (s.player) { await startGame(await api.scene()); return; }
  } catch { /* fall through to the logon screen */ }
  await showLogon();
}

void boot();
