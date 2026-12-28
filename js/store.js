// js/store.js — localStorage persistence for the 99N-XP tracker state.
// The stored value is the js/xp.js state object itself under one key; a second
// tiny key remembers when the state was last written (shown in Settings).
// Storage access is wrapped in try/catch: private mode / blocked cookies must
// never break the page, it just runs in-memory for the session.
import { validateState, defaultState } from './xp.js';

export const STORAGE_KEY = 'vey99n-xp-v1';
export const SAVED_AT_KEY = 'vey99n-xp-v1-saved-at';

export function readSavedAt() {
  try { return localStorage.getItem(SAVED_AT_KEY) || null; } catch { return null; }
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
