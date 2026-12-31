// js/xp.js — pure XP/pace logic for the 99N-XP tracker (Clash of Clans VEYx99N, levels 1..500, 500 = cap).
// No DOM/window. Formulas: Fandom "Experience" page.
// State: {version:1, name, tag, level, xp, target, start:{level, since}, deadline, log:{date:XP},
//   history:[], manualLevel, milestones:[], computedFrom}.
// Derivation: level/xp ALWAYS replay start.level + log (xp 0 at start, capped at 500 with xp 0).
//   manualLevel = max(start.level, highest entry in milestones); milestones are the checked boxes
//   (levels > start.level and <= target). Checking level L cascades: every level
//   (start.level, L] becomes a milestone; unchecking L drops all milestones >= L.
//   level = max(manualLevel, replay.level);
//   xp = replay.xp when replay.level >= manualLevel else 0; computedFrom = 'log' if replay.level > manualLevel else 'manual'.
//   manualLevel is mirrored for states stored without a milestones array.

const MAX_LEVEL = 500;
const MIN_VALIDATED_LEVEL = 300; // player is level 308; stored states are clamped to 300..500
const DAY_MS = 86400000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HISTORY_CAP = 50;

const clampLevel = (l) => {
  const n = Math.floor(Number(l));
  return Number.isFinite(n) ? Math.min(MAX_LEVEL, Math.max(1, n)) : 1;
};
const intOf = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Math.floor(Number(v))) ? Math.floor(Number(v)) : null));
const clone = (s) => structuredClone(s);

// ---------- date helpers: 'YYYY-MM-DD' as local date-only, day counting in UTC ----------

function dayNum(str) {
  const m = DATE_RE.exec(String(str ?? ''));
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3], t = Date.UTC(y, mo - 1, d), dt = new Date(t);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return t / DAY_MS;
}
const dateStr = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function daysLeft(deadlineDateStr, todayDateStr) {
  const d = dayNum(deadlineDateStr);
  const t = dayNum(todayDateStr);
  if (d === null || t === null) return 0;
  return Math.max(0, d - t);
}

// ---------- formulas ----------

export function xpNext(level) {
  const L = clampLevel(level);
  if (L === 1) return 30;
  if (L <= 200) return 50 * (L - 1);
  if (L <= 299) return 500 * (L - 200) + 9500;
  return 1000 * (L - 300) + 60000;
}

export function totalXP(level) {
  const L = clampLevel(level);
  if (L <= 1) return 0;
  if (L <= 201) return (L - 1) * (L - 2) * 25 + 30;
  if (L <= 299) return 250 * (L - 200) ** 2 + 9250 * (L - 200) + 985530;
  return 500 * (L - 300) ** 2 + 59500 * (L - 300) + 4410530;
}

export function remainingXP(state, target) {
  const s = state || {};
  const lvl = clampLevel(s.level);
  const xp = Math.max(0, Math.floor(Number(s.xp) || 0));
  return Math.max(0, totalXP(clampLevel(target ?? s.target ?? MAX_LEVEL)) - totalXP(lvl) - xp);
}

export function dailyQuota(state, target, deadline, today) {
  return remainingXP(state, target) / Math.max(1, daysLeft(deadline, today));
}

// ---------- replay / derive ----------

function replayFrom(startLevel, log) {
  let level = clampLevel(startLevel), xp = 0;
  const keys = Object.keys(log || {}).filter((k) => dayNum(k) !== null).sort();
  for (const k of keys) {
    const add = Math.floor(Number(log[k]));
    if (!Number.isFinite(add) || add <= 0) continue;
    xp += add;
    while (level < MAX_LEVEL && xp >= xpNext(level)) { xp -= xpNext(level); level++; }
    if (level >= MAX_LEVEL) xp = 0;
  }
  return { level, xp };
}

