# 99N XP — VEYx99N

Single-player Clash of Clans **XP tracker** for **VEYx99N (#9090VYJLJ)** — leader of 99N (#2J0YP2LQL), Town Hall 18, level **309**, goal level **400** in 30 days.

Static site (GitHub Pages), no backend, no build step. Visual language mirrors the [99N clan dashboard](https://fthyll.github.io/99N/): War Room palette (night/day), Clash font, wood topbar + tab row, parchment panels, gold accents.

Live: https://fthyll.github.io/99N-XP/

## What it does

| Tab | Isi |
|---|---|
| Ikhtisar | Hero level + progress ke level berikutnya, stat tiles (sisa XP, kuota harian, rata-rata/hari, delta vs rencana, proyeksi level saat deadline, ETA), panel "Hari ini" (input XP cepat), Snapshot Live (API), Grafik Pace (rencana vs aktual, Chart.js) |
| Log XP | Tambah/edit/hapus XP per tanggal, undo, export/import JSON |
| Target Level | To-do 92 level (309 → 400) dengan checkbox, item aktif ditandai `.now`, XP per level |
| Sumber XP | Kalkulator donasi (troop 1 XP/housing, spell 5 XP/housing, siege 30/mesin), persentase kuota harian, rujukan sumber XP |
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

The worker sends no `Access-Control-Allow-Origin`, so the browser cannot call it directly; the workflow commits snapshots server-side. XP progress per level is **not** exposed by the Clash of Clans API — the tracker stores the daily XP log in `localStorage` (key `vey99n-xp-v1`) with export/import backup. Live `expLevel` can be synced into the tracker with one click.

## Local

```bash
python3 -m http.server 8765   # http://127.0.0.1:8765/index.html
node --test js/xp.test.mjs js/app-static.test.mjs
python3 scripts/test_fetch_player.py
python3 scripts/fetch_player.py           # refresh data/player.json + history
```

## Layout

```
index.html                 shell (topbar, tabs, 5 sections)
css/style.css              99N style + XP tracker components
js/xp.js                   formulas, pace, projection, state reducer (pure)
js/app.js / store.js       UI + localStorage state
js/charts.js               Chart.js pace chart
js/theme.js toast.js freshness.js   helpers from 99N
data/player.json player_history.json
scripts/fetch_player.py    snapshot fetcher (stdlib only)
.github/workflows/update_player.yml
DESIGN.md                  markup/design contract extracted from 99N
assets/                    Clash font, XP badge, clan badge, item icons, Chart.js
```

Formulas: [Clash of Clans Wiki: Experience](https://clashofclans.fandom.com/wiki/Experience). Live data: `https://ninety9n-live.m-fatihyumna20.workers.dev/api/player/%239090VYJLJ`.
