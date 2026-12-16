// 26.11.25.6 10:56PM
/**
 * Smoke test against a running server: registers a throwaway player and plays through the
 * newspaper, the morning, a few customers (selling, then Done), a re-logon and logoff.
 * Usage: node TOOLS/playthrough.mjs https://your-dev-site
 */
const base = process.argv[2];
if (!base) { console.error('usage: node TOOLS/playthrough.mjs <base-url>'); process.exit(1); }

let cookie = '';
let csrf = '';
const plain = (rt) => (rt ?? []).map((t) => t.t).join('');

async function call(method, path, body, withCsrf = true) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  if (withCsrf && csrf) headers['x-csrf-token'] = csrf;
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}
const press = async (scene, label) => {
  const b = scene.buttons.find((x) => x.label === label);
  if (!b) throw new Error(`no "${label}" in [${scene.buttons.map((x) => x.label)}]`);
  const r = await call('POST', '/api/action', { token: b.token });
  if (r.status !== 200) throw new Error(`action ${label} → ${r.status} ${JSON.stringify(r.json)}`);
  return r.json.scene;
};
const show = (tag, s) => console.log(`\n[${tag}] ${s.location} | turns ${s.status.turns} BP ${s.status.bpToday}/${s.status.bpTotal} luck ${s.status.luck} tags ${JSON.stringify(s.status.tags)}`
  + `${s.picture ? ` | pic ${s.picture}` : ''}\n  ${plain(s.text).replace(/\n+/g, ' / ').slice(0, 260)}\n  buttons: ${s.buttons.map((b) => b.label).join(' · ')}`);

const id = Math.random().toString(36).slice(2, 7);
const reg = await call('POST', '/api/auth/register', {
  logonName: `smoke_${id}`, displayName: `Smoke${id}`, parlorName: `Test Parlor ${id}`.slice(0, 20),
  password: `pw-${id}-long-enough`, email: `smoke_${id}@example.invalid`, sex: 'f',
}, false);
console.log('register →', reg.status, reg.json.error?.message ?? 'ok');
if (reg.status !== 200) process.exit(1);
csrf = reg.json.session.csrf;
let s = reg.json.scene;
console.log(`[news] ${s.news.date} | ${plain(s.news.body).replace(/\n+/g, ' / ').slice(0, 160)} | top today: ${plain(s.news.topToday)}`);

const noCsrf = await call('POST', '/api/action', { token: s.buttons[0].token }, false);
console.log('action without CSRF →', noCsrf.status, noCsrf.json.error?.code);

s = await press(s, 'Continue'); show('morning', s);
s = await press(s, 'Continue'); show('desk', s);

for (let i = 0; i < 6; i++) {
  s = await press(s, 'Wait for customer');
  show(`wait ${i + 1}`, s);
  if (s.customer) {
    for (const move of ['Sympathy', 'Soft Sell', 'Hard Sell']) {
      if (!s.customer) break;
      s = await press(s, move);
      show(`  ${move} (${s.customer?.mood ?? 'gone'})`, s);
    }
    if (s.customer) { s = await press(s, 'Done'); show('  Done', s); }
  } else if (s.input) {
    console.log('  (an input popup - cancelling)');
    s = (await call('POST', '/api/action', { token: s.input.token, playerId: null })).json.scene;
  }
  // Any other screen (risk, arson offer, results): take the first option until back at the desk.
  for (let guard = 0; guard < 5 && !s.buttons.some((b) => b.label === 'Wait for customer'); guard++) {
    const label = s.buttons.some((b) => b.label === 'Continue') ? 'Continue' : s.buttons.some((b) => b.label === 'No Thanks') ? 'No Thanks' : s.buttons[0].label;
    s = await press(s, label);
    show(`  -> ${label}`, s);
  }
}

// Town tour: every location on the map, then the inventory.
for (const place of ["Yang's", 'Bank', 'Di-Mart', 'Spirit University', 'Hospital', 'Church']) {
  s = await press(s, 'Town map');
  s = await press(s, place);
  show(`town: ${place}`, s);
  s = await press(s, 'Leave');
  s = await press(s, 'Funeral Home');
}
s = await press(s, 'Inventory');
show('inventory', s);
s = await press(s, 'Back');

const stale = await call('POST', '/api/action', { token: 'not-a-real-token' });
console.log('\nstale token →', stale.status, stale.json.scene?.notice);

await call('POST', '/api/auth/logout', {});
const after = await call('GET', '/api/scene');
console.log('after logoff, GET /api/scene →', after.status, after.json.error?.code);
cookie = ''; csrf = '';
const again = await call('POST', '/api/auth/login', { logonName: `smoke_${id}`, password: `pw-${id}-long-enough` }, false);
console.log('log on again →', again.status, again.json.scene?.kind);
csrf = again.json.session?.csrf ?? '';
s = await press(again.json.scene, 'Continue'); show('desk after re-logon', s);
await call('POST', '/api/auth/logout', {});
console.log('\nDone.');
