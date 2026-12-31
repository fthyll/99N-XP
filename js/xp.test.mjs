import test from 'node:test';
import assert from 'node:assert/strict';
import {
  xpNext, totalXP, remainingXP, daysLeft, dailyQuota, pace,
  addXP, undo, setLogEntry, markLevel, donationXP, sourceBreakdown,
  validateState, migrate, defaultState,
  donationSync, isDonationReset, DONATION_STEP, DONATION_XP,
  targetByDate, levelAtTotalXP,
  recordDonationLog, sourceSplit,
  reconcileDonationCursor,
} from './xp.js';

const DAY = 86400000;
const dstr = (base, delta) => new Date(Date.parse(base + 'T00:00:00Z') + delta * DAY).toISOString().slice(0, 10);

// Raw fixture bypassing validateState's 300..500 clamp (needed for 200/299 boundary tests).
const raw = (startLevel, extra = {}) => ({
  version: 1, name: 'VEYx99N', tag: '#9090VYJLJ', level: startLevel, manualLevel: startLevel, xp: 0,
  target: 400, start: { level: startLevel, since: '2026-12-01' }, deadline: '2026-12-31',
  log: {}, history: [], milestones: [], computedFrom: 'manual', ...extra,
});
const stateAt = (startLevel, total, extra = {}) => {
  const s = raw(startLevel, extra);
  return total > 0 ? setLogEntry(s, '2026-12-01', total) : s;
};
const rangeOf = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// ---------- formulas ----------

test('formula anchors (Fandom Experience page)', () => {
  assert.equal(xpNext(87), 4300);
  assert.equal(totalXP(87), 182780);
  assert.equal(xpNext(242), 30500);
  assert.equal(totalXP(249), 2039030);
  assert.equal(xpNext(314), 74000);
  assert.equal(totalXP(370), 11025530);
  assert.equal(totalXP(400), 15360530);
  assert.equal(totalXP(308), 4918530);
  assert.equal(totalXP(400) - totalXP(308), 10442000);
  assert.equal(remainingXP({ level: 308, xp: 0 }, 400), 10442000);
  const q = dailyQuota({ level: 308, xp: 0 }, 400, '2026-12-31', '2026-12-01');
  assert.equal(q, 10442000 / 30);
  assert.ok(Math.abs(q - 348066.67) < 0.01);
});

test('consistency: xpNext(L) === totalXP(L+1) - totalXP(L) for every L in 1..499', () => {
  for (let L = 1; L < 500; L++) {
    assert.equal(xpNext(L), totalXP(L + 1) - totalXP(L), `L=${L}`);
  }
});

test('boundary xpNext values', () => {
  assert.equal(xpNext(1), 30);
  assert.equal(xpNext(2), 50);
  assert.equal(xpNext(200), 9950);
  assert.equal(xpNext(201), 10000);
  assert.equal(xpNext(299), 59000);
  assert.equal(xpNext(300), 60000);
  assert.equal(xpNext(500), 260000);
});

test('totalXP strictly increasing 1..500 and clamped', () => {
  assert.equal(totalXP(1), 0);
  let prev = totalXP(1);
  for (let L = 2; L <= 500; L++) {
    const cur = totalXP(L);
    assert.ok(cur > prev, `L=${L}`);
    prev = cur;
  }
  assert.equal(totalXP(500), 36310530);
  assert.equal(totalXP(501), totalXP(500));
  assert.equal(totalXP(0), 0);
  assert.equal(xpNext(0), 30);
  assert.equal(xpNext(501), xpNext(500));
});

test('remainingXP never negative', () => {
  assert.equal(remainingXP({ level: 400, xp: 0 }, 400), 0);
  assert.equal(remainingXP({ level: 401, xp: 0 }, 400), 0);
  assert.equal(remainingXP({ level: 500, xp: 0 }, 500), 0);
  assert.equal(remainingXP(defaultState('2026-12-01'), 400), 10442000);
  assert.equal(remainingXP({ level: 308, xp: 68000 }, 400), 10442000 - 68000);
});

// ---------- addXP ----------

