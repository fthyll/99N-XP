# 99N-XP — design & markup contract

Implementation contract for `index.html` + `js/app.js` of the 99N-XP single-player
XP tracker (VEYx99N `#9090VYJLJ`). Everything here mirrors the reference 99N
dashboard (`/Users/vey-6/Projects/99N-ref`): Clash font, "War Room" palette
tokens, night/day themes, wood-shell topbar (brand row + sticky tab row),
parchment cards, gold accents, rounded plates, toast.

Owned by this repo already: `css/style.css` (reference CSS verbatim + a
`/* ===== XP TRACKER COMPONENTS ===== */` section at the end) and `assets/**`.
Do **not** edit `css/style.css` tokens; only the XP block is new.

---

## 1. `<head>` boilerplate (copy verbatim)

```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>99N XP — VEYx99N</title>
    <meta name="description" content="Single-player Clash of Clans XP tracker for VEYx99N (#9090VYJLJ).">
    <link rel="icon" type="image/webp" href="assets/Town_Hall18.webp">

    <!-- Theme before first paint: explicit choice wins over system default.
         localStorage key: 'coc-theme', values 'day' | 'night'. -->
    <script>
    (function () {
        var s = localStorage.getItem('coc-theme');
        document.documentElement.dataset.theme =
            (s === 'day' || s === 'night') ? s
            : (matchMedia('(prefers-color-scheme: light)').matches ? 'day' : 'night');
    })();
    </script>
    <script src="https://cdn.tailwindcss.com"></script>
    <script>
    tailwind.config = {
        theme: { extend: {
            colors: {
                white: 'rgb(var(--t-white) / <alpha-value>)',
                gold: {
                    DEFAULT: 'rgb(var(--gold) / <alpha-value>)',
                    bright: 'rgb(var(--gold-bright) / <alpha-value>)',
                    deep: 'rgb(var(--gold-deep) / <alpha-value>)',
                },
                gray: {
                    300: 'rgb(var(--g300) / <alpha-value>)',
                    400: 'rgb(var(--g400) / <alpha-value>)',
                    500: 'rgb(var(--g500) / <alpha-value>)',
                    600: 'rgb(var(--g600) / <alpha-value>)',
                    700: 'rgb(var(--g700) / <alpha-value>)',
                    800: 'rgb(var(--g800) / <alpha-value>)',
                    900: 'rgb(var(--g900) / <alpha-value>)',
                },
                inset: 'rgb(var(--s-inset))',
                card: 'rgb(var(--s-card))',
                raise: 'rgb(var(--s-hover))',
            },
            fontFamily: {
                sans: ['Clash', 'system-ui', 'sans-serif'],
                body: ['Clash', 'system-ui', 'sans-serif'],
                display: ['Clash', 'system-ui', 'sans-serif'],
            },
        } }
    };
    </script>

    <!-- Custom styles LAST; flatpickr only if a date picker is used -->
    <link rel="stylesheet" href="css/style.css">
</head>
```

Notes:
- Theme flips via `<html data-theme="night|day">`; no `dark:` Tailwind variants.
  `--t-white` is ink on parchment in day mode — never hardcode `text-white`
  expecting white.
- `js/theme.js` (reference, **not copied**): exports `osTheme(stored, prefersLight)`,
  `readTheme()`, `saveTheme(v)`. Contract: storage key `coc-theme`, values
  `'day'`/`'night'`; storage access wrapped in try/catch; OS `matchMedia`
  change only applies when no stored choice. The `#themeToggle` click handler
  lives in `js/app.js`: reads `document.documentElement.dataset.theme`, flips
  `'day' <-> 'night'`, sets `dataset.theme`, calls `saveTheme(next)`, then
  re-renders charts if any.

## 2. Stylesheet / script order

```html
<link rel="stylesheet" href="css/style.css">          <!-- required, last in <head> -->
...
<script src="assets/vendor/chart.umd.min.js"></script> <!-- only if charts are drawn -->
<!-- Only if a date input is used, BEFORE css/style.css: -->
<link rel="stylesheet" href="assets/vendor/flatpickr.min.css">
<link rel="stylesheet" href="assets/vendor/flatpickr-dark.css">
<script src="assets/vendor/flatpickr.min.js"></script>
...
<div id="toastHost" class="toast-host" role="status" aria-live="polite" aria-label="Notifications"></div>
<script type="module" src="js/app.js"></script>        <!-- last, before </body> -->
```

