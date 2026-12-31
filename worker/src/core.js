// Pure JSON API for vey99n-xp: no Cloudflare-only globals, so node:test runs it
// with a fake env.DB.
//
// Routes:
//   GET  /api/health             liveness + DB flag
//   GET  /api/player             302 -> 99N worker's live player JSON (CORS allowed there)
//   GET  /api/xp-state           { state, rev, updatedAt } (state = null if never saved);
//                                ETag / X-Rev carry rev
//   PUT  /api/xp-state           Bearer XP_TOKEN; body { state } or the state itself;
//                                optional If-Match: <rev> -> 409 with the fresh state when stale
//   GET  /api/xp-state/history   archived revisions { revisions: [{ id, rev, updated_at }] }
//                                ?limit= (default 20, max 50), newest first
//
// GETs (including the player proxy) are public. Only writes need the token.

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-Match',
  'Access-Control-Expose-Headers': 'ETag, X-Rev',
  'Access-Control-Max-Age': '86400',
};

const STATE_ID = 'vey99n';
const MAX_BODY = 100_000;
const HISTORY_DEFAULT = 20;
const HISTORY_MAX = 50;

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

// If-Match accepts a bare rev ("3"), a quoted ETag ("\"3\"") or a weak ETag
// (W/"3"); "*" matches anything. Returns null when the header is absent.
function parseRevHeader(value) {
  if (value == null) return null;
  const t = value.trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
  if (t === '*') return '*';
  return /^\d+$/.test(t) ? Number(t) : NaN;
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

const parseState = (text) => {
  try { return JSON.parse(text); } catch { return null; }
};

function cursorValue(value) {
  // null/undefined/'' and non-numeric values mean "no usable cursor".
  // Number(null) === 0 would otherwise make a missing cursor look like a reset to 0.
  if (value === null || value === undefined || value === '') return { present: false, value: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return { present: false, value: null };
  return { present: true, value: Math.floor(n) };
}

function donationCursorRegression(previous, next) {
  const before = cursorValue(previous?.donationCursor);
  // A row without an established cursor has no monotonic high-water mark to protect.
  if (!before.present) return null;
  const after = cursorValue(next?.donationCursor);
  if (!after.present) {
    return { previousCursor: before.value, nextCursor: null, dropped: before.value, wiped: true };
  }
  if (after.value < before.value) {
    return { previousCursor: before.value, nextCursor: after.value, dropped: before.value - after.value };
  }
  return null;
}

// 409 body + headers for a stale/raced If-Match: the fresh row rides along so
// the client can merge without another GET.
function conflictResponse(row) {
  const rev = Number(row?.rev) || 0;
  return json(
    { error: 'conflict', state: row ? parseState(row.state_json) : null, rev, updatedAt: row?.updated_at ?? null },
    409,
    { 'Cache-Control': 'no-store', ETag: `"${rev}"`, 'X-Rev': String(rev) },
  );
}

async function xpHistory(request, env) {
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  if (!env.DB) return json({ error: 'db unavailable' }, 503);
  const raw = Number.parseInt(new URL(request.url).searchParams.get('limit') ?? '', 10);
  const limit = Number.isFinite(raw) ? Math.min(Math.max(raw, 1), HISTORY_MAX) : HISTORY_DEFAULT;
  const { results } = await env.DB.prepare(
    'SELECT id, rev, updated_at FROM xp_state_history WHERE id = ? ORDER BY rev DESC LIMIT ?',
  ).bind(STATE_ID, limit).all();
  return json({ revisions: results || [] }, 200, { 'Cache-Control': 'no-store' });
}

async function xpState(request, env) {
  if (!env.DB) return json({ error: 'db unavailable' }, 503);

  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT state_json, rev, updated_at FROM xp_state WHERE id = ?',
    ).bind(STATE_ID).first();
    const rev = Number(row?.rev) || 0;
    const headers = { 'Cache-Control': 'no-store', ETag: `"${rev}"`, 'X-Rev': String(rev) };
    if (!row) return json({ state: null, rev: 0, updatedAt: null }, 200, headers);
    return json(
      { state: parseState(row.state_json), rev, updatedAt: row.updated_at },
      200,
      headers,
    );
  }

  if (request.method === 'PUT') {
    if (!env.XP_TOKEN) return json({ error: 'token belum diset' }, 503);
    if (!safeEqual(bearer(request), env.XP_TOKEN)) return json({ error: 'unauthorized' }, 401);
    // Refuse oversized bodies before buffering them into memory.
    if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) {
      return json({ error: 'too large' }, 413);
    }
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: 'too large' }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: 'invalid json' }, 400); }
    const isEnvelope = body
      && typeof body === 'object'
      && !Array.isArray(body)
      && Object.prototype.hasOwnProperty.call(body, 'state');
    const state = isEnvelope ? body.state : body;
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      return json({ error: 'invalid state' }, 400);
    }
    if (!isEnvelope && Object.prototype.hasOwnProperty.call(state, 'cursorReset')) {
      delete state.cursorReset;
    }
    // Reset intent is only trusted from the explicit { state, cursorReset } envelope.
    const allowCursorReset = isEnvelope && body.cursorReset === true;

    // Optimistic concurrency: the client sends the rev it last saw. A stale
    // If-Match answers 409 with the current row so the client can merge.
    //
    // The check and the write are two D1 round trips, so the write itself
    // re-checks the rev it expects (`ON CONFLICT ... WHERE xp_state.rev = ?`,
    // RETURNING empty when another writer got in between). A pinned If-Match
    // that loses that race answers 409 with the fresh row; an unconditional
    // write (no If-Match, or "*") re-reads and retries.
    const ifMatch = parseRevHeader(request.headers.get('If-Match'));
    if (Number.isNaN(ifMatch)) return json({ error: 'invalid If-Match' }, 400);
    const pinned = ifMatch != null && ifMatch !== '*';

    for (let attempt = 0; ; attempt += 1) {
      const current = await env.DB.prepare(
        'SELECT state_json, rev, updated_at FROM xp_state WHERE id = ?',
      ).bind(STATE_ID).first();
      const currentRev = Number(current?.rev) || 0;

      if (pinned && ifMatch !== currentRev) {
        return conflictResponse(current);
      }

      const currentState = current ? parseState(current.state_json) : null;
      const regression = donationCursorRegression(currentState, state);
      if (regression && !allowCursorReset) {
        return json(
          {
            error: 'cursor_regression',
            ...regression,
            state: currentState,
            rev: currentRev,
            updatedAt: current?.updated_at ?? null,
          },
          409,
          {
            'Cache-Control': 'no-store',
            ETag: `"${currentRev}"`,
            'X-Rev': String(currentRev),
          },
        );
      }

      const now = new Date().toISOString();
      const row = await env.DB.prepare(
        `INSERT INTO xp_state (id, state_json, rev, updated_at) VALUES (?, ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json,
           rev = xp_state.rev + 1, updated_at = excluded.updated_at
         WHERE xp_state.rev = ?
         RETURNING rev, updated_at`,
      ).bind(STATE_ID, JSON.stringify(state), now, currentRev).first();

      if (!row) {
        if (pinned || attempt >= 1) {
          const fresh = await env.DB.prepare(
            'SELECT state_json, rev, updated_at FROM xp_state WHERE id = ?',
          ).bind(STATE_ID).first();
          return conflictResponse(fresh);
        }
        continue;
      }

      if (current) {
        // Archive the outgoing revision, then trim to the last 50 versions total.
        await env.DB.prepare(
          'INSERT OR REPLACE INTO xp_state_history (id, rev, state_json, updated_at) VALUES (?, ?, ?, ?)',
        ).bind(STATE_ID, currentRev, current.state_json, current.updated_at).run();
        await env.DB.prepare(
          'DELETE FROM xp_state_history WHERE id = ? AND rev < ?',
        ).bind(STATE_ID, currentRev + 1 - (HISTORY_MAX - 1)).run();
      }

      const rev = Number(row.rev ?? 1);
      return json(
        { ok: true, rev, updatedAt: row.updated_at ?? now },
        200,
        { 'Cache-Control': 'no-store', ETag: `"${rev}"`, 'X-Rev': String(rev) },
      );
    }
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
  if (pathname === '/api/xp-state/history') return xpHistory(request, env);
  return json({ error: 'not found' }, 404);
}
