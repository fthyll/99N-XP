import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApi, CORS } from '../src/core.js';

const ENV = {
  PLAYER_TAG: '#9090VYJLJ',
  UPSTREAM: 'https://ninety9n-live.example',
  XP_TOKEN: 'rahasia-123',
};

// In-memory stand-in for the two D1 tables: xp_state (one row) + xp_state_history.
function fakeDB(initial = null) {
  const row = { row: initial };
  const history = [];
  return {
    row,
    history,
    prepare(sql) {
      const stmt = {
        args: [],
        bind(...args) { stmt.args = args; return stmt; },
        async first() {
          if (/^\s*SELECT/i.test(sql) && /FROM xp_state\b/i.test(sql)) return row.row;
          if (/^\s*INSERT/i.test(sql) && /INTO xp_state\b/i.test(sql)) {
            const [id, stateJson, now, expectedRev] = stmt.args;
            // Simulate the `WHERE xp_state.rev = ?` guard: an empty result
            // means another writer moved rev between the SELECT and here.
            if (/WHERE xp_state\.rev/i.test(sql) && (row.row?.rev || 0) !== expectedRev) return null;
            row.row = { id, state_json: stateJson, rev: (row.row?.rev || 0) + 1, updated_at: now };
            return { rev: row.row.rev, updated_at: now };
          }
          return null;
        },
        async all() {
          if (/FROM xp_state_history/i.test(sql)) {
            const limit = Number(stmt.args[1]) || 20;
            const results = [...history]
              .filter((h) => h.id === stmt.args[0])
              .sort((a, b) => b.rev - a.rev)
              .slice(0, limit)
              .map(({ id, rev, updated_at }) => ({ id, rev, updated_at }));
            return { results };
          }
          return { results: [] };
        },
        async run() {
          if (/INSERT (?:OR REPLACE )?INTO xp_state_history/i.test(sql)) {
            const [id, rev, stateJson, updatedAt] = stmt.args;
            const existing = history.findIndex((h) => h.id === id && h.rev === rev);
            if (existing >= 0) history.splice(existing, 1);
            history.push({ id, rev, state_json: stateJson, updated_at: updatedAt });
            return { meta: { changes: 1 } };
          }
          if (/DELETE FROM xp_state_history/i.test(sql)) {
            const [id, minRev] = stmt.args;
            for (let i = history.length - 1; i >= 0; i -= 1) {
              if (history[i].id === id && history[i].rev < minRev) history.splice(i, 1);
            }
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };
}

const call = (path, opts = {}, env = ENV) =>
  handleApi(new Request(`https://vey99n-xp.example${path}`, opts), env);

// Wrap a fakeDB so another writer commits `concurrent` right after the first
// xp_state SELECT of a request — the TOCTOU window a check-then-write If-Match
// would lose.
function racingDB(initial, concurrent) {
  const db = fakeDB(initial);
  const origPrepare = db.prepare.bind(db);
  let reads = 0;
  db.prepare = (sql) => {
    const stmt = origPrepare(sql);
    if (/^\s*SELECT/i.test(sql) && /FROM xp_state\b/i.test(sql)) {
      const origFirst = stmt.first.bind(stmt);
      stmt.first = async () => {
        const seen = await origFirst();
        reads += 1;
        if (reads === 1) db.row.row = concurrent;
        return seen;
      };
    }
    return stmt;
  };
  return db;
}

const AUTH = { Authorization: 'Bearer rahasia-123' };

test('OPTIONS preflight answers 204 with CORS headers', async () => {
  const res = await call('/api/xp-state', { method: 'OPTIONS' });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), CORS['Access-Control-Allow-Origin']);
  assert.match(res.headers.get('Access-Control-Allow-Methods'), /PUT/);
});

test('health reports DB flag', async () => {
  const res = await call('/api/health', {}, { ...ENV, DB: fakeDB() });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.db, true);
  assert.equal(body.worker, 'vey99n-xp');
});

test('GET /api/player redirects to the upstream live player URL', async () => {
  const res = await call('/api/player');
  assert.equal(res.status, 302);
  assert.equal(
    res.headers.get('Location'),
    'https://ninety9n-live.example/api/player/%239090VYJLJ',
  );
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
});

test('GET /api/player answers 405 for non-GET and 503 without UPSTREAM', async () => {
  assert.equal((await call('/api/player', { method: 'POST' })).status, 405);
  assert.equal((await call('/api/player', {}, { ...ENV, UPSTREAM: '' })).status, 503);
});

test('GET /api/xp-state returns empty state when nothing was saved', async () => {
  const res = await call('/api/xp-state', {}, { ...ENV, DB: fakeDB() });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { state: null, rev: 0, updatedAt: null });
});