- `assets/vendor/chart.umd.min.js` defines `window.Chart` (Chart.js UMD). Chart
  colours should be read from the computed CSS vars (`--gold`, `--g300`…,
  `--accent-gold`, `--accent-green`, `--danger`, `--border-color`), same as
  `99N-ref/js/charts.js`; re-render on `#themeToggle`.
- flatpickr CSS is theme-neutralised by `css/style.css` (`.flatpickr-calendar`,
  `.flatpickr-day.selected` rules) — the dark skin only supplies layout/dropdown.
- `js/theme.js`, `js/toast.js`, `js/refresh.js`, `js/freshness.js` were **not**
  copied (this task copies CSS + assets only). Either copy them from
  `99N-ref/js/` or reimplement to the contract in §3.4.

## 3. Page shell

### 3.1 Skeleton (copy this)

```html
<body>
<div class="app-shell">
  <div class="main-col">
    <header class="topbar">
      <div class="topbar-row">
        <div class="brand">
          <span class="brand-mark"><img id="clanBadge" class="brand-badge" alt="Clan badge" src="assets/clan/badge.webp"></span>
          <div class="brand-text">
            <h1 id="pageTitle" class="brand-title">VEYx99N</h1>
            <p class="brand-sub">XP Tracker</p>
          </div>
        </div>
        <div class="topbar-title sr-only">
          <p class="crumb"><span id="crumbClan">99N</span><span aria-hidden="true"> / </span><span class="crumb-page">XP</span></p>
          <p id="viewTitle" class="view-title">Overview</p>
        </div>
        <div class="topbar-actions">
          <div id="freshness" class="freshness" role="status" aria-live="polite" title="Last saved entry">
            <span class="fresh-dot"></span>
            <span class="fresh-text">
              <span class="fresh-label">Loading…</span>
              <span class="fresh-sub"></span>
            </span>
          </div>
          <button type="button" onclick="window.syncData()" class="sync-btn topbar-sync" title="Reload data" aria-label="Reload data">
            <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
          </button>
          <button id="themeToggle" class="theme-toggle" aria-label="Switch day/night theme" title="Toggle day / night">
            <svg class="icon-moon w-4 h-4" aria-hidden="true" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/></svg>
            <svg class="icon-sun w-4 h-4" aria-hidden="true" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path stroke-linecap="round" d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
            <span class="theme-toggle-label">Theme</span>
          </button>
        </div>
      </div>
      <nav class="nav" aria-label="Tracker sections">
        <button id="tab-overview" class="tab-btn active" aria-controls="section-overview" aria-current="page">Overview</button>
        <button id="tab-log" class="tab-btn" aria-controls="section-log">XP Log</button>
        <button id="tab-todo" class="tab-btn" aria-controls="section-todo">Goals</button>
        <button id="tab-settings" class="tab-btn" aria-controls="section-settings">Settings</button>
      </nav>
    </header>

    <main class="content">
      <div class="w-full">
        <section id="section-overview">
          <div class="stack">
            <!-- XP hero, stats, todo, log — see §4 -->
          </div>
        </section>
        <section id="section-log" class="hidden-section">…</section>
        <section id="section-todo" class="hidden-section">…</section>
        <section id="section-settings" class="hidden-section">…</section>
      </div>
    </main>
  </div>
</div>

<div id="toastHost" class="toast-host" role="status" aria-live="polite" aria-label="Notifications"></div>
<script type="module" src="js/app.js"></script>
</body>
```

Shell rules that matter:
- `.topbar` is `position: sticky; top: calc(-1 * var(--brand-h))` — the brand row
  scrolls away, the `.nav` tab row sticks. Sticky table `<th>` use
  `top: var(--topbar-h)` (tabs height; 64px desktop / 58px ≤639px).
- `.topbar` re-scopes content tokens to light-on-wood and sets `--wood-shell`
  (`--wood-tex` = `assets/fankit/material/material-wood.webp`). Don't add
  background colours to children.