test('addXP crosses 200 -> 201', () => {
  const s = stateAt(200, 9940); // xpNext(200) = 9950
  assert.equal(s.level, 200);
  assert.equal(s.xp, 9940);
  const n = addXP(s, 100, '2026-12-02');
  assert.equal(n.level, 201);
  assert.equal(n.xp, 90);
  assert.equal(n.log['2026-12-02'], 100);
  assert.equal(n.log['2026-12-01'], 9940);
  assert.equal(s.level, 200); // input not mutated
  assert.equal(s.log['2026-12-02'], undefined);
});

test('addXP crosses 299 -> 300', () => {
  const s = stateAt(299, 58990); // xpNext(299) = 59000
  assert.equal(s.level, 299);
  assert.equal(s.xp, 58990);
  const n = addXP(s, 20, '2026-12-02');
  assert.equal(n.level, 300);
  assert.equal(n.xp, 10);
});

test('addXP crosses 308 -> 309 and multi-level-ups in one grant', () => {
  const s = stateAt(308, 67990); // xpNext(308) = 68000
  assert.equal(s.level, 308);
  assert.equal(s.xp, 67990);
  const one = addXP(s, 30, '2026-12-02');
  assert.equal(one.level, 309);
  assert.equal(one.xp, 20);

  const multi = addXP(stateAt(308, 0), 200000, '2026-12-02'); // 68000 -> 309, 69000 -> 310, rest stays
  assert.equal(multi.level, 310);
  assert.equal(multi.xp, 63000);
});

test('addXP caps at level 500 with xp 0', () => {
  const s = stateAt(499, 258990, { target: 500 }); // xpNext(499) = 259000
  assert.equal(s.level, 499);
  const n = addXP(s, 100, '2026-12-02');
  assert.equal(n.level, 500);
  assert.equal(n.xp, 0);
  assert.equal(remainingXP(n, 500), 0);

  const big = addXP(stateAt(308, 0), 999999999, '2026-12-02');
  assert.equal(big.level, 500);
  assert.equal(big.xp, 0);
  assert.equal(remainingXP(big, 500), 0);
});

test('addXP ignores zero/negative/non-finite amounts and bad date keys', () => {
  const s = stateAt(308, 5000);
  for (const amt of [0, -1, -5000, NaN, 0.4, 'abc']) {
    assert.deepEqual(addXP(s, amt, '2026-12-02'), s, `amount=${amt}`);
  }
  assert.deepEqual(addXP(s, 100, 'nope'), s);
  assert.deepEqual(addXP(s, 100, '2026-02-31'), s);
});

test('history snapshot shape and 50-entry cap', () => {
  const s0 = defaultState('2026-12-01');
  const s1 = addXP(s0, 1000, '2026-12-02');
  assert.equal(s1.history.length, 1);
  const h = s1.history[0];
  assert.equal(h.level, 308);
  assert.equal(h.xp, 0);
  assert.equal(h.logEntryDate, '2026-12-02');
  assert.equal(h.delta, 1000);
  assert.equal(typeof h.at, 'string');

  let s = s0;
  for (let i = 0; i < 60; i++) s = addXP(s, 10, '2026-12-02');
  assert.equal(s.history.length, 50);
  assert.equal(s.log['2026-12-02'], 600);
  assert.equal(s.xp, 600);
  const u = undo(s);
  assert.equal(u.history.length, 49);
  assert.equal(u.log['2026-12-02'], 590);
  assert.equal(u.xp, 590);
});

// ---------- setLogEntry / undo ----------

test('setLogEntry edit and delete recompute level from replay', () => {
  let t = addXP(defaultState('2026-12-01'), 40000, '2026-12-01');
  t = addXP(t, 40000, '2026-12-02');
  assert.equal(t.level, 309);
  assert.equal(t.xp, 12000);

  const del = setLogEntry(t, '2026-12-02', null);
  assert.equal(del.level, 308);
  assert.equal(del.xp, 40000);
  assert.equal('2026-12-02' in del.log, false);
  assert.equal(t.log['2026-12-02'], 40000); // input not mutated

  const edit = setLogEntry(t, '2026-12-01', 10000);
  assert.equal(edit.level, 308);
  assert.equal(edit.xp, 50000);
  assert.equal(edit.log['2026-12-01'], 10000);

  const uEdit = undo(edit);
  assert.equal(uEdit.level, 309);
  assert.equal(uEdit.xp, 12000);
  assert.equal(uEdit.log['2026-12-01'], 40000);

  const uDel = undo(del);
  assert.equal(uDel.level, 309);
  assert.equal(uDel.xp, 12000);
  assert.equal(uDel.log['2026-12-02'], 40000);

  // no-op edit keeps state identical
  assert.deepEqual(setLogEntry(t, '2026-12-01', 40000), t);
  assert.deepEqual(setLogEntry(t, '2026-12-03', null), t);
});

