// js/app.js — VEYx99N XP tracker UI (99N-XP, single player). Indonesian copy.
// XP math lives in js/xp.js; this module only renders state + wires events.
// All dynamic DOM goes through el()/textContent — never innerHTML.
import {
  xpNext, totalXP, levelAtTotalXP, addXP, undo, setLogEntry, markLevel, pace, donationXP, validateState, defaultState, donationSync, isDonationReset, targetByDate,
  recordDonationLog, sourceSplit, reconcileDonationCursor,
} from './xp.js';
import { freshness } from './freshness.js';
import { createToaster } from './toast.js';
import { osTheme, readTheme, saveTheme } from './theme.js';
import { STORAGE_KEY, SAVED_AT_KEY, loadState, saveState, writeSavedAt, readSyncedRev, writeSyncedRev } from './store.js';
import {
  API_BASE, CLOUD_STATE_URL, CLOUD_PLAYER_URL,
  readCloudToken, writeCloudToken, fetchCloudPlayer, pullCloudState, pushCloudState, pushCloudStateOnUnload,
} from './store.js';
import { buildSeries, drawPaceChart, destroyPaceChart, drawDonationChart, destroyDonationChart, fmtDateKey, fmtDateWIB } from './charts.js';
import { XP_RATES } from './xp-rates.js';

const VIEWS = ['overview', 'log', 'todo', 'sources'];
// Public sync token: authorises writes to /api/xp-state (GET stays public; rotate via
// `wrangler secret put XP_TOKEN`). Prefilled so cloud sync works without setup;
// the Pengaturan field can still override it (stored in localStorage).
const DEFAULT_CLOUD_TOKEN = '173d5724b251212c0903508ecd9d13ddbc077623';
const CLOUD_CONFLICT_BACKUP_KEY = 'vey99n-xp-conflict-backup';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const numFull = new Intl.NumberFormat('id-ID');
const num1 = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
const nf = (n) => numFull.format(Math.round(Number(n) || 0));
const wibFmt = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
});
// WIB = UTC+7, no DST: a calendar date labels the same day for the user, so the
// fixed offset is exact and cannot shift a log entry to the day before.
const longFmt = new Intl.DateTimeFormat('id-ID', {
  weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta',
});
const STATUS_CHIP = {
  done: ['ok', 'Target tercapai'],
  ahead: ['ok', 'Di depan'],
  ontrack: ['ok', 'Sesuai jalur'],
  behind: ['bad', 'Tertinggal'],
};
// Calendar-date labels must not shift a day for WIB users (no UTC conversion).
const dateFmt = (key) => (typeof fmtDateWIB === 'function' ? fmtDateWIB(key, true) : fmtDateKey(key, true));

let state = null;
let live = null;            // data/player.json payload (null until loaded / on failure)
let liveFailed = false;
let lastSavedAt = null;
let editingDate = null;     // log row in inline edit mode
let pendingDelete = null;   // log row awaiting a second click to delete
let deleteTimer = null;
let routedHash = null;
let toaster = null;
let saveWarned = false;
let freshTimer = null;
let cloudPushTimer = null;
let cloudDirty = false;
let cloudPushFrozen = false;
let cloudFetchPromise = null;
let cloudPushInFlight = false;
let cloudStateRev = null;
let storageRefreshTimer = null;
let cloudInfo = { rev: 0, updatedAt: null };
let cloudPushMeta = {};
let cloudWarned = false;
let livePoll = null;
let focusTimer = null;
let playerHistory = null;   // entries from data/player_history.json (null until loaded)
let historyFailed = false;

// ---------- tiny DOM helpers ----------

const byId = (id) => document.getElementById(id);

