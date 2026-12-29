// Pure JSON API for vey99n-xp: no Cloudflare-only globals, so node:test runs it
// with a fake env.DB + fake fetch.
//
// Routes:
//   GET  /api/health     liveness + DB flag
//   GET  /api/player     302 -> 99N worker's live player JSON (CORS allowed there)
//   GET  /api/xp-state   { state, rev, updatedAt } (state = null if never saved)
//   PUT  /api/xp-state   Bearer XP_TOKEN; body { state } or the state itself
//
// GETs (including the player proxy) are public. Only writes need the token.

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

const STATE_ID = 'vey99n';
const MAX_BODY = 100_000;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra },
  });

// Constant-time-ish string compare so a wrong token cannot be probed by timing.
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function bearer(request) {
  const h = request.headers.get('Authorization') || '';
  return /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : '';
}

// Cloudflare blocks worker-to-worker subrequests on the same *.workers.dev zone
// (error 1042), so the player endpoint hands the browser a redirect instead:
// the browser then fetches the 99N worker directly, which allows this site's
// origins via CORS (worker/src/proxy.js allowedOrigins in fthyll/99N).
function player(request, env) {
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  const upstream = String(env.UPSTREAM || '').replace(/\/+$/, '');
  if (!upstream) return json({ error: 'upstream not configured' }, 503);
  const tag = env.PLAYER_TAG || '#9090VYJLJ';
  return new Response(null, {
    status: 302,
    headers: { ...CORS, Location: `${upstream}/api/player/${encodeURIComponent(tag)}`, 'Cache-Control': 'no-store' },
  });
}

async function xpState(request, env) {
  if (!env.DB) return json({ error: 'db unavailable' }, 503);

  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT state_json, rev, updated_at FROM xp_state WHERE id = ?',
    ).bind(STATE_ID).first();
    if (!row) return json({ state: null, rev: 0, updatedAt: null }, 200, { 'Cache-Control': 'no-store' });
    let state = null;
    try { state = JSON.parse(row.state_json); } catch { /* corrupt row -> null */ }
    return json(
      { state, rev: Number(row.rev) || 0, updatedAt: row.updated_at },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  if (request.method === 'PUT') {
    if (!env.XP_TOKEN) return json({ error: 'token belum diset' }, 503);
    if (!safeEqual(bearer(request), env.XP_TOKEN)) return json({ error: 'unauthorized' }, 401);
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: 'too large' }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: 'invalid json' }, 400); }
    const state = body && typeof body === 'object' && 'state' in body ? body.state : body;
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      return json({ error: 'invalid state' }, 400);
    }
    const now = new Date().toISOString();
    const row = await env.DB.prepare(
      `INSERT INTO xp_state (id, state_json, rev, updated_at) VALUES (?, ?, 1, ?)
       ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json,
         rev = xp_state.rev + 1, updated_at = excluded.updated_at
       RETURNING rev, updated_at`,
    ).bind(STATE_ID, JSON.stringify(state), now).first();
    return json(
      { ok: true, rev: Number(row?.rev ?? 1), updatedAt: row?.updated_at ?? now },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  return json({ error: 'method not allowed' }, 405);
}

export function handleApi(request, env) {
  const { pathname } = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (pathname === '/api/health') {
    return json({ ok: true, worker: 'vey99n-xp', db: Boolean(env.DB), time: new Date().toISOString() });
  }
  if (pathname === '/api/player') return player(request, env);
  if (pathname === '/api/xp-state') return xpState(request, env);
  return json({ error: 'not found' }, 404);
}