test('undo with empty history returns unchanged state', () => {
  const s = defaultState('2026-12-01');
  assert.deepEqual(undo(s), s);
  assert.deepEqual(undo(addXP(s, 0, '2026-12-02')), s);
});

// ---------- markLevel ----------

test('markLevel sets/clears manual milestones, with undo', () => {
  const s = defaultState('2026-12-01');
  const m1 = markLevel(s, 350, true);
  assert.equal(m1.level, 350);
  assert.equal(m1.xp, 0);
  assert.equal(m1.manualLevel, 350);
  assert.equal(m1.computedFrom, 'manual');
  assert.equal(m1.log['2026-12-01'], undefined);

  // goals before the milestone do not lower the level and do not accumulate xp
  const withXp = addXP(m1, 1000, '2026-12-02');
  assert.equal(withXp.level, 350);
  assert.equal(withXp.xp, 0);
  assert.equal(withXp.computedFrom, 'manual');

  const m2 = markLevel(m1, 400, true);
  assert.equal(m2.level, 400);
  assert.equal(m2.manualLevel, 400);
  assert.equal(m2.computedFrom, 'manual');
  assert.equal(remainingXP(m2, 400), 0);

  const back = markLevel(m2, 400, false);
  assert.equal(back.level, 399);
  assert.equal(back.manualLevel, 399);
  assert.deepEqual(back.milestones, rangeOf(309, 399));

  assert.equal(undo(back).level, 400); // restore cleared milestone
  assert.deepEqual(undo(back).milestones, rangeOf(309, 400));

  // milestones outside (start.level, target] are ignored
  assert.deepEqual(markLevel(s, 300, true), s);
  assert.deepEqual(markLevel(s, 308, true), s);
  assert.deepEqual(markLevel(s, 450, true), s);
  assert.deepEqual(markLevel(s, 350, false), s);
});

test('markLevel cascades: checking 310 from start 308 fills 309..310', () => {
  const s = defaultState('2026-12-01'); // start.level 308
  const m = markLevel(s, 310, true);
  assert.deepEqual(m.milestones, rangeOf(309, 310));
  assert.equal(m.level, 310);
  assert.equal(m.manualLevel, 310);
});

test('markLevel cascades: unchecking 309 removes every milestone >= 309', () => {
  const s = defaultState('2026-12-01');
  const m = markLevel(s, 312, true);
  assert.deepEqual(m.milestones, rangeOf(309, 312));
  const back = markLevel(m, 309, false);
  assert.deepEqual(back.milestones, []);
  assert.equal(back.level, 308);
  assert.equal(back.manualLevel, 308);
});

test('markLevel cascades: re-checking an existing top milestone fills gaps below it', () => {
  const s = { ...defaultState('2026-12-01'), milestones: [310], manualLevel: 310 };
  const filled = markLevel(s, 310, true);
  assert.deepEqual(filled.milestones, rangeOf(309, 310));
  assert.equal(filled.level, 310);
  // unchecking a level below the lowest milestone is a no-op (nothing >= it)
  const noop = markLevel(filled, 309, false);
  assert.deepEqual(noop.milestones, []);
  assert.equal(noop.level, 308);
});

test('replay above manualLevel wins and switches computedFrom to log', () => {
  const a = addXP(defaultState('2026-12-01'), 200000, '2026-12-02'); // level 310, xp 63000
  assert.equal(a.level, 310);
  const m = markLevel(a, 309, true);
  assert.equal(m.manualLevel, 309);
  assert.equal(m.level, 310);
  assert.equal(m.xp, 63000);
  assert.equal(m.computedFrom, 'log');
});

// ---------- validation ----------