function el(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function setText(id, text) {
  const node = byId(id);
  if (node) node.textContent = text;
}

function clear(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

function clearFieldError(input) {
  if (!input) return;
  input.removeAttribute('aria-invalid');
  const errorId = input.getAttribute('aria-errormessage') || `${input.id || 'field'}-error`;
  document.getElementById(errorId)?.remove();
  input.removeAttribute('aria-errormessage');
  input.removeAttribute('aria-describedby');
}

function setFieldError(input, message) {
  if (!input) return;
  input.setAttribute('aria-invalid', 'true');
  const errorId = `${input.id || 'field'}-error`;
  let error = document.getElementById(errorId);
  if (!error) {
    error = el('p', { id: errorId, class: 'field-error', role: 'alert' });
    (input.closest('label') || input.parentElement)?.append(error);
  }
  error.textContent = message;
  input.setAttribute('aria-errormessage', errorId);
  input.setAttribute('aria-describedby', errorId);
  input.focus({ preventScroll: true });
}

// Visibility toggle that works even when the element's CSS sets display
// (Tailwind/utility classes override the [hidden] attribute).
function show(node, on, display = '') {
  if (node) node.style.display = on ? display : 'none';
}

// ---------- date helpers (local calendar date for the user, WIB) ----------

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseKey(key) {
  if (!DATE_RE.test(String(key || ''))) return null;
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

const weekdayDate = (key) => {
  const dt = parseKey(key);
  return dt ? longFmt.format(dt) : String(key);
};

function wibFmtStr(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${wibFmt.format(d).replace(/\./g, ':')} WIB`;
}

function relAgeId(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'baru saja';
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} jam lalu`;
  return `${Math.floor(h / 24)} hari lalu`;
}

// ---------- toasts / persistence ----------

function toast(msg) {
  const host = byId('toastHost');
  if (!host) return null;
  toaster ||= createToaster(host);
  return toaster.show(msg);
}

async function withBusy(button, busyText, operation) {
  if (!button) return operation();
  if (button.dataset.busy === '1') return undefined;
  const label = button.textContent;
  button.dataset.busy = '1';
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  if (busyText) button.textContent = busyText;
  try {
    return await operation();
  } finally {
    delete button.dataset.busy;
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = label;
  }
}

function persist(meta = {}) {
  const ok = saveState(state);
  if (ok) {
    lastSavedAt = new Date().toISOString();
    writeSavedAt(lastSavedAt);
  } else if (!saveWarned) {
    saveWarned = true;
    toast({ text: 'Gagal menyimpan ke localStorage — data hanya bertahan selama tab terbuka.', tone: 'error' });
  }
  scheduleCloudPush(meta);
  return ok;
}

// ---------- cloud sync (D1 via vey99n-xp worker; optional token) ----------

function cloudStatusText() {
  if (!cloudToken()) return `Belum aktif — data hanya di browser ini. API: ${API_BASE}`;
  if (!cloudInfo.updatedAt) return `Token tersimpan · belum ada data di awan · API: ${API_BASE}`;
  return `Tersinkron · rev ${cloudInfo.rev} · ${wibFmtStr(cloudInfo.updatedAt)} · API: ${API_BASE}`;
}

function paintCloud() {
  setText('cloudStatus', cloudStatusText());
  const input = byId('cloudTokenInput');
  if (input && document.activeElement !== input && !input.value) input.placeholder = readCloudToken() ? '•••• token tersimpan (isi untuk ganti)' : 'token bawaan aktif (isi untuk ganti)'
  const on = Boolean(cloudToken());
  for (const id of ['cloudPullBtn', 'cloudPushBtn']) {
    const b = byId(id);
    if (b) b.disabled = !on;
  }
}

function cloudToken() {
  return readCloudToken() || DEFAULT_CLOUD_TOKEN;
}

function backupCloudConflict() {
  try {
    const raw = JSON.parse(localStorage.getItem(CLOUD_CONFLICT_BACKUP_KEY) || '[]');
    const backups = Array.isArray(raw) ? raw : [];
    backups.push({ timestamp: new Date().toISOString(), state });
    localStorage.setItem(CLOUD_CONFLICT_BACKUP_KEY, JSON.stringify(backups.slice(-5)));
    return true;
  } catch { return false; }
}

function withReconciledCursor(remote) {
  if (!remote || typeof remote !== 'object') return remote;
  const cursor = reconcileDonationCursor(state?.donationCursor, remote.donationCursor);
  return cursor === remote.donationCursor
    ? remote
    : { ...remote, donationCursor: cursor };
}

function scheduleCloudPush(meta = {}) {
  if (!cloudToken()) return;
  cloudDirty = true;
  if (meta && typeof meta === 'object') {
    cloudPushMeta = {
      ...cloudPushMeta,
      ...meta,
      // A pending explicit reset must survive unrelated cursor-only/XP persists
      // until the debounced PUT actually ships it.
      cursorReset: cloudPushMeta.cursorReset === true || meta.cursorReset === true,
    };
  }
  clearTimeout(cloudPushTimer);
  if (cloudPushFrozen || cloudStateRev === null) return;
  cloudPushTimer = setTimeout(() => { flushCloudPush(true); }, 1200);
}

async function flushCloudPush(silent = false) {
  const token = cloudToken();
  if (!token) { if (!silent) toast({ text: 'Isi token sinkron dulu di Pengaturan.', tone: 'error' }); return false; }
  if (cloudPushFrozen || cloudPushInFlight) return false;
  if (cloudStateRev === null) {
    await refreshCloudIfNewer();
    if (cloudPushFrozen || cloudStateRev === null) return false;
  }
  clearTimeout(cloudPushTimer);
  cloudPushInFlight = true;
  const sendingState = state;
  try {
    const expectedRev = Number.isFinite(cloudInfo.rev) ? cloudInfo.rev : cloudStateRev;
    const res = await pushCloudState(sendingState, token, expectedRev, {
      cursorReset: cloudPushMeta.cursorReset === true,
    });
    cloudInfo = { rev: Number(res.rev) || cloudInfo.rev, updatedAt: res.updatedAt || new Date().toISOString() };
    cloudStateRev = cloudInfo.rev;
    writeSyncedRev(cloudInfo.rev);
    cloudDirty = state !== sendingState;
    cloudPushMeta = {};
    cloudWarned = false;
    paintCloud();
    if (cloudDirty) scheduleCloudPush();
    if (!silent) toast({ text: `Tersinkron ke awan · rev ${cloudInfo.rev}`, tone: 'good' });
    return true;
  } catch (err) {
    paintCloud();
    if (err?.status === 401) {
      toast({ text: 'Token sinkron ditolak (401). Periksa token di Pengaturan.', tone: 'error' });
      cloudWarned = true;
      return false;
    }
    if (err?.status === 409) {
      clearTimeout(cloudPushTimer);
      cloudPushFrozen = true;
      const backedUp = backupCloudConflict();
      cloudWarned = true;
      const pulled = backedUp ? await pullCloud(false) : false;
      paintCloud();
      toast({ text: pulled
        ? 'Versi awan diterapkan; perubahan lokal dicadangkan di browser ini.'
        : 'Konflik awan: perubahan lokal dicadangkan; sinkronisasi dibekukan sampai data awan berhasil ditarik.', tone: pulled ? 'good' : 'error' });
      return 'conflict';
    }
    if (!silent || !cloudWarned) {
      cloudWarned = true;
      toast({
        text: 'Gagal sinkron ke awan. Data tetap tersimpan lokal.',
        tone: 'error',
        action: { label: 'Coba lagi', onClick: () => { flushCloudPush(false); } },
      });
    }
    return false;
  } finally {
    cloudPushInFlight = false;
  }
}

async function pullCloud(announce = true) {
  if (cloudFetchPromise) return cloudFetchPromise;
  cloudFetchPromise = (async () => {
    try {
      const cloud = await pullCloudState();
      const remote = cloud.state ? validateState(cloud.state, todayLocal()) : null;
      if (cloud.state && !remote) throw new Error('Payload awan tidak valid');
      cloudInfo = { rev: Number(cloud.rev) || 0, updatedAt: cloud.updatedAt || null };
      if (remote) {
        editingDate = null;
        pendingDelete = null;
        state = withReconciledCursor(remote);
        cloudPushMeta = {};
        cloudStateRev = cloudInfo.rev;
        cloudDirty = false;
        lastSavedAt = cloud.updatedAt || lastSavedAt;
        saveState(state);
        writeSavedAt(lastSavedAt);
        writeSyncedRev(cloudInfo.rev);
        cloudPushFrozen = false;
        render();
        if (announce) toast({ text: `Data awan ditarik · rev ${cloudInfo.rev}`, tone: 'good' });
        return true;
      }
      if (announce) toast({ text: 'Awan belum berisi data — kirim data lokal dulu.', tone: 'info' });
      return false;
    } catch {
      cloudPushFrozen = true;
      cloudDirty = true;
      backupCloudConflict();
      paintCloud();
      if (announce) toast({ text: 'Gagal menarik data awan; perubahan lokal dicadangkan dan sinkronisasi dibekukan.', tone: 'error' });
      return false;
    } finally {
      cloudFetchPromise = null;
      paintCloud();
    }
  })();
  return cloudFetchPromise;
}

async function refreshCloudIfNewer() {
  if (!cloudToken() || cloudFetchPromise || cloudPushInFlight || document.visibilityState !== 'visible') return false;
  cloudFetchPromise = (async () => {
    let backedUp = false;
    try {
      const cloud = await pullCloudState();
      const remoteRev = Number(cloud.rev) || 0;
      const knownRev = Math.max(Number(cloudInfo.rev) || 0, Number(cloudStateRev) || 0);
      if (remoteRev <= knownRev) return false;
      const remote = cloud.state ? validateState(cloud.state, todayLocal()) : null;
      if (!remote) throw new Error('Payload awan tidak valid');
      if (cloudDirty) backedUp = backupCloudConflict();
      editingDate = null;
      pendingDelete = null;
      state = withReconciledCursor(remote);
      cloudPushMeta = {};
      cloudInfo = { rev: remoteRev, updatedAt: cloud.updatedAt || null };
      cloudStateRev = remoteRev;
      cloudDirty = false;
      cloudPushFrozen = false;
      clearTimeout(cloudPushTimer);
      lastSavedAt = cloud.updatedAt || lastSavedAt;
      saveState(state);
      writeSavedAt(lastSavedAt);
      writeSyncedRev(remoteRev);
      render();
      paintCloud();
      if (backedUp) toast({ text: 'Versi awan diterapkan; perubahan lokal dicadangkan di browser ini.', tone: 'good' });
      else toast({ text: 'Versi awan diterapkan.', tone: 'good' });
      return true;
    } catch {
      return false;
    } finally {
      cloudFetchPromise = null;
    }
  })();
  return cloudFetchPromise;
}

function commit(next) {
  state = next;
  persist();
  render();
}

// ---------- live snapshot (data/player.json; the worker API has no CORS) ----------

async function fetchPlayer(bust) {
  // 1) live: worker redirect -> 99N live worker (CORS allowed for this site)
  try {
    return await fetchCloudPlayer();
  } catch { /* fall through to the committed snapshot */ }
  // 2) static fallback: data/player.json (cron-committed snapshot)
  const url = `data/player.json${bust ? `?t=${Date.now()}` : ''}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json || typeof json !== 'object' || !json.player) throw new Error('Payload tidak valid');
  return { ...json, live: false };
}

function paintFreshness() {
  const el = byId('freshness');
  if (!el) return;
  const iso = live?.fetchedAt;
  const f = iso ? freshness(iso) : null;
  const fallback = live?.live === false;
  const label = el.querySelector('.fresh-label');
  const sub = el.querySelector('.fresh-sub');
  if (!f || f.state === 'unknown') {
    el.dataset.state = 'stale';
    if (label) label.textContent = 'Belum ada snapshot';
    if (sub) sub.textContent = '';
  } else {
    el.dataset.state = f.state === 'live' && !fallback ? 'live' : 'stale';
    if (label) label.textContent = fallback ? 'Snapshot cadangan' : f.state === 'live' ? 'Snapshot live' : 'Snapshot lama';
    if (sub) sub.textContent = `${wibFmtStr(iso)} · ${relAgeId(Date.now() - new Date(iso).getTime())}`;
  }
  el.title = iso ? `Snapshot terakhir: ${wibFmtStr(iso)}` : 'Snapshot pemain belum tersedia';
}

async function syncData(silent = false) {
  const btn = document.querySelector('.sync-btn');
  if (btn && !silent) { btn.classList.add('syncing'); btn.disabled = true; }
  const prevLevel = live?.player?.expLevel ?? null;
  const prevMs = live?.fetchedAt ? new Date(live.fetchedAt).getTime() : NaN;
  try {
    const next = await fetchPlayer(true);
    const nextMs = next.fetchedAt ? new Date(next.fetchedAt).getTime() : NaN;
    const changed = !Number.isFinite(prevMs)
      || (Number.isFinite(nextMs) && nextMs - prevMs > 1000)
      || next?.player?.expLevel !== prevLevel;
    live = next;
    liveFailed = false;
    const levelled = applyLiveLevel();
    applyDonationXP();
    paintFreshness();
    await loadHistory();
    render();
    if (levelled) toast({ text: `Level live ${state.level} — tersinkron otomatis`, tone: 'good' });
    else if (!silent) {
      if (changed) toast({ text: 'Data dimuat ulang · snapshot terbaru', tone: 'good' });
      else toast({ text: 'Data tidak berubah', tone: 'info' });
    }
  } catch {
    if (!silent) {
      toast({
        text: 'Gagal memuat data terbaru. Coba lagi.',
        tone: 'error',
        action: { label: 'Coba lagi', onClick: () => { syncData(); } },
      });
    }
  } finally {
    if (btn) { btn.classList.remove('syncing'); btn.disabled = false; }
  }
}

async function retryLive() {
  try {
    live = await fetchPlayer(true);
    liveFailed = false;
    applyLiveLevel();
    applyDonationXP();
    toast({ text: 'Snapshot pemain dimuat.', tone: 'good' });
  } catch {
    liveFailed = true;
    toast({ text: 'Snapshot masih gagal dimuat.', tone: 'error' });
  }
  paintFreshness();
  render();
}

// The live API is authoritative only when it reports a higher level. If it
// temporarily reports a lower level (stale cache / snapshot race), never erase
// XP the user has logged; keep the local ledger and show the discrepancy in the
// Snapshot card. A lower live level cannot safely invalidate XP accounting.
function applyLiveLevel() {
  const lvl = Math.floor(Number(live?.player?.expLevel));
  if (!Number.isFinite(lvl) || lvl < 1 || lvl > state.target || lvl <= state.level) return false;
  const before = state.level;
  state = markLevel(state, lvl, true);
  if (state.level <= before) return false;
  persist();
  toast({ text: `Level live ${lvl} — tersinkron otomatis`, tone: 'good' });
  return true;
}

// Donation rule: every +72 donations (live API `player.donations`) adds 80 XP to
// today's log. Baseline is set on first sight (no retro XP); a season reset
// (donations < cursor) just re-baselines. Remainder <72 is carried forward.
function applyDonationXP() {
  // The committed JSON snapshot can be hours behind the live worker. Never let
  // fallback data move the donation high-water mark or trigger a reset.
  if (live?.live === false) return 0;
  const d = Math.floor(Number(live?.player?.donations));
  if (!Number.isFinite(d)) return 0;

  const previousCursor = Number(state.donationCursor);
  const hasCursor = Number.isFinite(previousCursor) && previousCursor > 0;
  const plausibleReset = isDonationReset(state.donationCursor, d);
  // A small backwards move is a stale read, not a season reset. Keep the
  // current cursor and wait for a newer live value.
  if (hasCursor && d < previousCursor && !plausibleReset) return 0;

  const res = donationSync(d, state.donationCursor);
  if (!res) return 0;
  if (state.donationCursor === res.cursor && res.xp === 0) return 0;
  const donationReset = plausibleReset && res.cursor < previousCursor;

  let next = { ...state, donationCursor: res.cursor };
  if (res.xp > 0) {
    const before = next.level;
    next = addXP(next, res.xp, todayLocal());
    next = { ...next, donationCursor: res.cursor };
    // provenance stays in the same ledger: donation XP per day lives in state.donationLog
    next = typeof recordDonationLog === 'function'
      ? recordDonationLog(next, todayLocal(), res.xp)
      : next;
    state = next;
    persist({ cursorReset: false });
    const units = Math.round(res.xp / 80);
    toast({ text: `Donasi +${nf(units * 72)} → +${nf(res.xp)} XP${state.level > before ? ` · naik ke level ${state.level}!` : ''}`, tone: 'good' });
    return res.xp;
  }

  state = next;
  persist({ cursorReset: donationReset });
  return 0;
}

// ---------- donation XP log (per day, local) ----------

const DON_LOG_KEY = 'vey99n-donation-log';

function readDonationLog() {
  try {
    const raw = JSON.parse(localStorage.getItem(DON_LOG_KEY) || '[]');
    return Array.isArray(raw)
      ? raw.filter((e) => e && DATE_RE.test(e.date) && Number.isFinite(Number(e.xp)))
        .map((e) => ({ date: e.date, xp: Math.max(0, Math.floor(Number(e.xp))) }))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      : [];
  } catch { return []; }
}

// One-time migration: fold the legacy vey99n-donation-log into state.donationLog,
// then drop the old key so the two copies can never disagree again.
function migrateLegacyDonationLog() {
  const legacy = readDonationLog();
  if (!legacy.length) return;
  try {
    if (!Object.keys(state.donationLog || {}).length) {
      // keep the entries in the old key until the first real persist() writes state.donationLog
      state = { ...state, donationLog: Object.fromEntries(legacy.map((e) => [e.date, e.xp])) };
      persist();
    }
    localStorage.removeItem(DON_LOG_KEY);
  } catch { /* storage blocked: leave the legacy key in place */ }
}

function renderDonationLog() {
  // One ledger: donation XP per day comes from state.donationLog (xp.js keeps it
  // validated). A legacy localStorage key is only read as a fallback when the
  // state has no donation entries at all, so an old browser is not left blank.
  const legacy = readDonationLog();
  const fromState = Object.entries(state.donationLog || {})
    .filter(([k, v]) => DATE_RE.test(k) && Number(v) > 0)
    .map(([date, xp]) => ({ date, xp: Math.floor(Number(xp)) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const entries = fromState.length ? fromState : legacy;
  const today = todayLocal();
  const todayXP = entries.find((e) => e.date === today)?.xp || 0;
  const total = entries.reduce((a, e) => a + e.xp, 0);
  const chip = byId('donLogChip');
  if (chip) {
    chip.className = `xp-chip ${todayXP > 0 ? 'ok' : ''}`.trim();
    chip.textContent = `Hari ini +${nf(todayXP)} XP · total ${nf(total)} XP`;
  }
  const has = entries.length > 0;
  show(byId('donLogEmpty'), !has);
  const list = byId('donLogList');
  if (list) {
    clear(list);
    for (const e of [...entries].reverse().slice(0, 10)) {
      list.append(el('div', { class: 'xp-log-line' },
        el('span', { text: dateFmt(e.date) }),
        el('strong', { text: `+${nf(e.xp)} XP` }),
        el('span', { class: 'xp-form-hint', text: `${nf(Math.round(e.xp / 80))} × 72 donasi` })));
    }
  }
  const canvas = byId('donationChart');
  if (canvas && globalThis.Chart) drawDonationChart(canvas, entries);
}

// ---------- stats ----------

function statTile(label, value, sub, icon) {
  return el('div', { class: 'xp-stat' },
    el('dt', { class: 'xp-stat-label' }, icon ? icon.cloneNode(true) : null, label),
    el('dd', { class: 'xp-stat-value', text: value }),
    el('dd', { class: 'xp-stat-sub', text: sub }));
}

// Small Fan Kit art for stat tiles (assets/builder-hall, assets/capital-hall).
function tileIcon(src, alt) {
  return el('img', { class: 'xp-stat-icon', src, alt, width: '18', height: '18', loading: 'lazy' });
}

function bhIcon(bh) {
  const n = Math.floor(Number(bh));
  return Number.isInteger(n) && n >= 1 && n <= 10 ? tileIcon(`assets/builder-hall/BH${n}.webp`, `Builder Hall ${n}`) : null;
}

function capitalIcon(contrib) {
  return Number(contrib) > 0 ? tileIcon('assets/capital-hall/capital-hall-10.webp', 'Capital Hall') : null;
}

function currentPace() {
  const today = todayLocal();
  return pace(state, state.target, state.deadline, today, state.log, state.start.since);
}

// ---------- Overview ----------

function renderHero(info) {
  const p = live?.player || {};
  const need = xpNext(state.level);
  const pct = need > 0 ? Math.max(0, Math.min(100, (state.xp / need) * 100)) : 0;
  setText('heroLevel', String(state.level));
  setText('heroTag', `${state.tag} · Town Hall ${p.townHallLevel ?? 18}`);
  const thImg = byId('heroTh');
  if (thImg) {
    const th = Math.floor(Number(p.townHallLevel));
    thImg.src = `assets/Town_Hall${Number.isInteger(th) && th >= 1 && th <= 19 ? th : 18}.webp`;
    thImg.alt = `Town Hall ${Number.isInteger(th) ? th : 18}`;
  }
  const meta = byId('heroMeta');
  clear(meta);
  if (meta) {
    meta.append(el('span', { class: 'xp-chip', text: `Clan ${p.clan?.name || '99N'}` }));
    meta.append(el('span', { class: 'xp-chip', text: p.leagueTier?.name || 'Tanpa liga' }));
    const [tone, label] = STATUS_CHIP[info.status] || STATUS_CHIP.ontrack;
    meta.append(el('span', { class: `xp-chip ${tone}`, text: label }));
  }
  const fill = byId('heroBarFill');
  if (fill) fill.style.setProperty('--p', String((pct / 100).toFixed(4)));
  const bar = byId('heroBar');
  if (bar) bar.setAttribute('aria-valuenow', String(Math.round(pct)));
  setText('heroLegendL', state.level >= 500
    ? 'Level 500 · level maksimum'
    : `Level ${state.level} → ${state.level + 1} · ${Math.round(pct)}%`);
  setText('heroLegendR', `Total XP: ${nf(totalXP(state.level) + state.xp)}`);
}

function renderStats(info) {
  const grid = byId('statsGrid');
  clear(grid);
  if (!grid) return;
  const delta = info.delta;
  const deltaText = `${delta >= 0 ? '+' : '-'}${nf(Math.abs(delta))}`;
  const eta = info.status === 'done' ? 'Tercapai' : info.etaDate ? dateFmt(info.etaDate) : '—';
  const tiles = [
    ['Sisa ke Target', nf(info.remaining), `Level ${state.level} → ${state.target} · ${info.daysLeft} hari lagi`],
    ['Kuota Harian', nf(Math.ceil(info.quota)), `Per hari hingga ${dateFmt(state.deadline)}`, tileIcon('assets/ui/clock.webp', 'Kuota harian')],
    ['Rata-rata / hari', num1.format(info.avgPerDay), `${info.daysElapsed} hari berjalan · streak ${info.streak} hari`],
    ['Tertinggal / Di depan', deltaText, `Rencana ${nf(info.expectedXP)} · Aktual ${nf(info.actualXP)} XP`],
    ['Proyeksi di Deadline', `Level ${info.projectedLevelAtDeadline}`, `Target Level ${state.target} pada ${dateFmt(state.deadline)}`],
    ['ETA Target', eta, info.status === 'done' ? 'Target sudah tercapai' : 'Dengan rata-rata harian saat ini'],
  ];
  for (const [label, value, sub] of tiles) grid.append(statTile(label, value, sub));
}

// ---------- player history (data/player_history.json, cron every 3 hours) ----------

const HISTORY_MAX = 14;

async function loadHistory() {
  try {
    const res = await fetch('data/player_history.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const entries = Array.isArray(json?.entries) ? json.entries
      : Array.isArray(json?.history) ? json.history
        : Array.isArray(json) ? json : null;
    if (!entries) throw new Error('Payload tidak valid');
    playerHistory = entries;
    historyFailed = false;
  } catch {
    historyFailed = true;
  }
  return playerHistory;
}

const histNum = (v) => (v === null || v === undefined || v === '' ? '—' : nf(v));

function renderHistory() {
  const host = byId('historyHost');
  const empty = byId('historyEmpty');
  const chip = byId('historyChip');
  if (!host) return;
  const rows = (Array.isArray(playerHistory) ? playerHistory : [])
    .filter((e) => e && typeof e === 'object')
    .slice()
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, HISTORY_MAX);
  clear(host);
  if (chip) {
    chip.className = `xp-chip ${historyFailed ? 'bad' : rows.length ? 'ok' : ''}`.trim();
    chip.textContent = historyFailed ? 'Gagal dimuat'
      : playerHistory === null ? 'Memuat…' : `${rows.length} hari`;
  }
  setText('historyEmptyTitle', historyFailed ? 'Riwayat harian gagal dimuat' : 'Belum ada riwayat harian');
  show(empty, rows.length === 0 && (playerHistory !== null || historyFailed));
  show(host, rows.length > 0);
  if (!rows.length) return;
  const tbody = el('tbody');
  for (const e of rows) {
    const key = String(e.date || '');
    tbody.append(el('tr', {},
      el('td', { text: DATE_RE.test(key) ? dateFmt(key) : (key || '—') }),
      el('td', { class: 'num', text: histNum(e.expLevel) }),
      el('td', { class: 'num', text: histNum(e.trophies) }),
      el('td', { class: 'num', text: histNum(e.warStars) }),
      el('td', { class: 'num', text: histNum(e.donations) })));
  }
  host.append(el('table', { class: 'xp-log' },
    el('caption', { class: 'sr-only', text: 'Sejarah pemain harian (maksimal 14 baris terbaru)' }),
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col', text: 'Tanggal' }),
      el('th', { scope: 'col', class: 'num', text: 'Level' }),
      el('th', { scope: 'col', class: 'num', text: 'Piala' }),
      el('th', { scope: 'col', class: 'num', text: 'War Stars' }),
      el('th', { scope: 'col', class: 'num', text: 'Donasi' }))),
    tbody));
}

function renderLive() {
  const body = byId('liveStats');
  const chip = byId('liveChip');
  const fail = byId('liveFail');
  clear(body);
  if (liveFailed || !live) {
    show(body, false);
    show(fail, true);
    if (chip) { chip.className = 'xp-chip bad'; chip.textContent = 'Gagal dimuat'; }
    setText('liveFetched', 'Snapshot pemain tidak tersedia.');
    return;
  }
  show(body, true);
  show(fail, false);
  const p = live.player || {};
  const f = freshness(live.fetchedAt);
  const fallback = live.live === false;
  if (chip) {
    const tone = fallback ? 'warn' : f.state === 'live' ? 'ok' : f.state === 'stale' ? 'warn' : '';
    chip.className = `xp-chip ${tone}`.trim();
    chip.textContent = fallback ? 'Snapshot cadangan (cron 3 jam)'
      : f.state === 'live' ? 'Live' : f.state === 'stale' ? 'Stale' : 'Tidak diketahui';
  }
  setText('liveFetched', fallback
    ? `Snapshot cadangan ${wibFmtStr(live.fetchedAt)} · level ${p.expLevel ?? '—'} — API live tidak terjangkau`
    : `Snapshot diambil ${wibFmtStr(live.fetchedAt)} · level ${p.expLevel ?? '—'}`);
  const liveLevel = Math.floor(Number(p.expLevel));
  const localCompare = !Number.isFinite(liveLevel) ? 'Data level tidak tersedia'
    : liveLevel > state.level ? `Lebih tinggi dari progres lokal (${state.level})`
      : liveLevel < state.level ? `Lebih rendah dari progres lokal (${state.level})`
        : `Sama dengan progres lokal (${state.level})`;
  const tiles = [
    ['Level Live', p.expLevel != null ? String(p.expLevel) : '—', localCompare],
    ['Piala', nf(p.trophies), `Terbaik ${nf(p.bestTrophies)}`],
    ['War Stars', nf(p.warStars), `Serangan menang ${nf(p.attackWins)}`, tileIcon('assets/ui/defense.webp', 'War Stars')],
    ['Donasi', nf(p.donations), `Diterima ${nf(p.donationsReceived)}`, tileIcon('assets/ui/donated.webp', 'Donasi')],
    ['Builder Hall', p.builderHallLevel != null ? String(p.builderHallLevel) : '—', `Piala BB ${nf(p.builderBaseTrophies)}`, bhIcon(p.builderHallLevel)],
    ['Ibu Kota Clan', nf(p.clanCapitalContributions), 'Total kontribusi', capitalIcon(p.clanCapitalContributions)],
    ['Clan', p.clan?.name || '—', p.clan ? `Level ${p.clan.clanLevel} · ${p.clan.tag}` : 'Tidak ada data clan', tileIcon('assets/ui/clan-castle.webp', 'Clan')],
  ];
  if (body) for (const [label, value, sub, icon] of tiles) body.append(statTile(label, value, sub, icon));
  const cursor = Number.isFinite(Number(state.donationCursor)) ? Number(state.donationCursor) : null;
  const donations = Math.floor(Number(p.donations));
  setText('donationRuleText', cursor == null
    ? 'Aturan donasi otomatis: setiap +72 donasi → +80 XP ke log hari ini (baseline diset saat pertama terpantau).'
    : `Aturan donasi otomatis: setiap +72 donasi → +80 XP · terkonversi s.d. ${nf(cursor)} donasi · pending ${Number.isFinite(donations) ? nf(Math.max(0, donations - cursor)) : '—'} donasi`);
}

// ---------- Pace chart ----------

function renderPaceTable(host, series) {
  if (!host) return;
  clear(host);
  const rows = [];
  for (let i = 0; i < series.labels.length; i += 7) rows.push(i);
  const last = series.labels.length - 1;
  if (rows[rows.length - 1] !== last) rows.push(last);
  const table = el('table', {},
    el('caption', { text: 'Titik sampel mingguan grafik pace: rencana versus aktual (XP kumulatif)' }),
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col', text: 'Tanggal' }),
      el('th', { scope: 'col', text: 'Rencana (XP)' }),
      el('th', { scope: 'col', text: 'Aktual (XP)' }))));
  const tbody = el('tbody');
  for (const i of rows) {
    const act = series.actual[i];
    tbody.append(el('tr', {},
      el('td', { text: dateFmt(series.labels[i]) }),
      el('td', { text: nf(series.plan[i]) }),
      el('td', { text: act == null ? '—' : nf(act) })));
  }
  table.append(tbody);
  host.append(table);
}

function renderChart(today) {
  const box = byId('paceChartBox');
  const empty = byId('paceEmpty');
  const tableHost = byId('paceTable');
  const series = buildSeries(state, today);
  if (!series) {
    destroyPaceChart();
    show(box, false);
    show(empty, true);
    setText('paceNote', 'Periksa tanggal mulai dan deadline di Pengaturan.');
    clear(tableHost);
    return;
  }
  let actualTotal = 0;
  for (const v of series.actual) if (v != null) actualTotal = v;
  setText('paceNote', `Rencana linear ${nf(series.planTotal)} XP · ${dateFmt(state.start.since)} → ${dateFmt(state.deadline)} · aktual ${nf(actualTotal)} XP`);
  renderPaceTable(tableHost, series);
  if (typeof globalThis.Chart !== 'function') {
    destroyPaceChart();
    show(box, false);
    show(empty, true);
    clear(empty);
    if (empty) {
      empty.append(
        el('strong', { text: 'Grafik tidak tersedia' }),
        el('p', { text: 'Library Chart.js tidak dimuat — angka lengkapnya tetap dirender di tabel untuk pembaca layar.' }));
    }
    return;
  }
  show(box, true);
  show(empty, false);
  drawPaceChart(byId('paceChart'), series);
}

// ---------- Log XP ----------

const logDates = () => Object.keys(state.log || {}).filter((k) => DATE_RE.test(k)).sort().reverse();

function addToday(amount, dateKey) {
  const today = todayLocal();
  const n = Math.floor(Number(amount));
  if (!Number.isFinite(n) || n <= 0) { toast({ text: 'Masukkan jumlah XP lebih dari 0.', tone: 'error' }); return; }
  const key = DATE_RE.test(dateKey || '') ? dateKey : today;
  if (key > today) { toast({ text: 'Tanggal tidak boleh di masa depan.', tone: 'error' }); return; }
  const before = state.level;
  commit(addXP(state, n, key));
  if (state.level > before) toast({ text: `Naik ke level ${state.level}!`, tone: 'good' });
  else toast({ text: `+${nf(n)} XP dicatat untuk ${dateFmt(key)}.`, tone: 'info' });
}

function submitLogForm(e) {
  e.preventDefault();
  const today = todayLocal();
  const dateInput = byId('logDate');
  const xpInput = byId('logXp');
  const rawDate = dateInput?.value || '';
  const dateValid = DATE_RE.test(rawDate) && parseKey(rawDate);
  if (!dateValid) {
    setFieldError(dateInput, 'Tanggal tidak valid. Pilih tanggal dari kalender.');
    return;
  }
  const date = rawDate;
  if (date > today) {
    setFieldError(dateInput, 'Tanggal tidak boleh di masa depan.');
    return;
  }
  const amount = Math.floor(Number(xpInput?.value));
  if (!Number.isFinite(amount) || amount <= 0) {
    setFieldError(xpInput, 'Masukkan jumlah XP angka lebih dari 0.');
    return;
  }
  clearFieldError(dateInput);
  clearFieldError(xpInput);
  if (xpInput) xpInput.value = '';
  addToday(amount, date);
}

function armDelete(date) {
  pendingDelete = date;
  clearTimeout(deleteTimer);
  deleteTimer = setTimeout(() => {
    if (pendingDelete === date) { pendingDelete = null; renderLog(); }
  }, 3500);
  renderLog();
}

function removeEntry(date) {
  pendingDelete = null;
  clearTimeout(deleteTimer);
  const before = state.level;
  commit(setLogEntry(state, date, null));
  if (state.level < before) toast({ text: `Entri dihapus · turun ke level ${state.level}.`, tone: 'info' });
  else toast({ text: `Entri ${dateFmt(date)} dihapus.`, tone: 'info' });
}

function saveEdit(oldDate, newDate, rawXp) {
  const today = todayLocal();
  const amount = Math.floor(Number(rawXp));
  if (!DATE_RE.test(newDate) || !parseKey(newDate)) { toast({ text: 'Tanggal tidak valid.', tone: 'error' }); return; }
  if (newDate > today) { toast({ text: 'Tanggal tidak boleh di masa depan.', tone: 'error' }); return; }
  if (!Number.isFinite(amount) || amount <= 0) { toast({ text: 'XP harus angka lebih dari 0.', tone: 'error' }); return; }
  let next = state;
  if (newDate === oldDate) next = setLogEntry(next, oldDate, amount);
  else {
    next = setLogEntry(next, oldDate, null);
    next = setLogEntry(next, newDate, amount);
  }
  editingDate = null;
  const before = state.level;
  commit(next);
  if (state.level > before) toast({ text: `Naik ke level ${state.level}!`, tone: 'good' });
  else toast({ text: 'Entri diperbarui.', tone: 'good' });
}

function editRow(date) {
  const amount = Math.floor(Number(state.log[date]) || 0);
  const dateInput = el('input', { class: 'control-base', type: 'date', value: date, max: todayLocal(), 'aria-label': 'Tanggal entri' });
  const xpInput = el('input', { class: 'control-base', type: 'number', min: '1', step: '1', inputmode: 'numeric', value: String(amount), 'aria-label': 'XP entri' });
  const save = el('button', { type: 'button', class: 'xp-log-btn', text: 'Simpan' });
  save.addEventListener('click', () => saveEdit(date, dateInput.value, xpInput.value));
  const cancel = el('button', { type: 'button', class: 'xp-log-btn', text: 'Batal' });
  cancel.addEventListener('click', () => { editingDate = null; renderLog(); });
  return el('tr', { class: 'editing', dataset: { date } },
    el('td', {}, dateInput),
    el('td', { class: 'num' }, xpInput),
    el('td', {}, el('div', { class: 'xp-log-actions' }, save, cancel)));
}

function renderLog() {
  const host = byId('logHost');
  const empty = byId('logEmpty');
  const dates = logDates();
  const total = dates.reduce((s, k) => s + (Number(state.log[k]) || 0), 0);
  setText('logTotalChip', `${nf(total)} XP tercatat`);
  const undoBtn = byId('undoBtn');
  if (undoBtn) undoBtn.disabled = !(state.history && state.history.length);
  clear(host);
  show(host, dates.length > 0);
  show(empty, dates.length === 0);
  if (!dates.length) return;

  const tbody = el('tbody');
  for (const date of dates) {
    if (editingDate === date) { tbody.append(editRow(date)); continue; }
    const amount = Math.floor(Number(state.log[date]) || 0);
    const del = el('button', { type: 'button', class: 'xp-log-btn', text: pendingDelete === date ? 'Yakin hapus?' : 'Hapus' });
    del.addEventListener('click', () => {
      if (pendingDelete === date) removeEntry(date);
      else armDelete(date);
    });
    const edit = el('button', { type: 'button', class: 'xp-log-btn', text: 'Ubah' });
    edit.addEventListener('click', () => { editingDate = date; pendingDelete = null; renderLog(); });
    tbody.append(el('tr', { dataset: { date } },
      el('td', { text: weekdayDate(date) }),
      el('td', { class: 'num xp-log-xp', text: `+${nf(amount)}` }),
      el('td', {}, el('div', { class: 'xp-log-actions' }, edit, del))));
  }
  host.append(el('table', { class: 'xp-log' },
    el('caption', { class: 'sr-only', text: 'Log XP harian' }),
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col', text: 'Tanggal' }),
      el('th', { scope: 'col', class: 'num', text: 'XP' }),
      el('th', { scope: 'col', class: 'num', text: 'Aksi' }))),
    tbody));
}

function doUndo() {
  if (!state.history || !state.history.length) return;
  editingDate = null;
  pendingDelete = null;
  clearTimeout(deleteTimer);
  commit(undo(state));
  toast({ text: 'Aksi terakhir diurungkan.', tone: 'info' });
}

// ---------- Target Level ----------

let calMonth = null;   // 'YYYY-MM' shown in the level calendar (null = current month)
let calReturnFocus = null;
let calDayInfo = new Map();

// Project level day by day from today at the current pace; cache per render.
function levelByDay() {
  const info = currentPace();
  const perDay = Math.max(0, info.quota);
  const days = Math.min(120, Math.max(0, info.daysLeft));
  const startLevel = Math.floor(Number(state.start?.level) || state.level);
  let level = startLevel;
  let xp = 0;
  // replay the logged XP from the baseline first, so [0] is the real current level
  let replay = Math.max(0, totalXP(state.level) - totalXP(startLevel) + state.xp);
  while (replay > 0 && level < 500) {
    const need = xpNext(level) - xp;
    if (replay >= need) { replay -= need; level += 1; xp = 0; } else { xp += replay; replay = 0; }
  }
  const levels = [level];
  for (let d = 1; d <= days; d++) {
    let budget = perDay;
    while (budget > 0 && level < 500) {
      const need = xpNext(level) - xp;
      if (budget >= need) { budget -= need; level += 1; xp = 0; } else { xp += budget; budget = 0; }
    }
    levels[d] = level;
  }
  return { perDay, levels };
}

function parseDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}

// Status of one calendar day against the plan. Local on purpose: the pure
// dayStatus() in xp.js is owned by the logic agent, and the calendar must keep
// rendering while that lands. Replays the log from the baseline for past days.
//   hit  = reached or passed the plan level · behind = under it
//   plan = future day · out = outside start..deadline
function dayStatus(key, today, planLevel, levels) {
  const st = state;
  const d = parseDay(key);
  const t = parseDay(today);
  const start = parseDay(st.start?.since || today);
  const end = parseDay(st.deadline || today);
  if (d < start || d > end) return 'out';
  if (d > t) return 'plan';
  const logged = Math.max(0, Math.floor(Number(st.log?.[key]) || 0));
  if (d === t) {
    const quota = currentPace().quota;
    return logged >= quota ? 'hit' : 'behind';
  }
  // past day: level reached by replaying the log up to that day
  let level = Math.floor(Number(st.start?.level) || 1);
  let xp = 0;
  for (const [k, v] of Object.entries(st.log || {})) {
    if (!DATE_RE.test(k) || k > key) continue;
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n <= 0) continue;
    xp += n;
    while (level < 500 && xp >= xpNext(level)) { xp -= xpNext(level); level += 1; }
  }
  const plan = Number.isFinite(planLevel) ? planLevel : (Array.isArray(levels) ? levels.find(Boolean) : null) ?? level;
  return level >= plan ? 'hit' : 'behind';
}

const DAY_STATUS_CHIP = { hit: ['ok', 'Tercapai'], plan: ['warn', 'Rencana'], behind: ['bad', 'Tertinggal'], out: ['', 'Luar periode'] };

// The calendar popover: one card for the selected day, built with el() only.
function renderCalPop(key, info, { focusClose = true } = {}) {
  const pop = byId('calPop');
  const body = byId('calPopBody');
  if (!pop || !body) return;
  setText('calPopTitle', `${dateFmt(key)} · WIB`);
  clear(body);
  const row = (label, value) => el('div', { class: 'row' }, el('span', { text: label }), el('strong', { text: value }));
  const [tone, label] = DAY_STATUS_CHIP[info.status] || DAY_STATUS_CHIP.out;
  const logged = Number(state.log?.[key]) || 0;
  const don = Number(state.donationLog?.[key]) || 0;
  body.append(
    row('Level rencana', info.planLevel == null ? '—' : `Level ${info.planLevel}`),
    row('XP tercatat', logged > 0 ? `${nf(logged)} XP${don ? ` (donasi ${nf(don)})` : ''}` : 'tidak ada log'),
    row('XP per level', info.needNext ? `${nf(info.needNext)} XP ke level ${(info.planLevel || 0) + 1}` : 'level maksimum'),
    row('Kumulatif rencana', `${nf(info.planCum)} XP`),
    row('Kuota harian', `${nf(Math.ceil(info.perDay))} XP/hari`),
    el('div', { class: 'status' }, el('span', { class: `xp-chip ${tone}`.trim(), text: label })));
  if (info.status !== 'out') {
    const btn = el('button', { type: 'button', class: 'xp-btn-primary', text: 'Isi ke Target per tanggal' });
    btn.addEventListener('click', () => {
      const input = byId('targetDate');
      if (input) { input.value = key; renderTargetDate(); }
      byId('targetDateOut')?.scrollIntoView({ block: 'nearest', behavior: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    body.append(btn);
  }
  pop.style.display = '';
  if (focusClose) byId('calPopClose')?.focus({ preventScroll: true });
}

function calendarURL(key, { replace = false } = {}) {
  const url = new URL(globalThis.location.href);
  if (key) url.searchParams.set('calDay', key);
  else url.searchParams.delete('calDay');
  globalThis.history?.[replace ? 'replaceState' : 'pushState']?.(null, '', url);
}

function openCalDay(key, info, trigger = null) {
  calReturnFocus = trigger;
  calDayInfo.set(key, info);
  document.querySelectorAll('#calCells .cal-cell.sel').forEach((c) => c.classList.remove('sel'));
  document.querySelector(`#calCells [data-day="${key}"]`)?.classList.add('sel');
  calendarURL(key);
  renderCalPop(key, info);
}

function hideCalPop() {
  show(byId('calPop'), false);
  document.querySelectorAll('#calCells .cal-cell.sel').forEach((c) => c.classList.remove('sel'));
}

function closeCalPop({ restoreFocus = true, updateURL = true } = {}) {
  const trigger = calReturnFocus;
  hideCalPop();
  if (updateURL) calendarURL(null, { replace: true });
  calReturnFocus = null;
  if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
}

function shiftCalMonth(delta) {
  if (!calMonth) calMonth = todayLocal().slice(0, 7);
  const [y, m] = calMonth.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  calMonth = d.toISOString().slice(0, 7);
  renderCalendar();
}

function renderTodoCount() {
  const startL = Math.floor(Number(state.start?.level) || 1);
  const target = Math.floor(Number(state.target) || 500);
  const done = Math.max(0, Math.min(target, state.level) - startL);
  const total = Math.max(0, target - startL);
  const chip = byId('todoCount');
  if (chip) {
    chip.className = `xp-chip ${done >= total && total > 0 ? 'ok' : ''}`.trim();
    chip.textContent = `${done} / ${total} level selesai`;
  }
}

function renderCalendar() {
  renderTodoCount();
  const cells = byId('calCells');
  if (!cells) return;
  clear(cells);
  calDayInfo.clear();
  const today = todayLocal();
  const todayN = parseDay(today);
  const deadlineN = parseDay(state.deadline) ?? todayN;
  const dayCount = Math.max(1, Math.round(deadlineN - todayN) + 1);
  const currentTotal = totalXP(state.level) + Math.max(0, Math.floor(Number(state.xp) || 0));
  const targetTotal = totalXP(state.target);
  const remaining = Math.max(0, targetTotal - currentTotal);
  const perDay = Math.max(0, Math.ceil(remaining / dayCount));
  const levelSpan = Math.max(0, state.target - state.level);
  const levelPerDay = levelSpan / dayCount;
  const num2 = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
  const shortDate = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  const cellDateLabel = (dayN) => shortDate.format(new Date(dayN * 86400000)).replace('.', '');
  const lead = new Date(todayN * 86400000).getUTCDay(); // Sunday-first

  setText('calendarNote', `${nf(perDay)} XP/hari · ${dayCount} hari · target Level ${state.target}`);
  setText('calTitle', `${dateFmt(today)} – ${dateFmt(state.deadline)}`);
  setText('targetRangeTitle', `Target XP Level ${state.level} → ${state.target}`);
  setText('targetRangeSub', `${dateFmt(today)} – ${dateFmt(state.deadline)} · ${dayCount} hari · laju rata-rata ${nf(perDay)} XP/hari`);

  const statsHost = byId('targetStats');
  if (statsHost) {
    clear(statsHost);
    const stats = [
      ['Level sekarang', String(state.level)],
      [`Total XP level ${state.level}`, nf(totalXP(state.level))],
      [`Total XP level ${state.target}`, nf(targetTotal)],
      ['XP dibutuhkan', nf(remaining)],
      ['Hari', `${dayCount} (inklusif)`],
      ['XP rata-rata / hari', nf(perDay)],
      ['Level / hari', num2.format(levelPerDay)],
      [`XP / level (${state.level}–${Math.max(state.level, state.target - 1)})`, `${nf(xpNext(state.level))} – ${nf(xpNext(Math.max(state.level, state.target - 1)))}`],
    ];
    for (const [label, value] of stats) {
      statsHost.append(el('div', { class: 'target-stat' },
        el('dt', { text: label }),
        el('dd', { text: value })));
    }
  }

  for (let i = 0; i < lead; i += 1) {
    cells.append(el('div', { class: 'cal-cell target-cell target-cell-empty', 'aria-hidden': 'true' }));
  }

  for (let i = 0; i < dayCount; i += 1) {
    const dayN = todayN + i;
    const key = new Date(dayN * 86400000).toISOString().slice(0, 10);
    const isLast = i === dayCount - 1;
    const isMile = !isLast && (i + 1) % 5 === 0;
    const projected = levelAtTotalXP(currentTotal + perDay * (i + 1));
    const planned = projected.level;
    const needNext = planned < 500 ? xpNext(planned) : 0;
    const planCum = perDay * (i + 1);
    const status = isLast ? 'done' : 'plan';
    const [, statusLabel] = DAY_STATUS_CHIP[status] || DAY_STATUS_CHIP.plan;
    const logged = Math.max(0, Math.floor(Number(state.log?.[key]) || 0));

    const cell = el('div', {
      class: `cal-cell target-cell${i === 0 ? ' is-today' : ''}${isLast ? ' done' : ''}${isMile ? ' mile' : ''}`,
      dataset: { day: key },
    });
    cell.append(
      el('div', { class: 'dn', text: cellDateLabel(dayN) }),
      el('div', { class: 'lv' }, el('small', { text: 'Lv' }), String(planned)),
      el('div', { class: 'xp', text: `+${nf(perDay)} XP` }),
    );
    cell.title = `${dateFmt(key)}: ${statusLabel} · Level ${planned} · +${nf(perDay)} XP/hari`
      + (logged > 0 ? ` · log ${nf(logged)} XP` : '');

    const dayInfo = { status, planLevel: planned, projectedXp: projected.xp, needNext, planCum, perDay };
    calDayInfo.set(key, dayInfo);
    const btn = el('button', {
      type: 'button',
      class: 'whole',
      'aria-label': `Tanggal ${dateFmt(key)}: ${statusLabel}, target Level ${planned}, +${nf(perDay)} XP, buka detail`,
    });
    btn.addEventListener('click', () => openCalDay(key, dayInfo, btn));
    cell.append(btn);
    cells.append(cell);
  }

  const tail = (7 - ((lead + dayCount) % 7)) % 7;
  for (let i = 0; i < tail; i += 1) {
    cells.append(el('div', { class: 'cal-cell target-cell target-cell-empty', 'aria-hidden': 'true' }));
  }

  const deepDay = new URLSearchParams(globalThis.location?.search || '').get('calDay');
  if (deepDay && calDayInfo.has(deepDay)) {
    document.querySelector(`#calCells [data-day="${deepDay}"]`)?.classList.add('sel');
    renderCalPop(deepDay, calDayInfo.get(deepDay), { focusClose: false });
  }
}

function renderTargetDate() {
  const input = byId('targetDate');
  const out = byId('targetDateOut');
  if (!input || !out) return;
  const today = todayLocal();
  input.min = state.start?.since || today;
  input.max = state.deadline;
  if (!input.value) input.value = today;
  const info = targetByDate(state, input.value, today);
  const calendarInfo = calDayInfo.get(info.date);
  const level = calendarInfo?.planLevel ?? info.level;
  const xpIntoLevel = calendarInfo?.projectedXp ?? info.xp;
  const planXP = calendarInfo?.planCum ?? info.planXP;
  const perDay = calendarInfo?.perDay ?? info.perDay;
  const dateLabel = dateFmt(info.date);
  out.textContent = `Per ${dateLabel}: target Level ${level}${level < 500 ? ` (+${nf(xpIntoLevel)} XP menuju ${level + 1})` : ''}`
    + ` · rencana ${nf(Math.round(planXP))} XP kumulatif`
    + ` · ${info.daysLeft} hari tersisa → ${nf(perDay)} XP/hari (dari level ${state.level})`;
}

// ---------- Sisa XP di Game (estimasi, js/xp-rates.js) ----------

// Only numbers that exist in XP_RATES are shown. A null rate is reported as
// undocumented, never as 0 or an invented average.
function renderGameXP() {
  const host = byId('gameXPOut');
  if (!host) return;
  clear(host);
  const rates = XP_RATES || {};
  const flat = [];
  const walk = (prefix, obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === 'object') walk(`${prefix}${k}.`, v);
      else flat.push([`${prefix}${k}`, v]);
    }
  };
  walk('', { buildings: rates.buildings, heroes: rates.heroes, achievements: rates.achievements });
  const known = flat.filter(([, v]) => Number.isFinite(Number(v)) && v !== null);
  const unknown = flat.filter(([, v]) => !(Number.isFinite(Number(v)) && v !== null));
  if (known.length) {
    host.append(el('p', { class: 'xp-stat-value', text: `≈ ${nf(known.reduce((a, [, v]) => a + Number(v), 0))} XP tersisa` }));
  } else {
    host.append(
      el('p', { class: 'xp-stat-value', text: 'Data XP upgrade belum tersedia' }),
      el('p', { class: 'xp-form-hint', text: `${unknown.length} nilai rate (bangunan, hero, achievement) belum terdokumentasi resmi.` }));
  }
  const don = rates.donation || {};
  host.append(el('p', { class: 'xp-form-hint', text: `Donasi terdokumentasi: troop ${don.troop ?? '—'} XP/housing · spell ${don.spells ?? don.spell ?? '—'} XP/housing · siege ${don.siege ?? '—'} XP/unit.` }));
  if (rates.source) {
    host.append(el('p', { class: 'xp-form-hint' },
      el('a', { href: rates.source, target: '_blank', rel: 'noopener noreferrer', text: 'Sumber: Fandom — Experience' })));
  }
}

// ---------- Pembagian Sumber XP (task 3 UI) ----------

// Uses xp.js sourceSplit when it is exported; the local fallback keeps the panel
// honest (donation clamped to today's log, rest = manual) until it is.
function localSplit(s, today) {
  const total = Math.max(0, Math.floor(Number(s?.log?.[today]) || 0));
  const donation = Math.min(total, Math.max(0, Math.floor(Number(s?.donationLog?.[today]) || 0)));
  return { donation, manual: total - donation, total };
}

function renderSourceSplit(info) {
  const grid = byId('sourceSplitGrid');
  if (!grid) return;
  const today = todayLocal();
  const split = typeof sourceSplit === 'function' ? sourceSplit(state, today) : localSplit(state, today);
  const chip = byId('sourceSplitChip');
  if (chip) {
    chip.className = `xp-chip ${split.total > 0 ? 'ok' : ''}`.trim();
    chip.textContent = split.total > 0 ? `hari ini ${nf(split.total)} XP` : 'belum ada XP hari ini';
  }
  clear(grid);
  grid.append(
    statTile('Donasi otomatis', nf(split.donation), 'dari API donasi (72 → 80 XP)'),
    statTile('Manual', nf(split.manual), 'entri log / kalkulator'),
    statTile('Total hari ini', nf(split.total), `kuota ${nf(Math.ceil(info.quota))} XP`));
  const pct = split.total > 0 ? (split.donation / split.total) * 100 : 0;
  const bar = byId('sourceSplitBar');
  if (bar) bar.style.setProperty('--p', String((pct / 100).toFixed(4)));
  setText('sourceSplitNote', split.total > 0
    ? `${Math.round(pct)}% XP hari ini dari donasi otomatis · sisa ${nf(split.manual)} XP manual.`
    : 'Belum ada XP tercatat hari ini — donasi otomatis dan entri manual akan muncul di sini.');
}

// ---------- Sumber XP ----------

function calcValues() {
  const int = (id) => {
    const n = Math.floor(Number(byId(id)?.value));
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return { troops: int('calcTroops'), spells: int('calcSpells'), sieges: int('calcSieges') };
}

function renderCalc(info) {
  const v = calcValues();
  const total = donationXP(v);
  const quota = info.quota;
  setText('calcTotal', `${nf(total)} XP`);
  const host = byId('calcBreakdown');
  clear(host);
  if (host) {
    const lines = [
      `Troop: ${nf(v.troops)} housing × 1 XP = ${nf(v.troops)} XP`,
      `Spell: ${nf(v.spells)} housing × 5 XP = ${nf(v.spells * 5)} XP`,
      `Siege: ${nf(v.sieges)} mesin × 30 XP = ${nf(v.sieges * 30)} XP`,
    ];
    for (const line of lines) host.append(el('p', { class: 'xp-form-hint', text: line }));
  }
  const chip = byId('calcChip');
  if (chip) {
    if (quota <= 0) {
      chip.className = 'xp-chip ok';
      chip.textContent = 'Target tercapai';
    } else {
      const pct = Math.round((total / quota) * 100);
      chip.className = `xp-chip ${pct >= 100 ? 'ok' : pct >= 50 ? 'warn' : 'bad'}`;
      chip.textContent = `Menutup ${pct}% kuota harian`;
    }
  }
  if (quota <= 0) setText('calcDiff', `${nf(total)} XP dikumpulkan hari ini`);
  else if (total >= quota) setText('calcDiff', `surplus ${nf(Math.round(total - quota))} XP`);
  else setText('calcDiff', `kurang ${nf(Math.round(quota - total))} XP`);
  const btn = byId('calcLogBtn');
  if (btn) btn.disabled = total <= 0;
}

function logDonation() {
  const total = donationXP(calcValues());
  if (total <= 0) { toast({ text: 'Isi jumlah troop, spell, atau siege terlebih dahulu.', tone: 'error' }); return; }
  addToday(total);
}

// ---------- Pengaturan ----------

// Only auto-fill a settings field the user has not edited since the last fill.
function fillField(node, value) {
  if (!node || node.dataset.dirty === '1') return;
  node.value = value;
}

function renderSettings(today, force = false) {
  const form = byId('settingsForm');
  if (force && form) form.querySelectorAll('[data-dirty="1"]').forEach((n) => { delete n.dataset.dirty; });
  if (form && (force || !form.contains(document.activeElement))) {
    const target = byId('setTarget');
    if (target) {
      fillField(target, String(state.target));
      target.min = String(Math.min(500, state.level + 1));
    }
    const deadline = byId('setDeadline');
    if (deadline) {
      fillField(deadline, state.deadline);
      deadline.min = today;
    }
    const start = byId('setStart');
    if (start) {
      fillField(start, state.start.since);
      start.max = state.deadline;
    }
    const startLevel = byId('setStartLevel');
    if (startLevel) fillField(startLevel, String(state.start.level));
  }
  setText('storageKeyText', STORAGE_KEY);
  setText('savedAtText', lastSavedAt ? wibFmtStr(lastSavedAt) : '—');
  paintCloud();
}

function applySettings(e) {
  e.preventDefault();
  const today = todayLocal();
  const targetInput = byId('setTarget');
  const deadlineInput = byId('setDeadline');
  const startInput = byId('setStart');
  const startLevelInput = byId('setStartLevel');
  const target = Math.floor(Number(targetInput?.value));
  const deadline = deadlineInput?.value || '';
  const since = startInput?.value || '';
  const startLevel = Math.floor(Number(startLevelInput?.value));
  if (!Number.isFinite(target) || target <= state.level || target > 500) {
    setFieldError(targetInput, `Target harus di antara level ${Math.min(500, state.level + 1)} dan 500.`);
    return;
  }
  if (!DATE_RE.test(deadline) || !parseKey(deadline) || deadline < today) {
    setFieldError(deadlineInput, 'Deadline harus tanggal hari ini atau setelahnya.');
    return;
  }
  if (!DATE_RE.test(since) || !parseKey(since)) {
    setFieldError(startInput, 'Tanggal mulai tidak valid.');
    return;
  }
  if (since > deadline) {
    setFieldError(deadlineInput, 'Tanggal mulai harus sebelum atau sama dengan deadline.');
    return;
  }
  if (!Number.isFinite(startLevel) || startLevel < 1 || startLevel > 500) {
    setFieldError(startLevelInput, 'Level awal harus antara 1 dan 500.');
    return;
  }
  if (startLevel >= target) {
    setFieldError(startLevelInput, 'Level awal harus di bawah target.');
    return;
  }
  [targetInput, deadlineInput, startInput, startLevelInput].forEach(clearFieldError);
  // level seeds validateState's clamp/startLevel cap; it re-derives level/xp from the log.
  const candidate = {
    ...state,
    level: Math.max(state.level, startLevel),
    xp: 0,
    target,
    deadline,
    start: { level: startLevel, since },
  };
  const next = validateState(candidate, today);
  if (!next) { toast({ text: 'Pengaturan tidak valid.', tone: 'error' }); return; }
  editingDate = null;
  pendingDelete = null;
  commit(next);
  renderSettings(today, true);
  toast({ text: 'Pengaturan diterapkan.', tone: 'good' });
}

function resetAll() {
  const today = todayLocal();
  if (!window.confirm('Reset semua data XP? Log, milestone, dan pengaturan akan dihapus.')) return;
  let next = defaultState(today);
  const liveLevel = Math.floor(Number(live?.player?.expLevel));
  if (Number.isFinite(liveLevel) && liveLevel > next.level && liveLevel <= next.target) {
    next = markLevel(next, liveLevel, true);
  }
  editingDate = null;
  pendingDelete = null;
  clearTimeout(deleteTimer);
  // Reset returns donationCursor to null/start defaults: explicit user intent.
  cloudPushMeta.cursorReset = true;
  commit(next);
  renderSettings(today, true);
  toast({ text: 'Semua data direset.', tone: 'good' });
}

// ---------- backup ----------

function exportBackup() {
  const today = todayLocal();
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `vey99n-xp-backup-${today}.json` });
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast({ text: 'Backup JSON diekspor.', tone: 'good' });
}

