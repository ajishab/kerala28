#!/usr/bin/env node
/** Post-deploy WebSocket smoke: guest mint → create table → fill bots →
 *  expect the welcome `state` frame over a live WS. Run against STAGING
 *  (DB-less — writes nothing) after every deploy; against production it
 *  creates ONE real casual (rated:false) games row, so use it there
 *  deliberately. Usage: node scripts/smoke-ws.mjs [baseUrl]
 *  Node >=22 (global fetch + WebSocket). Exits 0 on success, non-zero otherwise. */
const base = (process.argv[2] ?? 'https://kerala28-server-staging.ajishab.workers.dev').replace(/\/+$/, '');

async function post(path, token, body) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`POST ${path} -> ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

const health = await (await fetch(`${base}/health`)).json();
if (health.ok !== true) throw new Error(`health failed: ${JSON.stringify(health)}`);

const guest = await post('/api/guest');
const { tableId } = await post('/api/tables', guest.token, { format: 1 });
await post(`/api/tables/${tableId}/fill-bots`, guest.token);

const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/tables/${tableId}/ws?token=${encodeURIComponent(guest.token)}`);
const state = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('no state frame within 15s')), 15_000);
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.type === 'state') { clearTimeout(timer); resolve(msg); }
  };
  ws.onerror = () => { clearTimeout(timer); reject(new Error('ws transport error')); };
  ws.onclose = (ev) => { clearTimeout(timer); reject(new Error(`ws closed before state: ${ev.code} ${ev.reason}`)); };
});
ws.close(1000);
console.log(`OK ${base} — health engine=${health.engine}, table ${tableId} live, '${state.type}' frame received over WS`);
process.exit(0);