function derive(state) {
  const startLevel = clampLevel(state.start?.level ?? 1);
  const rep = replayFrom(startLevel, state.log);
  if (Array.isArray(state.milestones)) {
    state.manualLevel = Math.max(startLevel, ...state.milestones.map(clampLevel));
  } else {
    state.manualLevel = Math.max(startLevel, clampLevel(state.manualLevel ?? startLevel));
  }
  state.level = Math.max(state.manualLevel, rep.level);
  state.xp = rep.level >= state.manualLevel ? rep.xp : 0;
  state.computedFrom = rep.level > state.manualLevel ? 'log' : 'manual';
  return state;
}

function pushHistory(s, logEntryDate, delta) {
  const snap = { at: new Date().toISOString(), level: s.level, xp: s.xp, logEntryDate, delta,
    manualLevel: s.manualLevel, milestones: Array.isArray(s.milestones) ? [...s.milestones] : [] };
  s.history = [...(Array.isArray(s.history) ? s.history : []), snap].slice(-HISTORY_CAP);
}

// ---------- state transitions (all pure: never mutate input) ----------

export function addXP(state, amount, dateKey) {
  const s = clone(state);
  if (dayNum(dateKey) === null) return s;
  const n = Math.floor(Number(amount));
  if (!Number.isFinite(n) || n <= 0) return s;
  pushHistory(s, dateKey, n);
  const prev = Math.max(0, Math.floor(Number(s.log?.[dateKey]) || 0));
  s.log = { ...(s.log || {}), [dateKey]: prev + n };
  return derive(s);
}

export function undo(state) {
  const s = clone(state);
  const hist = Array.isArray(s.history) ? s.history : [];
  if (!hist.length) return s;
  const snap = hist[hist.length - 1];
  s.history = hist.slice(0, -1);
  if (Array.isArray(snap.milestones)) s.milestones = [...snap.milestones];
  if (snap.manualLevel !== undefined) s.manualLevel = clampLevel(snap.manualLevel);
  if (snap.logEntryDate && dayNum(snap.logEntryDate) !== null) {
    const log = { ...(s.log || {}) };
    const cur = Math.max(0, Math.floor(Number(log[snap.logEntryDate]) || 0));
    const prev = cur - (intOf(snap.delta) ?? 0);
    if (prev > 0) log[snap.logEntryDate] = prev; else delete log[snap.logEntryDate];
    s.log = log;
  }
  return derive(s);
}

export function setLogEntry(state, dateKey, amountOrNull) {
  const s = clone(state);
  if (dayNum(dateKey) === null) return s;
  const old = Math.max(0, Math.floor(Number(s.log?.[dateKey]) || 0));
  const raw = amountOrNull === null || amountOrNull === undefined ? 0 : Math.floor(Number(amountOrNull));
  const next = Number.isFinite(raw) && raw > 0 ? raw : 0;
  if (next === old) return s;
  pushHistory(s, dateKey, next - old);
  const log = { ...(s.log || {}) };
  if (next > 0) log[dateKey] = next; else delete log[dateKey];
  s.log = log;
  return derive(s);
}

// markLevel cascades: checking level L marks every level (start.level, L] done;
// unchecking L drops every milestone >= L (a later milestone implies the earlier ones).
export function markLevel(state, level, done) {
  const s = clone(state);
  const startLevel = clampLevel(s.start?.level ?? 1);
  const target = clampLevel(s.target ?? MAX_LEVEL);
  const l = clampLevel(level);
  if (l <= startLevel || l > target) return s;
  const ms = Array.isArray(s.milestones) ? [...s.milestones] : [];
  let next;
  if (done) {
    const filled = [...ms];
    for (let L = startLevel + 1; L <= l; L++) filled.push(L);
    next = [...new Set(filled)].sort((a, b) => a - b);
  } else {
    next = ms.filter((x) => x < l);
  }
  if (next.length === ms.length && next.every((x, i) => x === ms[i])) return s;
  pushHistory(s, null, 0);
  s.milestones = next;
  return derive(s);
}

// ---------- pace / projection ----------

function levelAtTotal(total) {
  const t = Math.max(0, Math.min(totalXP(MAX_LEVEL), Number(total) || 0));
  let lo = 1, hi = MAX_LEVEL;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (totalXP(mid) <= t) lo = mid; else hi = mid - 1;
  }
  return { level: lo, xp: lo >= MAX_LEVEL ? 0 : t - totalXP(lo) };
}