- The nav draws a cream `.topbar::after` band aligned to the content column;
  section panels line up with it.
- `.brand-badge:not([src])` hides an empty badge img; set `src` from
  `assets/clan/badge.webp` (or badge-large.webp for profile).
- The `.topbar-title.sr-only` block is read by screen readers; `#viewTitle`
  text is overwritten by `markActiveTab()` from the clicked tab label.
- Tab `id="tab-X"` ↔ section `id="section-X"`; `aria-controls="section-X"`.
  `switchView('X')` (reference `js/app.js`): adds `.hidden-section` to every
  `[id^="section-"]`, removes it on `#section-X`, toggles `.active` +
  `aria-current="page"` on `#tab-X` only, sets `#viewTitle`, updates the hash
  via `setHash('X')`. `.hidden-section { display: none !important; }`.
- `#themeToggle`: `.icon-sun` hidden in night, `.icon-moon` hidden in day (CSS
  rules keyed off `html[data-theme]`). No JS needed for the icon.
- Sync button: class `sync-btn` + `topbar-sync`, inline `onclick="window.syncData()"`.
  JS contract: `window.syncData()` must exist; .syncing` on the button spins its
  SVG (`@keyframes spin`). Toast feedback uses `createToaster` from `js/toast.js`
  on `#toastHost` (`.toast-host` — already styled; **no** `.xp-toast-host` class
  exists or is needed).

### 3.2 Class catalogue

| Purpose | Markup |
|---|---|
| Shell | `<div class="app-shell"><div class="main-col">` |
| Topbar | `<header class="topbar"><div class="topbar-row">…</div><nav class="nav">…</nav></header>` |
| Brand | `.brand` > `.brand-mark` > `img.brand-badge` + `.brand-text` > `h1.brand-title` + `p.brand-sub` |
| Tabs | `button.tab-btn#tab-X[aria-controls=section-X]` (+ `.active`, `aria-current="page"`) |
| Content | `<main class="content"><div class="w-full">` |
| Section stack | `<section id="section-X" class="stack">` (`.stack > * + *` = 18/24px gap) |
| Card / panel | `<div class="panel p-3 md:p-6">` (parchment, 3px `--rim` border, `--shadow-md`); inner recessed blocks `.bg-inset` / `.bg-card` (both get `--r-md`) |
| Section header | `<div class="panel-head"><h2>Title</h2>…</div>` (`h2` gold via `--gold-text`); `.gold` on headings in `.content` |
| Stat tiles (reference) | `.kpi-grid` > `.kpi` > `.kpi-label` + `.kpi-value` + `.kpi-sub` (+ `.kpi-icon`), `.kpi-bars`; or `.warraid-stat` > `span/small/strong`. For XP stats use `.xp-stats/.xp-stat` (§4) |
| Tables (reference) | `.profile-table-wrap` > `table.profile-table` (`th`, `td`, `.num`); `.member-table` is display:none mobile-first — use `.xp-log` for the new log |
| Primary button | `.xp-btn-primary` (§4) |
| Ghost / secondary button | `.btn-reset` (uppercase 11px plaque; 44px on ≤1023px), `.member-profile-trigger` (green, 44px), `.xp-btn-ghost` alias = `.btn-reset` (not defined; use `.btn-reset`) |
| Chips | `.xp-chip.ok / .warn / .bad` (§4), neutral `.xp-chip`; `.role-chip` is member-only |
| Toast / status | `#toastHost.toast-host` > `.toast[data-tone="info|good|error"]` > `.toast-text`, `.toast-action`, `.toast-close` |
| Freshness | `#freshness.freshness[data-state="live|stale"]` > `.fresh-dot`, `.fresh-text` > `.fresh-label`, `.fresh-sub` |
| Empty state | `<div class="empty-state"><strong>Title</strong><p>Text</p><button class="btn-reset">Retry</button></div>` |
| Loading skeleton | `<div data-skeleton aria-busy="true">` containing `.sk.sk-title`, `.sk-grid` > `.sk.sk-card`, `.sk.sk-line` (`.sk-short`) |
| Inputs | `input.control-base`, `select.control-base`, `textarea.control-base`; labels in `.member-explorer-controls label` style or `.xp-form label` |
| Utility colour classes | `.t-ink .t-soft .t-mute .t-dim`, `.b-line .b-edge`, `.gold`, `.hidden-section`, `.sr-only`, `.ui-icon`, `.th-icon` |
| Dialog | `<dialog id="playerProfileDialog">` is reference-specific; generic dialog styling comes from `.panel` |
| Reduced motion / print | handled globally in `css/style.css` |

