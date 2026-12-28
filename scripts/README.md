# scripts/

- `fetch_player.py` — fetches the worker player API and writes `data/player.json`
  plus one-entry-per-day `data/player_history.json` atomically. Schema and CLI
  documented at the top of the file and in `data/README.md`.
- `test_fetch_player.py` — stdlib unittest, no network; monkeypatches
  `fetch_player.urlopen` with fixtures. Run: `python3 scripts/test_fetch_player.py`.

Lazy options: `--dry-run` prints output without touching files; history writes
are skipped when bytes are unchanged so the Action commits only on real change.