export function pace(state, target, deadline, today, log, startDate) {
  const s = state || {};
  const tgt = clampLevel(target ?? s.target ?? MAX_LEVEL);
  const todayKey = dayNum(today) !== null ? today : todayLocal();
  const now = dayNum(todayKey);
  const dlKey = dayNum(deadline ?? s.deadline) !== null ? (deadline ?? s.deadline) : dateStr(now + 30);
  const dl = dayNum(dlKey);
  const startKey = dayNum(startDate ?? s.start?.since) !== null ? (startDate ?? s.start.since) : todayKey;
  const startDay = dayNum(startKey);
  const lg = log && typeof log === 'object' ? log : (s.log || {});

  const remaining = remainingXP(s, tgt);
  const left = Math.max(0, dl - now);
  const quota = remaining / Math.max(1, left);
  const elapsed = Math.max(0, now - startDay);
  const totalDays = Math.max(1, dl - startDay);
  const startLevel = clampLevel(s.start?.level ?? s.level ?? 1);
  const planTotal = Math.max(0, totalXP(tgt) - totalXP(startLevel));
  // Linear plan: XP that SHOULD have been earned by now (elapsed / totalDays of the goal), so it
  // compares directly with actualXP. delta = actualXP - expectedXP.
  const expectedXP = planTotal * Math.min(1, elapsed / totalDays);

  let actualXP = 0;
  for (const [k, v] of Object.entries(lg)) {
    const d = dayNum(k);
    if (d === null || d < startDay || d > now) continue;
    const n = Math.floor(Number(v));
    if (Number.isFinite(n) && n > 0) actualXP += n;
  }

  const dayHas = (d) => Math.floor(Number(lg[dateStr(d)]) || 0) > 0;
  let streak = 0;
  let cur = dayHas(now) ? now : dayHas(now - 1) ? now - 1 : null;
  while (cur !== null && dayHas(cur)) { streak++; cur--; }

  const delta = actualXP - expectedXP;
  const avgPerDay = actualXP / Math.max(1, elapsed);
  const curTotal = totalXP(clampLevel(s.level)) + Math.max(0, Math.floor(Number(s.xp) || 0));
  const projectedLevelAtDeadline = levelAtTotal(curTotal + avgPerDay * left).level;

  let etaDate = null;
  if (remaining <= 0) etaDate = todayKey;
  else if (avgPerDay > 0) etaDate = dateStr(now + Math.ceil(remaining / avgPerDay));

  let status = 'ontrack';
  if (remaining <= 0) status = 'done';
  else if (delta > quota * 0.5) status = 'ahead';
  else if (delta < -quota * 0.5) status = 'behind';

  return { quota, remaining, daysLeft: left, daysElapsed: elapsed, expectedXP, actualXP, delta, status,
    avgPerDay, projectedLevelAtDeadline, etaDate, streak };
}

// ---------- donations / breakdown ----------

export function donationXP({ troops = 0, spells = 0, sieges = 0 } = {}) {
  const v = (x) => { const n = Math.floor(Number(x)); return Number.isFinite(n) && n > 0 ? n : 0; };
  return v(troops) * 1 + v(spells) * 5 + v(sieges) * 30;
}

export function sourceBreakdown(entries) {
  const bySource = {};
  let total = 0;
  if (!Array.isArray(entries)) return { total, bySource };
  for (const e of entries) {
    if (!e || typeof e !== 'object') continue;
    const xp = Math.floor(Number(e.xp));
    if (!Number.isFinite(xp) || xp < 0) continue;
    const label = String(e.label ?? '').trim() || 'unknown';
    bySource[label] = (bySource[label] || 0) + xp;
    total += xp;
  }
  return { total, bySource };
}

// ---------- validation / defaults ----------

function normalizeLog(log) {
  const out = {};
  if (!log || typeof log !== 'object' || Array.isArray(log)) return out;
  for (const [k, v] of Object.entries(log)) {
    if (dayNum(k) === null) continue;
    const n = intOf(v);
    if (n !== null && n > 0) out[k] = n;
  }
  return out;
}

