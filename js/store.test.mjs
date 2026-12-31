import test from 'node:test';
import assert from 'node:assert/strict';
import { pushCloudState, pushCloudStateOnUnload } from './store.js';

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

test('pushCloudState sends If-Match 0 and cursorReset envelope', async () => {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options });
    return jsonResponse({ ok: true, rev: 1, updatedAt: 't' });
  };

  const result = await pushCloudState({ a: 1 }, 'token', 0, { cursorReset: true });

  assert.equal(result.rev, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, 'PUT');
  assert.equal(calls[0].options.headers['If-Match'], '0');
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    state: { a: 1 },
    cursorReset: true,
  });
});

test('pushCloudState refuses an unconditional PUT when revision is unknown', async () => {
  globalThis.fetch = async () => { throw new Error('offline'); };
  await assert.rejects(
    () => pushCloudState({ a: 1 }, 'token'),
    /revision unavailable/,
  );
});

test('pushCloudStateOnUnload requires a known numeric revision', () => {
  const calls = [];
  globalThis.fetch = (url, options = {}) => {
    calls.push({ url, options });
    return Promise.resolve(new Response());
  };

  assert.equal(pushCloudStateOnUnload({ a: 1 }, 'token', null), false);
  assert.equal(calls.length, 0);

  assert.equal(pushCloudStateOnUnload({ a: 1 }, 'token', 7, { cursorReset: true }), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers['If-Match'], '7');
  assert.equal(calls[0].options.keepalive, true);
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    state: { a: 1 },
    cursorReset: true,
  });
});

test('pushCloudState resolves a missing revision through meta before PUT', async () => {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (!options.method) return jsonResponse({ rev: 9, updatedAt: 't' });
    return jsonResponse({ ok: true, rev: 10, updatedAt: 't' });
  };

  await pushCloudState({ a: 1 }, 'token', undefined);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.method, undefined);
  assert.equal(calls[1].options.method, 'PUT');
  assert.equal(calls[1].options.headers['If-Match'], '9');
});