test('PUT /api/xp-state requires a valid bearer token', async () => {
  const env = { ...ENV, DB: fakeDB() };
  let res = await call('/api/xp-state', { method: 'PUT', body: '{}' }, env);
  assert.equal(res.status, 401);
  res = await call('/api/xp-state', {
    method: 'PUT', body: '{}', headers: { Authorization: 'Bearer salah' },
  }, env);
  assert.equal(res.status, 401);
  res = await call('/api/xp-state', { method: 'PUT', body: '{}' }, { ...env, XP_TOKEN: '' });
  assert.equal(res.status, 503);
});

test('PUT then GET round-trips the state and bumps rev', async () => {
  const db = fakeDB();
  const env = { ...ENV, DB: db };
  const state = { version: 1, level: 309, xp: 0, log: { '2026-12-29': 5000 } };
  const put = await call('/api/xp-state', {
    method: 'PUT',
    headers: { Authorization: 'Bearer rahasia-123', 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
  }, env);
  assert.equal(put.status, 200);
  const saved = await put.json();
  assert.equal(saved.ok, true);
  assert.equal(saved.rev, 1);

  const got = await (await call('/api/xp-state', {}, env)).json();
  assert.deepEqual(got.state, state);
  assert.equal(got.rev, 1);
  assert.ok(got.updatedAt);

  const again = await (await call('/api/xp-state', {
    method: 'PUT',
    headers: { Authorization: 'Bearer rahasia-123' },
    body: JSON.stringify(state),
  }, env)).json();
  assert.equal(again.rev, 2);
});

test('PUT /api/xp-state rejects bad payloads', async () => {
  const env = { ...ENV, DB: fakeDB() };
  const auth = { Authorization: 'Bearer rahasia-123' };
  let res = await call('/api/xp-state', { method: 'PUT', headers: auth, body: 'not json' }, env);
  assert.equal(res.status, 400);
  res = await call('/api/xp-state', { method: 'PUT', headers: auth, body: JSON.stringify({ state: [] }) }, env);
  assert.equal(res.status, 400);
  res = await call('/api/xp-state', { method: 'PUT', headers: auth, body: JSON.stringify({ state: 'x' }) }, env);
  assert.equal(res.status, 400);
  res = await call('/api/xp-state', { method: 'PUT', headers: auth, body: 'x'.repeat(100_001) }, env);
  assert.equal(res.status, 413);
});

test('unknown api route and wrong method answer 404 / 405', async () => {
  assert.equal((await call('/api/nope')).status, 404);
  assert.equal((await call('/api/player', { method: 'POST' })).status, 405);
  assert.equal((await call('/api/xp-state', { method: 'DELETE' }, { ...ENV, DB: fakeDB() })).status, 405);
});

test('GET /api/xp-state without DB binding answers 503', async () => {
  const res = await call('/api/xp-state', {}, { ...ENV, DB: undefined });
  assert.equal(res.status, 503);
});

test('GET /api/xp-state exposes rev via X-Rev and ETag and rev increments', async () => {
  const env = { ...ENV, DB: fakeDB() };
  const auth = { Authorization: 'Bearer rahasia-123' };
  const before = await call('/api/xp-state', {}, env);
  assert.equal(before.headers.get('X-Rev'), '0');

  await call('/api/xp-state', { method: 'PUT', headers: auth, body: JSON.stringify({ state: { a: 1 } }) }, env);
  await call('/api/xp-state', { method: 'PUT', headers: auth, body: JSON.stringify({ state: { a: 2 } }) }, env);

  const res = await call('/api/xp-state', {}, env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('X-Rev'), '2');
  assert.equal(res.headers.get('ETag'), '"2"');
  assert.equal((await res.json()).rev, 2);
});

test('PUT with If-Match equal to current rev succeeds', async () => {
  const env = { ...ENV, DB: fakeDB() };
  const auth = { Authorization: 'Bearer rahasia-123' };
  const first = await call('/api/xp-state', {
    method: 'PUT', headers: auth, body: JSON.stringify({ state: { a: 1 } }),
  }, env);
  assert.equal((await first.json()).rev, 1);

  const second = await call('/api/xp-state', {
    method: 'PUT',
    headers: { ...auth, 'If-Match': '1' },
    body: JSON.stringify({ state: { a: 2 } }),
  }, env);
  assert.equal(second.status, 200);
  assert.equal((await second.json()).rev, 2);
});

test('PUT with stale If-Match answers 409 with the fresh state', async () => {
  const env = { ...ENV, DB: fakeDB() };
  const auth = { Authorization: 'Bearer rahasia-123' };
  await call('/api/xp-state', { method: 'PUT', headers: auth, body: JSON.stringify({ state: { a: 1 } }) }, env);
  await call('/api/xp-state', {
    method: 'PUT', headers: { ...auth, 'If-Match': '1' }, body: JSON.stringify({ state: { a: 2 } }),
  }, env);

  const res = await call('/api/xp-state', {
    method: 'PUT',
    headers: { ...auth, 'If-Match': '1' },
    body: JSON.stringify({ state: { a: 3 } }),
  }, env);
  assert.equal(res.status, 409);
  assert.equal(res.headers.get('X-Rev'), '2');
  const body = await res.json();
  assert.deepEqual(body.state, { a: 2 });
  assert.equal(body.rev, 2);
  assert.ok(body.updatedAt);

  // fresh state stays untouched
  const got = await (await call('/api/xp-state', {}, env)).json();
  assert.deepEqual(got.state, { a: 2 });
  assert.equal(got.rev, 2);
});

test('PUT rejects donationCursor regression unless cursorReset envelope is set', async () => {
  const currentState = {
    version: 1,
    level: 318,
    target: 400,
    start: { level: 308, since: '2026-12-30' },
    deadline: '2027-01-28',
    log: { '2026-12-31': 162800 },
    milestones: [309, 310, 311, 312, 313, 314, 315, 316, 317],
    donationCursor: 805423,
  };
  const db = fakeDB({
    id: 'vey99n',
    state_json: JSON.stringify(currentState),
    rev: 422,
    updated_at: '2026-12-31T01:27:00.730Z',
  });
  const env = { ...ENV, DB: db };
  const regressed = { ...currentState, donationCursor: 659211 };

  let res = await call('/api/xp-state', {
    method: 'PUT',
    headers: {
      ...AUTH,
      'If-Match': '422',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ state: regressed }),
  }, env);

  assert.equal(res.status, 409);
  const blocked = await res.json();
  assert.equal(blocked.error, 'cursor_regression');
  assert.equal(blocked.rev, 422);
  assert.equal(blocked.state.donationCursor, 805423);
  assert.equal(db.row.row.rev, 422);

  res = await call('/api/xp-state', {
    method: 'PUT',
    headers: {
      ...AUTH,
      'If-Match': '422',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      state: { ...regressed, donationCursor: 10 },
      cursorReset: true,
    }),
  }, env);

  assert.equal(res.status, 200);
  const saved = JSON.parse(db.row.row.state_json);
  assert.equal(saved.donationCursor, 10);
});