function normalizeMilestones(obj, startLevel, target) {
  if (Array.isArray(obj.milestones)) {
    return [...new Set(obj.milestones.map(clampLevel).filter((l) => l > startLevel && l <= target))].sort((a, b) => a - b);
  }
  const ml = intOf(obj.manualLevel);
  return ml !== null && ml > startLevel && ml <= target ? [ml] : [];
}

export function validateState(obj, today) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  if (obj.version != null && obj.version !== 1) return null;
  if (typeof obj.level !== 'number' || !Number.isFinite(obj.level)) return null;
  if (typeof obj.target !== 'number' || !Number.isFinite(obj.target)) return null;

  const todayKey = dayNum(today) !== null ? today : todayLocal();
  const level = Math.min(MAX_LEVEL, Math.max(MIN_VALIDATED_LEVEL, Math.floor(obj.level)));
  const target = level >= MAX_LEVEL ? MAX_LEVEL
    : Math.min(MAX_LEVEL, Math.max(level + 1, Math.floor(obj.target)));
  const startLevel = Math.min(level, clampLevel(obj.start?.level ?? level));
  const since = dayNum(obj.start?.since) !== null ? obj.start.since : todayKey;
  const deadline = dayNum(obj.deadline) !== null ? obj.deadline : dateStr(dayNum(todayKey) + 30);
  const log = normalizeLog(obj.log);
  const milestones = normalizeMilestones(obj, startLevel, target);
  const okSnap = (h) => h && typeof h === 'object'
    && Number.isFinite(Number(h.level)) && Number.isFinite(Number(h.xp)) && Number.isFinite(Number(h.delta));
  const history = Array.isArray(obj.history) ? obj.history.filter(okSnap).slice(-HISTORY_CAP) : [];
  const donationCursor = obj.donationCursor !== null && obj.donationCursor !== undefined
    && Number.isFinite(Number(obj.donationCursor)) && Number(obj.donationCursor) >= 0
    ? Math.floor(Number(obj.donationCursor)) : null;
  const donationLog = normalizeLog(obj.donationLog);
  return derive({ version: 1,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'VEYx99N',
    tag: typeof obj.tag === 'string' && obj.tag.trim() ? obj.tag.trim() : '#9090VYJLJ',
    level, xp: 0, target, start: { level: startLevel, since }, deadline, log, history, milestones,
    donationCursor, donationLog, manualLevel: startLevel, computedFrom: 'manual' });
}

export const migrate = (obj, today) => validateState(obj, today);

export function defaultState(today) {
  const t = dayNum(today) !== null ? today : todayLocal();
  return { version: 1, name: 'VEYx99N', tag: '#9090VYJLJ', level: 308, manualLevel: 308, xp: 0, target: 400,
    start: { level: 308, since: t }, deadline: dateStr(dayNum(t) + 30), log: {}, history: [], milestones: [],
    donationCursor: null, donationLog: {}, computedFrom: 'manual' };
}

// ---------- donation provenance (per-day donation XP inside state) ----------

/** NEW state with donationLog[dateKey] += xp. No-op (same state) for a bad key or non-positive amount. */
export function recordDonationLog(state, dateKey, xp) {
  const s = state || {};
  if (dayNum(dateKey) === null) return s;
  const n = intOf(xp);
  if (n === null || n <= 0) return s;
  const prev = Math.max(0, intOf(s.donationLog?.[dateKey]) ?? 0);
  return { ...s, donationLog: { ...(s.donationLog || {}), [dateKey]: prev + n } };
}

/** Today's logged XP split by source: { donation, manual, total }. donation is clamped to the day's log. */
export function sourceSplit(state, today) {
  const s = state || {};
  const day = dayNum(today) !== null ? today : todayLocal();
  const total = Math.max(0, intOf(s.log?.[day]) ?? 0);
  const donation = Math.min(total, Math.max(0, intOf(s.donationLog?.[day]) ?? 0));
  return { donation, manual: total - donation, total };
}