test('validateState rejects garbage', () => {
  const bad = [
    null, undefined, 42, 'x', [], {},
    { level: 308 },
    { target: 400 },
    { level: '308', target: 400 },
    { level: 308, target: 400, version: 2 },
    { level: NaN, target: 400 },
    { level: 308, target: null },
  ];
  for (const b of bad) assert.equal(validateState(b, '2026-12-01'), null, JSON.stringify(b));
});

test('validateState / migrate normalize, default and round-trip', () => {
  const def = defaultState('2026-12-01');
  assert.equal(def.version, 1);
  assert.equal(def.name, 'VEYx99N');
  assert.equal(def.tag, '#9090VYJLJ');
  assert.equal(def.level, 308);
  assert.equal(def.manualLevel, 308);
  assert.equal(def.xp, 0);
  assert.equal(def.target, 400);
  assert.deepEqual(def.start, { level: 308, since: '2026-12-01' });
  assert.equal(def.deadline, '2026-12-31');
  assert.deepEqual(def.log, {});
  assert.deepEqual(def.history, []);
  assert.equal(def.computedFrom, 'manual');

  assert.deepEqual(validateState(def, '2026-12-01'), def);
  assert.deepEqual(migrate(def, '2026-12-01'), def);

  const p = validateState({
    level: 250, target: 200,
    log: { '2026-12-01': '1000', bad: 5, '2026-12-02': -3 },
    deadline: 'nope', history: 'x',
  }, '2026-12-01');
  assert.equal(p.level, 300);
  assert.equal(p.xp, 1000);
  assert.equal(p.manualLevel, 300);
  assert.equal(p.target, 301);
  assert.equal(p.deadline, '2026-12-31');
  assert.equal(p.start.level, 300);
  assert.equal(p.start.since, '2026-12-01');
  assert.deepEqual(p.log, { '2026-12-01': 1000 });
  assert.deepEqual(p.history, []);
  assert.equal(p.name, 'VEYx99N');
  assert.equal(p.tag, '#9090VYJLJ');

  // target always > level (except at cap); milestones/undone history survive a round-trip
  const m = markLevel(defaultState('2026-12-01'), 350, true);
  const rt = validateState(m, '2026-12-01');
  assert.equal(rt.level, 350);
  assert.equal(rt.manualLevel, 350);
  assert.equal(rt.history.length, 1);
  assert.equal(validateState({ level: 500, target: 400 }, '2026-12-01').target, 500);
});

// ---------- pace ----------

const START = '2026-12-01';
const TODAY = '2026-12-11';
const DEADLINE = '2026-12-31';
const PLAN = totalXP(400) - totalXP(308);

function withLog(since, entries, extra = {}) {
  let s = { ...defaultState(since), deadline: DEADLINE, ...extra };
  for (const [date, amt] of entries) s = addXP(s, amt, date);
  return s;
}
const tenDays = Array.from({ length: 10 }, (_, i) => dstr(START, i));
const flat = (per) => tenDays.map((d) => [d, per]);

test('daysLeft handles month boundaries, today and past', () => {
  assert.equal(daysLeft('2026-12-31', '2026-12-01'), 30);
  assert.equal(daysLeft('2027-01-05', '2026-12-28'), 8);
  assert.equal(daysLeft('2027-03-01', '2027-02-01'), 28);
  assert.equal(daysLeft('2026-12-11', '2026-12-11'), 0);
  assert.equal(daysLeft('2026-12-01', '2026-12-11'), 0);
  assert.equal(daysLeft('nope', '2026-12-11'), 0);
  assert.equal(daysLeft('2026-12-11', 'nope'), 0);
  assert.equal(daysLeft('2026-02-31', '2026-02-01'), 0);
});

test('pace: ontrack when actual matches the linear plan', () => {
  const s = withLog(START, flat(348067));
  const p = pace(s, 400, DEADLINE, TODAY);
  const expected = (PLAN * 10) / 30;
  assert.equal(p.daysLeft, 20);
  assert.equal(p.daysElapsed, 10);
  assert.ok(Math.abs(p.expectedXP - expected) < 1e-6);
  assert.equal(p.actualXP, 3480670);
  assert.ok(Math.abs(p.delta - (3480670 - expected)) < 1e-6);
  assert.equal(p.status, 'ontrack');
  assert.equal(p.streak, 10);
  assert.equal(p.avgPerDay, 348067);
  assert.equal(p.quota, p.remaining / 20);
  assert.equal(p.remaining, PLAN - 3480670);
});

