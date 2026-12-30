# XP Dashboard Feature Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Make the VEYx99N XP tracker truthful and self-explanatory: one consistent XP/level model (donation log included), a calendar that shows where you stand vs the plan, and an automatic live source summary.

**Architecture:** Everything is static (no build step). `js/xp.js` stays the single pure source of formulas and state transitions; `js/app.js` renders and persists (localStorage + optional D1 sync); `worker/` only serves files and the `/api/*` endpoints. Community XP rates for buildings/heroes live in one data file (`js/xp-rates.js`) so they can be corrected without touching logic.

**Tech Stack:** vanilla ES modules, Chart.js (local UMD), Tailwind CDN, Cloudflare Worker + D1, node:test, GitHub Actions.

---

## Current context / assumptions

- State: `{level, xp, target, start:{level,since}, deadline, log:{date:xp}, milestones, donationCursor, history}`; `level/xp` are **derived** (replay `log` from `start.level`, then `max(manualLevel, replayLevel)`).
- Live source: `https://vey99n-live.m-fatihyumna20upstream-node/api/player/%9090VYJLJ` (CORS-allowed for this site) gives `expLevel`, `donations`, trophies, warStars, heroes/troops/achievements.
- Donation rule: every +72 live donations = 80 XP, tracked by `donationCursor` (`donationSync` in `js/xp.js`, tested).
- Today the donation XP goes into `state.log` (localStorage + D1) **and** into a separate `localStorage` key `vey99n-donation-log` for the Sumber XP chart (`renderDonationLog`). Two copies = the "Hari ini" numbers can disagree after a sync/import.
- The calendar (`renderCalendar`) projects levels day by day from the pace quota and shows `Lv`, `lv/hari`, `XP/lv`, cumulative XP. It has no notion of past days vs. actual log, and no status per day.
- `dateFmt` on the Overview uses UTC (`longFmt` with `timeZone: 'UTC'`), which shows the previous day in WIB.
- Settings were merged into the Overview tab (user request), so there is no settings view any more.

## Proposed approach

1. **One XP ledger.** Keep `state.log` as the only XP record. Derive the donation chart and the "hari ini" numbers from it, storing per-day donation-XP provenance in a small map inside state (`donationLog`), so sync/import/undo stay consistent.
2. **Truthful calendar.** Past days use the real log; future days use the plan; each day gets a status chip (Tercapai / Sesuai / Tertinggal / Rencana / Luar periode) and a detail popover.
3. **XP source breakdown.** A new panel that splits today's/total logged XP by source (donasi otomatis, manual, milestone) and shows the remaining distance in "units" (levels, days at quota).
4. **Configurable rates.** `js/xp-rates.js` with community-standard XP values per building/hero/achievement so the Sumber XP tab can estimate "how much XP is left in the game for you", clearly labelled as estimates.
5. **Timezone truth.** All date formatting on the Overview in WIB via one helper.

## Step-by-step plan

### Task 1: Single XP ledger (drop the duplicate donation log)

**Objective:** One record of XP; the donation chart reads `state.log` + `state.donationLog`.

**Files:**
- Modify: `js/xp.js` (`validateState` keeps `donationLog`, `recordDonationXP` helper), `js/app.js` (`applyDonationXP`, `renderDonationLog`), `js/xp.test.mjs`.
- Remove: `DON_LOG_KEY` usage in `js/app.js` (keep a one-time migration that merges the old localStorage key).

**Step 1: Write failing tests** in `js/xp.test.mjs`

```js
test('validateState keeps donationLog entries and drops invalid ones', () => {
  const s = validateState({ ...defaultState('2026-12-30'),
    donationLog: { '2026-12-30': 160, 'bad': 80, '2026-12-29': -5 } }, '2026-12-30');
  assert.deepEqual(s.donationLog, { '2026-12-30': 160 });
});
```

**Step 2: Run** `node --test js/xp.test.mjs` → expect FAIL (`donationLog` undefined).

**Step 3: Implement** in `js/xp.js` `validateState`: sanitise `donationLog` like `log` (DATE_RE keys, finite ints > 0), default `{}`. In `js/app.js` `applyDonationXP`: add `next.donationLog = { ...next.donationLog, [today]: (next.donationLog?.[today] || 0) + res.xp }` before `persist()`, and make `renderDonationLog` read `state.donationLog` (merge the legacy `vey99n-donation-log` key once on load, then delete it).

**Step 4: Run** `node --test js/xp.test.mjs js/app-static.test.mjs` → expect all pass.

**Step 5: Commit** `feat: single XP ledger (donationLog in state)`.

### Task 2: Calendar status per day + detail popover

**Objective:** Each calendar day knows if it is past (real log), today, or planned; chips + click popover.

**Files:**
- Modify: `js/app.js` (`levelByDay`, `renderCalendar`), `css/style.css` (`.cal-pop`), `index.html` (`#calPop`).
- Test: `js/xp.test.mjs` for a new pure helper `dayStatus(state, date, today, planLevel) -> 'hit'|'ahead'|'behind'|'plan'|'out'`.

**Step 1: Failing test**