async function handleImportFile(file) {
  if (!file) return;
  let parsed = null;
  try { parsed = JSON.parse(await file.text()); } catch { parsed = null; }
  const fileInput = byId('importFile');
  if (fileInput) fileInput.value = '';
  const imported = parsed ? validateState(parsed, todayLocal()) : null;
  if (!imported) { toast({ text: 'File backup tidak valid.', tone: 'error' }); return; }
  toast({
    text: `Impor backup level ${imported.level}? Data saat ini akan diganti.`,
    tone: 'info',
    action: {
      label: 'Timpa data',
      onClick: () => {
        editingDate = null;
        pendingDelete = null;
        // Backup lama boleh membawa cursor lebih rendah; ini tindakan user eksplisit.
        cloudPushMeta.cursorReset = true;
        commit(imported);
        toast({ text: 'Backup diimpor.', tone: 'good' });
      },
    },
  });
}

// ---------- routing / shell ----------

function markActiveTab(tab) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const on = b === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const title = byId('viewTitle');
  if (title && tab) title.textContent = tab.textContent.trim();
  const nav = tab?.closest?.('.nav');
  if (nav && nav.scrollWidth > nav.clientWidth) {
    const n = nav.getBoundingClientRect();
    const r = tab.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(nav).scrollPaddingInlineStart) || 0;
    if (r.left < n.left + pad || r.right > n.right - 32) nav.scrollLeft += r.left - n.left - pad;
  }
}