test('pace: ahead and behind', () => {
  const ahead = withLog(START, flat(452487)); // ~ expected + 3 days of plan
  const p1 = pace(ahead, 400, DEADLINE, TODAY);
  assert.equal(p1.status, 'ahead');
  assert.ok(p1.delta > 0);

  const behind = withLog(START, flat(243647)); // ~ expected - 3 days of plan
  const p2 = pace(behind, 400, DEADLINE, TODAY);
  assert.equal(p2.status, 'behind');
  assert.ok(p2.delta < 0);
});

test('pace: done when target reached', () => {
  const s = markLevel(defaultState(START), 400, true);
  const p = pace(s, 400, DEADLINE, TODAY);
  assert.equal(p.remaining, 0);
  assert.equal(p.status, 'done');
  assert.equal(p.quota, 0);
  assert.equal(p.etaDate, TODAY);
  assert.equal(p.daysLeft, 20);
});

test('pace: deadline today gives daysLeft 0 and quota = remaining', () => {
  const s = withLog(START, flat(348067));
  const p = pace(s, 400, TODAY, TODAY);
  assert.equal(p.daysLeft, 0);
  assert.equal(p.quota, p.remaining);
  assert.equal(p.expectedXP, PLAN); // elapsed 10 == totalDays 10
  assert.equal(p.status, 'behind');
});

test('pace: projection and eta with zero and positive average', () => {
  const zero = withLog(START, [], { start: { level: 308, since: TODAY } });
  const p0 = pace(zero, 400, DEADLINE, TODAY);
  assert.equal(p0.avgPerDay, 0);
  assert.equal(p0.etaDate, null);
  assert.equal(p0.projectedLevelAtDeadline, 308);
  assert.equal(p0.streak, 0);
  assert.equal(p0.daysElapsed, 0);

  // 2026-11-21 .. 2026-11-30, 100000 XP/day, today = 2026-12-01
  const entries = Array.from({ length: 10 }, (_, i) => [dstr('2026-11-21', i), 100000]);
  const s = withLog('2026-11-21', entries);
  const p = pace(s, 400, DEADLINE, START);
  assert.equal(p.daysElapsed, 10);
  assert.equal(p.avgPerDay, 100000);
  assert.equal(s.level, 321);
  assert.equal(s.xp, 38000);
  const curTotal = totalXP(321) + 38000;
  assert.equal(p.remaining, totalXP(400) - curTotal);
  assert.equal(p.etaDate, dstr(START, Math.ceil(p.remaining / 100000)));

  const proj = p.projectedLevelAtDeadline;
  const tDl = curTotal + 100000 * p.daysLeft;
  assert.ok(totalXP(proj) <= tDl && tDl < totalXP(proj + 1), `proj=${proj}`);
  assert.ok(proj > 321);
});

test('pace: streak counts consecutive logged days ending today or yesterday', () => {
  const mk = (offsets) => {
    let s = defaultState(TODAY);
    for (const o of offsets) s = addXP(s, 100, dstr(TODAY, o));
    return pace(s, 400, DEADLINE, TODAY).streak;
  };
  assert.equal(mk([]), 0);
  assert.equal(mk([0]), 1);
  assert.equal(mk([-1]), 1);
  assert.equal(mk([-2, -1, 0]), 3);
  assert.equal(mk([-3, -1, 0]), 2); // gap at -2
  assert.equal(mk([-3, -2, -1]), 3); // today unlogged, ends yesterday
  assert.equal(mk([-3, -2]), 0); // stale streak
});

// ---------- donations / breakdown ----------

test('donationXP', () => {
  assert.equal(donationXP({ troops: 100, spells: 5, sieges: 2 }), 100 + 25 + 60);
  assert.equal(donationXP({}), 0);
  assert.equal(donationXP(), 0);
  assert.equal(donationXP({ troops: -5, spells: '3' }), 15);
  assert.equal(donationXP({ troops: 2.9, spells: 1.2, sieges: 0.5 }), 2 + 5);
});

