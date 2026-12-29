#!/usr/bin/env python3
"""Fetch the 99N player snapshot for VEYx99N and maintain a daily history.

Stdlib only. Fetches the public worker API server-side (the worker sends no
CORS header, so the browser cannot call it) and commits trimmed JSON into
data/ so GitHub Pages can serve it.

Output: data/player.json
{
  "fetchedAt": "ISO-8601 UTC, e.g. 2026-12-29T04:20:00Z",
  "source": "<url fetched>",
  "player": {
    "tag": "#9090VYJLJ",
    "name": "VEYx99N",
    "townHallLevel": int,
    "expLevel": int,
    "trophies": int,
    "bestTrophies": int,
    "warStars": int,
    "attackWins": int,
    "defenseWins": int,
    "builderHallLevel": int,
    "builderBaseTrophies": int,
    "bestBuilderBaseTrophies": int,
    "role": str,
    "warPreference": str,
    "donations": int,
    "donationsReceived": int,
    "clanCapitalContributions": int,
    "clan": {"tag": str, "name": str, "clanLevel": int, "badgeUrls": {small, medium, large}},
    "leagueTier": {"id": int, "name": str, "iconUrls": {small, large}},
    "builderBaseLeague": {"name": str},
    "labels": [{"id": int, "name": str, "iconUrls": {...}}],
    "heroes": [{"name": str, "level": int, "maxLevel": int,
                "equipment": [{"name": str, "level": int, "maxLevel": int, "village": str}]}],
    "troops": [{"name": str, "level": int, "maxLevel": int, "village": str,
                "superTroopIsActive": bool (only present when true)}],
    "spells": [{"name": str, "level": int, "maxLevel": int, "village": str}],
    "achievements": [{"name": str, "stars": int, "value": int, "target": int, "village": str}],
    "playerHouse": {"elements": [{"type": str, "id": int}]}
  }
}

Output: data/player_history.json
{
  "version": 1,
  "entries": [
    {"date": "YYYY-MM-DD", "fetchedAt": ISO,
     "expLevel": int, "trophies": int, "bestTrophies": int, "warStars": int,
     "donations": int, "donationsReceived": int, "clanCapitalContributions": int}
  ]
}
One entry per calendar date (UTC), sorted ascending. Re-running on the same
day replaces that day's entry only when a tracked value changed; otherwise the
entry is left byte-identical so git sees no diff.

CLI: python3 scripts/fetch_player.py [--url URL] [--data-dir DIR] [--dry-run] [--quiet]
"""
import argparse
import http.client
import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_URL = 'https://ninety9n-live.m-fatihyumna20.workers.dev/api/player/%239090VYJLJ'
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATA_DIR = ROOT / 'data'
USER_AGENT = '99N-XP-fetcher/1.0 (+https://github.com/fthyll)'
TIMEOUT = 20
RETRIES = 3
RETRYABLE_STATUS = {429, 500, 502, 503, 504}
HISTORY_FIELDS = (
    'expLevel', 'trophies', 'bestTrophies', 'warStars',
    'donations', 'donationsReceived', 'clanCapitalContributions',
)

# Module-level so tests can monkeypatch it.
urlopen = urllib.request.urlopen


class FetchError(RuntimeError):
    pass


def utc_now_str():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z')


def fetch_json(url, timeout=TIMEOUT, retries=RETRIES, sleep=time.sleep, opener=None):
    """GET url and decode JSON. Retries 429/5xx and transport errors."""
    opener = opener or urlopen
    last = None
    for attempt in range(1, retries + 1):
        req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'application/json'})
        try:
            with opener(req, timeout=timeout) as resp:
                body = resp.read()
            try:
                data = json.loads(body.decode('utf-8'))
            except (ValueError, UnicodeDecodeError) as exc:
                raise FetchError(f'invalid JSON from {url}: {exc}') from exc
            if not isinstance(data, dict):
                raise FetchError(f'unexpected JSON payload from {url}: top-level {type(data).__name__}')
            return data
        except urllib.error.HTTPError as exc:
            last = f'HTTP {exc.code} {exc.reason}'
            if exc.code not in RETRYABLE_STATUS:
                raise FetchError(f'fetch failed for {url}: {last}') from exc
        except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
            last = f'{type(exc).__name__}: {getattr(exc, "reason", exc)}'
        if attempt < retries:
            sleep(attempt)
    raise FetchError(f'fetch failed for {url} after {retries} attempts: {last}')


