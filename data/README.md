# data/

Static JSON snapshots committed by `scripts/fetch_player.py` (and the
`.github/workflows/update_player.yml` workflow every 3 hours). No backend.

## player.json

Latest snapshot of CoC player VEYx99N (`#9090VYJLJ`), trimmed from the worker
response at `https://ninety9n-live.m-fatihyumna20.workers.dev/api/player/%239090VYJLJ`.

```jsonc
{
  "fetchedAt": "2026-12-28T21:17:23Z",   // ISO-8601 UTC, changes every run
  "source": "<url fetched>",
  "player": {
    "tag": "#9090VYJLJ",
    "name": "VEYx99N",
    "townHallLevel": 17,
    "expLevel": 309,                      // game XP level (site target: 400)
    "trophies": 494,
    "bestTrophies": 4810,
    "warStars": 737,
    "attackWins": 0,
    "defenseWins": 0,
    "builderHallLevel": 10,
    "builderBaseTrophies": 0,
    "bestBuilderBaseTrophies": 0,
    "role": "member",
    "warPreference": "in",
    "donations": 204281,
    "donationsReceived": 0,
    "clanCapitalContributions": 1260685,
    "clan": {"tag": "#2J0YP2LQL", "name": "99N", "clanLevel": 5,
             "badgeUrls": {"small": "...", "medium": "...", "large": "..."}},
    "leagueTier": {"id": 105000030, "name": "Dragon League 30",
                   "iconUrls": {"small": "...", "large": "..."}},
    "builderBaseLeague": {"name": "Iron League III"},
    "labels": [{"id": 0, "name": "...", "iconUrls": {"small": "...", "medium": "..."}}],
    "heroes": [{"name": "Barbarian King", "level": 100, "maxLevel": 115,
                "equipment": [{"name": "...", "level": 30, "maxLevel": 33, "village": "home"}]}],
    "troops": [{"name": "Barbarian", "level": 12, "maxLevel": 14, "village": "home"}],
    "spells": [{"name": "Lightning Spell", "level": 12, "maxLevel": 14, "village": "home"}],
    "achievements": [{"name": "Bigger Coffers", "stars": 3, "value": 18, "target": 10, "village": "home"}],
    "playerHouse": {"elements": [{"type": "ground", "id": 82000164}]}
  }
}
```

Notes:
- `troops[*].superTroopIsActive` is present only when `true` (omitted otherwise).
- Raw `heroEquipment`, `currentLeagueGroupTag`, `currentLeagueSeasonId`,
  `previousLeague*`, achievement `info`/`completionInfo` are dropped as unused.
- Keys are emitted in a fixed order so repeated runs diff cleanly.

## player_history.json

Daily time series, one entry per UTC date, sorted ascending by `date`.

```jsonc
{
  "version": 1,
  "entries": [
    {"date": "2026-12-28", "fetchedAt": "2026-12-28T21:17:23Z",
     "expLevel": 309, "trophies": 494, "bestTrophies": 4810, "warStars": 737,
     "donations": 204281, "donationsReceived": 0, "clanCapitalContributions": 1260685}
  ]
}
```

Re-running on the same UTC day replaces that day's entry only if one of the
tracked numeric fields changed. If nothing changed the existing bytes (and
`fetchedAt`) are kept untouched, so the workflow only commits on real changes.

## Fetching / testing

```bash
python3 scripts/fetch_player.py              # fetch + write both files
python3 scripts/fetch_player.py --dry-run    # print, write nothing
python3 scripts/fetch_player.py --url URL --data-dir PATH --quiet
python3 scripts/test_fetch_player.py         # offline unittest suite
```

Env `PLAYER_API_URL` overrides the default worker URL. The worker sends no
CORS header, so the browser cannot fetch it; the GitHub Action fetches
server-side and commits these files.