function setHash(h) {
  routedHash = `#${h}`;
  window.location.hash = h;
}

function switchView(viewId, updateHash = true) {
  const view = VIEWS.includes(viewId) ? viewId : 'overview';
  document.querySelectorAll('[id^="section-"]').forEach((s) => s.classList.add('hidden-section'));
  const target = byId(`section-${view}`);
  if (target) target.classList.remove('hidden-section');
  markActiveTab(byId(`tab-${view}`));
  if (updateHash) setHash(view);
}

function applyRoute() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').toLowerCase();
  const valid = VIEWS.includes(raw);
  if (!valid) {
    history.replaceState(null, '', '#overview');
    routedHash = '#overview';
  } else {
    routedHash = window.location.hash;
  }
  switchView(valid ? raw : 'overview', false);
}

// ---------- render ----------

function render() {
  const today = todayLocal();
  const info = pace(state, state.target, state.deadline, today, state.log, state.start.since);
  renderHero(info);
  renderStats(info);
  renderSourceSplit(info);
  renderLive();
  renderHistory();
  renderChart(today);
  renderLog();
  renderCalendar();
  renderTargetDate();
  renderCalc(info);
  renderDonationLog();
  renderGameXP();
  renderSettings(today);
  const logDate = byId('logDate');
  if (logDate && !logDate.value) { logDate.value = today; }
  if (logDate) logDate.max = today;
}

