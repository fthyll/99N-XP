// js/store.js — localStorage persistence for the 99N-XP tracker state.
// The stored value is the js/xp.js state object itself under one key; a second
// tiny key remembers when the state was last written (shown in Settings).
// Storage access is wrapped in try/catch: private mode / blocked cookies must
// never break the page, it just runs in-memory for the session.
import { validateState, defaultState } from './xp.js';

export const STORAGE_KEY = 'vey99n-xp-v1';
export const SAVED_AT_KEY = 'vey99n-xp-v1-saved-at';

// Timestamp written only by real commits (persist()); the cloud rev it came from
// (or 'local') lets a device tell whether the cloud moved on since its last save.
export function readSavedAt() {
  try { return localStorage.getItem(SAVED_AT_KEY) || null; } catch { return null; }
}

export const SYNCED_REV_KEY = 'vey99n-xp-synced-rev';

export function readSyncedRev() {
  try { const v = localStorage.getItem(SYNCED_REV_KEY); return v === null ? null : Number(v); } catch { return null; }
}

export function writeSyncedRev(rev) {
  try {
    if (rev === null || rev === undefined) localStorage.removeItem(SYNCED_REV_KEY);
    else localStorage.setItem(SYNCED_REV_KEY, String(rev));
  } catch { /* storage blocked */ }
}

export function writeSavedAt(iso) {
  try { localStorage.setItem(SAVED_AT_KEY, iso); return true; } catch { return false; }
}

/** Load + validate the stored state, or fall back to defaultState(today). */
export function loadState(today) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const valid = validateState(JSON.parse(raw), today);
      if (valid) return { state: valid, savedAt: readSavedAt(), fresh: false };
    }
  } catch { /* blocked storage or corrupt JSON -> fresh state */ }
  return { state: defaultState(today), savedAt: null, fresh: true };
}

/** Persist state; false when storage is unavailable or full. */
export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch { return false; }
}

// ---------- cloud sync (vey99n-xp Worker: assets + /api/xp-state on D1) ----------
// The site works fully offline (localStorage). When a cloud token is saved,
// every persist() is pushed to D1 and a fresh device can pull it back.

export const API_BASE = 'https://vey99n-xp.m-fatihyumna20.workers.dev';
export const CLOUD_STATE_URL = `${API_BASE}/api/xp-state`;
// Live CoC player straight from the 99N worker (it allows this site's origins:
// fthyll.github.io, the vey99n-xp worker origin and local dev). Going through
// the vey99n-xp redirect instead breaks on cross-site redirects, where Chrome
// sends Origin: null — so the browser calls the upstream URL directly.
export const CLOUD_PLAYER_URL = 'https://ninety9n-live.m-fatihyumna20.workers.dev/api/player/%239090VYJLJ';
export const CLOUD_TOKEN_KEY = 'vey99n-xp-token';

export function readCloudToken() {
  try { return localStorage.getItem(CLOUD_TOKEN_KEY) || ''; } catch { return ''; }
}

export function writeCloudToken(token) {
  try {
    const t = String(token || '').trim();
    if (t) localStorage.setItem(CLOUD_TOKEN_KEY, t);
    else localStorage.removeItem(CLOUD_TOKEN_KEY);
    return true;
  } catch { return false; }
}

/** Live player via the worker redirect -> raw CoC player object; wrapped like data/player.json. */
export async function fetchCloudPlayer() {
  const res = await fetch(CLOUD_PLAYER_URL, { cache: 'no-store', redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body && body.player && typeof body.player === 'object') return { ...body, live: body.live !== false };
  if (body && typeof body === 'object' && body.tag) {
    return { fetchedAt: new Date().toISOString(), source: CLOUD_PLAYER_URL, live: true, player: body };
  }
  throw new Error('Payload tidak valid');
}

/** { state, rev, updatedAt } from D1 (state null when never saved). */
export async function pullCloudState() {
  const res = await fetch(CLOUD_STATE_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Same GET under an explicit name: current { rev, updatedAt, state } before a conditional PUT. */
export async function pullCloudMeta() {
  return pullCloudState();
}

/**
 * Push state with the bearer token; throws Error with .status on failure.
 * `rev` (last known cloud rev) becomes If-Match; when omitted it is read via
 * pullCloudMeta(). A 409 carries the remote { state, rev, updatedAt } on err.body.
 */
export async function pushCloudState(state, token, rev, options = {}) {
  if (!token) throw new Error('Token sinkron belum diisi');

  let base = Number.isFinite(Number(rev)) && rev !== null && rev !== '' ? Number(rev) : undefined;
  if (base === undefined) {
    try {
      base = Number((await pullCloudMeta()).rev) || 0;
    } catch {
      // Jangan pernah menimpa D1 tanpa base revisi yang diketahui.
      throw new Error('cloud revision unavailable; refusing unconditional PUT');
    }
  }

  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  headers['If-Match'] = String(base);

  const payload = options.cursorReset === true
    ? { state, cursorReset: true }
    : { state };

  const res = await fetch(CLOUD_STATE_URL, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });

  let body = {};
  try { body = await res.json(); } catch { /* ignore */ }

  if (!res.ok) {
    const err = new Error(body?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

/** Best-effort PUT that survives page unload (fetch keepalive); returns false when skipped. */
export function pushCloudStateOnUnload(state, token, rev, options = {}) {
  if (!token || rev === null || rev === '' || !Number.isFinite(Number(rev))) return false;

  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  headers['If-Match'] = String(rev);

  const payload = options.cursorReset === true
    ? { state, cursorReset: true }
    : { state };

  try {
    fetch(CLOUD_STATE_URL, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
      keepalive: true,
    });
    return true;
  } catch {
    return false;
  }
}
