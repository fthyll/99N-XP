import test from 'node:test';
import assert from 'node:assert/strict';
import { fmtDateWIB } from './charts.js';

test('fmtDateWIB formats the calendar date as-is (no timezone shift)', () => {
  assert.equal(fmtDateWIB('2026-12-31', true), '31 Des 2026');
  assert.equal(fmtDateWIB('2026-12-30', true), '30 Des 2026');
  assert.equal(fmtDateWIB('2026-12-30'), '30 Des');
});

test('fmtDateWIB keeps the day for every month boundary and bad input falls through', () => {
  assert.equal(fmtDateWIB('2027-01-01', true), '1 Jan 2027');
  assert.equal(fmtDateWIB('2026-01-01', true), '1 Jan 2026');
  assert.equal(fmtDateWIB('2026-02-28', true), '28 Feb 2026');
  assert.equal(fmtDateWIB('nope'), 'nope');
  assert.equal(fmtDateWIB(undefined), '');
});

test('buildPlayerHistorySeries makes chronological daily metric series', async () => {
  const { buildPlayerHistorySeries } = await import('./charts.js');
  const rows = [
    { date: '2026-12-30', expLevel: 314, trophies: 531, donations: 20 },
    { date: '2026-12-28', expLevel: 313, trophies: 500, donations: 10 },
    { date: 'bad', expLevel: 300 },
  ];
  assert.deepEqual(buildPlayerHistorySeries(rows, 'expLevel'), { labels: ['2026-12-28', '2026-12-30'], values: [313, 314], metric: 'expLevel' });
  assert.deepEqual(buildPlayerHistorySeries(rows, 'donations'), { labels: ['2026-12-28', '2026-12-30'], values: [10, 20], metric: 'donations' });
});