// ---------- events ----------

function bindStaticEvents() {
  for (const view of VIEWS) {
    const tab = byId(`tab-${view}`);
    tab?.addEventListener('click', () => switchView(view));
    tab?.addEventListener('keydown', (event) => {
      const tabs = VIEWS.map((id) => byId(`tab-${id}`)).filter(Boolean);
      const index = tabs.indexOf(event.currentTarget);
      let nextIndex = index;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = tabs.length - 1;
      else return;
      event.preventDefault();
      const nextTab = tabs[nextIndex];
      nextTab.focus();
      switchView(nextTab.id.replace('tab-', ''));
    });
  }
  window.addEventListener('hashchange', () => {
    if (window.location.hash !== routedHash) applyRoute();
  });

  byId('themeToggle')?.addEventListener('click', () => {
    const html = document.documentElement;
    const next = html.dataset.theme === 'day' ? 'night' : 'day';
    html.dataset.theme = next;
    document.getElementById('themeColor')?.setAttribute('content', next === 'day' ? '#DED4BE' : '#1F1811');
    saveTheme(next);
    renderChart(todayLocal());
  });
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => {
    const next = osTheme(readTheme(), e.matches);
    if (!next || document.documentElement.dataset.theme === next) return;
    document.documentElement.dataset.theme = next;
    document.getElementById('themeColor')?.setAttribute('content', next === 'day' ? '#DED4BE' : '#1F1811');
    renderChart(todayLocal());
    renderDonationLog();
  });

  byId('liveRetry')?.addEventListener('click', retryLive);

  byId('logForm')?.addEventListener('submit', submitLogForm);
  byId('undoBtn')?.addEventListener('click', doUndo);

  document.querySelectorAll('[data-action="export"]').forEach((b) => b.addEventListener('click', exportBackup));
  document.querySelectorAll('[data-action="import"]').forEach((b) => b.addEventListener('click', () => byId('importFile')?.click()));
  byId('importFile')?.addEventListener('change', (e) => handleImportFile(e.target.files?.[0]));

  const calcForm = byId('calcForm');
  calcForm?.addEventListener('input', () => renderCalc(currentPace()));
  calcForm?.addEventListener('submit', (e) => e.preventDefault());
  calcForm?.addEventListener('reset', () => setTimeout(() => renderCalc(currentPace()), 0));
  byId('calcLogBtn')?.addEventListener('click', logDonation);

  byId('targetDate')?.addEventListener('input', renderTargetDate);
  byId('calPopClose')?.addEventListener('click', () => closeCalPop());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCalPop(); });
  window.addEventListener('popstate', () => {
    const key = new URLSearchParams(globalThis.location?.search || '').get('calDay');
    if (key && calDayInfo.has(key)) {
      document.querySelectorAll('#calCells .cal-cell.sel').forEach((c) => c.classList.remove('sel'));
      document.querySelector(`#calCells [data-day="${key}"]`)?.classList.add('sel');
      renderCalPop(key, calDayInfo.get(key), { focusClose: false });
    } else {
      closeCalPop({ restoreFocus: false, updateURL: false });
    }
  });
  document.addEventListener('input', (event) => {
    const field = event.target?.closest?.('input, select, textarea');
    if (field) clearFieldError(field);
  });
  byId('settingsForm')?.addEventListener('submit', applySettings);
  byId('settingsForm')?.addEventListener('input', (e) => {
    if (e.target?.dataset) e.target.dataset.dirty = '1';
  });
  byId('resetBtn')?.addEventListener('click', resetAll);

  byId('cloudSaveBtn')?.addEventListener('click', (event) => withBusy(event.currentTarget, 'Menyimpan…', async () => {
    const input = byId('cloudTokenInput');
    const token = String(input?.value || '').trim();
    if (!token) {
      if (!cloudToken()) { toast({ text: 'Tempel token sinkron dulu.', tone: 'error' }); return; }
      writeCloudToken('');
      cloudInfo = { rev: 0, updatedAt: null };
      paintCloud();
      toast({ text: 'Token sinkron dihapus — kembali ke penyimpanan lokal.', tone: 'info' });
      return;
    }
    writeCloudToken(token);
    if (input) { input.value = ''; input.placeholder = '•••• token tersimpan (isi untuk ganti)'; }
    // Validate the token by pushing the current local state; a 409 keeps the token
    // (it is valid, the cloud is just newer) and offers the pull toast.
    const pushed = await flushCloudPush(true);
    if (pushed) {
      toast({ text: `Token tersimpan · sinkron aktif (rev ${cloudInfo.rev})`, tone: 'good' });
    } else {
      writeCloudToken('');
      paintCloud();
    }
  }));
  byId('cloudPullBtn')?.addEventListener('click', (event) => withBusy(event.currentTarget, 'Menarik…', () => pullCloud(true)));
  byId('cloudPushBtn')?.addEventListener('click', (event) => withBusy(event.currentTarget, 'Mengirim…', () => flushCloudPush(false)));

  // Live data: re-check when the tab regains focus (debounced) and push any
  // pending cloud change as soon as the network is back; keepalive PUT on unload.
  window.addEventListener('storage', (event) => {
    if (![STORAGE_KEY, SYNCED_REV_KEY].includes(event.key)) return;
    clearTimeout(storageRefreshTimer);
    storageRefreshTimer = setTimeout(() => { refreshCloudIfNewer(); }, 300);
  });
  window.addEventListener('focus', () => {
    if (document.visibilityState !== 'visible') return;
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => { syncData(true); refreshCloudIfNewer(); }, 3000);
  });
  window.addEventListener('online', () => {
    if (cloudToken() && cloudDirty) flushCloudPush(true);
  });
  window.addEventListener('beforeunload', () => {
    const token = cloudToken();
    if (token && cloudDirty && cloudStateRev !== null) {
      pushCloudStateOnUnload(state, token, cloudStateRev, cloudPushMeta);
    }
  });
}