test('PUT blocks wiping an established cursor and ignores reset flag on bare state', async () => {
  const currentState = {
    version: 1,
    level: 318,
    target: 400,
    start: { level: 308, since: '2026-12-30' },
    deadline: '2027-01-28',
    log: {},
    milestones: [],
    donationCursor: 805423,
  };
  const env = {
    ...ENV,
    DB: fakeDB({
      id: 'vey99n',
      state_json: JSON.stringify(currentState),
      rev: 422,
      updated_at: '2026-12-31T01:27:00.730Z',
    }),
  };
  const headers = { ...AUTH, 'If-Match': '422', 'Content-Type': 'application/json' };

  const omittedCursor = { ...currentState };
  delete omittedCursor.donationCursor;
  let res = await call('/api/xp-state', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ state: omittedCursor }),
  }, env);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, 'cursor_regression');
  assert.equal(env.DB.row.row.rev, 422);

  // A bare state body is not the { state, cursorReset } envelope; its own
  // cursorReset property must not authorize a regression.
  res = await call('/api/xp-state', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ ...currentState, donationCursor: 659211, cursorReset: true }),
  }, env);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error, 'cursor_regression');
  assert.equal(body.state.donationCursor, 805423);
  assert.equal(env.DB.row.row.rev, 422);
});

test('PUT archives the previous revision and history is listed newest-first', async () => {
  const db = fakeDB();
  const env = { ...ENV, DB: db };
  const auth = { Authorization: 'Bearer rahasia-123' };
  await call('/api/xp-state', { method: 'PUT', headers: auth, body: JSON.stringify({ state: { a: 1 } }) }, env);
  await call('/api/xp-state', { method: 'PUT', headers: auth, body: JSON.stringify({ state: { a: 2 } }) }, env);
  await call('/api/xp-state', { method: 'PUT', headers: auth, body: JSON.stringify({ state: { a: 3 } }) }, env);

  assert.deepEqual(db.history.map((h) => h.rev).sort((a, b) => a - b), [1, 2]);

  const res = await call('/api/xp-state/history', {}, env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.revisions.map((r) => r.rev), [2, 1]);
  assert.equal(body.revisions[0].id, 'vey99n');
  assert.ok(body.revisions[0].updated_at);
  assert.equal('state' in body.revisions[0], false);
  assert.equal('state_json' in body.revisions[0], false);

  const one = await (await call('/api/xp-state/history?limit=1', {}, env)).json();
  assert.deepEqual(one.revisions.map((r) => r.rev), [2]);

  const capped = await (await call('/api/xp-state/history?limit=999', {}, env)).json();
  assert.ok(capped.revisions.length <= 50);
});