### 3.3 Toast DOM contract (`js/toast.js`)

```html
<div id="toastHost" class="toast-host" role="status" aria-live="polite" aria-label="Notifications"></div>
```
`createToaster(host, { duration = 4000 })` → `{ show({ text, tone, action }), dismiss(el) }`.
- `tone`: `'info'` (default, gold left bar), `'good'` (green), `'error'` (red).
- Each toast: `div.toast[data-tone]`, `role="alert"` for errors else `"status"`,
  children `p.toast-text`, optional `button.toast-action`, `button.toast-close`.
- All strings via `textContent` (never `innerHTML`). Max 3 visible; non-error
  toasts auto-dismiss after 4000ms, paused on hover/focus; errors persist.
- Reference helper `refreshToast(outcome, failed)` returns `{ tone, text, retry? }`.

### 3.4 Freshness chip contract (`js/freshness.js`)

- `#freshness[data-state]`: `live` (green dot/label) or `stale` (amber). CSS
  colours the dot/label; JS sets `data-state`, `.fresh-label` text and
  `.fresh-sub` text; `.fresh-sub:empty { display: none; }`.
- Under 380px `.fresh-text` is hidden and the chip stays a 44px dot target.

### 3.5 Theme contract

- `localStorage['coc-theme']` ∈ `{'day','night'}`; absent = follow
  `prefers-color-scheme` (light→day, else night).
- Boot script (§1) sets `document.documentElement.dataset.theme` pre-paint.
- `#themeToggle` click flips + persists; re-render any Chart.js instances.
- `matchMedia('(prefers-color-scheme: light)')` change event re-applies system
  theme only when storage has no explicit value.

---

## 4. XP component classes (appended to `css/style.css`)

All built on existing tokens; night/day both work. Single column under 768px,
44px tap targets on phones, reduced-motion respected. Prefix everything `xp-`.

### 4.1 `.xp-hero` — player/level hero card
Top of Overview, inside a `.panel`.
```html
<div class="panel">
  <div class="xp-hero">
    <div class="xp-hero-badge">
      <img src="assets/xp/xp-badge.webp" alt="" width="168" height="168">
      <span class="xp-hero-level">152</span>
    </div>
    <div class="xp-hero-info">
      <h2 class="xp-hero-name">VEYx99N</h2>
      <p class="xp-hero-tag">#9090VYJLJ · Town Hall 18</p>
      <div class="xp-hero-meta">
        <span class="xp-chip ok">Active</span>
        <span class="xp-chip">Season 12</span>
      </div>
    </div>
    <div class="xp-hero-bar-row">
      <div class="xp-bar" role="progressbar" aria-valuenow="62" aria-valuemin="0" aria-valuemax="100" aria-label="XP to next level">
        <span class="xp-bar-fill" style="--pct:62%"></span>
      </div>
      <div class="xp-bar-legend"><span>Level 152</span><span>62% to 153</span></div>
    </div>
  </div>
</div>
```
`.xp-hero` grid areas: `"badge info" "bar bar"`; ≤767px collapses to one column
`"badge" "info" "bar"`. Badge image is `assets/xp/xp-badge.webp`; the level
number is HTML (`.xp-hero-level`, white with heavy `--rim` stroke like the
reference `.pp-xp`).

### 4.2 `.xp-bar` — progress bar (`.gold` default, `.green` variant)
```html
<div class="xp-bar"><span class="xp-bar-fill" style="--pct:40%"></span></div>
<div class="xp-bar green"><span class="xp-bar-fill" style="--pct:80%"></span></div>
```
Track = `--bg-secondary` + 2px `--rim`; fill width from `--pct`. `.gold`
(default) uses `--accent-gold-lit → --accent-gold → --gold-deep`; `.green`
uses `--accent-green → --accent-green-deep`. `.xp-bar-legend` = flex row of
11px labels.