test('sourceBreakdown sums and skips invalid entries', () => {
  const r = sourceBreakdown([
    { label: 'Donations', xp: 1500 },
    { label: 'Sieges', xp: 300 },
    { label: 'Donations', xp: 500 },
  ]);
  assert.equal(r.total, 2300);
  assert.equal(r.bySource.Donations, 2000);
  assert.equal(r.bySource.Sieges, 300);

  const bad = sourceBreakdown([{ label: 'x', xp: -5 }, { label: 'y', xp: 'abc' }, null, { label: 'z', xp: 10 }]);
  assert.equal(bad.total, 10);
  assert.equal(bad.bySource.x, undefined);
  assert.deepEqual(sourceBreakdown('nope'), { total: 0, bySource: {} });
});


// ---------- donationSync (72 donasi = 80 XP) ----------

test('donationSync: first sight sets baseline without retro XP', () => {
  assert.deepEqual(donationSync(500, null), { xp: 0, cursor: 500 });
  assert.deepEqual(donationSync(500, undefined), { xp: 0, cursor: 500 });
});

test('donationSync: 71 no XP, 72 gives 80 XP, remainder carried', () => {
  assert.deepEqual(donationSync(571, 500), { xp: 0, cursor: 500 });
  assert.deepEqual(donationSync(572, 500), { xp: 80, cursor: 572 });
  // 150 delta = 2 units (144) + 6 carried
  assert.deepEqual(donationSync(650, 500), { xp: 160, cursor: 644 });
  assert.deepEqual(donationSync(649, 644), { xp: 0, cursor: 644 });
  assert.deepEqual(donationSync(650, 644), { xp: 0, cursor: 644 });
  assert.deepEqual(donationSync(716, 644), { xp: 80, cursor: 716 });
});

test('donationSync: multi units and custom step/xp', () => {
  assert.deepEqual(donationSync(1000, 0), { xp: Math.floor(1000 / 72) * 80, cursor: Math.floor(1000 / 72) * 72 });
  assert.deepEqual(donationSync(100, 0, 10, 5), { xp: 50, cursor: 100 });
});

test('donationSync: season reset (donations < cursor) re-baselines with no negative XP', () => {
  assert.deepEqual(donationSync(10, 500), { xp: 0, cursor: 10 });
});

test('isDonationReset only accepts large drops, not stale snapshot dips', () => {
  assert.equal(isDonationReset(912775, 893724), false);
  assert.equal(isDonationReset(912775, 400000), true);
  assert.equal(isDonationReset(912775, 0), true);
  assert.equal(isDonationReset(0, 10), false);
  assert.equal(isDonationReset(null, 10), false);
  assert.equal(isDonationReset(100, 101), false);
});

test('donationSync: invalid input returns null', () => {
  assert.equal(donationSync(undefined, 500), null);
  assert.equal(donationSync('abc', 500), null);
  assert.equal(donationSync(-5, 500), null);
});

test('reconcileDonationCursor keeps the highest known donation high-water mark', () => {
  // Regresi rev 422 -> 423: cloud lama membawa cursor 659211,
  // state aktif baru sudah punya 805423.
  assert.equal(reconcileDonationCursor(805423, 659211), 805423);

  // Cloud yang lebih baru tetap menang.
  assert.equal(reconcileDonationCursor(659211, 809023), 809023);

  // Null/invalid tidak menghapus cursor yang valid.
  assert.equal(reconcileDonationCursor(805423, null), 805423);
  assert.equal(reconcileDonationCursor(null, 809023), 809023);
  assert.equal(reconcileDonationCursor('bad', undefined), null);
  assert.equal(reconcileDonationCursor(-5, -9), null);
  assert.equal(reconcileDonationCursor(null, null), null);
  assert.equal(reconcileDonationCursor('', ''), null);
});


// ---------- target per tanggal ----------

const planState = () => ({
  version: 1, level: 308, xp: 0, target: 400, start: { level: 308, since: '2026-12-30' },
  deadline: '2027-01-29', log: {}, milestones: [], history: [], donationCursor: null, manualLevel: 308,
});

test('levelAtTotalXP inverts totalXP for every level', () => {
  for (const L of [1, 2, 87, 200, 201, 242, 299, 300, 308, 312, 370, 400, 499]) {
    const at = levelAtTotalXP(totalXP(L));
    assert.equal(at.level, L, `level ${L}`);
    assert.equal(at.xp, 0);
  }
});