def _pick(src, keys):
    if not isinstance(src, dict):
        return {}
    return {k: src[k] for k in keys if k in src}


def _icon_urls(d):
    if not isinstance(d, dict):
        return {}
    return dict(d) if d else {}


def normalize_player(raw):
    """Trim raw CoC player JSON to the fields the site uses."""
    if not isinstance(raw, dict) or not raw.get('tag') or not raw.get('name'):
        raise FetchError('upstream payload missing player tag/name')
    if 'expLevel' not in raw:
        raise FetchError('upstream payload missing expLevel')

    clan = raw.get('clan') or {}
    league = raw.get('leagueTier') or {}
    bb_league = raw.get('builderBaseLeague') or {}

    heroes = []
    for h in raw.get('heroes') or []:
        heroes.append({
            'name': h.get('name'),
            'level': h.get('level'),
            'maxLevel': h.get('maxLevel'),
            'equipment': [
                _pick(e, ('name', 'level', 'maxLevel', 'village'))
                for e in (h.get('equipment') or [])
            ],
        })

    troops = []
    for t in raw.get('troops') or []:
        item = _pick(t, ('name', 'level', 'maxLevel', 'village'))
        if t.get('superTroopIsActive'):
            item['superTroopIsActive'] = True
        troops.append(item)

    return {
        'tag': raw.get('tag'),
        'name': raw.get('name'),
        'townHallLevel': raw.get('townHallLevel'),
        'expLevel': raw.get('expLevel'),
        'trophies': raw.get('trophies'),
        'bestTrophies': raw.get('bestTrophies'),
        'warStars': raw.get('warStars'),
        'attackWins': raw.get('attackWins'),
        'defenseWins': raw.get('defenseWins'),
        'builderHallLevel': raw.get('builderHallLevel'),
        'builderBaseTrophies': raw.get('builderBaseTrophies'),
        'bestBuilderBaseTrophies': raw.get('bestBuilderBaseTrophies'),
        'role': raw.get('role'),
        'warPreference': raw.get('warPreference'),
        'donations': raw.get('donations'),
        'donationsReceived': raw.get('donationsReceived'),
        'clanCapitalContributions': raw.get('clanCapitalContributions'),
        'clan': {
            'tag': clan.get('tag'),
            'name': clan.get('name'),
            'clanLevel': clan.get('clanLevel'),
            'badgeUrls': _icon_urls(clan.get('badgeUrls')),
        },
        'leagueTier': {
            'id': league.get('id'),
            'name': league.get('name'),
            'iconUrls': _icon_urls(league.get('iconUrls')),
        },
        'builderBaseLeague': {'name': bb_league.get('name')},
        'labels': [
            {'id': l.get('id'), 'name': l.get('name'), 'iconUrls': _icon_urls(l.get('iconUrls'))}
            for l in (raw.get('labels') or [])
        ],
        'heroes': heroes,
        'troops': troops,
        'spells': [_pick(s, ('name', 'level', 'maxLevel', 'village')) for s in (raw.get('spells') or [])],
        'achievements': [
            _pick(a, ('name', 'stars', 'value', 'target', 'village'))
            for a in (raw.get('achievements') or [])
        ],
        'playerHouse': {
            'elements': [p for p in ((raw.get('playerHouse') or {}).get('elements') or []) if isinstance(p, dict)]
        },
    }


def build_snapshot(raw, url, fetched_at):
    return {
        'fetchedAt': fetched_at,
        'source': url,
        'player': normalize_player(raw),
    }


