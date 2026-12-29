import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApi, CORS } from '../src/core.js';

const ENV = {
  PLAYER_TAG: '#9090VYJLJ',
  UPSTREAM: 'https://ninety9n-live.example',
  XP_TOKEN: 'rahasia-123',
};

function fakeDB(initial = null) {
  const row = { row: initial };
  return {
    row,
    prepare(sql) {
      const stmt = {
        args: [],
        bind(...args) { stmt.args = args; return stmt; },
        async first() {
          if (/^\s*SELECT/i.test(sql)) return row.row;
          if (/^\s*INSERT/i.test(sql)) {
            const [id, stateJson, now] = stmt.args;
            row.row = { id, state_json: stateJson, rev: (row.row?.rev || 0) + 1, updated_at: now };
            return { rev: row.row.rev, updated_at: now };
          }
          return null;
        },
      };
      return stmt;
    },
  };
}

const call = (path, opts = {}, env = ENV, fetchImpl) =>
  handleApi(new Request(`https://vey99n-xp.example${path}`, opts), env, fetchImpl);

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