// ---------- donation → XP rule (auto) ----------
// Setiap 72 donasi (troop/keluar) yang bertambah di API = +80 XP ke log hari ini.
// cursor menyimpan donasi yang sudah dikonversi (sisa <72 dibawa ke pantauan berikutnya).
export const DONATION_STEP = 72;
export const DONATION_XP = 80;

/**
 * A lower donation counter is a season/account reset only when the drop is
 * large. A stale API/snapshot can be slightly behind the stored high-water
 * mark; treating that as a reset would move the cursor backwards and later
 * re-credit the same donations as phantom XP.
 */
export function isDonationReset(cursor, donations, resetRatio = 0.5) {
  const c = Number(cursor);
  const d = Number(donations);
  const ratio = Number(resetRatio);
  return Number.isFinite(c) && c > 0
    && Number.isFinite(d) && d >= 0
    && d < c
    && d <= c * (Number.isFinite(ratio) ? ratio : 0.5);
}

export function donationSync(donations, cursor, step = DONATION_STEP, perXP = DONATION_XP) {
  const d = Math.floor(Number(donations));
  if (!Number.isFinite(d) || d < 0) return null;
  const st = Math.max(1, Math.floor(Number(step)) || DONATION_STEP);
  const px = Math.max(0, Math.floor(Number(perXP)) || 0);
  const c = cursor == null ? NaN : Math.floor(Number(cursor));
  if (!Number.isFinite(c) || c < 0) return { xp: 0, cursor: d };   // first sight: baseline
  if (d < c) return { xp: 0, cursor: d };                          // seasonal reset
  const units = Math.floor((d - c) / st);
  if (units <= 0) return { xp: 0, cursor: c };
  return { xp: units * px, cursor: c + units * st };
}

// Donation cursor is a monotonic high-water mark of the live donations counter.
// Adopting an older cloud/local snapshot must never move it backwards; a real
// season reset is handled separately by donationSync's d < cursor rebaseline.
export function reconcileDonationCursor(localCursor, remoteCursor) {
  const norm = (v) => {
    // Number(null) and Number('') are 0, but both mean "no cursor" here.
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  };
  const local = norm(localCursor);
  const remote = norm(remoteCursor);
  if (local === null) return remote;
  if (remote === null) return local;
  return Math.max(local, remote);
}


// ---------- tanggal → target level ----------
// Sebar sisa level secara linear dari startDate ke deadline, lalu konversi XP
// kumulatif rencana itu ke level. dipakai untuk "target per tanggal".
export function levelAtTotalXP(total) {
  return levelAtTotal(total);
}

export function targetByDate(state, dateStr, today) {
  const s = state || {};
  const level = clampLevel(s.level ?? 1);
  const target = clampLevel(s.target ?? MAX_LEVEL);
  const deadline = dayNum(s.deadline) !== null ? s.deadline : (today || todayLocal());
  const since = dayNum(s.start?.since) !== null ? s.start.since : (today || todayLocal());
  const day = dayNum(dateStr) !== null ? dateStr : (today || todayLocal());
  const startDay = dayNum(since);
  const endDay = Math.max(startDay + 1, dayNum(deadline));
  const d = Math.max(startDay, Math.min(endDay, dayNum(day)));
  const planTotal = totalXP(target) - totalXP(level);
  const elapsed = Math.max(0, Math.min(endDay - startDay, d - startDay));
  const planXP = planTotal * (elapsed / (endDay - startDay));
  const at = levelAtTotal(totalXP(level) + planXP);
  const currentXP = Math.max(0, Math.floor(Number(s.xp) || 0));
  const daysLeft = Math.max(0, endDay - dayNum(today || todayLocal()));
  const remaining = Math.max(0, totalXP(target) - totalXP(level) - currentXP);
  return {
    date: day,
    level: at.level,
    xp: Math.round(at.xp),
    planXP: Math.round(planXP),
    perDay: daysLeft > 0 ? Math.ceil(remaining / daysLeft) : remaining,
    daysLeft,
  };
}