test('GET /api/xp-state/history without DB binding answers 503', async () => {
  const res = await call('/api/xp-state/history', {}, { ...ENV, DB: undefined });
  assert.equal(res.status, 503);
});

test('If-Match accepts bare rev, quoted ETag, weak ETag and *', async () => {
  const env = {
    ...ENV,
    DB: fakeDB({ id: 'vey99n', state_json: JSON.stringify({ a: 1 }), rev: 1, updated_at: 't1' }),
  };
  const variants = [(r) => String(r), (r) => `"${r}"`, (r) => `W/"${r}"`, () => '*'];
  for (const [i, fmt] of variants.entries()) {
    const res = await call('/api/xp-state', {
      method: 'PUT', headers: { ...AUTH, 'If-Match': fmt(1 + i) }, body: JSON.stringify({ state: { i } }),
    }, env);
    assert.equal(res.status, 200, `If-Match: ${fmt(1 + i)}`);
    assert.equal((await res.json()).rev, 2 + i);
  }
  const bad = await call('/api/xp-state', {
    method: 'PUT', headers: { ...AUTH, 'If-Match': 'abc' }, body: JSON.stringify({ state: { i: 9 } }),
  }, env);
  assert.equal(bad.status, 400);
});

test('PUT with a pinned If-Match that loses the write race answers 409, not an overwrite', async () => {
  const base = { id: 'vey99n', state_json: JSON.stringify({ a: 1 }), rev: 1, updated_at: 't1' };
  const other = { id: 'vey99n', state_json: JSON.stringify({ a: 'other' }), rev: 2, updated_at: 't2' };
  const db = racingDB(base, other);
  const res = await call('/api/xp-state', {
    method: 'PUT',
    headers: { ...AUTH, 'If-Match': '1' },
    body: JSON.stringify({ state: { a: 'ours' } }),
  }, { ...ENV, DB: db });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.rev, 2);
  assert.deepEqual(body.state, { a: 'other' });
  assert.equal(res.headers.get('X-Rev'), '2');
  assert.equal(db.row.row.state_json, JSON.stringify({ a: 'other' }));
  assert.deepEqual(db.history, []);
});

test('PUT without If-Match retries after losing a write race and still succeeds', async () => {
  const base = { id: 'vey99n', state_json: JSON.stringify({ a: 1 }), rev: 1, updated_at: 't1' };
  const other = { id: 'vey99n', state_json: JSON.stringify({ a: 'other' }), rev: 2, updated_at: 't2' };
  const db = racingDB(base, other);
  const res = await call('/api/xp-state', {
    method: 'PUT', headers: AUTH, body: JSON.stringify({ state: { a: 'ours' } }),
  }, { ...ENV, DB: db });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).rev, 3);
  assert.deepEqual(JSON.parse(db.row.row.state_json), { a: 'ours' });
  assert.deepEqual(db.history.map((h) => h.rev), [2]);
});

test('history limit clamps into [1, 50] and non-GET answers 405', async () => {
  const env = { ...ENV, DB: fakeDB() };
  for (let i = 0; i < 3; i += 1) {
    await call('/api/xp-state', { method: 'PUT', headers: AUTH, body: JSON.stringify({ state: { i } }) }, env);
  }
  const zero = await (await call('/api/xp-state/history?limit=0', {}, env)).json();
  assert.deepEqual(zero.revisions.map((r) => r.rev), [2]);
  const junk = await (await call('/api/xp-state/history?limit=abc', {}, env)).json();
  assert.deepEqual(junk.revisions.map((r) => r.rev), [2, 1]);
  assert.equal((await call('/api/xp-state/history', { method: 'POST' }, env)).status, 405);
  assert.equal((await call('/api/xp-state/history', { method: 'DELETE' }, env)).status, 405);
});

test('history keeps the last 50 versions total (49 archived + current)', async () => {
  const db = fakeDB();
  const env = { ...ENV, DB: db };
  for (let i = 0; i < 55; i += 1) {
    await call('/api/xp-state', { method: 'PUT', headers: AUTH, body: JSON.stringify({ state: { i } }) }, env);
  }
  const revs = db.history.map((h) => h.rev).sort((a, b) => a - b);
  assert.deepEqual(revs, Array.from({ length: 49 }, (_, k) => 6 + k));
});
