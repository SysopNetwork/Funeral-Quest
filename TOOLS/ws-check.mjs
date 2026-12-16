// 26.11.25.9 11:12PM
/**
 * Live WebSocket check: two throwaway players walk into the Pale Horse Cafe and chat over
 * wss://. Proves the reverse proxy passes WebSocket upgrades on /ws.
 * Usage: node TOOLS/ws-check.mjs https://your-dev-site
 */
import WebSocket from 'ws';

const base = process.argv[2];
if (!base) { console.error('usage: node TOOLS/ws-check.mjs <base-url>'); process.exit(1); }
const origin = new URL(base).origin;
const plain = (rt) => (rt ?? []).map((t) => t.t).join('');

async function player(tag) {
  const id = Math.random().toString(36).slice(2, 6);
  let cookie = '';
  const call = async (method, path, body, csrf) => {
    const headers = { 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    if (csrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return res.json();
  };
  const reg = await call('POST', '/api/auth/register', { logonName: `ws_${tag}_${id}`, displayName: `${tag}${id}`, parlorName: `${tag} Cafe ${id}`, password: `pw-${id}-long-enough`, email: `${tag}${id}@example.invalid`, sex: 'f' });
  const csrf = reg.session.csrf;
  let s = reg.scene;
  for (const label of ['Continue', 'Continue', 'Town map', 'Pale Horse Cafe']) {
    s = (await call('POST', '/api/action', { token: s.buttons.find((b) => b.label === label).token }, csrf)).scene;
  }
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws`, { headers: { cookie, origin } });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const heard = [];
  ws.on('message', (d) => heard.push(plain(JSON.parse(d.toString()).text)));
  return { name: `${tag}${id}`, ws, heard, scene: s, logout: () => call('POST', '/api/auth/logout', {}, csrf) };
}

const a = await player('Cafe');
console.log(`[${a.name}] in the cafe:`, plain(a.scene.text).split('\n').filter(Boolean).slice(-2).join(' | '));
const b = await player('Cafe');
await new Promise((r) => setTimeout(r, 300));
a.ws.send(JSON.stringify({ type: 'say', text: 'Anyone for a mochachino?' }));
b.ws.send(JSON.stringify({ type: 'say', text: '/me raises a cup' }));
b.ws.send(JSON.stringify({ type: 'say', text: '/who' }));
await new Promise((r) => setTimeout(r, 800));
console.log(`[${a.name} heard]`, a.heard);
console.log(`[${b.name} heard]`, b.heard);
a.ws.close(); b.ws.close();
await a.logout(); await b.logout();
const ok = b.heard.some((l) => l.includes('Anyone for a mochachino?')) && a.heard.some((l) => l.includes('raises a cup'));
console.log(ok ? 'WebSocket chat works through the proxy.' : 'FAILED');
process.exit(ok ? 0 : 1);