### 4.3 `.xp-stats` / `.xp-stat` — stat tiles
1 column <768px, 3 columns ≥768px.
```html
<dl class="xp-stats">
  <div class="xp-stat">
    <dt class="xp-stat-label">Total XP</dt>
    <dd class="xp-stat-value">1,482,300</dd>
    <dd class="xp-stat-sub">Since tracking start</dd>
  </div>
  <div class="xp-stat">…</div>
  <div class="xp-stat">…</div>
</dl>
```
(Works with `div` too; `.xp-stat-label` is the 10px uppercase label,
`.xp-stat-value` clamp(20–28px) tabular value, `.xp-stat-sub` 11px note.)

### 4.4 `.xp-todo` — checkable goal rows
```html
<ul class="xp-todo">
  <li class="xp-todo-item now">
    <label class="xp-todo-label">
      <input type="checkbox" aria-label="Mark done: 2 builder-base attacks">
      <span class="xp-todo-text">2 Builder Base attacks</span>
    </label>
    <span class="xp-todo-meta">+240 XP</span>
    <button type="button" class="xp-todo-del" aria-label="Delete goal">×</button>
  </li>
  <li class="xp-todo-item done">
    <label class="xp-todo-label">
      <input type="checkbox" checked aria-label="Mark done: Donate 20 troops">
      <span class="xp-todo-text">Donate 20 troops</span>
    </label>
    <span class="xp-todo-meta">+80 XP</span>
  </li>
</ul>
```
State classes live on `.xp-todo-item`: `.now` = current goal (gold rail +
gold border), `.done` = completed (struck-through text, dimmed). Toggling the
checkbox must also toggle `.done`. The label is the 44px hit target.

### 4.5 `.xp-log` — daily XP entries with inline edit/delete
```html
<div class="xp-log-wrap">
  <table class="xp-log">
    <caption class="sr-only">Daily XP log</caption>
    <thead>
      <tr>
        <th scope="col">Date</th>
        <th scope="col">Source</th>
        <th scope="col" class="num">XP</th>
        <th scope="col"><span class="sr-only">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      <tr data-id="2026-12-29-scout">
        <td>2026-12-29</td>
        <td>Scout attacks</td>
        <td class="num xp-log-xp">+120</td>
        <td>
          <div class="xp-log-actions">
            <button type="button" class="xp-log-btn" data-action="edit">Edit</button>
            <button type="button" class="xp-log-btn" data-action="delete">Delete</button>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
</div>
```
`tr.editing` highlights the row being edited; swap cells for
`input.control-base` in-place. `.xp-log-wrap` scrolls horizontally on phones
(table `min-width: 520px`). `.num` right-aligns + tabular figures;
`td.xp-log-xp` is bold gold. `.xp-log-btn` is a 44px ghost/icon button.

### 4.6 `.xp-chips` / `.xp-chip` — status pills
```html
<div class="xp-chips">
  <span class="xp-chip ok">On pace</span>
  <span class="xp-chip warn">Behind</span>
  <span class="xp-chip bad">Missed</span>
  <span class="xp-chip">Neutral</span>
</div>
```
`.ok` green tint, `.warn` amber tint, `.bad` red tint; neutral = card border.
Never rely on colour alone — include text.

### 4.7 `.xp-form` — calculator + settings rows
```html
<form class="xp-form" id="xpCalcForm">
  <div class="xp-form-row">
    <label>Current level
      <input class="control-base" type="number" name="level" min="1" max="500" inputmode="numeric" value="152">
    </label>
    <label>Current XP
      <input class="control-base" type="number" name="xp" min="0" inputmode="numeric" value="0">
    </label>
  </div>
  <p class="xp-form-hint">XP needed for the next level is looked up from the level table.</p>
  <div class="xp-form-actions">
    <button type="submit" class="xp-btn-primary">Calculate</button>
    <button type="reset" class="btn-reset">Reset</button>
  </div>
</form>
```
`label` stacks the 10px uppercase field name over `.control-base`
(width 100%, 44px ≤767px). `.xp-form-row` is one column <768px, two ≥768px.
`.xp-btn-primary` = gold embossed 44px button (`--on-accent` ink);
`.btn-reset` = ghost. `.xp-form-actions` wraps buttons. Optional `.xp-field`
can replace `label` (same styles). `.xp-btn-primary:disabled` dims.

