# 99N XP — VEYx99N

Single-player Clash of Clans **XP tracker** for **VEYx99N (#9090VYJLJ)** — leader of 99N (#2J0YP2LQL), Town Hall 18, level **312**, goal level **400** in 30 days.

Static site (GitHub Pages), no backend, no build step. Visual language mirrors the [99N clan dashboard](https://fthyll.github.io/99N/): War Room palette (night/day), Clash font, wood topbar + tab row, parchment panels, gold accents.

Live: **https://vey99n-xp.m-fatihyumna20.workers.dev/** (Cloudflare Worker — dinamis) · mirror statis: https://fthyll.github.io/99N-XP/

## What it does

| Tab | Isi |
|---|---|
| Ikhtisar | Hero level + progress ke level berikutnya, stat tiles (sisa XP, kuota harian, rata-rata/hari, delta vs rencana, proyeksi level saat deadline, ETA), panel "Hari ini" (input XP cepat), Snapshot Live (API), Sejarah 14 Hari |
| Log XP | Tambah/edit/hapus XP per tanggal, undo, export/import JSON |
| Target Level | Target per tanggal, kalender level bulanan dengan status per hari (Tercapai/Rencana/Tertinggal/Luar periode) + kartu detail saat tanggal diklik, level per hari mengikuti pace |
| Sumber XP | Kalkulator donasi (troop 1 XP/housing, spell 5 XP/housing, siege 30/mesin), persentase kuota harian, panel "Sisa XP di Game (estimasi)" dari `js/xp-rates.js`, rujukan sumber XP |
| Pengaturan | Target level, deadline, tanggal mulai, level awal, reset, backup, info sumber data |

XP math uses the Clash of Clans Fandom *Experience* piecewise formulas (`js/xp.js`):

- next level: `30` (L1) · `50×(L−1)` (2–200) · `500×(L−200)+9.500` (201–299) · `1.000×(L−300)+60.000` (L≥300)
- total to level L: `0` · `(L−1)(L−2)×25+30` · `250(L−200)²+9.250(L−200)+985.530` · `500(L−300)²+59.500(L−300)+4.410.530`

## Data flow

```
worker API (/api/player/#9090VYJLJ)
   └─ GitHub Actions (cron ⏱ 15 */3 * * *) → scripts/fetch_player.py
        ├─ data/player.json          latest snapshot (level, trophies, donations, heroes, …)
        └─ data/player_history.json  one entry per day (expLevel, trophies, warStars, …)
```

XP progress per level is **not** exposed by the Clash of Clans API — the tracker keeps the daily XP log in `localStorage` (key `vey99n-xp-v1`) with export/import backup. Live `expLevel` advances the tracker milestone automatically whenever it is ahead of the local level (no button; ignored while above `target`).

UI notes:

- **Kalender detail**: tiap hari punya status (Tercapai / Rencana / Tertinggal / Luar periode) — hari lampau dibandingkan dengan level hasil replay log, hari ini dengan kuota, hari depan dengan pace. Klik tanggal membuka `#calPop`: level rencana, XP tercatat (dengan porsi donasi), XP per level, kumulatif rencana, dan tombol "Isi ke Target per tanggal".
- **Sumber XP dipisah**: XP donasi dari kalkulator manual tersimpan per hari di `state.donationLog`, sisanya XP log lainnya di `state.log` — angka "Hari ini" dan grafik donasi jadi satu sumber, bukan dua salinan.
- **Estimasi sisa XP di game**: `js/xp-rates.js` hanya berisi rate yang benar-benar terdokumentasi (donasi: troop 1, spell 5, siege 30). Rate upgrade bangunan/hero/achievement masih `null` → panel menampilkan "Data XP upgrade belum tersedia", bukan angka tebakan.
- **Tanggal WIB**: semua tanggal di UI (termasuk judul popover kalender dan kumulatif pace) dibaca sebagai tanggal kalender WIB (Asia/Jakarta), bukan UTC.

## Dynamic deploy (Cloudflare Worker `vey99n-xp`)

`worker/` serves the static site **and** the API from one origin:

| Endpoint | What |
|---|---|
| `GET /` | the static XP tracker (Workers Static Assets, repo root; `.assetsignore` hides scripts/tests/worker) |
| `GET /api/player` | 302 → `https://ninety9n-live.m-fatihyumna20.workers.dev/api/player/%239090VYJLJ` (browser follows; that worker allows this site's origins via CORS). Worker-to-worker fetch is blocked by Cloudflare (error 1042), hence the redirect |
| `GET /api/xp-state` | `{ state, rev, updatedAt }` from D1 `vey99n-xp-state` (table `xp_state`, one row `vey99n`); response headers `ETag: "<rev>"` + `X-Rev: <rev>` |
| `PUT /api/xp-state` | upsert state — needs `Authorization: Bearer <XP_TOKEN>` (worker secret). Optional `If-Match: <rev>` (bare rev, quoted ETag or `W/"<rev>"`): stale rev → `409` with the fresh `{ state, rev, updatedAt }` plus `ETag` / `X-Rev` headers (send `If-Match: *` or omit to force). The upsert re-checks the expected rev atomically (`ON CONFLICT … WHERE rev = ?`), so a concurrent writer yields `409` instead of a silent overwrite. Previous revisions archived in `xp_state_history` (migration `0002`), last 50 kept |
| `GET /api/xp-state/history` | `{ revisions: [{ id, rev, updated_at }] }`, newest first; `?limit=` default 20, max 50 (no state payload) |
| `GET /api/health` | `{ ok, worker, db }` |

Frontend: on load it fetches the live player via `/api/player` (fallback `data/player.json`) and re-polls it every 60 seconds while the tab is visible (plus a debounced refresh on window focus). Cloud sync works out of the box with the built-in public sync token (`DEFAULT_CLOUD_TOKEN` in `js/app.js`; rotate with `wrangler secret put XP_TOKEN`), and a different token can be saved in Pengaturan (`localStorage` key `vey99n-xp-token`). Every change is pushed to D1 (debounced, `If-Match: <rev>`) and a fresh device pulls the newer state on load; a pending push is retried on the `online` event and a best-effort keepalive PUT runs on unload. Without a token everything still works locally.

CI (`.github/workflows/ci.yml`) runs the node + python tests on every push/PR; on `main`, the gated `worker` job reuses `deploy_worker.yml` to apply D1 migrations (`0001`, `0002`) and deploy the worker automatically. `deploy_worker.yml` can also be run by hand (`workflow_dispatch`, `main` only) and needs the repo secret `CLOUDFLARE_API_TOKEN` (Settings → Secrets and variables → Actions); without it the job fails at its first step with an explicit error.

Manual deploy (from `worker/`):

```bash
node <wrangler> d1 migrations apply vey99n-xp-state --remote --config ./wrangler.toml
printf '%s' "$XP_TOKEN" | node <wrangler> secret put XP_TOKEN --config ./wrangler.toml
node <wrangler> deploy --config ./wrangler.toml
```

Static fallback: GitHub Pages (push to `main` → `pages.yml`).

## Local

```bash
python3 -m http.server 8765   # http://127.0.0.1:8765/index.html
node --test js/xp.test.mjs js/app-static.test.mjs
node --test worker/test/api.test.mjs        # worker API (fake D1, no network)
python3 scripts/test_fetch_player.py
python3 scripts/fetch_player.py           # refresh data/player.json + history
```

## Layout

```
index.html                 shell (topbar, tabs, 5 sections)
css/style.css              99N style + XP tracker components
js/xp.js                   formulas, pace, projection, state reducer (pure)
js/app.js / store.js       UI + localStorage state
js/charts.js               Chart.js helpers (donation bar chart, date formatting)
js/theme.js toast.js freshness.js   helpers from 99N
worker/                     Cloudflare Worker: assets + /api/player (302) + /api/xp-state + /api/xp-state/history (D1)
data/player.json player_history.json
scripts/fetch_player.py    snapshot fetcher (stdlib only)
.github/workflows/update_player.yml  cron snapshot; ci.yml + deploy_worker.yml worker tests/deploy; pages.yml GitHub Pages
DESIGN.md                  markup/design contract extracted from 99N
assets/                    Clash font, XP badge, clan badge, item icons, Chart.js
```

## Limitations & known gaps (frontend)

- The hero progress bar shows XP logged into the tracker (the CoC API does not expose XP), so it stays at 0% until XP is logged or synced from D1; the legend shows `Level L → L+1 · N%`.
- Donation rule: every +72 live-API donations adds 80 XP to today's log (confirmed by in-game screenshots). A small backwards read is ignored as stale; a large drop (<= 50% of cursor) is treated as a season reset and re-baselined with an explicit `cursorReset` envelope. The manual donation calculator (`1 XP/housing` troops, `5 XP/housing` spells, `30 XP/siege`) still records extra donation XP explicitly.
- Live `expLevel` only advances milestones up to `target`; a live level above the target is ignored until the target is raised in Pengaturan.
- When the live API is unreachable, the Snapshot card falls back to `data/player.json` (cron every 3 hours) and is labelled `Snapshot cadangan (cron 3 jam)`.
- Cloud push is conflict-aware (`If-Match: <rev>`); a `409` shows `Versi lain yang lebih baru di awan` + `Tarik ulang`. The keepalive PUT on unload is best-effort and skipped while a conflict is unresolved.
- `data/player_history.json` (cron every 3 hours) shows at most the 14 newest days; days without a cron run are missing.
- No service worker / offline cache: the page needs network for the live API, the fallback snapshot, and cloud sync.

Formulas: [Clash of Clans Wiki: Experience](https://clashofclans.fandom.com/wiki/Experience). Live data: `https://ninety9n-live.m-fatihyumna20.workers.dev/api/player/%239090VYJLJ`.