test('targetByDate: start day = level now, deadline = target', () => {
  const s = planState();
  const a = targetByDate(s, '2026-12-30', '2026-12-30');
  assert.equal(a.level, 308);
  const b = targetByDate(s, '2027-01-29', '2026-12-30');
  assert.equal(b.level, 400);
  assert.equal(b.planXP, totalXP(400) - totalXP(308));
  assert.equal(b.daysLeft, 30);
  assert.equal(b.perDay, Math.ceil((totalXP(400) - totalXP(308)) / 30));
});

test('targetByDate: linear in between, clamped, and xp-aware', () => {
  const s = planState();
  const mid = targetByDate(s, '2027-01-14', '2026-12-30');   // 15 of 30 days
  assert.ok(mid.level > 308 && mid.level < 400);
  const planHalf = (totalXP(400) - totalXP(308)) / 2;
  assert.ok(Math.abs(mid.planXP - planHalf) <= 1);
  assert.equal(targetByDate(s, '2026-01-01', '2026-12-30').level, 308);   // before start -> clamp
  assert.equal(targetByDate(s, '2028-01-01', '2026-12-30').level, 400);   // after deadline -> clamp
  const withXp = targetByDate({ ...s, level: 312, xp: 59247 }, '2026-12-30', '2026-12-30');
  assert.equal(withXp.level, 312);
  assert.ok(withXp.perDay < targetByDate(s, '2026-12-30', '2026-12-30').perDay, 'more XP -> smaller quota');
});

// ---------- donationLog ledger ----------

test('validateState keeps donationLog entries and drops invalid ones', () => {
  const s = validateState({ ...defaultState('2026-12-30'),
    donationLog: { '2026-12-30': 160, 'bad': 80, '2026-12-29': -5 } }, '2026-12-30');
  assert.deepEqual(s.donationLog, { '2026-12-30': 160 });
});

test('validateState defaults donationLog to {}', () => {
  assert.deepEqual(validateState(defaultState('2026-12-30'), '2026-12-30').donationLog, {});
  assert.deepEqual(validateState({ ...defaultState('2026-12-30'), donationLog: 'nope' }, '2026-12-30').donationLog, {});
  assert.deepEqual(validateState({ ...defaultState('2026-12-30'), donationLog: ['x'] }, '2026-12-30').donationLog, {});
});

test('recordDonationLog accumulates per day without mutating the input', () => {
  const s = defaultState('2026-12-30');
  const a = recordDonationLog(s, '2026-12-30', 80);
  const b = recordDonationLog(a, '2026-12-30', 80);
  assert.deepEqual(b.donationLog, { '2026-12-30': 160 });
  assert.deepEqual(s.donationLog ?? {}, {});
  assert.equal(a.donationLog['2026-12-30'], 80);
  // invalid date key or amount is a no-op
  assert.deepEqual(recordDonationLog(a, 'bad', 80), a);
  assert.deepEqual(recordDonationLog(a, '2026-12-30', -5), a);
  assert.deepEqual(recordDonationLog(a, '2026-12-30', 0), a);
});

// ---------- sourceSplit ----------

test('sourceSplit separates donation log XP from manual log XP', () => {
  const s = { ...defaultState('2026-12-30'), log: { '2026-12-30': 300 }, donationLog: { '2026-12-30': 80 } };
  assert.deepEqual(sourceSplit(s, '2026-12-30'), { donation: 80, manual: 220, total: 300 });
});

test('sourceSplit with no log is all zero and clamps donation to the day total', () => {
  assert.deepEqual(sourceSplit(defaultState('2026-12-30'), '2026-12-30'), { donation: 0, manual: 0, total: 0 });
  const over = { ...defaultState('2026-12-30'), log: { '2026-12-30': 100 }, donationLog: { '2026-12-30': 400 } };
  assert.deepEqual(sourceSplit(over, '2026-12-30'), { donation: 100, manual: 0, total: 100 });
  // other days are ignored
  const past = { ...defaultState('2026-12-30'), log: { '2026-12-29': 500 }, donationLog: { '2026-12-29': 80 } };
  assert.deepEqual(sourceSplit(past, '2026-12-30'), { donation: 0, manual: 0, total: 0 });
});