### 4.8 Toast host
Reuse `.toast-host` / `#toastHost` from §3.3 — **no `.xp-toast-host` class**
(one is not missing; the reference toast CSS is already in `css/style.css`).

---

## 5. Copied assets (all under `assets/`)

| Path | Size | Purpose |
|---|---|---|
| `fonts/Clash-Regular.woff2`, `fonts/Clash-Bold.woff2` | 76K | `@font-face` 'Clash' (400–500 / 600–900) |
| `xp/xp-badge.webp` (+ README) | 12K | Blue starburst XP level badge (`xp-hero-badge`, `pp-xp`) |
| `ui/*.webp` (+ README) | 124K | Fan Kit UI icons: `war-stars`, `home-village-trophy`, `donated`, `clan-castle`, `defense`, `clock`, `search` (CSS search input uses `search.webp`), `bb-star`, `bb-star-neutral`, `builder-trophy`, `clan-war`, `sword`, `district` |
| `clan/badge.webp`, `clan/badge-large.webp`, `clan/label-*.webp` | 28K | Clan badge (`#clanBadge`) and name-plate labels |
| `labels/570000xx.webp` | 36K | In-game stat labels (TH/labels art) — optional |
| `house/*.webp` | 140K | House/hero art (optional decoration) |
| `coc/*.webp` | 1.2M | Troop/spell/hero item icons (used via `js/coc-assets.js` map) |
| `fankit/` (`hud/`, `league/`, `material/`, `raid/`, `resource/`, `shield/`, `manifest.json`, README) | 716K | Supercell Fan Kit art; `fankit/material/material-wood.webp` is `--wood-tex` (topbar wood shell), `material-rock.webp` spare |
| `league-tier/*.webp` (+ manifest, README) | 168K | League rank icons (optional for profile/league display) |
| `vendor/chart.umd.min.js` | 201K | Chart.js UMD (`window.Chart`) for XP trend charts |
| `vendor/flatpickr.min.js`, `flatpickr.min.css`, `flatpickr-dark.css` | 85K | Date picker (only if a date field is used) |
| `Town_Hall18.webp` | 84K | Favicon + TH18 fallback art |

Not copied (do not reference): `assets/loading/`, `clan-badges/`, `war-league/`,
`capital-hall/`, `builder-hall/`, `village/`, `Town_Hall1..17/19.webp`,
`data/`, `demo-images/`, `js/`, `scrapers/`, `scripts/`, `worker/`.

`js/coc-assets.js` and `js/ui-icons.js` were **not** copied (CSS/assets-only
task). If item icons are wanted, copy `99N-ref/js/coc-assets.js` (exports
`COC_ITEM_IMAGES` — keys are display names like `"Archer"`, values
`assets/coc/<slug>.webp`) and/or `99N-ref/js/ui-icons.js` (exports `UI_ICONS`,
`GAME_ICONS`, `uiIcon(name, size, cls)`); both map to the assets above.

`css/style.css` url() audit: `fonts/Clash-Regular.woff2`,
`fonts/Clash-Bold.woff2`, `fankit/material/material-wood.webp`,
`ui/search.webp` — all exist; the only other `url(...)` is the inline SVG
`#achv-gold` filter fragment. No reference had to be added or removed.

---

## 6. Things the child page must not do

- Don't edit the reference repo. Don't add `js/theme.js`/`toast.js`/`refresh.js`
  names without copying or reimplementing their contract in §3.
- Don't invent new colour literals; use `rgb(var(--token) / alpha)` tokens
  (the two reference exceptions already present: `#fff` on the XP badge number
  and the game-tab gradients).
- Don't use Tailwind `dark:` variants — tokens flip via `<html data-theme>`.
- Don't reuse `.member-*` markup or `#section-war` / `#section-raids` ids; the
  reference CSS scoped to those ids is inert here.
- Persist tracker data in `localStorage` under a new key (e.g.
  `'99n-xp-v1'`) — never reuse `'coc-theme'`.