def update_history(snapshot, existing, fetched_at):
    """Insert/replace today's entry. Unchanged values leave the entry untouched.

    Returns (history_dict, changed_bool).
    """
    player = snapshot['player']
    date = fetched_at[:10]
    entry = {'date': date, 'fetchedAt': fetched_at}
    for field in HISTORY_FIELDS:
        entry[field] = player.get(field)

    entries = [e for e in ((existing or {}).get('entries') or []) if isinstance(e, dict) and e.get('date')]
    by_date = {e['date']: e for e in entries}
    prev = by_date.get(date)
    changed = False
    if prev is None:
        by_date[date] = entry
        changed = True
    elif any(prev.get(f) != entry[f] for f in HISTORY_FIELDS):
        by_date[date] = entry
        changed = True

    history = {
        'version': 1,
        'entries': [by_date[d] for d in sorted(by_date)],
    }
    return history, changed


def dump_json(obj):
    return json.dumps(obj, ensure_ascii=False, indent=2) + '\n'


def write_atomic(path, text):
    """Write text via temp file in the same dir + os.replace so readers never see a partial file."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=f'.{path.name}.', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        if os.name == 'posix':
            os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _load_history(path):
    if not path.exists():
        return {'version': 1, 'entries': []}
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (ValueError, OSError) as exc:
        raise FetchError(f'existing {path} is unreadable/corrupt: {exc}') from exc
    if not isinstance(data, dict) or not isinstance(data.get('entries'), list):
        raise FetchError(f'existing {path} has unexpected shape')
    return data


def run(url, data_dir, dry_run=False, quiet=False, now=None):
    """Fetch, build snapshot + history, write atomically. Returns exit code."""
    fetched_at = now or utc_now_str()
    raw = fetch_json(url)
    snapshot = build_snapshot(raw, url, fetched_at)

    data_dir = Path(data_dir)
    player_path = data_dir / 'player.json'
    history_path = data_dir / 'player_history.json'

    history_old_text = history_path.read_text(encoding='utf-8') if history_path.exists() else None
    existing = _load_history(history_path)
    history, history_changed = update_history(snapshot, existing, fetched_at)

    player_text = dump_json(snapshot)
    history_text = dump_json(history)
    # If values were unchanged keep the original history bytes verbatim.
    if not history_changed and history_old_text is not None:
        history_text = history_old_text
    history_dirty = history_old_text != history_text

    if dry_run:
        if not quiet:
            print(f'[dry-run] would write {player_path} ({len(player_text.encode("utf-8"))} bytes)')
            print(f'[dry-run] {"would write" if history_dirty else "unchanged"} {history_path} '
                  f'({len(history["entries"])} entries)')
            print(player_text)
        return 0

    write_atomic(player_path, player_text)
    if history_dirty:
        write_atomic(history_path, history_text)
    if not quiet:
        p = snapshot['player']
        print(f'wrote {player_path}: {p["name"]} ({p["tag"]}) expLevel={p["expLevel"]} '
              f'trophies={p["trophies"]} history_entries={len(history["entries"])} '
              f'history_changed={history_dirty}')
    return 0


def main(argv=None, now=None):
    parser = argparse.ArgumentParser(description='Fetch CoC player snapshot and update daily history.')
    parser.add_argument('--url', default=os.environ.get('PLAYER_API_URL') or DEFAULT_URL,
                        help='player API URL (default: env PLAYER_API_URL or built-in worker URL)')
    parser.add_argument('--data-dir', default=str(DEFAULT_DATA_DIR),
                        help='output directory (default: <repo>/data)')
    parser.add_argument('--dry-run', action='store_true', help='print what would be written, write nothing')
    parser.add_argument('--quiet', action='store_true', help='suppress non-error output')
    args = parser.parse_args(argv)
    try:
        return run(args.url, Path(args.data_dir), dry_run=args.dry_run, quiet=args.quiet, now=now)
    except FetchError as exc:
        print(f'error: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
