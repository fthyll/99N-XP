// Static wiring checks for index.html + js/* (no browser needed).
// Guards: every id the app looks up exists in the markup, tabs pair with
// sections, every local asset/script/stylesheet path exists on disk, and the
// only external script is the Tailwind CDN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');
const html = read('index.html');
const app = read('js/app.js');
const charts = read('js/charts.js');
const css = read('css/style.css');
const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

test('every id referenced in js/app.js exists in index.html', () => {
  const refs = new Set();
  for (const m of app.matchAll(/\b(?:byId|setText|getElementById)\(\s*'([^']+)'/g)) refs.add(m[1]);
  for (const m of app.matchAll(/querySelector\(\s*'#([\w-]+)'/g)) refs.add(m[1]);
  assert.ok(refs.size > 25, `expected the app to reference its shell ids, found ${refs.size}`);
  const missing = [...refs].filter((id) => !ids.has(id));
  assert.deepEqual(missing, [], `ids missing from index.html: ${missing.join(', ')}`);
});

test('all tab-X buttons pair with section-X and aria-controls', () => {
  const tabs = [...html.matchAll(/\bid="tab-([\w-]+)"/g)].map((m) => m[1]);
  // Pengaturan is merged into Ikhtisar (user comment #5), so it is no longer a tab.
  assert.deepEqual(tabs, ['overview', 'log', 'todo', 'sources']);
  for (const t of tabs) {
    assert.ok(ids.has(`section-${t}`), `missing #section-${t}`);
    assert.ok(ids.has(`tab-${t}`), `missing #tab-${t}`);
    const btn = html.match(new RegExp(`<button[^>]*id="tab-${t}"[^>]*>`));
    assert.ok(btn, `tab-${t} button not found`);
    assert.ok(btn[0].includes(`aria-controls="section-${t}"`), `tab-${t} needs aria-controls="section-${t}"`);
  }
  // the app switches views by these same names
  for (const t of tabs) assert.ok(app.includes(`'${t}'`), `app.js does not mention view '${t}'`);
});

test('local href/src paths exist on disk', () => {
  const urls = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const u of urls) {
    if (/^(https?:|data:|#|mailto:)/i.test(u)) continue;
    const clean = u.split(/[?#]/)[0];
    assert.ok(existsSync(path.join(root, clean)), `missing file: ${clean}`);
  }
  // CSS url() references too
  const css = read('css/style.css');
  for (const m of css.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)) {
    const u = m[1];
    if (/^(data:|#|https?:)/i.test(u)) continue;
    assert.ok(existsSync(path.resolve(root, 'css', u)), `missing css asset: ${u}`);
  }
});

test('external scripts: only the pinned-free Tailwind CDN', () => {
  const srcs = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
  const external = srcs.filter((s) => /^https?:\/\//i.test(s));
  assert.deepEqual(external, ['https://cdn.tailwindcss.com']);
  assert.ok(srcs.includes('assets/vendor/chart.umd.min.js'), 'chart UMD must be a local script');
  assert.ok(srcs.includes('js/app.js'), 'app module script missing');
  assert.ok(!html.includes('http://cdn.tailwindcss.com'));
});

test('head boilerplate: prepaint theme, tailwind config, stylesheet, chart before module', () => {
  for (const needle of [
    "localStorage.getItem('coc-theme')",
    "<script src=\"https://cdn.tailwindcss.com\"></script>",
    'tailwind.config = {',
    "white: 'rgb(var(--t-white) / <alpha-value>)'",
    "sans: ['Clash', 'system-ui', 'sans-serif']",
    '<link rel="stylesheet" href="css/style.css">',
    'id="toastHost" class="toast-host"',
    '<script type="module" src="js/app.js"></script>',
  ]) assert.ok(html.includes(needle), `missing: ${needle}`);
  assert.ok(html.indexOf('assets/vendor/chart.umd.min.js') < html.indexOf('js/app.js'), 'chart script must load before the module');
  assert.ok(html.includes('window.syncData()'), 'sync button must call window.syncData()');
});

test('no dynamic HTML sinks in app/charts, no absolute root paths', () => {
  for (const [name, src] of [['app.js', app], ['charts.js', charts]]) {
    assert.ok(!/innerHTML\s*=/.test(src), `${name} must not assign innerHTML`);
    assert.ok(!/insertAdjacentHTML|outerHTML\s*=/.test(src), `${name} must not use HTML string sinks`);
    assert.ok(!/(?:src|href)=["']\/(?!\/)/.test(src), `${name} must use relative paths`);
  }
  // local asset paths in the app are relative (never leading slash)
  assert.ok(!/(?:fetch|src)\s*\(?\s*['"]\//.test(app), 'app must fetch relative data paths');
});

test('app imports resolve to files on disk', () => {
  for (const m of app.matchAll(/from\s+'\.\/([^']+)'/g)) {
    assert.ok(existsSync(path.join(root, 'js', m[1])), `missing import js/${m[1]}`);
  }
  for (const m of charts.matchAll(/from\s+'\.\/([^']+)'/g)) {
    assert.ok(existsSync(path.join(root, 'js', m[1])), `missing import js/${m[1]}`);
  }
  // copied reference helpers exist
  for (const f of ['theme.js', 'toast.js', 'freshness.js', 'store.js', 'charts.js', 'xp.js']) {
    assert.ok(existsSync(path.join(root, 'js', f)), `missing js/${f}`);
  }
});

test('cloud conflicts back up local state and pull before pushes resume', () => {
  assert.ok(app.includes("const CLOUD_CONFLICT_BACKUP_KEY = 'vey99n-xp-conflict-backup'"));
  assert.match(app, /function backupCloudConflict\(\)[\s\S]*?slice\(-5\)/);
  const conflict = app.match(/if \(err\?\.status === 409\) \{([\s\S]*?)\n    \}/)?.[1] || '';
  assert.ok(conflict.includes('backupCloudConflict()'), '409 must back up local state');
  assert.ok(conflict.includes('await pullCloud(false)'), '409 must pull before resuming');
  assert.ok(!conflict.includes('cloudInfo = { rev: Number(err.body'), '409 must not advance rev without pulling');
  assert.ok(conflict.indexOf('backupCloudConflict()') < conflict.indexOf('await pullCloud(false)'));
  assert.match(app, /cloudPushFrozen \|\| cloudPushInFlight\) return false/);
  const pull = app.match(/async function pullCloud\(announce = true\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.ok(pull.indexOf('state = withReconciledCursor(remote)') < pull.indexOf('cloudPushFrozen = false'), 'pull must replace state before unlocking pushes');
  assert.ok(pull.includes('writeSyncedRev(cloudInfo.rev)'), 'successful pull must record its revision');
  const init = app.match(/async function init\(\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.ok(init.includes('state = withReconciledCursor(remote)'), 'startup must take canonical cloud state');
  assert.ok(!init.includes('scheduleCloudPush()'), 'startup must not auto-push unverified local state');
  assert.ok(init.indexOf('state = withReconciledCursor(remote)') < init.indexOf('applyLiveLevel()'), 'pull cloud before applying live level mutation');
  assert.match(init, /cloudInfo = \{ rev: cloudRev[\s\S]*?cloudStateRev = cloudRev[\s\S]*?writeSyncedRev\(cloudRev\)/);
  assert.ok(init.includes('D1 is canonical on every boot'), 'document cloud canonical behavior');
});

test('cloud adoption reconciles donation cursor before replacing state', () => {
  assert.match(app, /reconcileDonationCursor/);
  assert.match(app, /function withReconciledCursor/);
  assert.match(app, /state = withReconciledCursor\(remote\)/);
  // Tiga jalur adopsi: init, pullCloud, refreshCloudIfNewer.
  assert.equal((app.match(/state = withReconciledCursor\(remote\)/g) || []).length, 3);
});

test('automatic donation-count XP conversion is disabled; calculator remains manual', () => {
  assert.ok(!app.includes('applyDonationXP'), 'automatic donation sync function/calls must be removed');
  assert.ok(!app.includes('donationSync('), 'app must not convert live donation counts automatically');
  assert.ok(!app.includes('isDonationReset('), 'stale donation reset heuristic is no longer used by the UI');
  assert.match(app, /Auto-konversi jumlah donasi dimatikan/);
  assert.match(app, /function logDonation\(\)[\s\S]*?recordDonationLog\(addXP\(state, total, today\), today, total\)/);
  assert.match(html, /id="calcTroops"/);
  assert.match(html, /id="calcSpells"/);
  assert.match(html, /id="calcSieges"/);
});

test('unload and intentional resets carry revision/reset metadata', () => {
  assert.match(app, /let cloudPushMeta = \{\}/);
  assert.match(app, /cursorReset: cloudPushMeta\.cursorReset === true/);
  assert.match(app, /if \(token && cloudDirty && cloudStateRev !== null\)/);
  assert.match(app, /pushCloudStateOnUnload\(state, token, cloudStateRev, cloudPushMeta\)/);
  assert.match(app, /cloudPushMeta\.cursorReset = true;/);
  assert.match(app, /cloudPushMeta\.cursorReset === true \|\| meta\.cursorReset === true/);
  const resetAll = app.match(/function resetAll\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(resetAll, /cloudPushMeta\.cursorReset = true;/);
  assert.match(resetAll, /commit\(next\)/);
});

test('cloud refresh checks focus, visible polling, and cross-tab storage updates', () => {
  assert.match(app, /async function refreshCloudIfNewer\(\)/);
  assert.match(app, /focusTimer = setTimeout\(\(\) => \{[\s\S]*?refreshCloudIfNewer\(\)/);
  assert.match(app, /setInterval\(\(\) => \{ if \(document.visibilityState === 'visible'\) \{ syncData\(true\); refreshCloudIfNewer\(\); \} \}, 60000\)/);
  assert.match(app, /addEventListener\('storage',[\s\S]*?STORAGE_KEY[\s\S]*?SYNCED_REV_KEY[\s\S]*?refreshCloudIfNewer\(\)/);
});

test('settings/overview/log/todo/sources hooks are present in markup', () => {
  for (const id of [
    'heroLevel', 'heroBar', 'heroBarFill', 'heroLegendL', 'heroLegendR', 'heroMeta', 'statsGrid',
    'liveChip', 'liveFetched', 'liveStats', 'liveFail', 'liveRetry',
    'historyChip', 'historyHost', 'historyEmpty', 'historyEmptyTitle',
    'logForm', 'logHost', 'logEmpty', 'undoBtn', 'importFile',
    'todoCount', 'calCells', 'targetDate', 'targetDateOut', 'targetStats', 'targetRangeTitle', 'targetRangeSub',
    'calPop', 'calPopTitle', 'calPopBody', 'calPopClose', 'gameXPOut',
    'calcForm', 'calcTroops', 'calcSpells', 'calcSieges', 'calcLogBtn',
    'setTarget', 'setDeadline', 'setStart', 'setStartLevel', 'resetBtn', 'savedAtText',
  ]) assert.ok(ids.has(id), `missing #${id}`);
});

test('target calendar matches the stats-sidebar inclusive schedule design', () => {
  assert.match(html, /class="target-layout"/);
  assert.match(html, /id="targetStats" class="target-stat-list"/);
  assert.match(html, /<div class="cal-weekdays"[\s\S]*?<span>Min<\/span>[\s\S]*?<span>Sab<\/span>/);
  assert.match(app, /const dayCount = Math\.max\(1, Math\.round\(deadlineN - todayN\) \+ 1\)/);
  assert.match(app, /levelAtTotalXP\(currentTotal \+ perDay \* \(i \+ 1\)\)/);
  assert.match(app, /class: `cal-cell target-cell\$\{i === 0 \? ' is-today' : ''\}\$\{reachedTarget \? ' done' : ''\}\$\{isFinish \? ' finish' : ''\}\$\{isMile && !isFinish \? ' mile' : ''\}`/);
  assert.match(app, /const reachedTarget = projected\.level >= state\.target/);
  assert.match(app, /const planned = projected\.level;/);
  assert.ok(!app.includes("text: 'CUT'"), 'CUT label must be removed');
  assert.match(app, /isFinish\s*\?\s*el\('div', \{ class: 'xp finish-label', text: '≈ selesai' \}\)/);
  assert.match(app, /\['Perkiraan selesai', finishLabel\]/);
  assert.match(css, /\.target-cell \.finish-label \{[^}]*font-weight: 900/);
  assert.match(css, /\.target-layout \{[^}]*grid-template-columns: minmax\(280px, 360px\) minmax\(0, 1fr\)/);
  assert.match(css, /\.target-cell \.lv \{[^}]*font-size: 22px/);
});

test('xp-rates.js: imported by app, sourced, and no undocumented rate invented', async () => {
  assert.ok(app.includes("from './xp-rates.js'"), 'app.js must import xp-rates.js');
  assert.ok(existsSync(path.join(root, 'js/xp-rates.js')), 'missing js/xp-rates.js');
  const { XP_RATES } = await import(pathToFileURL(path.join(root, 'js/xp-rates.js')).href);
  assert.ok(XP_RATES && typeof XP_RATES === 'object', 'XP_RATES must be an object');
  assert.match(String(XP_RATES.source), /^https?:\/\//, 'XP_RATES.source must be a URL');
  assert.deepEqual(XP_RATES.donation, { troop: 1, spell: 5, siege: 30 }, 'documented donation rates');
  assert.ok(Array.isArray(XP_RATES.notes) && XP_RATES.notes.some((n) => /tidak terdokumentasi/i.test(n)),
    'notes must say upgrade XP is undocumented');
  // Every leaf is either a finite number or an explicit null (a guess would be a number without a source).
  const leaves = [];
  const walk = (obj) => {
    for (const v of Object.values(obj)) {
      if (v && typeof v === 'object') walk(v);
      else leaves.push(v);
    }
  };
  walk({ buildings: XP_RATES.buildings, heroes: XP_RATES.heroes, achievements: XP_RATES.achievements });
  assert.ok(leaves.length > 0, 'rate groups must not be empty');
  for (const v of leaves) assert.ok(v === null || Number.isFinite(v), `rate must be a number or null, got ${v}`);
  assert.ok(leaves.some((v) => v === null), 'undocumented rates stay null instead of invented numbers');
});