```js
test('dayStatus: past day uses the log, future uses the plan', () => {
  const s = { ...defaultState('2026-12-30'), level: 313, log: { '2026-12-29': 120 } };
  assert.equal(dayStatus(s, '2026-12-29', '2026-12-30', 315), 'behind');
  assert.equal(dayStatus(s, '2026-12-28', '2026-12-30', 310), 'hit');   // no log -> 0 XP, plan 310 > 308
  assert.equal(dayStatus(s, '2026-12-31', '2026-12-30', 318), 'plan');
});
```

**Step 2: Run** → FAIL (`dayStatus` not exported).

**Step 3: Implement** `dayStatus` in `js/xp.js` (pure): for a past date compute the level reached from the log (replay), compare with the plan level ±1 → `hit`/`ahead`/`behind`; for today `hit` when today's logged XP ≥ quota, else `behind`; future → `plan`; outside start..deadline → `out`. In `renderCalendar`, add the class (`ok/warn/bad/info`) per cell and append a `click` handler that fills `#calPop` (absolute popover under the cell) with `Lv`, `XP hari itu`, `XP/lv`, `kumulatif`, and a button "Isi ke Target per tanggal".

**Step 4: Run** tests + open `#todo` in a fresh Chrome, click a future day, expect `#calPop` visible with the date text.

**Step 5: Commit** `feat: calendar day status and popover`.

### Task 3: XP source breakdown panel

**Objective:** Show where XP came from: auto donation, manual entries, milestones.

**Files:**
- Modify: `index.html` (panel after stat tiles), `js/app.js` (`renderSourceSplit`), `js/xp.js` (`sourceSplit(state)`).
- Test: `js/xp.test.mjs`.

**Step 1: Failing test**

```js
test('sourceSplit separates donation log XP from manual log XP', () => {
  const s = { ...defaultState('2026-12-30'), log: { '2026-12-30': 300 }, donationLog: { '2026-12-30': 80 } };
  assert.deepEqual(sourceSplit(s), { donation: 80, manual: 220, total: 300 });
});
```

**Step 2: Run** → FAIL.

**Step 3: Implement** `sourceSplit` (sum `donationLog`, clamp to the day's log entry, rest counts as manual) and `renderSourceSplit` (3 stat tiles + a stacked bar). Reuse `.xp-stat` classes.

**Step 4: Run** tests; check in the browser that the tiles show today's numbers and update after logging 1.000 XP.

**Step 5: Commit** `feat: XP source breakdown`.

### Task 4: Community XP rates (data file) + "sisa XP di game" estimate

**Objective:** Estimate the XP still available from remaining upgrades, clearly labelled as an estimate.

**Files:**
- Create: `js/xp-rates.js` (`export const XP_RATES = { buildings: { 'wall': 0, ... }, heroes: { 'Barbarian King': 0 }, achievements: 0 }` with a `source` note per entry).
- Modify: `js/app.js` (`renderGameXP`), `index.html` (panel in Sumber XP), `js/app-static.test.mjs` (rate file is imported and has a `source` field).

**Step 1: Failing test** (static): every rate entry has a numeric `xp` and a `source` string.

**Step 2: Run** → FAIL.

**Step 3: Implement** the data file with the values you can verify from the Fandom Experience page (donation rates are exact; building/hero XP is not documented there → mark them `null` with `source: 'tidak terdokumentasi'` instead of inventing numbers) and a panel that says either "≈ N XP tersisa" or "data XP upgrade belum tersedia".

**Step 4: Run** tests.

**Step 5: Commit** `feat: XP rate data file with honest sources`.

### Task 5: WIB date formatting everywhere on Overview

**Objective:** One helper; no UTC day shown to a WIB user.

**Files:**
- Modify: `js/app.js` (`longFmt` usage → `dateFmt`), `js/xp.test.mjs` if a pure helper is added.

**Step 1: Failing test** for `wibDate('2026-12-30')` === `'30 Des 2026'`.
**Step 2: Run** → FAIL. **Step 3:** implement in `js/charts.js` (`fmtDateKey` already parses UTC date strings; add `fmtDateWIB` that formats the calendar date as-is, no timezone shift). **Step 4:** run tests + check the Overview in the browser shows today's WIB date. **Step 5:** commit `fix: WIB date formatting on overview`.

## Files likely to change

- `js/xp.js`, `js/xp.test.mjs` (pure logic + tests)
- `js/app.js`, `index.html`, `css/style.css` (UI)
- `js/charts.js` (date helper), `js/xp-rates.js` (new)
- `README.md` (feature list)

## Tests / validation

- `node --test js/xp.test.mjs js/app-static.test.mjs worker/test/api.test.mjs` → all pass.
- Headless Chrome (CDP) on the worker URL: no console errors, calendar popover opens, source split updates after logging XP, WIB date on Overview.
- Worker deploy: `wrangler deploy`; pages build follows `main`.

## Risks, tradeoffs, open questions

- **XP per building/hero is not officially documented.** The plan deliberately ships `null` + "tidak terdokumentasi" rather than fabricated numbers (rejected alternative: guessed rates). The donation rule (72→80) is a site convention, not a game fact — it stays configurable in `js/xp.js` constants.
- **Donation log migration** must be one-time and idempotent (delete the legacy key only after merging).
- **`dayStatus` for past days** depends on the log being complete; days without log entries will read `behind` (that is honest, but the popover should say "tidak ada log").
- Open question: whether the live `expLevel` should ever write a log entry (today it only raises milestones) — currently no, to keep XP accounting honest.