// ---------- boot ----------

async function init() {
  const today = todayLocal();
  const loaded = loadState(today);
  state = loaded.state;
  migrateLegacyDonationLog();
  lastSavedAt = loaded.savedAt;
  bindStaticEvents();
  const logDate = byId('logDate');
  if (logDate) { logDate.value = today; logDate.max = today; }

  try {
    live = await fetchPlayer(false);
    liveFailed = false;
  } catch {
    live = null;
    liveFailed = true;
  }
  await loadHistory();

  // Load cloud before applying any live-derived mutation. A fresh local
  // default must not be persisted over a non-empty D1 state during startup.

  // Cloud state: when a token is saved, the newer of cloud/local wins.
  if (cloudToken()) {
    try {
      const cloud = await pullCloudState();
      cloudInfo = { rev: Number(cloud.rev) || 0, updatedAt: cloud.updatedAt || null };
      const remote = cloud.state ? validateState(cloud.state, today) : null;
      // Pull when this device is fresh or has never synced/edited since the
      // cloud rev it knows; a device with unsynced local edits pushes instead.
      const cloudRev = Number(cloud.rev) || 0;
      if (remote) {
        // D1 is canonical on every boot. Cloud history is the recovery path;
        // never push a stale localStorage copy just because its rev marker agrees.
        state = withReconciledCursor(remote);
        cloudPushMeta = {};
        cloudInfo = { rev: cloudRev, updatedAt: cloud.updatedAt || null };
        cloudStateRev = cloudRev;
        cloudDirty = false;
        cloudPushFrozen = false;
        lastSavedAt = cloud.updatedAt || lastSavedAt;
        saveState(state);
        writeSavedAt(lastSavedAt);
        writeSyncedRev(cloudRev);
      } else {
        cloudInfo = { rev: cloudRev, updatedAt: cloud.updatedAt || null };
        cloudStateRev = cloudRev;
        if (!loaded.fresh) {
          backupCloudConflict();
          cloudPushFrozen = true;
          cloudDirty = true;
        }
      }
    } catch { /* offline: keep local; cloudStateRev remains null, so no push */ }
  }

  applyLiveLevel();
  applyDonationXP();
  if (loaded.fresh && cloudToken() && cloudStateRev === 0) persist();
  else if (loaded.fresh && !cloudToken()) persist();
  applyRoute();
  render();
  paintFreshness();
  freshTimer ||= setInterval(paintFreshness, 60000);
  livePoll ||= setInterval(() => { if (document.visibilityState === 'visible') { syncData(true); refreshCloudIfNewer(); } }, 60000);
}

window.syncData = syncData;
init().catch((err) => {
  console.error('init failed', err);
  toast({ text: 'Halaman gagal diinisialisasi. Muat ulang.', tone: 'error' });
});
