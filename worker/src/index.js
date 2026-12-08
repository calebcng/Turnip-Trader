import { readTrades } from "../../trades.js";

const MAX_BODY_BYTES = 4096;
const MAX_LEDGER_BYTES = 512 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{20,30}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{40,50}$/;

const emptyState = () => ({ lastPattern: '', firstTime: false, buyPrice: null, prices: Array(12).fill(null) });

function validState(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && ['', '0', '1', '2', '3'].includes(value.lastPattern)
    && typeof value.firstTime === 'boolean'
    && (!value.firstTime || value.lastPattern === '')
    && (value.buyPrice === null || (Number.isInteger(value.buyPrice) && value.buyPrice >= 1 && value.buyPrice <= 9999))
    && Array.isArray(value.prices) && value.prices.length === 12
    && value.prices.every(price => price === null || (Number.isInteger(price) && price >= 0 && price <= 9999));
}

function cors(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(v => v.trim());
  return {
    'Access-Control-Allow-Origin': origin && allowed.includes(origin) ? origin : 'null',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
    'Cache-Control': 'no-store'
  };
}

function reply(request, env, body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(request, env), 'Content-Type': 'application/json; charset=utf-8' } });
}

function randomToken(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

async function bodyJson(request, maxBytes = MAX_BODY_BYTES) {
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > maxBytes) return { error: 'too_large' };
  if (!request.body) return { error: 'invalid_json' };
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    size += step.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return { error: 'too_large' };
    }
    chunks.push(step.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return { value: JSON.parse(new TextDecoder().decode(bytes)) }; }
  catch { return { error: 'invalid_json' }; }
}

async function tradeRoute(request, env, id, secretHash) {
  const read = () => env.DB.prepare(
    'SELECT t.state_json, t.version FROM weeks w LEFT JOIN trade_ledgers t ON t.week_id = w.id WHERE w.id = ? AND w.secret_hash = ?'
  ).bind(id, secretHash).first();
  const respond = (row, status = 200) => row
    ? reply(request, env, { state: row.state_json ? JSON.parse(row.state_json) : null, version: row.version ?? 0 }, status)
    : reply(request, env, { error: 'not_found' }, 404);
  const current = await read();
  if (!current || request.method === 'GET') return respond(current);
  const body = await bodyJson(request, MAX_LEDGER_BYTES);
  if (body.error) return reply(request, env, { error: body.error }, body.error === 'too_large' ? 413 : 400);
  const { state, version } = body.value || {};
  const encoded = JSON.stringify(state);
  try {
    if (!state || !Number.isSafeInteger(version) || version < 0) throw new Error();
    readTrades(encoded);
  } catch { return reply(request, env, { error: 'invalid_trade_ledger' }, 400); }
  if ((current.version ?? 0) !== version) return respond(current, 409);
  // Guard both the first upload and updates. A stale device cannot overwrite another's work.
  const written = version === 0
    ? await env.DB.prepare(
      'INSERT INTO trade_ledgers (week_id, state_json, version) SELECT id, ?, 1 FROM weeks WHERE id = ? AND secret_hash = ? ON CONFLICT(week_id) DO NOTHING RETURNING state_json, version'
    ).bind(encoded, id, secretHash).first()
    : await env.DB.prepare(
      'UPDATE trade_ledgers SET state_json = ?, version = version + 1 WHERE week_id = ? AND version = ? AND EXISTS (SELECT 1 FROM weeks WHERE id = ? AND secret_hash = ?) RETURNING state_json, version'
    ).bind(encoded, id, version, id, secretHash).first();
  return written ? respond(written) : respond(await read(), 409);
}

async function route(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(request, env) });
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(v => v.trim());
  if (origin && !allowed.includes(origin)) return reply(request, env, { error: 'forbidden_origin' }, 403);

  const parts = new URL(request.url).pathname.split('/').filter(Boolean);
  const isTrade = parts.length === 4 && parts[3] === 'trades';
  if (parts[0] !== 'v1' || parts[1] !== 'weeks' || (parts.length > 3 && !isTrade)) return reply(request, env, { error: 'not_found' }, 404);

  if (parts.length === 2 && request.method === 'POST') {
    const body = await bodyJson(request);
    if (body.error) return reply(request, env, { error: body.error }, body.error === 'too_large' ? 413 : 400);
    if (!validState(body.value?.state)) return reply(request, env, { error: 'invalid_state' }, 400);
    const id = randomToken(16);
    const secret = randomToken(32);
    const now = new Date().toISOString();
    await env.DB.prepare('INSERT INTO weeks (id, secret_hash, state_json, version, epoch, updated_at) VALUES (?, ?, ?, 1, 0, ?)')
      .bind(id, await sha256(secret), JSON.stringify(body.value.state), now).run();
    return reply(request, env, { id, secret, state: body.value.state, version: 1, epoch: 0, updatedAt: now }, 201);
  }

  if ((parts.length !== 3 && !isTrade) || !ID_RE.test(parts[2]) || !['GET', 'PUT'].includes(request.method)) {
    return reply(request, env, { error: 'not_found' }, 404);
  }
  const id = parts[2];
  const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.get('Authorization') || '');
  if (!match || !SECRET_RE.test(match[1])) return reply(request, env, { error: 'not_found' }, 404);
  const secretHash = await sha256(match[1]);
  if (isTrade) return tradeRoute(request, env, id, secretHash);
  const read = () => env.DB.prepare('SELECT state_json, version, epoch, updated_at FROM weeks WHERE id = ? AND secret_hash = ?').bind(id, secretHash).first();

  if (request.method === 'GET') {
    const row = await read();
    if (!row) return reply(request, env, { error: 'not_found' }, 404);
    return reply(request, env, { state: JSON.parse(row.state_json), version: row.version, epoch: row.epoch, updatedAt: row.updated_at });
  }

  const body = await bodyJson(request);
  if (body.error) return reply(request, env, { error: body.error }, body.error === 'too_large' ? 413 : 400);
  const { state, version, epoch, reset } = body.value || {};
  if (!validState(state) || !Number.isSafeInteger(version) || version < 1 || !Number.isSafeInteger(epoch) || epoch < 0 || typeof reset !== 'boolean' || (reset && JSON.stringify(state) !== JSON.stringify(emptyState()))) {
    return reply(request, env, { error: 'invalid_update' }, 400);
  }
  const now = new Date().toISOString();
  const updated = await env.DB.prepare('UPDATE weeks SET state_json = ?, version = version + 1, epoch = epoch + ?, updated_at = ? WHERE id = ? AND secret_hash = ? AND version = ? AND epoch = ? RETURNING version, epoch, updated_at')
    .bind(JSON.stringify(state), reset ? 1 : 0, now, id, secretHash, version, epoch).first();
  if (updated) return reply(request, env, { state, version: updated.version, epoch: updated.epoch, updatedAt: updated.updated_at });
  const current = await read();
  if (!current) return reply(request, env, { error: 'not_found' }, 404);
  return reply(request, env, { error: 'conflict', state: JSON.parse(current.state_json), version: current.version, epoch: current.epoch, updatedAt: current.updated_at }, 409);
}

export default {
  async fetch(request, env) {
    try { return await route(request, env); }
    catch (error) {
      console.error('sync_request_failed', error);
      return reply(request, env, { error: 'server_error' }, 500);
    }
  }
};
