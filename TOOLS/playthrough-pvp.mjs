// 26.11.25.9 11:12PM
/**
 * Two-player smoke test against a running server: player A breaks into player B's parlor
 * (B logged off), fights, yells, and mails B; then B logs on and finds it all at the desk.
 * Usage: node TOOLS/playthrough-pvp.mjs https://your-dev-site
 */
const base = process.argv[2];
if (!base) { console.error('usage: node TOOLS/playthrough-pvp.mjs <base-url>'); process.exit(1); }
const plain = (rt) => (rt ?? []).map((t) => t.t).join('');

function client() {
  const c = { cookie: '', csrf: '' };
  c.call = async (method, path, body) => {
    const headers = { 'content-type': 'application/json' };
    if (c.cookie) headers.cookie = c.cookie;
    if (c.csrf) headers['x-csrf-token'] = c.csrf;
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) c.cookie = set.split(';')[0];
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  c.press = async (scene, label, extra = {}) => {
    const b = scene.buttons.find((x) => x.label === label);
    if (!b) throw new Error(`no "${label}" in [${scene.buttons.map((x) => x.label)}]`);
    const r = await c.call('POST', '/api/action', { token: b.token, ...extra });
    if (r.status !== 200) throw new Error(`${label} → ${r.status} ${JSON.stringify(r.json)}`);
    return r.json.scene;
  };
  c.answer = async (scene, extra) => (await c.call('POST', '/api/action', { token: scene.input.token, ...extra })).json.scene;
  return c;
}
const line = (tag, s) => console.log(`[${tag}] ${plain(s.text).replace(/\n+/g, ' / ').slice(0, 230)}`);

const id = Math.random().toString(36).slice(2, 6);
const mk = async (who) => {
  const c = client();
  const r = await c.call('POST', '/api/auth/register', {
    logonName: `pvp_${who}_${id}`, displayName: `${who}${id}`, parlorName: `${who} Rest ${id}`, password: `pw-${who}-${id}-long`, email: `${who}${id}@example.invalid`, sex: who === 'A' ? 'm' : 'f',
  });
  if (r.status !== 200) throw new Error(`register ${who}: ${JSON.stringify(r.json)}`);
  c.csrf = r.json.session.csrf;
  c.scene = r.json.scene;
  c.name = `${who}${id}`;
  return c;
};

const a = await mk('A');
const b = await mk('B');
// B takes one turn so B has Bury Points, then logs off.
let sb = await b.press(b.scene, 'Continue'); sb = await b.press(sb, 'Continue');
sb = await b.press(sb, 'Wait for customer');
if (sb.customer) sb = await b.press(sb, 'Done');
await b.call('POST', '/api/auth/logout', {});
console.log('B logged off');

let s = await a.press(a.scene, 'Continue'); s = await a.press(s, 'Continue');
s = await a.press(s, 'Town map'); s = await a.press(s, 'Competition');
line('A at the parlors', s);
s = await a.press(s, 'Look');
console.log('[A looks]', s.rankings.map((r) => `${r.rank}.${r.name}(${r.bp}${r.status ? `, ${r.status}` : ''})`).join('  '));
s = await a.press(s, 'Back');
s = await a.press(s, 'Visit');
const search = await a.call('GET', `/api/players/search?q=${encodeURIComponent(b.name)}`);
console.log('[A searches]', JSON.stringify(search.json.players));
s = await a.answer(s, { playerId: search.json.players[0].id });
line('A in front', s);
const blocked = await client().call('POST', '/api/auth/login', { logonName: `pvp_B_${id}`, password: `pw-B-${id}-long` });
console.log('[B tries to log on while A is outside] →', blocked.status, blocked.json.error?.message);
s = await a.press(s, 'Try Door'); line('A inside', s);
s = await a.press(s, 'Attack'); line('A attacks', s);
for (let i = 0; i < 30 && s.buttons.some((x) => x.label === 'Attack'); i++) { s = await a.press(s, 'Attack'); }
line('fight over', s);
console.log('[meters]', JSON.stringify(s.battle));
s = await a.press(s, 'Continue');
s = await a.answer(s, { text: 'See you in the funeral business!' });
line('after the yell', s);
for (let i = 0; i < 4 && !s.buttons.some((x) => x.label === 'Funeral Home'); i++) { s = await a.press(s, 'Leave'); line('  leaving', s); }
s = await a.press(s, 'Funeral Home');
s = await a.press(s, 'Mail');
s = await a.answer(s, { playerId: search.json.players[0].id });
s = await a.answer(s, { text: 'No hard feelings.\nLet us do lunch.' });
line('A mailed B', s);
await a.call('POST', '/api/auth/logout', {});

const b2 = client();
const lb = await b2.call('POST', '/api/auth/login', { logonName: `pvp_B_${id}`, password: `pw-B-${id}-long` });
b2.csrf = lb.json.session.csrf;
console.log('[B logs on] news crime:', lb.status);
let t = await b2.press(lb.json.scene, 'Crime');
console.log('[crime section]', plain(t.news.body).replace(/\n+/g, ' / ').slice(0, 300));
t = await b2.press(t, 'Continue');
for (let i = 0; i < 8; i++) {
  line(`B desk ${i + 1}`, t);
  const next = t.buttons.find((x) => x.label === 'Reply') ? 'Continue' : t.buttons.find((x) => x.label === 'Continue') ? 'Continue' : null;
  if (!next) break;
  t = await b2.press(t, next);
}
const pub = await client().call('GET', '/api/rankings');
console.log('[public rankings]', pub.status, pub.json.rankings?.slice(0, 5).map((r) => `${r.rank}.${r.name}`).join(' '));
await b2.call('POST', '/api/auth/logout', {});
console.log('Done.');
